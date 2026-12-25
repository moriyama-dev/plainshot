import { SLICE_OVERLAP, sliceHeightFor, sliceIndexAt } from '../lib/slices.js';
import { bareHost } from '../lib/url-rules.js';
import { isoLocal } from './crawler.js';
import type { CrawlResult, PageRecord, SkipReason, SkipRecord } from './types.js';

// Text files that go into the archive next to the images. They are written so
// that the capture explains itself: README.md is the way in, each page.md
// holds one page as text, and site.json carries the same facts for programs.

const FORMAT_NAME = 'plainshot-site-capture';
const FORMAT_VERSION = 1;

// Long lists are cut in the Markdown files; site.json always has all of them.
const MAX_LIST_ROWS = 100;
const MAX_PAGE_LINK_ROWS = 200;

const REASON_TEXT: Record<SkipReason, string> = {
  'out-of-scope': 'on another site',
  'outside-start-folder': 'outside the start folder',
  pattern: 'matches a skip pattern',
  file: 'a file, not a page',
  'download-link': 'a download link',
  depth: 'beyond the depth limit',
  'page-limit': 'the page limit was reached first',
  'size-limit': 'the size limit was reached first',
  robots: 'disallowed by robots.txt',
  'not-a-page': 'not a web page',
  'redirected-away': 'redirects outside the capture',
  'same-as': 'another address of a captured page',
  stopped: 'the capture was stopped first',
  failed: 'could not be loaded',
};

// Where on the page a link sits, in words.
const REGION_TEXT: Record<string, string> = {
  header: 'header',
  nav: 'navigation',
  main: 'main content',
  aside: 'sidebar',
  footer: 'footer',
};

const END_TEXT: Record<CrawlResult['endReason'], string> = {
  complete: 'Every page within the settings was captured.',
  'page-limit': 'Stopped at the page limit; more pages were waiting.',
  'size-limit': 'Stopped at the archive size limit; more pages were waiting.',
  stopped: 'Stopped by the user before every page was captured.',
  'tab-closed':
    'Stopped early because the capture tab was closed or the debugging notice was cancelled.',
};

const SCOPE_TEXT: Record<CrawlResult['settings']['scope'], string> = {
  host: 'the start page’s host only',
  subdomains: 'the start page’s host and its subdomains',
  any: 'any site',
};

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function pageNumber(id: number): string {
  return pad(id, 3);
}

/** Folder name at the top of the archive, also used for the ZIP file. */
export function archiveRootName(startUrl: string, when: Date): string {
  let host = 'site';
  try {
    host = bareHost(new URL(startUrl).hostname) || 'site';
  } catch {
    // Keep the fallback.
  }
  const safeHost = host.replace(/[^a-z0-9.-]+/gi, '-').slice(0, 60);
  const stamp =
    `${when.getFullYear()}${pad(when.getMonth() + 1, 2)}${pad(when.getDate(), 2)}` +
    `-${pad(when.getHours(), 2)}${pad(when.getMinutes(), 2)}${pad(when.getSeconds(), 2)}`;
  return `${safeHost}-${stamp}`;
}

/** One line of text that is safe inside a Markdown table cell or list item. */
function inline(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function destination(path: string): string {
  return path.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20');
}

function link(text: string, path: string): string {
  return `[${inline(text)}](${destination(path)})`;
}

function titleOf(page: PageRecord): string {
  return page.title || page.url;
}

/** The address as seen from the start page: a path on the same host, else in full. */
function shortUrl(url: string, startUrl: string): string {
  try {
    const target = new URL(url);
    const start = new URL(startUrl);
    if (target.host === start.host) return target.pathname + target.search;
  } catch {
    // Fall through to the full address.
  }
  return url;
}

function table(headers: string[], rows: string[][]): string[] {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

function more(shown: number, total: number): string[] {
  return total > shown
    ? ['', `…and ${total - shown} more. The full list is in \`site.json\`.`]
    : [];
}

function describePieces(result: CrawlResult): string {
  const sample = result.pages.find((page) => page.screens.length > 0);
  const size = sample
    ? `${sample.width} px wide and about ${sliceHeightFor(sample.width)} px tall`
    : 'about one screen each';
  return (
    `the page cut into pieces from top to bottom, ${size}. ` +
    `Each piece repeats the last ${SLICE_OVERLAP} px of the one before, so nothing is cut in two. ` +
    '`page.md` says which piece shows which heading.'
  );
}

export function buildReadme(result: CrawlResult, generator: string): string {
  const { settings, pages, skipped } = result;
  const start = settings.startUrl;
  const byId = new Map(pages.map((page) => [page.id, page]));
  const out: string[] = [];

  let host = start;
  try {
    host = new URL(start).host;
  } catch {
    // Keep the full address.
  }

  const hasFull = pages.some((page) => page.fullImage !== null);
  const hasScreens = pages.some((page) => page.screens.length > 0);
  const failed = skipped.filter((record) => record.reason === 'failed');

  out.push(`# Site capture: ${inline(host)}`, '');
  out.push(
    `Captured with ${generator} on ${isoLocal(result.startedAt)}, starting from <${start}>.`,
    '',
    `- Pages captured: ${pages.length}`,
    `- Addresses found but not captured: ${skipped.length}${failed.length > 0 ? ` (${failed.length} could not be loaded)` : ''}`,
    `- Result: ${END_TEXT[result.endReason]}`,
    '',
  );

  out.push('## How to read this capture', '');
  out.push(
    '1. Start with the page list and the link map below. They describe the whole site without opening a single image.',
    '2. Every page has a folder under `pages/`. Its `page.md` holds the page’s title, outline, visible text and links as plain text. In the Text section, headings sit two levels lower than on the page itself.',
  );
  if (hasFull || hasScreens) {
    out.push('3. Open the images when the layout or the look matters:');
    if (hasScreens)
      out.push(`   - \`screens/01.jpg\`, \`02.jpg\`, … are ${describePieces(result)}`);
    if (hasFull) {
      out.push(
        `   - \`full.png\` is the whole page as one image. It can be many thousands of pixels tall${hasScreens ? ', so prefer the pieces wherever an image viewer or tool limits the size of an image' : ''}.`,
      );
    }
    out.push('4. `site.json` has the same information in a form that programs can read.');
  } else {
    out.push('3. `site.json` has the same information in a form that programs can read.');
  }
  out.push(
    '',
    'The pages were opened in a normal browser window, so they show what the person who made the capture saw, including anything visible only when signed in.',
    '',
  );

  out.push('## Settings', '');
  out.push(
    ...table(
      ['Setting', 'Value'],
      [
        ['Start page', `<${start}>`],
        ['Depth', `${settings.maxDepth} (0 is the start page alone, 1 adds the pages it links to)`],
        ['Page limit', String(settings.maxPages)],
        ['Links followed to', SCOPE_TEXT[settings.scope]],
        ['Only under the start folder', settings.underStartPath ? 'yes' : 'no'],
        ['robots.txt', settings.respectRobots ? 'respected' : 'ignored'],
        ['Page width', `${settings.width} px`],
        ['Skip patterns', settings.skipPatterns.map((p) => `\`${p}\``).join(', ') || 'none'],
      ],
    ),
    '',
  );

  out.push('## Pages', '');
  out.push(
    ...table(
      ['#', 'Depth', 'Title', 'Address', 'HTTP', 'Size (px)', 'Pieces'],
      pages.map((page) => [
        pageNumber(page.id),
        String(page.depth),
        link(titleOf(page), `${page.folder}/page.md`),
        inline(shortUrl(page.url, start)),
        page.httpStatus === null ? '' : String(page.httpStatus),
        `${page.width}×${page.height}`,
        String(page.screens.length),
      ]),
    ),
    '',
  );

  out.push('## Link map', '');
  out.push('Each page is listed under the page where a link to it was first found.', '');
  const children = new Map<number | null, PageRecord[]>();
  for (const page of pages) {
    const parent = page.foundOn !== null && byId.has(page.foundOn) ? page.foundOn : null;
    children.set(parent, [...(children.get(parent) ?? []), page]);
  }
  const branch = (parent: number | null, level: number): void => {
    for (const page of children.get(parent) ?? []) {
      out.push(
        `${'  '.repeat(level)}- ${pageNumber(page.id)} ${link(titleOf(page), `${page.folder}/page.md`)} — ${inline(shortUrl(page.url, start))}`,
      );
      branch(page.id, level + 1);
    }
  };
  branch(null, 0);
  out.push('');

  const crossLinks = pages
    .map((page) => ({
      page,
      targets: [...new Set(page.links.flatMap((l) => (l.pageId === null ? [] : [l.pageId])))].sort(
        (a, b) => a - b,
      ),
    }))
    .filter((entry) => entry.targets.length > 0);
  if (crossLinks.length > 0) {
    out.push('### Links between captured pages', '');
    out.push(
      ...table(
        ['Page', 'Links to'],
        crossLinks.map(({ page, targets }) => [
          `${pageNumber(page.id)} ${inline(titleOf(page))}`,
          targets.map(pageNumber).join(', '),
        ]),
      ),
      '',
    );
  }

  if (skipped.length > 0) {
    out.push('## Not captured', '');

    const internal = skipped.filter((record) => record.reason !== 'out-of-scope');
    if (internal.length > 0) {
      out.push('### On this site', '');
      const shown = internal.slice(0, MAX_LIST_ROWS);
      out.push(
        ...table(
          ['Address', 'Why', 'Found on'],
          shown.map((record) => [
            inline(shortUrl(record.url, start)),
            describeSkip(record, byId),
            record.foundOn === null ? '' : pageNumber(record.foundOn),
          ]),
        ),
        ...more(shown.length, internal.length),
        '',
      );
    }

    const external = skipped.filter((record) => record.reason === 'out-of-scope');
    if (external.length > 0) {
      const byHost = new Map<string, SkipRecord[]>();
      for (const record of external) {
        let recordHost = record.url;
        try {
          recordHost = new URL(record.url).host;
        } catch {
          // Keep the full address.
        }
        byHost.set(recordHost, [...(byHost.get(recordHost) ?? []), record]);
      }
      const hosts = [...byHost.entries()].sort((a, b) => b[1].length - a[1].length);
      const shown = hosts.slice(0, MAX_LIST_ROWS);
      out.push('### Other sites linked from these pages', '');
      out.push(
        ...table(
          ['Site', 'Links', 'Example'],
          shown.map(([name, records]) => [
            inline(name),
            String(records.length),
            inline(records[0]?.url ?? ''),
          ]),
        ),
        ...more(shown.length, hosts.length),
        '',
      );
    }
  }

  return `${out.join('\n').trimEnd()}\n`;
}

function describeSkip(record: SkipRecord, byId: Map<number, PageRecord>): string {
  if (record.reason === 'same-as') {
    const page = byId.get(Number(record.detail));
    return page ? `leads to page ${pageNumber(page.id)}` : REASON_TEXT[record.reason];
  }
  const base = REASON_TEXT[record.reason];
  if (!record.detail) return base;
  if (record.reason === 'pattern') return `${base} (\`${record.detail}\`)`;
  if (record.reason === 'failed' || record.reason === 'not-a-page' || record.reason === 'file') {
    return `${base} (${inline(record.detail)})`;
  }
  return base;
}

function yaml(value: string | number | null): string {
  if (value === null) return 'null';
  return typeof value === 'number' ? String(value) : JSON.stringify(value);
}

export function buildPageMarkdown(page: PageRecord, result: CrawlResult): string {
  const start = result.settings.startUrl;
  const byId = new Map(result.pages.map((entry) => [entry.id, entry]));
  // Page folders sit side by side, so one step up reaches any of them.
  const relative = (target: PageRecord): string =>
    `../${target.folder.slice(target.folder.lastIndexOf('/') + 1)}/page.md`;
  const out: string[] = [];

  out.push(
    '---',
    `id: ${yaml(pageNumber(page.id))}`,
    `url: ${yaml(page.url)}`,
    `title: ${yaml(page.title)}`,
    `depth: ${page.depth}`,
    `found_on: ${yaml(page.foundOn === null ? null : pageNumber(page.foundOn))}`,
    `http_status: ${yaml(page.httpStatus)}`,
    `captured_at: ${yaml(page.capturedAt)}`,
    `size_px: ${yaml(`${page.width}x${page.height}`)}`,
    `language: ${yaml(page.language)}`,
    `description: ${yaml(page.description)}`,
    `canonical: ${yaml(page.canonical)}`,
    `full_image: ${yaml(page.fullImage)}`,
    `screens: ${page.screens.length}`,
    '---',
    '',
  );

  out.push(`# ${inline(titleOf(page))}`, '');
  out.push(`- Address: <${page.url}>`);
  if (page.requestedUrl !== page.url) out.push(`- Reached from: <${page.requestedUrl}>`);
  const parent = page.foundOn === null ? undefined : byId.get(page.foundOn);
  out.push(
    parent
      ? `- First found on: ${pageNumber(parent.id)} ${link(titleOf(parent), relative(parent))}`
      : '- This is the page the capture started from.',
  );
  if (page.description) out.push(`- Description: ${inline(page.description)}`);
  out.push(`- Overview of the whole capture: ${link('README.md', '../../README.md')}`, '');

  if (page.notes.length > 0) {
    out.push('## Notes', '', ...page.notes.map((note) => `- ${note}`), '');
  }

  if (page.fullImage !== null || page.screens.length > 0) {
    out.push('## Images', '');
    if (page.fullImage !== null) {
      out.push(
        `Whole page: ${link(page.fullImage, page.fullImage)} (${page.width}×${page.height} px)`,
        '',
      );
    }
    if (page.screens.length > 0) {
      out.push(
        ...table(
          ['Piece', 'Shows (px from the top)', 'Headings that start in it'],
          page.screens.map((screen, index) => [
            link(screen.file, screen.file),
            `${screen.top}–${screen.top + screen.height}`,
            page.headings
              .filter((heading) => sliceIndexAt(page.screens, heading.y) === index)
              .map((heading) => inline(heading.text))
              .join('; '),
          ]),
        ),
        '',
      );
    }
  }

  if (page.headings.length > 0) {
    out.push('## Outline', '');
    const top = Math.min(...page.headings.map((heading) => heading.level));
    for (const heading of page.headings) {
      const piece = page.screens[sliceIndexAt(page.screens, heading.y)];
      out.push(
        `${'  '.repeat(heading.level - top)}- H${heading.level} ${inline(heading.text)}${piece ? ` (${piece.file})` : ''}`,
      );
    }
    out.push('');
  }

  out.push('## Text', '');
  if (page.text) {
    // Keep the page's own headings below this file's section headings.
    out.push(
      page.text.replace(
        /^(#{1,6}) /gm,
        (_, hashes: string) => `${'#'.repeat(Math.min(6, hashes.length + 2))} `,
      ),
    );
  } else {
    out.push('_The page has no visible text._');
  }
  if (page.textTruncated) out.push('', '_The text was cut here because the page is very long._');
  out.push('');

  const listed = (records: string[], total: number): string[] => [
    ...records,
    ...(total > records.length
      ? [`- …and ${total - records.length} more, listed in \`site.json\`.`]
      : []),
    '',
  ];
  const label = (text: string, region: string): string => {
    const where = REGION_TEXT[region];
    return `${text ? `“${inline(text)}”` : '(no text)'}${where ? ` in the ${where}` : ''}`;
  };

  const captured = page.links.filter((entry) => entry.pageId !== null);
  const sameSite = page.links.filter((entry) => entry.pageId === null && !entry.external);
  const otherSites = page.links.filter((entry) => entry.pageId === null && entry.external);

  if (page.links.length > 0) out.push('## Links', '');
  if (captured.length > 0) {
    out.push('### To captured pages', '');
    out.push(
      ...listed(
        captured.slice(0, MAX_PAGE_LINK_ROWS).map((entry) => {
          const target = entry.pageId === null ? undefined : byId.get(entry.pageId);
          return target
            ? `- ${pageNumber(target.id)} ${link(titleOf(target), relative(target))} — ${label(entry.text, entry.region)}`
            : `- <${entry.url}>`;
        }),
        captured.length,
      ),
    );
  }
  if (sameSite.length > 0) {
    out.push('### To pages on this site that were not captured', '');
    out.push(
      ...listed(
        sameSite
          .slice(0, MAX_PAGE_LINK_ROWS)
          .map(
            (entry) =>
              `- ${inline(shortUrl(entry.url, start))} — ${label(entry.text, entry.region)}${entry.skipped ? ` — ${REASON_TEXT[entry.skipped]}` : ''}`,
          ),
        sameSite.length,
      ),
    );
  }
  if (otherSites.length > 0) {
    out.push('### To other sites', '');
    out.push(
      ...listed(
        otherSites
          .slice(0, MAX_PAGE_LINK_ROWS)
          .map((entry) => `- <${entry.url}> — ${label(entry.text, entry.region)}`),
        otherSites.length,
      ),
    );
  }

  return `${out.join('\n').trimEnd()}\n`;
}

export function buildSiteJson(result: CrawlResult, generator: string): string {
  const { settings } = result;
  const document = {
    format: FORMAT_NAME,
    formatVersion: FORMAT_VERSION,
    generator,
    startedAt: isoLocal(result.startedAt),
    finishedAt: isoLocal(result.finishedAt),
    endReason: result.endReason,
    settings: {
      startUrl: settings.startUrl,
      maxDepth: settings.maxDepth,
      maxPages: settings.maxPages,
      scope: settings.scope,
      underStartPath: settings.underStartPath,
      respectRobots: settings.respectRobots,
      width: settings.width,
      skipPatterns: settings.skipPatterns,
    },
    pages: result.pages.map((page) => ({
      id: page.id,
      folder: page.folder,
      textFile: `${page.folder}/page.md`,
      url: page.url,
      requestedUrl: page.requestedUrl,
      depth: page.depth,
      foundOn: page.foundOn,
      httpStatus: page.httpStatus,
      capturedAt: page.capturedAt,
      title: page.title,
      language: page.language,
      description: page.description,
      canonical: page.canonical,
      size: { width: page.width, height: page.height },
      imagesCutAt: page.cutAt,
      fullImage: page.fullImage === null ? null : `${page.folder}/${page.fullImage}`,
      screens: page.screens.map((screen) => ({
        file: `${page.folder}/${screen.file}`,
        top: screen.top,
        height: screen.height,
      })),
      headings: page.headings,
      imageCount: page.imageCount,
      formCount: page.formCount,
      textTruncated: page.textTruncated,
      notes: page.notes,
      links: page.links,
    })),
    notCaptured: result.skipped,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}
