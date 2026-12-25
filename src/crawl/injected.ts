import type { ExtractLimits, ExtractedHeading, ExtractedLink, ExtractedPage } from './types.js';

// Like capture/injected.ts, the function in this file is turned into text with
// Function.prototype.toString() and evaluated inside the page. It must be
// entirely self-contained: no imports, no module-level constants, no closures.
// Type-only imports are erased at build time and are therefore safe.

/**
 * Reads a loaded page into plain data: its title and meta information, its
 * headings with their position, every link, and the visible text laid out as
 * simple Markdown. Nothing on the page is changed.
 */
export function extractPage(limits: ExtractLimits): ExtractedPage {
  const squash = (value: string | null | undefined): string =>
    (value ?? '').replace(/\s+/g, ' ').trim();

  const attribute = (selector: string, name: string): string =>
    squash(document.querySelector(selector)?.getAttribute(name));

  const absolute = (href: string): string => {
    // An empty reference would resolve to the page itself.
    if (!href) return '';
    try {
      return new URL(href, document.baseURI).href;
    } catch {
      return '';
    }
  };

  const regionByTag: Record<string, string> = {
    HEADER: 'header',
    NAV: 'nav',
    MAIN: 'main',
    ASIDE: 'aside',
    FOOTER: 'footer',
  };
  const regionByRole: Record<string, string> = {
    banner: 'header',
    navigation: 'nav',
    main: 'main',
    complementary: 'aside',
    contentinfo: 'footer',
  };
  const regionOf = (el: Element): string =>
    regionByRole[el.getAttribute('role') ?? ''] ?? regionByTag[el.tagName.toUpperCase()] ?? '';
  const closestRegion = (el: Element): string => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const region = regionOf(node);
      if (region) return region;
    }
    return '';
  };

  // ---- Visible text as simple Markdown -------------------------------------

  const skipped = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'SVG',
    'CANVAS',
    'HEAD',
    'OBJECT',
    'EMBED',
    'AUDIO',
    'MAP',
    'DATALIST',
  ]);
  const spacedAfter = new Set(['P', 'TABLE', 'PRE', 'BLOCKQUOTE', 'FORM', 'FIGURE']);

  const lines: string[] = [];
  let buffer = '';
  let pendingPrefix = '';
  let total = 0;
  let textTruncated = false;

  const blank = (): void => {
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
  };
  const pushLine = (line: string): void => {
    if (textTruncated) return;
    if (total + line.length > limits.maxTextChars) {
      textTruncated = true;
      return;
    }
    lines.push(line);
    total += line.length + 1;
  };
  const flush = (): void => {
    const text = squash(buffer);
    buffer = '';
    if (!text) return;
    pushLine(pendingPrefix + text);
    pendingPrefix = '';
  };

  const labelFor = (el: Element): string => {
    const id = el.getAttribute('id');
    const label =
      (id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null) ?? el.closest('label');
    return squash(
      el.getAttribute('aria-label') ||
        label?.textContent ||
        el.getAttribute('placeholder') ||
        el.getAttribute('name') ||
        '',
    ).slice(0, 80);
  };

  const walk = (node: Node, listDepth: number): void => {
    if (textTruncated) return;
    if (node.nodeType === Node.TEXT_NODE) {
      buffer += node.nodeValue ?? '';
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (skipped.has(tag)) return;
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return;

    if (tag === 'BR') {
      flush();
      return;
    }
    if (tag === 'HR') {
      flush();
      blank();
      return;
    }
    if (tag === 'IMG') {
      const alt = squash(el.getAttribute('alt'));
      if (alt) buffer += ` [image: ${alt.slice(0, 160)}] `;
      return;
    }
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'hidden') return;
      if (type === 'submit' || type === 'button' || type === 'reset') {
        buffer += ` [button: ${squash(el.getAttribute('value')) || type}] `;
      } else {
        // The value is left out on purpose: it may be something the user typed.
        buffer += ` [${type} field: ${labelFor(el)}] `;
      }
      return;
    }
    if (tag === 'TEXTAREA') {
      buffer += ` [text area: ${labelFor(el)}] `;
      return;
    }
    if (tag === 'SELECT') {
      const options = Array.from(el.querySelectorAll('option'))
        .slice(0, 12)
        .map((option) => squash(option.textContent))
        .filter(Boolean);
      buffer += ` [choice: ${labelFor(el)}: ${options.join(' / ')}] `;
      return;
    }
    if (tag === 'BUTTON') {
      buffer += ` [button: ${squash(el.textContent).slice(0, 80) || labelFor(el)}] `;
      return;
    }
    if (tag === 'IFRAME') {
      buffer += ` [embedded frame: ${absolute(el.getAttribute('src') ?? '')}] `;
      return;
    }
    if (tag === 'VIDEO') {
      buffer += ' [video] ';
      return;
    }

    const cell = style.display === 'table-cell';
    const block = !cell && !style.display.startsWith('inline') && style.display !== 'contents';
    const heading = /^H[1-6]$/.test(tag);
    const region = regionOf(el);

    if (block) flush();
    if (region) {
      blank();
      pushLine(`<!-- ${region} -->`);
    }
    if (heading) {
      blank();
      pendingPrefix = `${'#'.repeat(Number(tag.slice(1)))} `;
    } else if (tag === 'LI') {
      pendingPrefix = `${'  '.repeat(Math.max(0, listDepth - 1))}- `;
    } else if (tag === 'BLOCKQUOTE') {
      pendingPrefix = '> ';
    }

    const nested = tag === 'UL' || tag === 'OL' ? listDepth + 1 : listDepth;
    el.childNodes.forEach((child) => walk(child, nested));
    if (el.shadowRoot) el.shadowRoot.childNodes.forEach((child) => walk(child, nested));

    if (cell) buffer += ' | ';
    if (block) {
      flush();
      pendingPrefix = '';
    }
    if (heading || region || spacedAfter.has(tag) || (nested === 1 && nested !== listDepth)) {
      blank();
    }
  };

  if (document.body) walk(document.body, 0);
  flush();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  // ---- Headings -------------------------------------------------------------

  const headings: ExtractedHeading[] = [];
  document.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((el) => {
    if (headings.length >= limits.maxHeadings) return;
    const text = squash(el.textContent).slice(0, 200);
    if (!text || el.getClientRects().length === 0) return;
    headings.push({
      level: Number(el.tagName.slice(1)),
      text,
      y: Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY)),
    });
  });

  // ---- Links ----------------------------------------------------------------

  const byHref = new Map<string, ExtractedLink>();
  let linksTruncated = false;
  document.querySelectorAll('a[href]').forEach((el) => {
    const raw = el.getAttribute('href') ?? '';
    if (!raw || raw.startsWith('#') || /^javascript:/i.test(raw)) return;
    const href = absolute(raw);
    if (!href) return;

    const known = byHref.get(href);
    if (known) {
      known.count += 1;
      return;
    }
    if (byHref.size >= limits.maxLinks) {
      linksTruncated = true;
      return;
    }
    const picture = el.querySelector('img[alt]');
    const text = squash(
      (el as HTMLElement).innerText ||
        el.textContent ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        picture?.getAttribute('alt') ||
        '',
    ).slice(0, 160);
    byHref.set(href, {
      href,
      text,
      region: closestRegion(el),
      count: 1,
      nofollow: /\bnofollow\b/i.test(el.getAttribute('rel') ?? ''),
      download: el.hasAttribute('download'),
    });
  });

  return {
    url: location.href,
    contentType: document.contentType,
    title: squash(document.title).slice(0, 300),
    language: squash(document.documentElement.getAttribute('lang')),
    description: attribute('meta[name="description" i]', 'content').slice(0, 500),
    canonical: absolute(attribute('link[rel="canonical" i]', 'href')),
    robotsMeta: attribute('meta[name="robots" i]', 'content').toLowerCase(),
    headings,
    links: Array.from(byHref.values()),
    text: lines.join('\n'),
    textTruncated,
    linksTruncated,
    imageCount: document.images.length,
    formCount: document.forms.length,
  };
}
