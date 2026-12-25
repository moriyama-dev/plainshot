// A small site for the end-to-end test of the site capture. It has everything
// a capture must cope with: a link that signs out, a file, a download, a
// redirect, a page robots.txt disallows, a missing page, a page too tall for
// one screenshot, and pages one click further than the depth limit.

const STYLE = `<style>
  body{margin:0;font:18px/1.5 sans-serif;color:#1d2733}
  header,footer{background:#222;color:#fff;padding:12px 24px}
  nav a{color:#9cf;margin-right:16px}
  main{padding:24px}
  .band{height:400px}
</style>`;

function layout(title, body, options = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${title} of the test site">${options.head ?? ''}${STYLE}</head><body>
<header><nav>
  <a href="/site/">Home</a>
  <a href="/site/about">About</a>
  <a href="/site/blog/">Blog</a>
</nav></header>
<main>${body}</main>
<footer><a href="mailto:hello@example.test">Write to us</a></footer>
</body></html>`;
}

export const BAND_HEIGHT = 400;

// The blog page ends with a picture that loads lazily and a box that changes
// colour when it is scrolled into view. A capture has to show both.
export const LAZY_COLOR = 'rgb(0, 160, 80)';
export const LATE_COLOR = 'rgb(200, 0, 120)';

/** Colour of the nth band, so a test can tell every band apart in an image. */
export function bandColor(index) {
  return [(index * 40 + 30) % 256, (index * 85 + 60) % 256, (index * 130 + 90) % 256];
}

function bands(height) {
  return Array.from(
    { length: Math.ceil(height / BAND_HEIGHT) },
    (_, i) =>
      `<div class="band" style="background:rgb(${bandColor(i).join(',')})"><span>Band ${i + 1}</span></div>`,
  ).join('');
}

// Nothing but bands from the very top, so every pixel row has a known colour.
function tallPage(height) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tall</title>
<style>body{margin:0;font:18px/1.5 sans-serif}.band{height:${BAND_HEIGHT}px}.band span{background:#fff;margin-left:24px;padding:0 6px}</style></head><body>
${bands(height)}
<p style="margin:0;height:60px"><a href="/site/">Home</a> <b>The very end</b></p>
</body></html>`;
}

/** Builds the request handler. `otherHost` is the same server under another host name. */
export function createTestSite(otherHost) {
  const hits = new Map();

  const pages = {
    '/site/': () =>
      layout(
        'Home',
        `<h1>Welcome home</h1>
<p>The start page of the test site.</p>
<h2>Around the site</h2>
<ul>
  <li><a href="/site/about?utm_source=newsletter">About, from a campaign link</a></li>
  <li><a href="/site/tall">A very tall page</a></li>
  <li><a href="/site/missing">A page that is gone</a></li>
  <li><a href="/site/old-about">The old address of About</a></li>
  <li><a href="/site/files/report.pdf">The report (PDF)</a></li>
  <li><a href="/site/export">Export everything</a></li>
  <li><a href="/site/private/secret">Private area</a></li>
  <li><a href="/site/logout">Log out</a></li>
  <li><a href="${otherHost}/site/elsewhere">Another site</a></li>
  <li><a href="#top">Back to top</a></li>
</ul>
<img alt="A wide banner" width="600" height="120" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">`,
      ),
    '/site/about': () =>
      layout(
        'About',
        `<h1>About us</h1>
<p>We make test pages.</p>
<h2>The team</h2>
<p>Meet <a href="/site/team">the team</a>.</p>
<form><label>Your name <input type="text" name="name" value="do-not-read-this"></label>
<button type="submit">Send</button></form>`,
      ),
    '/site/blog/': () =>
      layout(
        'Blog',
        `<div style="height:100vh;background:#cde">Tall hero</div>
<h1>Blog</h1>
<ul><li><a href="/site/blog/post-1">First post</a></li></ul>
${bands(1600)}
<div style="display:flex;gap:40px;padding:20px 0">
<img loading="lazy" src="/site/lazy.svg" width="200" height="200" alt="A picture that loads late">
<div id="late" style="width:200px;height:200px;background:#cccccc"></div>
</div>
<script>
// Turns the box ${LATE_COLOR} once it has been scrolled into view.
new IntersectionObserver((entries, observer) => {
  if (entries.some((entry) => entry.isIntersecting)) {
    document.getElementById('late').style.background = '${LATE_COLOR}';
    observer.disconnect();
  }
}).observe(document.getElementById('late'));
</script>`,
      ),
    '/site/blog/post-1': () => layout('First post', '<h1>First post</h1><p>Hello.</p>'),
    '/site/team': () => layout('Team', '<h1>Team</h1><p>Two people.</p>'),
    '/site/tall': () => tallPage(18000),
    '/site/private/secret': () => layout('Secret', '<h1>Secret</h1>'),
    '/site/logout': () => layout('Signed out', '<h1>You are signed out</h1>'),
    '/site/elsewhere': () => layout('Elsewhere', '<h1>Elsewhere</h1>'),
  };

  function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    hits.set(path, (hits.get(path) ?? 0) + 1);

    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('User-agent: *\nDisallow: /site/private/\n');
      return true;
    }
    if (path === '/site/lazy.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      res.end(
        `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${LAZY_COLOR}"/></svg>`,
      );
      return true;
    }
    if (path === '/site/old-about') {
      res.writeHead(302, { location: '/site/about' });
      res.end();
      return true;
    }
    if (path === '/site/export') {
      res.writeHead(200, {
        'content-type': 'text/csv',
        'content-disposition': 'attachment; filename="export.csv"',
      });
      res.end('a,b\n1,2\n');
      return true;
    }
    if (path === '/site/files/report.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end('%PDF-1.4\n');
      return true;
    }
    if (path === '/site/missing') {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      res.end(layout('Not found', '<h1>Nothing here</h1>'));
      return true;
    }
    const page = pages[path];
    if (!page) return false;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page());
    return true;
  }

  return { handle, hits };
}
