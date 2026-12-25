// Decides which links a site capture follows. Everything here is pure so the
// rules can be tested without a browser.

export type Scope = 'host' | 'subdomains' | 'any';

export interface ScopeSettings {
  scope: Scope;
  /** Only follow links under the folder the capture started in. */
  underStartPath: boolean;
  /** Case-insensitive substrings; a link containing one is never opened. */
  skipPatterns: string[];
}

/**
 * A capture opens links the way a click would, with the user's own session.
 * Links that sign out or delete something must therefore never be followed.
 */
export const DEFAULT_SKIP_PATTERNS = [
  'logout',
  'log-out',
  'log_out',
  'signout',
  'sign-out',
  'sign_out',
  'delete',
  'remove',
  'destroy',
  'trash',
  'unsubscribe',
  'add-to-cart',
  'action=',
  'nonce=',
  'token=',
];

// Query parameters that only track where a visitor came from. Dropping them
// keeps the same page from being captured once per campaign link.
const TRACKING_PARAM =
  /^(utm_[a-z0-9_]+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi)$/i;

// Links that end like this point at a file, not a page.
const FILE_EXTENSION =
  /\.(pdf|zip|gz|tgz|bz2|xz|rar|7z|exe|dmg|pkg|msi|deb|rpm|apk|iso|bin|mp3|mp4|m4a|m4v|mov|avi|wmv|webm|ogg|ogv|wav|flac|jpe?g|png|gif|webp|svg|avif|bmp|ico|tiff?|css|js|mjs|json|xml|rss|atom|csv|tsv|xlsx?|docx?|pptx?|odt|ods|odp|epub|txt|woff2?|ttf|otf|eot|ics|vcf)$/i;

/**
 * Absolute http(s) URL without its fragment, credentials or tracking
 * parameters, or null when the link does not lead to a web page.
 */
export function normalizeUrl(raw: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  url.hash = '';
  url.username = '';
  url.password = '';

  const params = [...url.searchParams];
  const kept = params.filter(([name]) => !TRACKING_PARAM.test(name));
  if (kept.length !== params.length) {
    url.search = new URLSearchParams(kept).toString();
  }
  return url.href;
}

/** Host name without a leading "www.", so both spellings count as one site. */
export function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

/** The folder a URL sits in: "/docs/intro.html" and "/docs" both give "/docs/". */
export function folderOf(pathname: string): string {
  if (pathname.endsWith('/')) return pathname;
  const slash = pathname.lastIndexOf('/');
  const last = pathname.slice(slash + 1);
  return last.includes('.') ? pathname.slice(0, slash + 1) : `${pathname}/`;
}

export type LinkVerdict =
  | { follow: true }
  | {
      follow: false;
      reason: 'out-of-scope' | 'outside-start-folder' | 'pattern' | 'file';
      detail: string;
    };

export function isSameSite(url: URL, start: URL, scope: Scope): boolean {
  if (scope === 'any') return true;
  const host = bareHost(url.hostname);
  const base = bareHost(start.hostname);
  if (scope === 'subdomains') return host === base || host.endsWith(`.${base}`);
  return host === base && url.port === start.port;
}

export function matchedPattern(url: string, patterns: string[]): string | null {
  const haystack = url.toLowerCase();
  for (const pattern of patterns) {
    const needle = pattern.trim().toLowerCase();
    if (needle && haystack.includes(needle)) return pattern.trim();
  }
  return null;
}

/** Whether a link found on a captured page should be opened. */
export function judgeLink(target: string, start: string, settings: ScopeSettings): LinkVerdict {
  const url = new URL(target);
  const origin = new URL(start);

  if (!isSameSite(url, origin, settings.scope)) {
    return { follow: false, reason: 'out-of-scope', detail: url.host };
  }
  if (settings.underStartPath && bareHost(url.hostname) === bareHost(origin.hostname)) {
    const folder = folderOf(origin.pathname);
    if (url.pathname !== folder.slice(0, -1) && !url.pathname.startsWith(folder)) {
      return { follow: false, reason: 'outside-start-folder', detail: folder };
    }
  }
  if (FILE_EXTENSION.test(url.pathname)) {
    return { follow: false, reason: 'file', detail: url.pathname.split('.').pop() ?? '' };
  }
  const pattern = matchedPattern(target, settings.skipPatterns);
  if (pattern !== null) {
    return { follow: false, reason: 'pattern', detail: pattern };
  }
  return { follow: true };
}

function decodeQuietly(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A short, file-system-safe name for a page's folder in the archive. */
export function pageSlug(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'page';
  }
  const clean = (text: string): string =>
    decodeQuietly(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const { pathname } = parsed;
  const path = clean(pathname.replace(/\.(html?|php|aspx?|jsp)$/i, ''));
  const base = path || (pathname === '/' || pathname === '' ? 'home' : 'page');
  // Two addresses that differ only in the query (?lang=en, ?page=2) are
  // easier to tell apart when the folder name carries the query too.
  const query = clean(parsed.search);
  const slug = query ? `${base}-${query}` : base;
  return slug.slice(0, 48).replace(/-+$/, '');
}
