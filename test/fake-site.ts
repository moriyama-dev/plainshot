// A stand-in for the browser, so the crawl rules can be tested without one.
// A "site" is a map from address to what the page there holds.

import { Crawler } from '../src/crawl/crawler.ts';
import type {
  CapturedPage,
  CrawlProgress,
  CrawlResult,
  CrawlSettings,
  ExtractedHeading,
  ExtractedLink,
  PageDriver,
} from '../src/crawl/types.ts';
import { planSlices, sliceHeightFor } from '../src/lib/slices.ts';
import { DEFAULT_SKIP_PATTERNS } from '../src/lib/url-rules.ts';

export interface FakePage {
  title?: string;
  links?: (string | Partial<ExtractedLink>)[];
  /** The address the browser ends up at when this one is opened. */
  redirectTo?: string;
  robotsMeta?: string;
  /** Thrown instead of loading the page. */
  throws?: Error;
  height?: number;
  headings?: ExtractedHeading[];
  text?: string;
  description?: string;
  linksTruncated?: boolean;
}

export type FakeSite = Record<string, FakePage>;

export const SETTINGS: CrawlSettings = {
  startUrl: 'https://example.com/',
  maxDepth: 1,
  maxPages: 30,
  scope: 'host',
  underStartPath: false,
  respectRobots: true,
  width: 1280,
  settleMs: 0,
  saveFullImage: true,
  saveScreens: true,
  skipPatterns: DEFAULT_SKIP_PATTERNS,
};

function capturedPage(requestedUrl: string, finalUrl: string, page: FakePage): CapturedPage {
  const height = page.height ?? 800;
  const links: ExtractedLink[] = (page.links ?? []).map((link) => ({
    href: '',
    text: 'link',
    region: 'main',
    count: 1,
    nofollow: false,
    download: false,
    ...(typeof link === 'string' ? { href: link } : link),
  }));
  return {
    requestedUrl,
    finalUrl,
    httpStatus: 200,
    extract: {
      url: finalUrl,
      contentType: 'text/html',
      title: page.title ?? `Page at ${new URL(finalUrl).pathname}`,
      language: 'en',
      description: page.description ?? '',
      canonical: '',
      robotsMeta: page.robotsMeta ?? '',
      headings: page.headings ?? [],
      links,
      text: page.text ?? '',
      textTruncated: false,
      linksTruncated: page.linksTruncated ?? false,
      imageCount: 0,
      formCount: 0,
    },
    width: 1280,
    height,
    cutAt: null,
    full: new Blob([new Uint8Array(100)], { type: 'image/png' }),
    screens: planSlices(height, sliceHeightFor(1280)).map((slice) => ({
      blob: new Blob([new Uint8Array(10)], { type: 'image/jpeg' }),
      top: slice.top,
      height: slice.height,
    })),
    notes: [],
    elapsedMs: 1,
  };
}

export interface FakeBrowser {
  driver: PageDriver;
  /** Every address that was actually opened, in order. */
  opened: string[];
  /** Every origin whose robots.txt was asked for, in order. */
  robotsAsked: string[];
}

export function fakeBrowser(site: FakeSite, robotsTxt: Record<string, string> = {}): FakeBrowser {
  const opened: string[] = [];
  const robotsAsked: string[] = [];
  const driver: PageDriver = {
    async open(url, accept) {
      opened.push(url);
      const page = site[url];
      if (!page) return { kind: 'failed', detail: 'the page did not load' };
      if (page.throws) throw page.throws;
      const finalUrl = page.redirectTo ?? url;
      const refused = accept(finalUrl);
      if (refused) {
        return { kind: 'skipped', reason: refused.reason, detail: refused.detail, finalUrl };
      }
      return { kind: 'captured', page: capturedPage(url, finalUrl, site[finalUrl] ?? page) };
    },
    async robots(origin) {
      robotsAsked.push(origin);
      return robotsTxt[origin] ?? null;
    },
  };
  return { driver, opened, robotsAsked };
}

export interface CrawlRun extends FakeBrowser {
  result: CrawlResult;
  progress: CrawlProgress[];
  /** Why each address was left out, by address. */
  reasons: Record<string, string>;
}

export async function crawl(
  site: FakeSite,
  overrides: Partial<CrawlSettings> = {},
  robotsTxt: Record<string, string> = {},
): Promise<CrawlRun> {
  const browser = fakeBrowser(site, robotsTxt);
  const progress: CrawlProgress[] = [];
  const crawler = new Crawler({ ...SETTINGS, ...overrides }, browser.driver, {
    onProgress: (update) => progress.push(update),
    savePage: async (_record, page) =>
      (page.full?.size ?? 0) + page.screens.reduce((sum, screen) => sum + screen.blob.size, 0),
  });
  const result = await crawler.run();
  const reasons = Object.fromEntries(result.skipped.map((skip) => [skip.url, skip.reason]));
  return { ...browser, result, progress, reasons };
}
