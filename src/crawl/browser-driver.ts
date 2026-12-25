import { preloadLazyContent } from '../capture/injected.js';
import { planSlices, sliceHeightFor } from '../lib/slices.js';
import { normalizeUrl } from '../lib/url-rules.js';
import { CdpSession, DetachedError, type CdpParams } from './cdp.js';
import { extractPage } from './injected.js';
import { TimeoutError, delay } from './timer.js';
import type {
  AcceptFinalUrl,
  CapturedPage,
  CrawlSettings,
  ExtractLimits,
  OpenResult,
  PageDriver,
  ScreenImage,
} from './types.js';

const NAVIGATE_TIMEOUT_MS = 45_000;
const LOAD_TIMEOUT_MS = 30_000;
const IDLE_TIMEOUT_MS = 6_000;
const ALMOST_IDLE_GRACE_MS = 700;
const EVALUATE_TIMEOUT_MS = 30_000;
const LAZY_TIMEOUT_MS = 45_000;
const SHOT_TIMEOUT_MS = 30_000;
const NUDGE_AFTER_MS = 2_500;
const NUDGE_SOON_MS = 100;
// While captures need a nudge, one in this many is tried without, to notice
// when the window is being drawn again.
const RECHECK_EVERY = 8;

const VIEWPORT_HEIGHT = 800;

// One image cannot be larger than the GPU's biggest texture, so taller pages
// are taken in tiles and joined. A canvas stops at 32,767 px, which sets the
// tallest page that still fits in one image.
const SINGLE_SHOT_LIMIT = 16_384;
const TILE_HEIGHT = 8_000;
const MAX_PAGE_HEIGHT = 32_000;

const SCREEN_JPEG_QUALITY = 0.82;

const LAZY_STEP_DELAY_MS = 120;
const LAZY_MAX_STEPS = 40;

const EXTRACT_LIMITS: ExtractLimits = { maxTextChars: 60_000, maxLinks: 1_500, maxHeadings: 300 };

interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

interface Gate {
  frameId: string;
  allowPlainText: boolean;
  status: number | null;
  blocked: { mime: string; attachment: boolean } | null;
}

type LoadOutcome =
  | { kind: 'loaded'; status: number | null; notes: string[] }
  | { kind: 'blocked'; mime: string; attachment: boolean }
  | { kind: 'failed'; detail: string };

interface EvaluateResponse {
  result?: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
}

interface LayoutMetrics {
  cssContentSize?: { width: number; height: number };
  contentSize?: { width: number; height: number };
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function header(params: CdpParams, name: string): string {
  const headers = (params.responseHeaders ?? []) as { name: string; value: string }[];
  return headers.find((entry) => entry.name.toLowerCase() === name)?.value ?? '';
}

export interface DriverPlacement {
  windowId?: number;
  index?: number;
}

/**
 * Loads pages in a background tab of its own and reads them over the DevTools
 * protocol. That takes the debugger permission and nothing else: the extension
 * never gains access to the sites themselves.
 */
export class BrowserDriver implements PageDriver {
  private gate: Gate = { frameId: '', allowPlainText: false, status: null, blocked: null };
  private lifecycle: { loaderId: string; name: string }[] = [];
  private readonly lifecycleWaiters = new Set<() => void>();
  private broughtToFront = false;
  // True while captures only come back when asked for twice.
  private stalled = false;
  private shotsSinceCheck = 0;

  private constructor(
    private readonly session: CdpSession,
    private readonly settings: CrawlSettings,
  ) {}

  get tabId(): number {
    return this.session.tabId;
  }

  /** True when the capture tab had to be shown to get an image out of it. */
  get usedForeground(): boolean {
    return this.broughtToFront;
  }

  static async create(
    settings: CrawlSettings,
    placement: DriverPlacement,
    onEnded: (reason: string) => void,
  ): Promise<BrowserDriver> {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false, ...placement });
    if (tab.id === undefined) throw new Error('the browser did not open a tab for the capture');

    const session = new CdpSession(tab.id);
    try {
      await session.attach();
      const driver = new BrowserDriver(session, settings);
      session.onEnded = (reason): void => {
        driver.releaseWaiters();
        onEnded(reason);
      };
      await driver.prepare();
      return driver;
    } catch (cause) {
      await session.detach();
      await chrome.tabs.remove(tab.id).catch(() => undefined);
      throw cause;
    }
  }

  private async prepare(): Promise<void> {
    const { session } = this;

    session.on('Page.lifecycleEvent', (params) => {
      this.lifecycle.push({ loaderId: String(params.loaderId), name: String(params.name) });
      this.releaseWaiters();
    });
    session.on('Fetch.requestPaused', (params) => {
      this.screenResponse(params);
    });
    session.on('Fetch.authRequired', (params) => {
      // A sign-in prompt would sit in a hidden tab forever. Decline it; the
      // page then shows whatever the site sends with its 401.
      void session
        .send('Fetch.continueWithAuth', {
          requestId: params.requestId,
          authChallengeResponse: { response: 'CancelAuth' },
        })
        .catch(() => undefined);
    });
    session.on('Page.javascriptDialogOpening', (params) => {
      // Never confirm anything on the user's behalf; only dismiss what blocks.
      const type = String(params.type);
      void session
        .send('Page.handleJavaScriptDialog', {
          accept: type === 'alert' || type === 'beforeunload',
        })
        .catch(() => undefined);
    });

    session.on('Page.screencastFrame', (params) => {
      void session
        .send('Page.screencastFrameAck', { sessionId: params.sessionId })
        .catch(() => undefined);
    });

    await session.send('Page.enable');
    await session.send('Page.setLifecycleEventsEnabled', { enabled: true });
    // A background tab is not painted and its timers crawl. This makes the page
    // behave as if it were in front, so lazy loaders and animations run.
    await session
      .send('Emulation.setFocusEmulationEnabled', { enabled: true })
      .catch(() => undefined);
    // The browser only finishes drawing a tab that somebody is looking at, and
    // a screenshot waits for that. A screencast counts as somebody looking, so
    // a thumbnail-sized one runs for as long as the capture does.
    await session
      .send('Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 16, maxHeight: 16 })
      .catch(() => undefined);
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: this.settings.width,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await session.send('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => undefined);
    await session.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }],
      handleAuthRequests: true,
    });
  }

  async close(): Promise<void> {
    this.releaseWaiters();
    await this.session.detach();
    await chrome.tabs.remove(this.session.tabId).catch(() => undefined);
  }

  private releaseWaiters(): void {
    for (const waiter of Array.from(this.lifecycleWaiters)) waiter();
  }

  /**
   * Looks at the response of every document before the browser acts on it. A
   * link can turn out to be a download or a PDF; those are stopped here, so
   * nothing is saved to disk and no viewer opens.
   */
  private screenResponse(params: CdpParams): void {
    const requestId = params.requestId;
    const proceed = (): void => {
      void this.session.send('Fetch.continueRequest', { requestId }).catch(() => undefined);
    };

    const status = typeof params.responseStatusCode === 'number' ? params.responseStatusCode : null;
    const isMainDocument = params.frameId === this.gate.frameId;
    if (!isMainDocument || status === null || (status >= 300 && status < 400)) {
      proceed();
      return;
    }

    const mime = (header(params, 'content-type').split(';')[0] ?? '').trim().toLowerCase();
    const attachment = /^\s*attachment/i.test(header(params, 'content-disposition'));
    const isPage = mime === '' || mime === 'text/html' || mime === 'application/xhtml+xml';
    const isWantedText = this.gate.allowPlainText && mime === 'text/plain';

    if (attachment || !(isPage || isWantedText)) {
      this.gate.blocked = { mime, attachment };
      void this.session
        .send('Fetch.failRequest', { requestId, errorReason: 'Aborted' })
        .catch(() => undefined);
      return;
    }
    this.gate.status = status;
    proceed();
  }

  /**
   * Waits for the page to stop fetching things. "networkIdle" (nothing for
   * half a second) is the clearest sign, but current Chrome and Edge often
   * never send it, and many pages keep one request open for good. So
   * "networkAlmostIdle" (two requests at most) followed by a short pause
   * counts as well.
   */
  private async waitForQuiet(loaderId: string): Promise<void> {
    const idle = this.waitForLifecycle(loaderId, 'networkIdle', IDLE_TIMEOUT_MS);
    const almostIdle = this.waitForLifecycle(loaderId, 'networkAlmostIdle', IDLE_TIMEOUT_MS).then(
      async (reached) => {
        if (reached) await delay(ALMOST_IDLE_GRACE_MS);
      },
    );
    await Promise.race([idle, almostIdle]);
  }

  private async waitForLifecycle(
    loaderId: string,
    name: string,
    timeoutMs: number,
  ): Promise<boolean> {
    const reached = (): boolean =>
      this.lifecycle.some((event) => event.loaderId === loaderId && event.name === name);
    if (reached()) return true;

    let waiter: (() => void) | undefined;
    const seen = new Promise<boolean>((resolve) => {
      waiter = (): void => {
        if (reached() || this.session.ended) resolve(reached());
      };
      this.lifecycleWaiters.add(waiter);
    });
    try {
      return await Promise.race([seen, delay(timeoutMs).then(() => reached())]);
    } finally {
      if (waiter) this.lifecycleWaiters.delete(waiter);
    }
  }

  private async load(url: string, allowPlainText: boolean): Promise<LoadOutcome> {
    const { session } = this;
    const tree = await session.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
    this.gate = { frameId: tree.frameTree.frame.id, allowPlainText, status: null, blocked: null };
    this.lifecycle = [];

    let navigation: { loaderId?: string; errorText?: string };
    try {
      navigation = await session.send('Page.navigate', { url }, NAVIGATE_TIMEOUT_MS);
    } catch (cause) {
      if (!(cause instanceof TimeoutError)) throw cause;
      await session.send('Page.stopLoading').catch(() => undefined);
      return { kind: 'failed', detail: 'the site did not answer in time' };
    }

    if (this.gate.blocked) return { kind: 'blocked', ...this.gate.blocked };
    if (navigation.errorText) return { kind: 'failed', detail: navigation.errorText };

    const notes: string[] = [];
    if (navigation.loaderId) {
      if (await this.waitForLifecycle(navigation.loaderId, 'load', LOAD_TIMEOUT_MS)) {
        await this.waitForQuiet(navigation.loaderId);
      } else {
        await session.send('Page.stopLoading').catch(() => undefined);
        notes.push('The page was still loading after 30 seconds and was captured as it stood.');
      }
    }
    return { kind: 'loaded', status: this.gate.status, notes };
  }

  private async evaluateExpression<R>(expression: string, timeoutMs: number): Promise<R> {
    const response = await this.session.send<EvaluateResponse>(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      timeoutMs,
    );
    if (response.exceptionDetails) {
      const { exception, text } = response.exceptionDetails;
      throw new Error(`the page raised an error: ${exception?.description ?? text ?? 'unknown'}`);
    }
    return response.result?.value as R;
  }

  /** Runs a self-contained function inside the page. See crawl/injected.ts. */
  private evaluate<A extends unknown[], R>(
    func: (...args: A) => R | Promise<R>,
    args: A,
    timeoutMs: number = EVALUATE_TIMEOUT_MS,
  ): Promise<R> {
    const literals = args.map((value) => JSON.stringify(value)).join(', ');
    return this.evaluateExpression<R>(`(${func.toString()})(${literals})`, timeoutMs);
  }

  /**
   * Asks for a screenshot. Should the browser sit on the request, which it
   * does for a tab it is not drawing, the same request is sent again: the
   * browser answers every pending capture with the newest one's image, so the
   * repeat has to ask for exactly the same picture.
   */
  /**
   * Takes one image. A window that is not being drawn (minimized, or on some
   * systems fully covered) does not answer a capture request until a second
   * one arrives, so a request that stays open is sent again. The second one
   * has to be exactly the same: the browser answers everything that is
   * waiting with the newest request's image.
   *
   * Once that has been needed, the second request follows the first at once
   * for the rest of the run, with an occasional check whether the window is
   * back.
   */
  private async captureWithNudge(params: CdpParams, pixels: number): Promise<string> {
    const { session } = this;
    let checking = false;
    if (this.stalled) {
      this.shotsSinceCheck += 1;
      checking = this.shotsSinceCheck >= RECHECK_EVERY;
      if (checking) this.shotsSinceCheck = 0;
    }
    // A large image takes the browser longer, so it is given longer.
    const patience = Math.min(NUDGE_AFTER_MS, 600 + pixels / 20_000);
    const wait = this.stalled && !checking ? NUDGE_SOON_MS : patience;

    let settled = false;
    let nudged = false;
    const shot = session
      .send<{ data?: string }>('Page.captureScreenshot', params, SHOT_TIMEOUT_MS)
      .finally(() => {
        settled = true;
      });

    const nudge = async (): Promise<void> => {
      await delay(wait);
      while (!settled && !session.ended) {
        nudged = true;
        await session
          .send('Page.captureScreenshot', params, NUDGE_AFTER_MS * 2)
          .catch(() => undefined);
        if (!settled) await delay(NUDGE_AFTER_MS);
      }
    };
    void nudge();

    const { data } = await shot;
    if (!this.stalled || checking) this.stalled = nudged;
    if (!data) throw new Error('the browser returned an empty image');
    return data;
  }

  private async shoot(clip: Clip): Promise<Blob> {
    const params = { format: 'png', captureBeyondViewport: true, clip };
    const pixels = clip.width * clip.height;
    let data: string;
    try {
      data = await this.captureWithNudge(params, pixels);
    } catch (cause) {
      if (!(cause instanceof TimeoutError) || this.broughtToFront) throw cause;
      // Last resort: a tab that is in front is always painted. Stay there for
      // the rest of the run rather than flicker back and forth.
      this.broughtToFront = true;
      await chrome.tabs.update(this.session.tabId, { active: true });
      await delay(500);
      data = await this.captureWithNudge(params, pixels);
    }
    return (await fetch(`data:image/png;base64,${data}`)).blob();
  }

  private async takeImages(
    width: number,
    height: number,
  ): Promise<{ full: Blob | null; screens: ScreenImage[]; width: number; height: number }> {
    const { saveFullImage, saveScreens } = this.settings;
    let full: Blob | null = null;
    let source: ImageBitmap | OffscreenCanvas;

    if (height <= SINGLE_SHOT_LIMIT) {
      const png = await this.shoot({ x: 0, y: 0, width, height, scale: 1 });
      full = saveFullImage ? png : null;
      source = await createImageBitmap(png);
    } else {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('could not open a drawing surface');
      for (let y = 0; y < height; y += TILE_HEIGHT) {
        const tileHeight = Math.min(TILE_HEIGHT, height - y);
        const tile = await createImageBitmap(
          await this.shoot({ x: 0, y, width, height: tileHeight, scale: 1 }),
        );
        context.drawImage(tile, 0, y);
        tile.close();
      }
      full = saveFullImage ? await canvas.convertToBlob({ type: 'image/png' }) : null;
      source = canvas;
    }

    const screens: ScreenImage[] = [];
    if (saveScreens) {
      for (const slice of planSlices(source.height, sliceHeightFor(source.width))) {
        const piece = new OffscreenCanvas(source.width, slice.height);
        const context = piece.getContext('2d');
        if (!context) throw new Error('could not open a drawing surface');
        context.drawImage(
          source,
          0,
          slice.top,
          source.width,
          slice.height,
          0,
          0,
          source.width,
          slice.height,
        );
        screens.push({
          blob: await piece.convertToBlob({ type: 'image/jpeg', quality: SCREEN_JPEG_QUALITY }),
          top: slice.top,
          height: slice.height,
        });
      }
    }

    const size = { width: source.width, height: source.height };
    if (source instanceof ImageBitmap) source.close();
    return { full, screens, ...size };
  }

  async open(url: string, accept: AcceptFinalUrl): Promise<OpenResult> {
    const startedAt = Date.now();
    try {
      const outcome = await this.load(url, false);
      if (outcome.kind === 'blocked') {
        return {
          kind: 'skipped',
          reason: outcome.attachment ? 'download-link' : 'not-a-page',
          detail: outcome.mime,
          finalUrl: url,
        };
      }
      if (outcome.kind === 'failed') return { kind: 'failed', detail: outcome.detail };

      await delay(this.settings.settleMs);

      const where = await this.evaluateExpression<{ href: string; type: string }>(
        '({ href: location.href, type: document.contentType })',
        EVALUATE_TIMEOUT_MS,
      );
      const finalUrl = normalizeUrl(where.href) ?? url;
      if (!/html/i.test(where.type)) {
        return { kind: 'skipped', reason: 'not-a-page', detail: where.type, finalUrl };
      }
      const unwanted = accept(finalUrl);
      if (unwanted) return { kind: 'skipped', ...unwanted, finalUrl };

      const notes = [...outcome.notes];
      try {
        await this.evaluate(
          preloadLazyContent,
          [LAZY_STEP_DELAY_MS, LAZY_MAX_STEPS],
          LAZY_TIMEOUT_MS,
        );
        await delay(150);
      } catch (cause) {
        if (cause instanceof DetachedError) throw cause;
        notes.push(
          'The page could not be scrolled first, so lazily loaded content may be missing.',
        );
      }

      const extract = await this.evaluate(extractPage, [EXTRACT_LIMITS]);

      const metrics = await this.session.send<LayoutMetrics>('Page.getLayoutMetrics');
      const content = metrics.cssContentSize ?? metrics.contentSize ?? { width: 0, height: 0 };
      let width = Math.min(SINGLE_SHOT_LIMIT, Math.max(1, Math.ceil(content.width)));
      let height = Math.max(1, Math.ceil(content.height));
      let cutAt: number | null = null;
      if (height > MAX_PAGE_HEIGHT) {
        notes.push(
          `The page is ${height} px tall; the images stop at ${MAX_PAGE_HEIGHT} px. The text is complete.`,
        );
        cutAt = MAX_PAGE_HEIGHT;
        height = MAX_PAGE_HEIGHT;
      }

      let full: Blob | null = null;
      let screens: ScreenImage[] = [];
      if (this.settings.saveFullImage || this.settings.saveScreens) {
        try {
          const images = await this.takeImages(width, height);
          ({ full, screens, width, height } = images);
        } catch (cause) {
          if (cause instanceof DetachedError) throw cause;
          notes.push(`No image could be taken of this page (${describe(cause)}).`);
        }
      }

      const page: CapturedPage = {
        requestedUrl: url,
        finalUrl,
        httpStatus: outcome.status,
        extract,
        width,
        height,
        cutAt,
        full,
        screens,
        notes,
        elapsedMs: Date.now() - startedAt,
      };
      return { kind: 'captured', page };
    } catch (cause) {
      if (cause instanceof DetachedError) throw cause;
      return { kind: 'failed', detail: describe(cause) };
    }
  }

  async robots(origin: string): Promise<string | null> {
    try {
      const outcome = await this.load(`${origin}/robots.txt`, true);
      if (outcome.kind !== 'loaded') return null;
      if (outcome.status !== null && outcome.status >= 400) return null;
      const type = await this.evaluateExpression<string>(
        'document.contentType',
        EVALUATE_TIMEOUT_MS,
      );
      if (type !== 'text/plain') return null;
      return await this.evaluateExpression<string>(
        '(document.body ? document.body.innerText : "").slice(0, 500000)',
        EVALUATE_TIMEOUT_MS,
      );
    } catch (cause) {
      if (cause instanceof DetachedError) throw cause;
      return null;
    }
  }
}
