import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  archiveRootName,
  buildPageMarkdown,
  buildReadme,
  buildSiteJson,
} from '../src/crawl/archive.ts';
import type { CrawlResult, PageRecord } from '../src/crawl/types.ts';
import { crawl, type FakeSite } from './fake-site.ts';

const HOME = 'https://www.example.com/';
const at = (path: string): string => `https://www.example.com${path}`;

// Titles and link texts with the characters that break Markdown tables and
// YAML when they are written out carelessly.
const AWKWARD_TITLE = 'Example | Home "quoted"\nsecond line';

const SITE: FakeSite = {
  [HOME]: {
    title: AWKWARD_TITLE,
    description: 'A site: with a colon, a # and a | pipe',
    height: 2000,
    headings: [
      { level: 1, text: 'Welcome', y: 40 },
      { level: 2, text: 'What we | do', y: 850 },
      { level: 3, text: 'Details', y: 1800 },
    ],
    text: [
      '<!-- main -->',
      '# Welcome',
      '',
      'Some text.',
      '',
      '## What we | do',
      '',
      '- one',
      '[text field: Email]',
    ].join('\n'),
    links: [
      { href: at('/about'), text: 'About | us', region: 'nav' },
      { href: at('/pricing'), text: 'Pricing', region: 'main' },
      { href: at('/logout'), text: 'Sign out', region: 'header' },
      { href: at('/files/report.pdf'), text: '', region: '' },
      { href: 'https://other.test/x', text: 'Partner', region: 'footer' },
      { href: 'https://other.test/y', text: 'Partner 2', region: 'footer' },
    ],
  },
  [at('/about')]: { title: 'About', links: [HOME, at('/team')] },
  [at('/pricing')]: { title: '', links: [at('/about')] },
};

async function capture(overrides = {}): Promise<CrawlResult> {
  return (await crawl(SITE, { startUrl: HOME, ...overrides })).result;
}

function page(result: CrawlResult, index: number): PageRecord {
  const record = result.pages[index];
  assert.ok(record, `page ${index + 1} was captured`);
  return record;
}

/** Every row of every table has the same number of cells as its header. */
function assertTablesAreWhole(markdown: string): void {
  let columns = 0;
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) {
      columns = 0;
      continue;
    }
    assert.ok(line.endsWith('|'), `a table row is cut in two: ${line}`);
    const cells = line.replace(/\\\|/g, '').split('|').length - 2;
    if (columns === 0) columns = cells;
    assert.equal(cells, columns, `wrong number of cells: ${line}`);
  }
}

test('the folder and the ZIP file are named after the site and the time', () => {
  const when = new Date(2026, 11, 25, 9, 5, 7);
  assert.equal(archiveRootName(HOME, when), 'example.com-20261225-090507');
  assert.equal(archiveRootName('http://localhost:8080/x', when), 'localhost-20261225-090507');
  assert.equal(archiveRootName('nonsense', when), 'site-20261225-090507');
});

test('README.md describes the whole capture without opening an image', async () => {
  const result = await capture();
  const readme = buildReadme(result, 'Plainshot 9.9.9');

  assert.match(readme, /^# Site capture: www\.example\.com\n/);
  assert.match(readme, /Captured with Plainshot 9\.9\.9 on \d{4}-\d\d-\d\dT/);
  assert.match(readme, /^- Pages captured: 3$/m);
  assert.match(readme, /^- Addresses found but not captured: 5$/m);
  assert.match(readme, /^- Result: Every page within the settings was captured\.$/m);
  // The reader is told how large a piece is, for the width that was used.
  assert.match(readme, /1280 px wide and about 900 px tall/);

  assert.ok(
    readme.includes(
      '| 001 | 0 | [Example \\| Home "quoted" second line](pages/001-home/page.md) | / | 200 | 1280×2000 | 3 |',
    ),
  );
  // A page without a title is listed by its address.
  assert.ok(
    readme.includes(`| 003 | 1 | [${at('/pricing')}](pages/003-pricing/page.md) | /pricing |`),
  );

  assert.ok(
    readme.includes(
      [
        '- 001 [Example \\| Home "quoted" second line](pages/001-home/page.md) — /',
        '  - 002 [About](pages/002-about/page.md) — /about',
        `  - 003 [${at('/pricing')}](pages/003-pricing/page.md) — /pricing`,
      ].join('\n'),
    ),
  );
  assert.ok(readme.includes('| 002 About | 001 |'));

  assert.ok(readme.includes('| /logout | matches a skip pattern (`logout`) | 001 |'));
  assert.ok(readme.includes('| /files/report.pdf | a file, not a page (pdf) | 001 |'));
  assert.ok(readme.includes('| /team | beyond the depth limit | 002 |'));
  assert.ok(readme.includes('| other.test | 2 | https://other.test/x |'));
  assertTablesAreWhole(readme);
});

test('README.md says so when the capture was cut short', async () => {
  const result = await capture({ maxPages: 2 });
  const readme = buildReadme(result, 'Plainshot 9.9.9');
  assert.match(readme, /^- Result: Stopped at the page limit; more pages were waiting\.$/m);
  assert.ok(readme.includes('| /pricing | the page limit was reached first | 001 |'));
});

test('README.md only describes the images that are in the archive', async () => {
  const piecesOnly = await capture({ saveFullImage: false });
  for (const record of piecesOnly.pages) record.fullImage = null;
  assert.doesNotMatch(buildReadme(piecesOnly, 'Plainshot 9.9.9'), /full\.png/);

  const wholeOnly = await capture();
  for (const record of wholeOnly.pages) record.screens = [];
  const readme = buildReadme(wholeOnly, 'Plainshot 9.9.9');
  assert.doesNotMatch(readme, /screens\//);
  assert.match(readme, /full\.png/);
});

test('page.md starts with facts a program can read', async () => {
  const result = await capture();
  const markdown = buildPageMarkdown(page(result, 0), result);
  const [, frontMatter] = markdown.split('---\n');
  assert.ok(frontMatter);
  assert.ok(markdown.startsWith('---\n'));

  const fields = new Map(
    frontMatter
      .trim()
      .split('\n')
      .map((line) => {
        const colon = line.indexOf(': ');
        return [line.slice(0, colon), line.slice(colon + 2)] as const;
      }),
  );
  // Text values are written as JSON strings, which YAML reads the same way.
  assert.equal(JSON.parse(fields.get('title') ?? ''), AWKWARD_TITLE);
  assert.equal(
    JSON.parse(fields.get('description') ?? ''),
    'A site: with a colon, a # and a | pipe',
  );
  assert.equal(fields.get('id'), '"001"');
  assert.equal(fields.get('url'), `"${HOME}"`);
  assert.equal(fields.get('found_on'), 'null');
  assert.equal(fields.get('size_px'), '"1280x2000"');
  assert.equal(fields.get('screens'), '3');

  const second = buildPageMarkdown(page(result, 1), result);
  assert.match(second, /^found_on: "001"$/m);
});

test('page.md ties headings to the image piece that shows them', async () => {
  const result = await capture();
  const markdown = buildPageMarkdown(page(result, 0), result);

  assert.ok(markdown.includes('Whole page: [full.png](full.png) (1280×2000 px)'));
  assert.ok(markdown.includes('| [screens/01.jpg](screens/01.jpg) | 0–900 | Welcome |'));
  assert.ok(markdown.includes('| [screens/02.jpg](screens/02.jpg) | 836–1736 | What we \\| do |'));
  assert.ok(markdown.includes('| [screens/03.jpg](screens/03.jpg) | 1672–2000 | Details |'));
  assert.ok(
    markdown.includes(
      [
        '- H1 Welcome (screens/01.jpg)',
        '  - H2 What we \\| do (screens/02.jpg)',
        '    - H3 Details (screens/03.jpg)',
      ].join('\n'),
    ),
  );
  assertTablesAreWhole(markdown);
});

test('the page text keeps its structure below the file’s own headings', async () => {
  const result = await capture();
  const markdown = buildPageMarkdown(page(result, 0), result);
  const text = markdown.slice(markdown.indexOf('\n## Text\n'), markdown.indexOf('\n## Links\n'));

  assert.ok(text.includes('<!-- main -->\n### Welcome\n\nSome text.\n\n#### What we | do\n'));
  assert.ok(text.includes('[text field: Email]'));
  // Only the file's own sections sit at the second level.
  assert.deepEqual(markdown.match(/^## .+$/gm), ['## Images', '## Outline', '## Text', '## Links']);

  const empty = buildPageMarkdown(page(result, 2), result);
  assert.match(empty, /_The page has no visible text\._/);
  assert.doesNotMatch(empty, /## Outline/);
});

test('page.md sorts links by where they lead', async () => {
  const result = await capture();
  const markdown = buildPageMarkdown(page(result, 0), result);
  const links = markdown.slice(markdown.indexOf('\n## Links\n'));

  assert.ok(
    links.includes('- 002 [About](../002-about/page.md) — “About \\| us” in the navigation'),
  );
  assert.ok(
    links.includes(
      `- 003 [${at('/pricing')}](../003-pricing/page.md) — “Pricing” in the main content`,
    ),
  );
  assert.ok(links.includes('- /logout — “Sign out” in the header — matches a skip pattern'));
  assert.ok(links.includes('- /files/report.pdf — (no text) — a file, not a page'));
  assert.ok(links.includes('- <https://other.test/x> — “Partner” in the footer'));
  assert.ok(
    links.indexOf('### To captured pages') <
      links.indexOf('### To pages on this site that were not captured'),
  );
  assert.ok(
    links.indexOf('### To pages on this site that were not captured') <
      links.indexOf('### To other sites'),
  );

  const second = buildPageMarkdown(page(result, 1), result);
  assert.ok(
    second.includes(
      '- First found on: 001 [Example \\| Home "quoted" second line](../001-home/page.md)',
    ),
  );
  assert.ok(second.includes('- 001 [Example \\| Home "quoted" second line](../001-home/page.md)'));
});

test('notes about a page are shown before its images', async () => {
  const result = await capture();
  const record = page(result, 0);
  record.notes.push('The page is taller than one image can hold.');
  const markdown = buildPageMarkdown(record, result);
  assert.ok(markdown.includes('## Notes\n\n- The page is taller than one image can hold.\n'));
  assert.ok(markdown.indexOf('## Notes') < markdown.indexOf('## Images'));
});

test('site.json holds everything, with paths from the top of the archive', async () => {
  const result = await capture();
  const data = JSON.parse(buildSiteJson(result, 'Plainshot 9.9.9'));

  assert.equal(data.format, 'plainshot-site-capture');
  assert.equal(data.formatVersion, 1);
  assert.equal(data.generator, 'Plainshot 9.9.9');
  assert.equal(data.endReason, 'complete');
  assert.equal(data.settings.startUrl, HOME);
  assert.equal(data.pages.length, 3);

  const [home] = data.pages;
  assert.equal(home.title, AWKWARD_TITLE);
  assert.equal(home.textFile, 'pages/001-home/page.md');
  assert.equal(home.fullImage, 'pages/001-home/full.png');
  assert.deepEqual(home.size, { width: 1280, height: 2000 });
  assert.deepEqual(home.screens[1], {
    file: 'pages/001-home/screens/02.jpg',
    top: 836,
    height: 900,
  });
  // The visible text is in page.md only; the JSON stays small enough to read whole.
  assert.equal(home.text, undefined);

  const reasons = Object.fromEntries(
    data.notCaptured.map((entry: { url: string; reason: string }) => [entry.url, entry.reason]),
  );
  assert.deepEqual(reasons, {
    [at('/logout')]: 'pattern',
    [at('/files/report.pdf')]: 'file',
    'https://other.test/x': 'out-of-scope',
    'https://other.test/y': 'out-of-scope',
    [at('/team')]: 'depth',
  });
});
