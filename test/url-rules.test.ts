import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_SKIP_PATTERNS,
  folderOf,
  isSameSite,
  judgeLink,
  matchedPattern,
  normalizeUrl,
  pageSlug,
  type ScopeSettings,
} from '../src/lib/url-rules.ts';

const SAME_HOST: ScopeSettings = {
  scope: 'host',
  underStartPath: false,
  skipPatterns: DEFAULT_SKIP_PATTERNS,
};

test('addresses are reduced to what identifies the page', () => {
  assert.equal(
    normalizeUrl('https://user:secret@example.com/a?utm_source=mail&id=2&fbclid=abc#top'),
    'https://example.com/a?id=2',
  );
  assert.equal(normalizeUrl('HTTPS://Example.com'), 'https://example.com/');
  // Parameters that mean something are left exactly as they were.
  assert.equal(normalizeUrl('https://example.com/a?b=1&a=2'), 'https://example.com/a?b=1&a=2');
  assert.equal(normalizeUrl('../b?x=1', 'https://example.com/a/c'), 'https://example.com/b?x=1');
});

test('links that are not web pages are dropped', () => {
  assert.equal(normalizeUrl('mailto:someone@example.com'), null);
  assert.equal(normalizeUrl('tel:+15550100'), null);
  assert.equal(normalizeUrl('javascript:void(0)'), null);
  assert.equal(normalizeUrl('/relative/without/base'), null);
  assert.equal(normalizeUrl(''), null);
});

test('"www." does not make a different site, a different port does', () => {
  const start = new URL('https://www.example.com/');
  assert.equal(isSameSite(new URL('https://example.com/a'), start, 'host'), true);
  assert.equal(isSameSite(new URL('https://blog.example.com/a'), start, 'host'), false);
  assert.equal(isSameSite(new URL('https://example.com:8443/a'), start, 'host'), false);
  assert.equal(isSameSite(new URL('https://blog.example.com/a'), start, 'subdomains'), true);
  assert.equal(isSameSite(new URL('https://notexample.com/a'), start, 'subdomains'), false);
  assert.equal(isSameSite(new URL('https://elsewhere.test/'), start, 'any'), true);
});

test('the folder of an address is where its neighbours live', () => {
  assert.equal(folderOf('/docs/intro.html'), '/docs/');
  assert.equal(folderOf('/docs'), '/docs/');
  assert.equal(folderOf('/docs/'), '/docs/');
  assert.equal(folderOf('/'), '/');
});

test('a link is followed only when every rule lets it through', () => {
  const start = 'https://example.com/docs/intro.html';
  assert.deepEqual(judgeLink('https://example.com/pricing', start, SAME_HOST), { follow: true });
  assert.deepEqual(judgeLink('https://other.test/pricing', start, SAME_HOST), {
    follow: false,
    reason: 'out-of-scope',
    detail: 'other.test',
  });
  assert.deepEqual(judgeLink('https://example.com/files/Report.PDF', start, SAME_HOST), {
    follow: false,
    reason: 'file',
    detail: 'PDF',
  });
  assert.deepEqual(judgeLink('https://example.com/account/Logout', start, SAME_HOST), {
    follow: false,
    reason: 'pattern',
    detail: 'logout',
  });
  // A link to another site is reported as that, whatever else is wrong with it.
  assert.equal(
    (judgeLink('https://other.test/logout', start, SAME_HOST) as { reason: string }).reason,
    'out-of-scope',
  );
});

test('"only under the start folder" keeps the capture inside it', () => {
  const start = 'https://example.com/docs/intro.html';
  const settings: ScopeSettings = { ...SAME_HOST, underStartPath: true };
  assert.equal(judgeLink('https://example.com/docs/setup/linux', start, settings).follow, true);
  assert.equal(judgeLink('https://example.com/docs', start, settings).follow, true);
  assert.deepEqual(judgeLink('https://example.com/blog/', start, settings), {
    follow: false,
    reason: 'outside-start-folder',
    detail: '/docs/',
  });
  // "/docs-old/" only starts with the same letters; it is a different folder.
  assert.equal(judgeLink('https://example.com/docs-old/a', start, settings).follow, false);
});

test('the default patterns stop links that sign out or change something', () => {
  const start = 'https://example.com/';
  const risky = [
    'https://example.com/logout',
    'https://example.com/wp-login.php?action=logout&_wpnonce=abc',
    'https://example.com/users/sign_out',
    'https://example.com/cart/remove/3',
    'https://example.com/posts/5/delete',
    'https://example.com/newsletter/unsubscribe?u=1',
    'https://example.com/?add-to-cart=12',
    'https://example.com/confirm?token=abc',
  ];
  for (const url of risky) {
    assert.equal(judgeLink(url, start, SAME_HOST).follow, false, url);
  }
  assert.equal(matchedPattern('https://example.com/about', DEFAULT_SKIP_PATTERNS), null);
  // Blank patterns from the settings box never match everything.
  assert.equal(matchedPattern('https://example.com/about', ['', '  ']), null);
});

test('folder names in the archive are short, plain and tell pages apart', () => {
  assert.equal(pageSlug('https://example.com/'), 'home');
  assert.equal(pageSlug('https://example.com/?lang=en'), 'home-lang-en');
  assert.equal(pageSlug('https://example.com/Docs/Getting%20Started.html'), 'docs-getting-started');
  assert.equal(pageSlug('https://example.com/blog/?page=2'), 'blog-page-2');
  // Nothing in the path survives as plain letters, so a neutral name is used.
  assert.equal(pageSlug('https://example.com/%E6%97%A5%E6%9C%AC%E8%AA%9E/'), 'page');
  assert.equal(pageSlug('not an address'), 'page');

  const long = pageSlug(`https://example.com/${'section-'.repeat(20)}`);
  assert.ok(long.length <= 48, long);
  assert.match(long, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
