import type { Scope } from '../lib/url-rules.js';

/** What the user chose on the site capture page. */
export interface CrawlSettings {
  startUrl: string;
  /** 0 captures only the start page; 1 adds the pages it links to, and so on. */
  maxDepth: number;
  maxPages: number;
  scope: Scope;
  underStartPath: boolean;
  respectRobots: boolean;
  /** Width of the page while it is captured, in CSS pixels. */
  width: number;
  /** Extra time to let a page settle after it has loaded. */
  settleMs: number;
  saveFullImage: boolean;
  saveScreens: boolean;
  skipPatterns: string[];
}

export interface ExtractLimits {
  maxTextChars: number;
  maxLinks: number;
  maxHeadings: number;
}

export interface ExtractedLink {
  href: string;
  text: string;
  /** Landmark the link sits in: "nav", "header", "main", "aside", "footer" or "". */
  region: string;
  /** How many times the same address is linked on the page. */
  count: number;
  nofollow: boolean;
  download: boolean;
}

export interface ExtractedHeading {
  level: number;
  text: string;
  /** Distance from the top of the page, in CSS pixels. */
  y: number;
}

/** What is read out of a loaded page. Must stay JSON-serialisable. */
export interface ExtractedPage {
  url: string;
  contentType: string;
  title: string;
  language: string;
  description: string;
  canonical: string;
  robotsMeta: string;
  headings: ExtractedHeading[];
  links: ExtractedLink[];
  text: string;
  textTruncated: boolean;
  linksTruncated: boolean;
  imageCount: number;
  formCount: number;
}

export interface ScreenImage {
  blob: Blob;
  top: number;
  height: number;
}

/** A page that was loaded and read, with its images still in memory. */
export interface CapturedPage {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number | null;
  extract: ExtractedPage;
  width: number;
  height: number;
  /** Set when the page was taller than what one image can hold. */
  cutAt: number | null;
  full: Blob | null;
  screens: ScreenImage[];
  notes: string[];
  elapsedMs: number;
}

export type SkipReason =
  | 'out-of-scope'
  | 'outside-start-folder'
  | 'pattern'
  | 'file'
  | 'download-link'
  | 'depth'
  | 'page-limit'
  | 'size-limit'
  | 'robots'
  | 'not-a-page'
  | 'redirected-away'
  | 'same-as'
  | 'stopped'
  | 'failed';

export type OpenResult =
  | { kind: 'captured'; page: CapturedPage }
  | { kind: 'skipped'; reason: SkipReason; detail: string; finalUrl: string }
  | { kind: 'failed'; detail: string };

/** Why the final address of a page is not wanted, or null when it is. */
export type AcceptFinalUrl = (finalUrl: string) => { reason: SkipReason; detail: string } | null;

/** The part of the browser the crawler needs. Faked in the unit tests. */
export interface PageDriver {
  open(url: string, accept: AcceptFinalUrl): Promise<OpenResult>;
  /** Text of the site's robots.txt, or null when it has none. */
  robots(origin: string): Promise<string | null>;
}

export interface PageLink {
  url: string;
  text: string;
  region: string;
  /** Id of the captured page this leads to, when there is one. */
  pageId: number | null;
  /** Why it was not captured, when it was not. */
  skipped: SkipReason | null;
  external: boolean;
}

/** A captured page as it is recorded in the archive. */
export interface PageRecord {
  id: number;
  folder: string;
  url: string;
  requestedUrl: string;
  depth: number;
  foundOn: number | null;
  httpStatus: number | null;
  capturedAt: string;
  title: string;
  language: string;
  description: string;
  canonical: string;
  headings: ExtractedHeading[];
  text: string;
  textTruncated: boolean;
  imageCount: number;
  formCount: number;
  width: number;
  height: number;
  cutAt: number | null;
  fullImage: string | null;
  screens: { file: string; top: number; height: number }[];
  links: PageLink[];
  notes: string[];
}

export interface SkipRecord {
  url: string;
  reason: SkipReason;
  detail: string;
  foundOn: number | null;
}

export type EndReason = 'complete' | 'page-limit' | 'size-limit' | 'stopped' | 'tab-closed';

export interface CrawlResult {
  settings: CrawlSettings;
  startedAt: Date;
  finishedAt: Date;
  endReason: EndReason;
  pages: PageRecord[];
  skipped: SkipRecord[];
}

/** Sent to the page while a capture runs. */
export interface CrawlProgress {
  captured: number;
  queued: number;
  skipped: number;
  failed: number;
  currentUrl: string;
  bytes: number;
  lastPage: PageRecord | null;
  lastFailure: SkipRecord | null;
}
