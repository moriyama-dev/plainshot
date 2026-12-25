import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Crawler, isoLocal } from '../src/crawl/crawler.ts';
import { SETTINGS, crawl, fakeBrowser, type FakeSite } from './fake-site.ts';

const HOME = 'https://example.com/';
const at = (path: string): string => `https://example.com${path}`;

test('pages are captured one level at a time, nearest first', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/a'), at('/b')] },
    [at('/a')]: { links: [at('/a/deep'), HOME] },
    [at('/b')]: { links: [at('/b/deep'), at('/a')] },
    [at('/a/deep')]: {},
    [at('/b/deep')]: {},
  };

  const shallow = await crawl(site, { maxDepth: 1 });
  assert.deepEqual(shallow.opened, [HOME, at('/a'), at('/b')]);
  assert.equal(shallow.result.endReason, 'complete');
  assert.deepEqual(shallow.reasons, { [at('/a/deep')]: 'depth', [at('/b/deep')]: 'depth' });

  const deep = await crawl(site, { maxDepth: 2 });
  assert.deepEqual(deep.opened, [HOME, at('/a'), at('/b'), at('/a/deep'), at('/b/deep')]);
  assert.deepEqual(
    deep.result.pages.map((page) => [page.id, page.folder, page.depth, page.foundOn]),
    [
      [1, 'pages/001-home', 0, null],
      [2, 'pages/002-a', 1, 1],
      [3, 'pages/003-b', 1, 1],
      [4, 'pages/004-a-deep', 2, 2],
      [5, 'pages/005-b-deep', 2, 3],
    ],
  );
  assert.deepEqual(deep.result.skipped, []);

  const alone = await crawl(site, { maxDepth: 0 });
  assert.deepEqual(alone.opened, [HOME]);
});

test('the page limit ends the capture and says what was left', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/a'), at('/b'), at('/c')] },
    [at('/a')]: {},
    [at('/b')]: {},
    [at('/c')]: {},
  };
  const run = await crawl(site, { maxPages: 2 });
  assert.deepEqual(run.opened, [HOME, at('/a')]);
  assert.equal(run.result.endReason, 'page-limit');
  assert.deepEqual(run.reasons, { [at('/b')]: 'page-limit', [at('/c')]: 'page-limit' });

  // Exactly as many pages as the limit is a complete capture, not a cut-off one.
  const exact = await crawl(site, { maxPages: 4 });
  assert.equal(exact.result.endReason, 'complete');
  assert.equal(exact.result.pages.length, 4);
});

test('links that must not be opened are never opened', async () => {
  const site: FakeSite = {
    [HOME]: {
      links: [
        at('/about'),
        at('/logout'),
        at('/files/report.pdf'),
        { href: at('/export'), download: true },
        'https://other.test/',
        'https://blog.example.com/',
        'mailto:someone@example.com',
        `${HOME}#top`,
      ],
    },
    [at('/about')]: {},
  };
  const run = await crawl(site);
  assert.deepEqual(run.opened, [HOME, at('/about')]);
  assert.deepEqual(run.reasons, {
    [at('/logout')]: 'pattern',
    [at('/files/report.pdf')]: 'file',
    [at('/export')]: 'download-link',
    'https://other.test/': 'out-of-scope',
    'https://blog.example.com/': 'out-of-scope',
  });

  const wider = await crawl({ ...site, 'https://blog.example.com/': {} }, { scope: 'subdomains' });
  assert.deepEqual(wider.opened, [HOME, at('/about'), 'https://blog.example.com/']);
  assert.equal(wider.reasons['https://other.test/'], 'out-of-scope');
});

test('robots.txt is respected, except for the page the user asked for', async () => {
  const site: FakeSite = {
    [at('/private/')]: { links: [at('/private/report'), at('/public'), at('/public/more')] },
    [at('/private/report')]: {},
    [at('/public')]: {},
    [at('/public/more')]: {},
  };
  const robots = { 'https://example.com': 'User-agent: *\nDisallow: /private/' };

  const polite = await crawl(site, { startUrl: at('/private/') }, robots);
  assert.deepEqual(polite.opened, [at('/private/'), at('/public'), at('/public/more')]);
  assert.deepEqual(polite.reasons, { [at('/private/report')]: 'robots' });
  // One request per site, however many pages are checked.
  assert.deepEqual(polite.robotsAsked, ['https://example.com']);

  const blunt = await crawl(site, { startUrl: at('/private/'), respectRobots: false }, robots);
  assert.equal(blunt.opened.length, 4);
  assert.deepEqual(blunt.robotsAsked, []);
});

test('a page that asks robots not to follow its links is taken at its word', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/a')], robotsMeta: 'noindex, NOFOLLOW'.toLowerCase() },
    [at('/a')]: {},
  };
  const polite = await crawl(site);
  assert.deepEqual(polite.opened, [HOME]);
  assert.deepEqual(polite.result.skipped, [
    { url: at('/a'), reason: 'robots', detail: 'nofollow', foundOn: 1 },
  ]);
  assert.match(polite.result.pages[0]?.notes.join(' ') ?? '', /not to follow its links/);

  const blunt = await crawl(site, { respectRobots: false });
  assert.deepEqual(blunt.opened, [HOME, at('/a')]);
});

test('an address that redirects to a captured page is not captured twice', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/about'), at('/old-about')] },
    [at('/about')]: { links: [at('/old-about')] },
    [at('/old-about')]: { redirectTo: at('/about') },
  };
  const run = await crawl(site);
  assert.equal(run.result.pages.length, 2);
  assert.deepEqual(run.result.skipped, [
    { url: at('/old-about'), reason: 'same-as', detail: '2', foundOn: 1 },
  ]);
  // The link through the old address still points at the page it leads to.
  assert.deepEqual(
    run.result.pages[0]?.links.map((link) => [link.url, link.pageId, link.skipped]),
    [
      [at('/about'), 2, null],
      [at('/old-about'), 2, null],
    ],
  );
  // A page's link to itself, by whichever address, is not listed.
  assert.deepEqual(run.result.pages[1]?.links, []);
});

test('the same holds when the redirecting address is found first', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/old-about'), at('/about')] },
    [at('/about')]: {},
    [at('/old-about')]: { redirectTo: at('/about') },
  };
  const run = await crawl(site);
  assert.deepEqual(
    run.result.pages.map((page) => [page.url, page.requestedUrl]),
    [
      [HOME, HOME],
      [at('/about'), at('/old-about')],
    ],
  );
  assert.deepEqual(run.opened, [HOME, at('/old-about')]);
  assert.deepEqual(run.result.skipped, []);
});

test('a redirect that leaves the chosen site is not captured', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/partner'), at('/bye')] },
    [at('/partner')]: { redirectTo: 'https://other.test/landing' },
    [at('/bye')]: { redirectTo: at('/account/logout') },
    'https://other.test/landing': {},
    [at('/account/logout')]: {},
  };
  const run = await crawl(site);
  assert.equal(run.result.pages.length, 1);
  assert.deepEqual(run.result.skipped, [
    {
      url: at('/partner'),
      reason: 'redirected-away',
      detail: 'https://other.test/landing',
      foundOn: 1,
    },
    { url: at('/bye'), reason: 'redirected-away', detail: at('/account/logout'), foundOn: 1 },
  ]);
});

test('the site is where the start page really is, not what was typed', async () => {
  const site: FakeSite = {
    'http://example.com/': { redirectTo: 'https://www.example.com/' },
    'https://www.example.com/': {
      links: ['https://www.example.com/a', 'http://example.com/', 'https://example.com/b'],
    },
    'https://www.example.com/a': {},
    'https://example.com/b': {},
  };
  const run = await crawl(site, { startUrl: 'http://example.com' });
  assert.deepEqual(
    run.result.pages.map((page) => page.url),
    ['https://www.example.com/', 'https://www.example.com/a', 'https://example.com/b'],
  );
  assert.equal(run.result.pages[0]?.requestedUrl, 'http://example.com/');
  assert.equal(run.result.settings.startUrl, 'http://example.com/');
  assert.deepEqual(run.result.skipped, []);
});

test('a page that fails is recorded and the capture goes on', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/broken'), at('/missing'), at('/fine')] },
    [at('/broken')]: { throws: new Error('the page took too long') },
    [at('/fine')]: {},
  };
  const run = await crawl(site);
  assert.deepEqual(
    run.result.pages.map((page) => page.url),
    [HOME, at('/fine')],
  );
  assert.deepEqual(run.result.skipped, [
    { url: at('/broken'), reason: 'failed', detail: 'the page took too long', foundOn: 1 },
    { url: at('/missing'), reason: 'failed', detail: 'the page did not load', foundOn: 1 },
  ]);
  assert.equal(run.result.endReason, 'complete');
  assert.equal(run.progress.at(-1)?.failed, 2);
  assert.equal(run.result.pages[0]?.links[0]?.skipped, 'failed');
});

test('losing the tab ends the capture but keeps what was captured', async () => {
  const gone = new Error('the tab was closed');
  gone.name = 'DetachedError';
  const site: FakeSite = {
    [HOME]: { links: [at('/a'), at('/b'), at('/c')] },
    [at('/a')]: {},
    [at('/b')]: { throws: gone },
    [at('/c')]: {},
  };
  const run = await crawl(site);
  assert.equal(run.result.endReason, 'tab-closed');
  assert.deepEqual(
    run.result.pages.map((page) => page.url),
    [HOME, at('/a')],
  );
  assert.deepEqual(run.reasons, { [at('/b')]: 'stopped', [at('/c')]: 'stopped' });
});

test('stopping finishes the page in progress and keeps the rest for the report', async () => {
  const site: FakeSite = {
    [HOME]: { links: [at('/a'), at('/b')] },
    [at('/a')]: {},
    [at('/b')]: {},
  };
  const browser = fakeBrowser(site);
  let saved = 0;
  const crawler = new Crawler(SETTINGS, browser.driver, {
    onProgress: () => {},
    savePage: async () => {
      saved += 1;
      if (saved === 2) crawler.stop();
      return 1000;
    },
  });
  const result = await crawler.run();
  assert.equal(result.endReason, 'stopped');
  assert.equal(result.pages.length, 2);
  assert.deepEqual(result.skipped, [{ url: at('/b'), reason: 'stopped', detail: '', foundOn: 1 }]);
});

test('links are recorded with where they lead', async () => {
  const site: FakeSite = {
    [HOME]: {
      links: [
        { href: at('/about?utm_source=home#team'), text: 'About us', region: 'nav' },
        { href: at('/logout'), text: 'Sign out', region: 'header' },
        { href: 'https://other.test/x', text: 'Partner', region: 'footer' },
        { href: 'mailto:someone@example.com', text: 'Mail' },
        { href: HOME, text: 'Home' },
      ],
      linksTruncated: true,
    },
    [at('/about')]: {},
  };
  const run = await crawl(site);
  assert.deepEqual(run.result.pages[0]?.links, [
    {
      url: at('/about'),
      text: 'About us',
      region: 'nav',
      pageId: 2,
      skipped: null,
      external: false,
    },
    {
      url: at('/logout'),
      text: 'Sign out',
      region: 'header',
      pageId: null,
      skipped: 'pattern',
      external: false,
    },
    {
      url: 'https://other.test/x',
      text: 'Partner',
      region: 'footer',
      pageId: null,
      skipped: 'out-of-scope',
      external: true,
    },
  ]);
  assert.match(run.result.pages[0]?.notes.join(' ') ?? '', /more links than are listed/);
});

test('progress reports follow the capture', async () => {
  const site: FakeSite = { [HOME]: { links: [at('/a')] }, [at('/a')]: {} };
  const run = await crawl(site);
  const last = run.progress.at(-1);
  assert.deepEqual(
    [last?.captured, last?.queued, last?.currentUrl, last?.bytes],
    [2, 0, '', 2 * (100 + 10)],
  );
  assert.deepEqual(
    run.progress.filter((update) => update.lastPage).map((update) => update.lastPage?.id),
    [1, 2],
  );
});

test('something that is not a web address is refused at the start', async () => {
  await assert.rejects(crawl({}, { startUrl: 'not an address' }), /not a web address/);
  await assert.rejects(crawl({}, { startUrl: 'file:///etc/hosts' }), /not a web address/);
});

test('local time is written with its offset', () => {
  const when = new Date(2026, 11, 25, 9, 5, 7);
  assert.match(isoLocal(when), /^2026-12-25T09:05:07[+-]\d\d:\d\d$/);
});
