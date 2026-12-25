import { NO_RULES, isAllowedByRobots, parseRobots, type RobotsRules } from '../lib/robots.js';
import { isSameSite, judgeLink, normalizeUrl, pageSlug } from '../lib/url-rules.js';
import type {
  CapturedPage,
  CrawlProgress,
  CrawlResult,
  CrawlSettings,
  EndReason,
  ExtractedLink,
  OpenResult,
  PageDriver,
  PageLink,
  PageRecord,
  SkipReason,
  SkipRecord,
} from './types.js';

// Stop well short of what a ZIP file (4 GB) and the browser's memory can take.
const MAX_ARCHIVE_BYTES = 1_500_000_000;

// Enough to explain what was left out without the report growing without bound.
const MAX_SKIP_RECORDS = 5_000;

interface QueueItem {
  url: string;
  depth: number;
  foundOn: number | null;
}

export interface CrawlHooks {
  onProgress(progress: CrawlProgress): void;
  /** Stores the page's images and returns how many bytes that took. */
  savePage(record: PageRecord, page: CapturedPage): Promise<number>;
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function isDetached(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'DetachedError';
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

/** Local time with its UTC offset, for example 2026-12-25T19:40:12-05:00. */
export function isoLocal(when: Date): string {
  const offset = -when.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const absolute = Math.abs(offset);
  return (
    `${when.getFullYear()}-${pad(when.getMonth() + 1, 2)}-${pad(when.getDate(), 2)}` +
    `T${pad(when.getHours(), 2)}:${pad(when.getMinutes(), 2)}:${pad(when.getSeconds(), 2)}` +
    `${sign}${pad(Math.floor(absolute / 60), 2)}:${pad(absolute % 60, 2)}`
  );
}

/**
 * Walks a site breadth first from the start page: every page at one depth is
 * captured before any page one click further away, so a page limit cuts off
 * the deepest pages rather than a random branch.
 */
export class Crawler {
  private readonly settings: CrawlSettings;
  private readonly driver: PageDriver;
  private readonly hooks: CrawlHooks;
  private stopRequested = false;

  constructor(settings: CrawlSettings, driver: PageDriver, hooks: CrawlHooks) {
    this.settings = settings;
    this.driver = driver;
    this.hooks = hooks;
  }

  /** Finishes the page in progress, then ends the capture. */
  stop(): void {
    this.stopRequested = true;
  }

  async run(): Promise<CrawlResult> {
    const { settings, driver, hooks } = this;
    const startedAt = new Date();

    const start = normalizeUrl(settings.startUrl);
    if (!start) throw new Error(`not a web address: ${settings.startUrl}`);

    // Links are judged against where the start page really is, which can
    // differ from what was typed (http to https, a bare domain to www).
    let scopeStart = start;

    const queue: QueueItem[] = [{ url: start, depth: 0, foundOn: null }];
    const seen = new Set<string>([start]);
    const pageByUrl = new Map<string, number>();
    const pages: PageRecord[] = [];
    const rawLinks = new Map<number, ExtractedLink[]>();
    const skipped = new Map<string, SkipRecord>();
    const robotsByOrigin = new Map<string, RobotsRules>();
    let failed = 0;
    let bytes = 0;
    let endReason: EndReason = 'complete';

    const skip = (
      url: string,
      reason: SkipReason,
      detail: string,
      foundOn: number | null,
    ): SkipRecord => {
      const record: SkipRecord = { url, reason, detail, foundOn };
      if (!skipped.has(url) && skipped.size < MAX_SKIP_RECORDS) skipped.set(url, record);
      return record;
    };

    const report = (
      currentUrl: string,
      lastPage: PageRecord | null,
      lastFailure: SkipRecord | null,
    ): void => {
      hooks.onProgress({
        captured: pages.length,
        queued: queue.length,
        skipped: skipped.size,
        failed,
        currentUrl,
        bytes,
        lastPage,
        lastFailure,
      });
    };

    const robotsFor = async (origin: string): Promise<RobotsRules> => {
      const known = robotsByOrigin.get(origin);
      if (known) return known;
      const text = await driver.robots(origin);
      const rules = text === null ? NO_RULES : parseRobots(text);
      robotsByOrigin.set(origin, rules);
      return rules;
    };

    while (queue.length > 0) {
      if (this.stopRequested) {
        endReason = 'stopped';
        break;
      }
      if (pages.length >= settings.maxPages) {
        endReason = 'page-limit';
        break;
      }
      if (bytes >= MAX_ARCHIVE_BYTES) {
        endReason = 'size-limit';
        break;
      }

      const item = queue.shift();
      if (!item) break;
      // An address waiting here can already be captured: another address that
      // was opened earlier redirected to it.
      if (pageByUrl.has(item.url)) continue;
      const isStart = item.foundOn === null;
      report(item.url, null, null);

      let result: OpenResult;
      try {
        // The start page is what the user asked for, so it is always captured.
        if (!isStart && settings.respectRobots) {
          const target = new URL(item.url);
          const rules = await robotsFor(target.origin);
          if (!isAllowedByRobots(rules, target.pathname + target.search)) {
            skip(item.url, 'robots', '', item.foundOn);
            continue;
          }
        }

        result = await driver.open(item.url, (finalUrl) => {
          if (finalUrl === item.url) return null;
          const same = pageByUrl.get(finalUrl);
          if (same !== undefined) return { reason: 'same-as', detail: String(same) };
          if (isStart) return null;
          const verdict = judgeLink(finalUrl, scopeStart, settings);
          return verdict.follow ? null : { reason: 'redirected-away', detail: finalUrl };
        });
      } catch (cause) {
        if (isDetached(cause)) {
          queue.unshift(item);
          endReason = 'tab-closed';
          break;
        }
        result = { kind: 'failed', detail: describe(cause) };
      }

      if (result.kind === 'failed') {
        failed += 1;
        report(item.url, null, skip(item.url, 'failed', result.detail, item.foundOn));
        continue;
      }
      if (result.kind === 'skipped') {
        if (result.reason === 'same-as') pageByUrl.set(item.url, Number(result.detail));
        skip(item.url, result.reason, result.detail, item.foundOn);
        continue;
      }

      const page = result.page;
      const id = pages.length + 1;
      if (isStart) scopeStart = page.finalUrl;

      const record: PageRecord = {
        id,
        folder: `pages/${pad(id, 3)}-${pageSlug(page.finalUrl)}`,
        url: page.finalUrl,
        requestedUrl: page.requestedUrl,
        depth: item.depth,
        foundOn: item.foundOn,
        httpStatus: page.httpStatus,
        capturedAt: isoLocal(new Date()),
        title: page.extract.title,
        language: page.extract.language,
        description: page.extract.description,
        canonical: page.extract.canonical,
        headings: page.extract.headings,
        text: page.extract.text,
        textTruncated: page.extract.textTruncated,
        imageCount: page.extract.imageCount,
        formCount: page.extract.formCount,
        width: page.width,
        height: page.height,
        cutAt: page.cutAt,
        fullImage: page.full ? 'full.png' : null,
        screens: page.screens.map((screen, index) => ({
          file: `screens/${pad(index + 1, 2)}.jpg`,
          top: screen.top,
          height: screen.height,
        })),
        links: [],
        notes: [...page.notes],
      };
      if (page.extract.linksTruncated) {
        record.notes.push('The page has more links than are listed here.');
      }

      pageByUrl.set(item.url, id);
      pageByUrl.set(page.finalUrl, id);
      seen.add(page.finalUrl);
      rawLinks.set(id, page.extract.links);
      bytes += await hooks.savePage(record, page);
      pages.push(record);

      const mayFollow = !(settings.respectRobots && /\bnofollow\b/.test(page.extract.robotsMeta));
      if (!mayFollow) {
        record.notes.push('The page asks robots not to follow its links, so they were left alone.');
      }

      for (const link of page.extract.links) {
        const target = normalizeUrl(link.href);
        if (!target || seen.has(target) || skipped.has(target)) continue;
        if (link.download) {
          skip(target, 'download-link', '', id);
          continue;
        }
        const verdict = judgeLink(target, scopeStart, settings);
        if (!verdict.follow) {
          skip(target, verdict.reason, verdict.detail, id);
          continue;
        }
        if (!mayFollow) {
          skip(target, 'robots', 'nofollow', id);
          continue;
        }
        if (item.depth + 1 > settings.maxDepth) {
          skip(target, 'depth', '', id);
          continue;
        }
        seen.add(target);
        queue.push({ url: target, depth: item.depth + 1, foundOn: id });
      }

      report(item.url, record, null);
    }

    // Whatever is still waiting was found but never opened.
    const leftover: SkipReason =
      endReason === 'page-limit'
        ? 'page-limit'
        : endReason === 'size-limit'
          ? 'size-limit'
          : 'stopped';
    for (const item of queue) skip(item.url, leftover, '', item.foundOn);
    queue.length = 0;

    const origin = new URL(scopeStart);
    const siteScope = settings.scope === 'any' ? 'host' : settings.scope;
    for (const record of pages) {
      const links: PageLink[] = [];
      for (const link of rawLinks.get(record.id) ?? []) {
        const url = normalizeUrl(link.href);
        if (!url) continue;
        const pageId = pageByUrl.get(url) ?? null;
        if (pageId === record.id) continue;
        links.push({
          url,
          text: link.text,
          region: link.region,
          pageId,
          skipped: pageId === null ? (skipped.get(url)?.reason ?? null) : null,
          external: !isSameSite(new URL(url), origin, siteScope),
        });
      }
      record.links = links;
    }

    report('', null, null);
    return {
      settings: { ...settings, startUrl: start },
      startedAt,
      finishedAt: new Date(),
      endReason,
      pages,
      skipped: Array.from(skipped.values()),
    };
  }
}
