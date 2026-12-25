// End-to-end check: load dist/ into a real Chrome and
//
//   1. click the toolbar button on a local test page, and confirm a PNG of the
//      full page lands in Downloads;
//   2. run a site capture over a small local site, and confirm the ZIP holds
//      the right pages, images and text, and that links which must never be
//      opened (sign out, files, robots.txt) were left alone.
//
//   npm run build && npm run e2e
//
// The browser comes from CHROME_PATH, or from .cache/browsers (see README).
// Runs entirely offline against pages served from 127.0.0.1.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

import { findChrome } from './chrome-path.mjs';
import { readZip } from './lib/read-zip.mjs';
import { BAND_HEIGHT, bandColor, createTestSite } from './lib/test-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const VIEWPORT = { width: 1280, height: 800 };

function page(height) {
  // A sticky header plus bands of colour, so a stitched image would show seams.
  const bands = Array.from(
    { length: Math.ceil(height / 500) },
    (_, i) =>
      `<section style="height:500px;background:hsl(${(i * 37) % 360} 60% 70%)">${i}</section>`,
  ).join('');
  return `<!doctype html><meta charset="utf-8"><title>${height}</title>
<style>body{margin:0;font:40px sans-serif}header{position:sticky;top:0;height:60px;background:#222;color:#fff}</style>
<header>Plainshot test</header><main style="height:${height - 60}px;overflow:hidden">${bands}</main>`;
}

function pngSize(path) {
  const bytes = readFileSync(path);
  if (bytes.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${path} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('not a JPEG');
  let offset = 2;
  while (offset < bytes.length) {
    const marker = bytes[offset + 1];
    // SOF0..SOF2 carry the dimensions.
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  throw new Error('the JPEG has no size');
}

function pngSizeOf(bytes) {
  if (bytes.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * Decodes an image inside the browser and returns the colour at each point.
 * The sizes of an image say nothing about what is in it: a capture that came
 * back as one flat colour has the right size too.
 */
async function samplePixels(worker, bytes, mime, points) {
  return worker.evaluate(
    async (base64, type, wanted) => {
      const blob = await (await fetch(`data:${type};base64,${base64}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      return wanted.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3)));
    },
    bytes.toString('base64'),
    mime,
    points,
  );
}

function sameColor(a, b, tolerance) {
  return a.every((channel, i) => Math.abs(channel - b[i]) <= tolerance);
}

/** Checks the middle of every colour band that an image of the tall page shows. */
async function checkBands(worker, bytes, mime, top, height, label, tolerance) {
  const rows = [];
  for (let band = 0; band * BAND_HEIGHT < 18000; band += 1) {
    const y = band * BAND_HEIGHT + BAND_HEIGHT / 2 - top;
    if (y >= 0 && y < height) rows.push({ band, y });
  }
  check(rows.length > 0, `${label} shows no band to check`);
  const colors = await samplePixels(
    worker,
    bytes,
    mime,
    rows.map(({ y }) => [900, y]),
  );
  for (const [i, { band }] of rows.entries()) {
    check(
      sameColor(colors[i], bandColor(band), tolerance),
      `${label}: band ${band + 1} is rgb(${colors[i]}), expected rgb(${bandColor(band)})`,
    );
  }
  return rows.length;
}

/** Waits for the extension's next finished download and returns its path. */
async function waitForDownload(worker, seen, timeoutMs, pattern = 'plainshot') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const items = await worker.evaluate(
      (filenameRegex) => chrome.downloads.search({ filenameRegex, state: 'complete' }),
      pattern,
    );
    const fresh = items.find((item) => !seen.has(item.id));
    if (fresh) {
      seen.add(fresh.id);
      return fresh;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`no screenshot was saved within ${timeoutMs} ms`);
}

let site;
const server = createServer((req, res) => {
  if (site?.handle(req, res)) return;
  const height = Number(new URL(req.url, 'http://x').searchParams.get('h') ?? 3000);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page(height));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;
// The same server under another name stands in for "a different site".
site = createTestSite(`http://localhost:${server.address().port}`);

/** Fills in the site capture page, runs it, and returns the unpacked ZIP. */
async function captureSite(browser, extensionId, worker, seen, startUrl, settings) {
  const tab = await browser.newPage();
  const problems = [];
  tab.on('pageerror', (error) => problems.push(String(error)));
  tab.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });

  await tab.goto(
    `chrome-extension://${extensionId}/crawl/crawl.html?url=${encodeURIComponent(startUrl)}`,
  );
  await tab.waitForSelector('#start');
  check(
    (await tab.$eval('#start-url', (input) => input.value)) === startUrl,
    'the start address was not filled in',
  );

  const setValue = (selector, value) =>
    tab.$eval(selector, (input, next) => (input.value = next), String(value));
  const setChecked = (selector, value) =>
    tab.$eval(selector, (input, next) => (input.checked = next), value);
  await setValue('#max-depth', settings.depth);
  await setValue('#max-pages', settings.pages);
  await setChecked(`input[name="scope"][value="${settings.scope}"]`, true);
  await setChecked('#under-start-path', settings.underStartPath);
  await setChecked('#respect-robots', settings.robots);
  await setValue('#width', settings.width);
  await setValue('#settle', 0);
  await setChecked('#save-full', settings.full);
  await setChecked('#save-screens', settings.screens);

  await tab.click('#start');

  // E2E_WINDOW=minimized puts the browser window away while the capture runs,
  // the way someone does who goes on with other work. Needs a real window.
  let restoreWindow = async () => {};
  if (process.env.E2E_WINDOW === 'minimized') {
    const client = await tab.createCDPSession();
    const { windowId } = await client.send('Browser.getWindowForTarget');
    await client.send('Browser.setWindowBounds', {
      windowId,
      bounds: { windowState: 'minimized' },
    });
    // The window manager takes a moment to do it.
    let state = '';
    for (let attempt = 0; attempt < 30 && state !== 'minimized'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      state = (await client.send('Browser.getWindowForTarget')).bounds.windowState;
    }
    check(state === 'minimized', `the window is ${state}, not minimized`);
    restoreWindow = async () => {
      await client.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await client.detach();
    };
  }

  // Asked from here every half second rather than with waitForSelector, whose
  // own polling inside the page stops while the window is minimized.
  const deadline = Date.now() + 240_000;
  while (!(await tab.$eval('#done', (section) => !section.hidden))) {
    if (Date.now() > deadline) throw new Error('the site capture did not finish in time');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await restoreWindow();
  const summary = await tab.$eval('#done', (section) => section.innerText);

  const download = await waitForDownload(worker, seen, 30_000, '\\.zip$');
  const files = readZip(readFileSync(download.filename));
  // E2E_KEEP=<folder> keeps a copy of each ZIP for a look at the real thing.
  if (process.env.E2E_KEEP) {
    mkdirSync(process.env.E2E_KEEP, { recursive: true });
    copyFileSync(download.filename, join(process.env.E2E_KEEP, basename(download.filename)));
  }
  await worker.evaluate((id) => chrome.downloads.removeFile(id), download.id);
  await tab.close();

  if (problems.length > 0)
    throw new Error(`the capture page logged errors:\n${problems.join('\n')}`);
  return { files, summary, name: download.filename };
}

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  // E2E_HEADFUL=1 runs with a window, for example under xvfb-run on Linux.
  headless: process.env.E2E_HEADFUL !== '1',
  pipe: true,
  dumpio: process.env.E2E_DUMPIO === '1',
  enableExtensions: true,
  defaultViewport: VIEWPORT,
  args: [
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    // Ubuntu 23.10+ blocks Chrome's sandbox via AppArmor. Only the local test
    // page is ever opened, so it is acceptable to opt out there explicitly.
    ...(process.env.E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
  ],
});

const errors = [];
let failed = false;

try {
  console.log(`browser: ${await browser.version()}`);
  const id = await browser.installExtension(DIST);
  const extension = (await browser.extensions()).get(id);
  if (!extension) throw new Error('the extension did not load');
  console.log(`loaded ${extension.name} ${extension.version}`);

  // The worker registers a moment after the install call returns.
  let worker;
  for (let attempt = 0; attempt < 50 && !worker; attempt += 1) {
    [worker] = await extension.workers();
    if (!worker) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!worker) throw new Error('the service worker did not start');
  worker.on('console', (message) => {
    console.log(`  [worker ${message.type()}] ${message.text()}`);
    if (message.type() === 'error') errors.push(message.text());
  });

  // The menu entries are created asynchronously once the extension is
  // installed, so give them a moment. An invalid id or a missing permission
  // would leave chrome.runtime.lastError set and nothing else.
  const menuMissing = (id) =>
    worker.evaluate(
      (menuId) =>
        new Promise((resolve) => {
          chrome.contextMenus.update(menuId, {}, () =>
            resolve(chrome.runtime.lastError?.message ?? ''),
          );
        }),
      id,
    );
  for (const id of ['capture-site', 'report-problem', 'request-feature', 'open-github']) {
    let problem = await menuMissing(id);
    for (let attempt = 0; attempt < 25 && problem; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      problem = await menuMissing(id);
    }
    if (problem) throw new Error(`context menu entry ${id} missing: ${problem}`);
  }
  console.log('context menu entries present');

  const seen = new Set();

  // 3000px goes through the single-shot path; 20000px is past the single-shot
  // limit and has to be stitched.
  for (const height of [3000, 20000]) {
    const tab = await browser.newPage();
    await tab.goto(`${base}?h=${height}`, { waitUntil: 'load' });
    await tab.bringToFront();
    await tab.triggerExtensionAction(extension);

    const download = await waitForDownload(worker, seen, 60_000);
    const size = pngSize(download.filename);
    console.log(`page ${height}px -> ${size.width}x${size.height} PNG`);
    if (size.height !== height) {
      throw new Error(`expected a ${height}px tall image, got ${size.height}px`);
    }
    if (size.width < VIEWPORT.width - 40 || size.width > VIEWPORT.width) {
      throw new Error(`unexpected image width ${size.width}`);
    }
    await tab.close();
    await worker.evaluate((id) => chrome.downloads.removeFile(id), download.id);
  }

  // ---- Site capture: one click deep, this site only -----------------------

  const first = await captureSite(browser, id, worker, seen, `${base}site/`, {
    depth: 1,
    pages: 30,
    scope: 'host',
    underStartPath: false,
    robots: true,
    width: 1280,
    full: true,
    screens: true,
  });
  const root = [...first.files.keys()][0].split('/')[0];
  check(/^127\.0\.0\.1-\d{8}-\d{6}$/.test(root), `unexpected archive folder ${root}`);
  check(first.name.endsWith(`${root}.zip`), 'the ZIP is not named after its folder');
  for (const name of first.files.keys()) {
    check(name.startsWith(`${root}/`), `${name} is outside the archive folder`);
  }
  const text = (path) => {
    const file = first.files.get(`${root}/${path}`);
    check(file, `${path} is missing from the ZIP`);
    return file.toString('utf8');
  };

  const index = JSON.parse(text('site.json'));
  check(index.format === 'plainshot-site-capture', 'site.json has the wrong format name');
  check(index.endReason === 'complete', `the capture ended as ${index.endReason}`);
  const captured = index.pages.map((entry) => new URL(entry.url).pathname);
  const expected = ['/site/', '/site/about', '/site/blog/', '/site/tall', '/site/missing'];
  check(
    JSON.stringify(captured) === JSON.stringify(expected),
    `captured ${captured.join(', ')}; expected ${expected.join(', ')}`,
  );
  console.log(`site capture: ${captured.length} pages -> ${first.files.size} files in the ZIP`);

  const reasons = Object.fromEntries(
    index.notCaptured.map((entry) => [new URL(entry.url).pathname, entry.reason]),
  );
  const expectedReasons = {
    '/site/old-about': 'same-as',
    '/site/files/report.pdf': 'file',
    '/site/export': 'download-link',
    '/site/private/secret': 'robots',
    '/site/logout': 'pattern',
    '/site/elsewhere': 'out-of-scope',
    '/site/team': 'depth',
    '/site/blog/post-1': 'depth',
  };
  check(
    JSON.stringify(Object.entries(reasons).sort()) ===
      JSON.stringify(Object.entries(expectedReasons).sort()),
    `left out for the wrong reasons: ${JSON.stringify(reasons)}`,
  );
  console.log('site capture: every link was left out for the expected reason');

  // What must never be opened was never requested from the server.
  for (const path of [
    '/site/logout',
    '/site/files/report.pdf',
    '/site/private/secret',
    '/site/team',
    '/site/elsewhere',
  ]) {
    check(!site.hits.has(path), `${path} was requested although it must not be opened`);
  }
  const strays = await worker.evaluate(() => chrome.downloads.search({ filenameRegex: 'export' }));
  check(strays.length === 0, 'a download link was saved to disk');
  console.log('site capture: sign-out, file, robots and download links were not opened');

  for (const entry of index.pages) {
    const full = first.files.get(`${root}/${entry.fullImage}`);
    check(full, `${entry.fullImage} is missing`);
    const size = pngSizeOf(full);
    check(
      size.width === 1280 && size.height === entry.size.height,
      `${entry.fullImage} is ${size.width}x${size.height}, expected 1280x${entry.size.height}`,
    );
    check(entry.screens.length > 0, `${entry.folder} has no pieces`);
    let covered = 0;
    for (const piece of entry.screens) {
      const image = jpegSize(first.files.get(`${root}/${piece.file}`));
      check(
        image.width === 1280 && image.height === piece.height,
        `${piece.file} is ${image.width}x${image.height}, expected 1280x${piece.height}`,
      );
      check(piece.top <= covered, `${piece.file} leaves a gap above it`);
      covered = piece.top + piece.height;
    }
    check(covered === entry.size.height, `the pieces of ${entry.folder} stop at ${covered}px`);
    text(`${entry.folder}/page.md`);
  }
  const tall = index.pages[3];
  check(tall.size.height === 18060, `the tall page is ${tall.size.height}px, expected 18060px`);
  check(tall.screens.length >= 20, `the tall page has only ${tall.screens.length} pieces`);

  // The tall page is taken in tiles and joined, then cut into pieces. Every
  // band must have its own colour in the joined image and in every piece.
  let bandsChecked = await checkBands(
    worker,
    first.files.get(`${root}/${tall.fullImage}`),
    'image/png',
    0,
    tall.size.height,
    'full.png of the tall page',
    2,
  );
  for (const piece of tall.screens) {
    bandsChecked += await checkBands(
      worker,
      first.files.get(`${root}/${piece.file}`),
      'image/jpeg',
      piece.top,
      piece.height,
      piece.file,
      10,
    );
  }
  // And an ordinary page: dark header at the top, white body below it.
  const [headerPixel, bodyPixel] = await samplePixels(
    worker,
    first.files.get(`${root}/${index.pages[0].fullImage}`),
    'image/png',
    [
      [640, 10],
      [640, 700],
    ],
  );
  check(
    sameColor(headerPixel, [34, 34, 34], 2) && sameColor(bodyPixel, [255, 255, 255], 2),
    `the home page image is wrong: header rgb(${headerPixel}), body rgb(${bodyPixel})`,
  );
  console.log(`site capture: the pixels are right (${bandsChecked} colour bands checked)`);
  const blog = index.pages[2];
  // The blog page ends with a picture that loads lazily and a box that changes
  // colour once it is scrolled into view. Their place depends on the layout,
  // so the bottom of the image is searched for the two colours.
  const grid = [];
  for (let y = blog.size.height - 300; y < blog.size.height; y += 20) {
    for (let x = 10; x < blog.size.width; x += 20) grid.push([x, y]);
  }
  const bottom = await samplePixels(
    worker,
    first.files.get(`${root}/${blog.fullImage}`),
    'image/png',
    grid,
  );
  const shows = (rgb) => bottom.some((color) => sameColor(color, rgb, 3));
  check(shows([0, 160, 80]), 'the lazily loaded picture is missing from the blog page image');
  check(shows([200, 0, 120]), 'content that appears on scroll is missing from the blog page image');
  console.log('site capture: lazily loaded content is in the image');
  check(
    blog.size.height < 3200,
    `the blog page grew to ${blog.size.height}px: its 100vh hero was stretched`,
  );
  check(index.pages[4].httpStatus === 404, 'the missing page did not keep its 404 status');
  console.log(
    `site capture: images match (tall page ${tall.size.width}x${tall.size.height} in ${tall.screens.length} pieces)`,
  );

  const readme = text('README.md');
  for (const needle of [
    'Pages captured: 5',
    '## Link map',
    'leads to page 002',
    'disallowed by robots.txt',
    'a download link',
    'localhost',
  ]) {
    check(readme.includes(needle), `README.md does not mention "${needle}"`);
  }
  const home = text(`${index.pages[0].folder}/page.md`);
  for (const needle of [
    '#### Around the site',
    '[image: A wide banner]',
    '### To captured pages',
    '../002-site-about/page.md',
    'matches a skip pattern',
  ]) {
    check(home.includes(needle), `the home page.md does not contain "${needle}"`);
  }
  const about = text(`${index.pages[1].folder}/page.md`);
  check(about.includes('[text field: Your name]'), 'the form field is not described');
  check(!about.includes('do-not-read-this'), 'the value typed into a form field was saved');
  check(about.includes('beyond the depth limit'), 'the depth limit is not explained on the page');
  console.log('site capture: README.md, site.json and page.md read as expected');

  // ---- Site capture: one folder, phone width, pieces only, page limit ------

  const second = await captureSite(browser, id, worker, seen, `${base}site/blog/`, {
    depth: 2,
    pages: 1,
    scope: 'host',
    underStartPath: true,
    robots: false,
    width: 390,
    full: false,
    screens: true,
  });
  const secondRoot = [...second.files.keys()][0].split('/')[0];
  const secondIndex = JSON.parse(second.files.get(`${secondRoot}/site.json`).toString('utf8'));
  check(
    secondIndex.endReason === 'page-limit',
    `the second capture ended as ${secondIndex.endReason}`,
  );
  check(secondIndex.pages.length === 1, 'the page limit was not kept');
  check(
    secondIndex.pages[0].fullImage === null,
    'a whole-page image was saved although it was off',
  );
  check(
    ![...second.files.keys()].some((name) => name.endsWith('.png')),
    'the ZIP holds a PNG although whole-page images were off',
  );
  const narrow = jpegSize(
    second.files.get(`${secondRoot}/${secondIndex.pages[0].screens[0].file}`),
  );
  check(narrow.width === 390, `the phone-width piece is ${narrow.width}px wide`);
  const secondReasons = Object.fromEntries(
    secondIndex.notCaptured.map((entry) => [new URL(entry.url).pathname, entry.reason]),
  );
  check(
    secondReasons['/site/'] === 'outside-start-folder' &&
      secondReasons['/site/about'] === 'outside-start-folder' &&
      secondReasons['/site/blog/post-1'] === 'page-limit',
    `the second capture left pages out for the wrong reasons: ${JSON.stringify(secondReasons)}`,
  );
  check(!site.hits.has('/site/blog/post-1'), 'a page past the limit was opened');
  console.log('site capture: start folder, phone width, pieces only and page limit work');

  if (errors.length > 0) throw new Error(`the worker logged errors:\n${errors.join('\n')}`);
  console.log('e2e: all checks passed');
} catch (cause) {
  failed = true;
  console.error(`e2e: FAILED - ${cause instanceof Error ? cause.message : String(cause)}`);
} finally {
  await browser.close();
  server.close();
}

process.exit(failed ? 1 : 0);
