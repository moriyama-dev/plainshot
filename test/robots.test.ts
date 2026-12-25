import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NO_RULES, isAllowedByRobots, parseRobots } from '../src/lib/robots.ts';

test('a site without rules allows everything', () => {
  assert.equal(isAllowedByRobots(NO_RULES, '/anything'), true);
  assert.equal(isAllowedByRobots(parseRobots(''), '/anything'), true);
  // An empty Disallow line means "nothing is disallowed".
  assert.equal(isAllowedByRobots(parseRobots('User-agent: *\nDisallow:'), '/anything'), true);
});

test('the group that names the extension wins over the group for everyone', () => {
  const rules = parseRobots(
    ['User-agent: *', 'Disallow: /', '', 'User-agent: Plainshot', 'Disallow: /private/'].join('\n'),
  );
  assert.equal(isAllowedByRobots(rules, '/'), true);
  assert.equal(isAllowedByRobots(rules, '/private/report'), false);
});

test('the rules for everyone apply when the extension is not named', () => {
  const rules = parseRobots(
    ['User-agent: somebot', 'Disallow: /', '', 'User-agent: *', 'Disallow: /admin/'].join('\r\n'),
  );
  assert.equal(isAllowedByRobots(rules, '/blog/'), true);
  assert.equal(isAllowedByRobots(rules, '/admin/users'), false);
});

test('the longest matching rule decides, and Allow wins a tie', () => {
  const rules = parseRobots(
    [
      'User-agent: *',
      'Disallow: /shop/',
      'Allow: /shop/public/',
      'Disallow: /tie',
      'Allow: /tie',
    ].join('\n'),
  );
  assert.equal(isAllowedByRobots(rules, '/shop/cart'), false);
  assert.equal(isAllowedByRobots(rules, '/shop/public/list'), true);
  assert.equal(isAllowedByRobots(rules, '/tie'), true);
});

test('"*" and "$" in a rule are understood', () => {
  const rules = parseRobots(
    ['User-agent: *', 'Disallow: /*.pdf$', 'Disallow: /search*sort='].join('\n'),
  );
  assert.equal(isAllowedByRobots(rules, '/files/report.pdf'), false);
  assert.equal(isAllowedByRobots(rules, '/files/report.pdf?download=1'), true);
  assert.equal(isAllowedByRobots(rules, '/search?q=x&sort=date'), false);
  assert.equal(isAllowedByRobots(rules, '/search?q=x'), true);
  // Other punctuation in a rule is taken literally.
  assert.equal(isAllowedByRobots(parseRobots('User-agent: *\nDisallow: /a.b'), '/aXb'), true);
});

test('several User-agent lines in a row share one set of rules', () => {
  const rules = parseRobots(
    [
      'User-agent: somebot',
      'User-agent: *',
      'Disallow: /x # trailing comment',
      '# a comment line',
    ].join('\n'),
  );
  assert.deepEqual(rules, { allow: [], disallow: ['/x'] });
});

test('rules before any User-agent line are ignored', () => {
  assert.deepEqual(parseRobots('Disallow: /\nSitemap: https://example.com/sitemap.xml'), {
    allow: [],
    disallow: [],
  });
});
