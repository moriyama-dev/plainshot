import { readEnvironment } from '../lib/environment.js';
import { REPOSITORY_URL, buildReportUrl, buildRequestUrl } from '../lib/feedback.js';
import { DEFAULT_SKIP_PATTERNS, normalizeUrl, type Scope } from '../lib/url-rules.js';
import { ZipWriter } from '../lib/zip.js';
import { archiveRootName, buildPageMarkdown, buildReadme, buildSiteJson } from './archive.js';
import { BrowserDriver } from './browser-driver.js';
import { Crawler } from './crawler.js';
import type { CrawlProgress, CrawlResult, CrawlSettings, EndReason } from './types.js';

// The page behind "Capture this site…". It owns the whole run: it opens the
// capture tab, walks the site, builds the ZIP in memory and hands it to the
// browser's downloads. Closing this page ends the run.

type Preferences = Omit<CrawlSettings, 'startUrl'>;

const PREFERENCES_KEY = 'plainshot.site-capture.preferences';
const CLEANUP_PORT = 'site-capture';

const DEFAULTS: Preferences = {
  maxDepth: 1,
  maxPages: 30,
  scope: 'host',
  underStartPath: false,
  respectRobots: true,
  width: 1280,
  settleMs: 500,
  saveFullImage: true,
  saveScreens: true,
  skipPatterns: DEFAULT_SKIP_PATTERNS,
};

const WIDTHS = [1280, 1440, 1920, 768, 390];
const SETTLE_TIMES = [0, 500, 1000, 2000, 5000];
const SCOPES: Scope[] = ['host', 'subdomains', 'any'];

const END_MESSAGE: Record<EndReason, string> = {
  complete: 'crawlEndComplete',
  'page-limit': 'crawlEndPageLimit',
  'size-limit': 'crawlEndSizeLimit',
  stopped: 'crawlEndStopped',
  'tab-closed': 'crawlEndTabClosed',
};

function t(key: string, ...substitutions: (string | number)[]): string {
  return chrome.i18n.getMessage(key, substitutions.map(String)) || key;
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`the page is missing #${id}`);
  return found as T;
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function clamp(value: number, low: number, high: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

function toLines(patterns: string[]): string {
  return patterns.join('\n');
}

const form = element<HTMLFormElement>('setup');
const startUrlInput = element<HTMLInputElement>('start-url');
const startError = element<HTMLParagraphElement>('start-error');
const depthInput = element<HTMLInputElement>('max-depth');
const pagesInput = element<HTMLInputElement>('max-pages');
const underPathInput = element<HTMLInputElement>('under-start-path');
const robotsInput = element<HTMLInputElement>('respect-robots');
const widthSelect = element<HTMLSelectElement>('width');
const settleSelect = element<HTMLSelectElement>('settle');
const fullInput = element<HTMLInputElement>('save-full');
const screensInput = element<HTMLInputElement>('save-screens');
const skipInput = element<HTMLTextAreaElement>('skip-patterns');

const runSection = element<HTMLElement>('run');
const statusLine = element<HTMLParagraphElement>('status');
const progressBar = element<HTMLProgressElement>('progress');
const countsLine = element<HTMLParagraphElement>('counts');
const stopButton = element<HTMLButtonElement>('stop');

const doneSection = element<HTMLElement>('done');
const doneTitle = element<HTMLHeadingElement>('done-title');
const doneSummary = element<HTMLParagraphElement>('done-summary');
const doneFile = element<HTMLParagraphElement>('done-file');
const doneError = element<HTMLParagraphElement>('done-error');
const saveAgainButton = element<HTMLButtonElement>('save-again');
const reportFailureLink = element<HTMLAnchorElement>('report-failure');

const resultsSection = element<HTMLElement>('results');
const rows = element<HTMLTableSectionElement>('rows');

let crawler: Crawler | null = null;
let driver: BrowserDriver | null = null;
let running = false;
let archive: { url: string; filename: string } | null = null;

function loadPreferences(): Preferences {
  let stored: Partial<Preferences> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed as Partial<Preferences>;
  } catch {
    // Unreadable preferences are the same as none.
  }
  const patterns = Array.isArray(stored.skipPatterns)
    ? stored.skipPatterns.filter((entry): entry is string => typeof entry === 'string')
    : DEFAULTS.skipPatterns;
  return {
    maxDepth: clamp(Number(stored.maxDepth), 0, 10, DEFAULTS.maxDepth),
    maxPages: clamp(Number(stored.maxPages), 1, 500, DEFAULTS.maxPages),
    scope: SCOPES.includes(stored.scope as Scope) ? (stored.scope as Scope) : DEFAULTS.scope,
    underStartPath: stored.underStartPath === true,
    respectRobots: stored.respectRobots !== false,
    width: WIDTHS.includes(Number(stored.width)) ? Number(stored.width) : DEFAULTS.width,
    settleMs: SETTLE_TIMES.includes(Number(stored.settleMs))
      ? Number(stored.settleMs)
      : DEFAULTS.settleMs,
    saveFullImage: stored.saveFullImage !== false,
    saveScreens: stored.saveScreens !== false,
    skipPatterns: patterns,
  };
}

function fillForm(preferences: Preferences): void {
  depthInput.value = String(preferences.maxDepth);
  pagesInput.value = String(preferences.maxPages);
  for (const radio of form.querySelectorAll<HTMLInputElement>('input[name="scope"]')) {
    radio.checked = radio.value === preferences.scope;
  }
  underPathInput.checked = preferences.underStartPath;
  robotsInput.checked = preferences.respectRobots;
  widthSelect.value = String(preferences.width);
  settleSelect.value = String(preferences.settleMs);
  fullInput.checked = preferences.saveFullImage;
  screensInput.checked = preferences.saveScreens;
  skipInput.value = toLines(preferences.skipPatterns);
}

function readForm(): CrawlSettings | null {
  const typed = startUrlInput.value.trim();
  // Most people leave the scheme off when they type an address.
  const startUrl = normalizeUrl(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
  if (!typed || !startUrl) {
    startError.textContent = t('crawlStartUrlError');
    startError.hidden = false;
    startUrlInput.focus();
    return null;
  }
  startError.hidden = true;

  const scope = form.querySelector<HTMLInputElement>('input[name="scope"]:checked')?.value;
  return {
    startUrl,
    maxDepth: clamp(Number(depthInput.value), 0, 10, DEFAULTS.maxDepth),
    maxPages: clamp(Number(pagesInput.value), 1, 500, DEFAULTS.maxPages),
    scope: SCOPES.includes(scope as Scope) ? (scope as Scope) : DEFAULTS.scope,
    underStartPath: underPathInput.checked,
    respectRobots: robotsInput.checked,
    width: Number(widthSelect.value) || DEFAULTS.width,
    settleMs: Number(settleSelect.value) || 0,
    saveFullImage: fullInput.checked,
    saveScreens: screensInput.checked,
    skipPatterns: skipInput.value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  };
}

function show(section: 'setup' | 'run' | 'done'): void {
  form.hidden = section !== 'setup';
  runSection.hidden = section !== 'run';
  doneSection.hidden = section !== 'done';
}

function addRow(
  number: string,
  title: string,
  address: string,
  size: string,
  result: string,
  ok: boolean,
): void {
  const row = rows.insertRow();
  row.insertCell().textContent = number;

  const page = row.insertCell();
  page.className = 'page';
  page.append(title);
  if (address && address !== title) {
    const small = document.createElement('small');
    small.textContent = address;
    page.append(small);
  }

  row.insertCell().textContent = size;
  const outcome = row.insertCell();
  outcome.className = ok ? 'ok' : 'bad';
  outcome.textContent = result;
}

function showProgress(progress: CrawlProgress, settings: CrawlSettings): void {
  if (progress.currentUrl) {
    statusLine.textContent = t(
      'crawlStatusCapturing',
      progress.captured + 1,
      settings.maxPages,
      progress.currentUrl,
    );
  }
  progressBar.max = Math.max(
    1,
    Math.min(settings.maxPages, progress.captured + progress.queued + 1),
  );
  progressBar.value = progress.captured;
  countsLine.textContent = t('crawlCounts', progress.captured, progress.queued, progress.skipped);

  const { lastPage, lastFailure } = progress;
  if (lastPage) {
    addRow(
      String(lastPage.id).padStart(3, '0'),
      lastPage.title || lastPage.url,
      lastPage.url,
      `${lastPage.width}×${lastPage.height}`,
      t(lastPage.notes.length > 0 ? 'crawlRowSavedWithNotes' : 'crawlRowSaved'),
      true,
    );
  }
  if (lastFailure) {
    addRow('—', lastFailure.url, '', '', t('crawlRowFailed', lastFailure.detail), false);
  }
}

function showFailure(detail: string): void {
  doneTitle.textContent = t('crawlFailedTitle');
  doneSummary.textContent = '';
  doneFile.textContent = '';
  doneError.textContent = t('crawlFailedSummary', detail);
  doneError.hidden = false;
  saveAgainButton.hidden = true;
  reportFailureLink.hidden = false;
  show('done');
}

async function writeArchive(zip: ZipWriter, root: string, result: CrawlResult): Promise<Blob> {
  const generator = `Plainshot ${chrome.runtime.getManifest().version}`;
  await zip.add(`${root}/README.md`, buildReadme(result, generator), { compress: true });
  await zip.add(`${root}/site.json`, buildSiteJson(result, generator), { compress: true });
  for (const page of result.pages) {
    await zip.add(`${root}/${page.folder}/page.md`, buildPageMarkdown(page, result), {
      compress: true,
    });
  }
  return zip.finish();
}

async function start(): Promise<void> {
  if (running) return;
  const settings = readForm();
  if (!settings) return;

  // Everything but the address is remembered for the next capture.
  const preferences: Partial<CrawlSettings> = { ...settings };
  delete preferences.startUrl;
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));

  running = true;
  rows.replaceChildren();
  resultsSection.hidden = false;
  stopButton.disabled = false;
  stopButton.textContent = t('crawlStop');
  statusLine.textContent = t('crawlStatusPreparing');
  countsLine.textContent = '';
  progressBar.value = 0;
  doneError.hidden = true;
  reportFailureLink.hidden = true;
  saveAgainButton.hidden = false;
  show('run');

  const root = archiveRootName(settings.startUrl, new Date());
  const zip = new ZipWriter();
  let result: CrawlResult | null = null;
  let failure = '';
  let port: chrome.runtime.Port | undefined;
  const own = await chrome.tabs.getCurrent();

  try {
    driver = await BrowserDriver.create(
      settings,
      own ? { windowId: own.windowId, index: own.index + 1 } : {},
      () => crawler?.stop(),
    );
    port = chrome.runtime.connect({ name: CLEANUP_PORT });
    port.postMessage({ tabId: driver.tabId });

    crawler = new Crawler(settings, driver, {
      onProgress: (progress): void => {
        showProgress(progress, settings);
      },
      savePage: async (record, page): Promise<number> => {
        let bytes = 0;
        if (page.full && record.fullImage) {
          await zip.add(`${root}/${record.folder}/${record.fullImage}`, page.full);
          bytes += page.full.size;
        }
        for (const [index, screen] of page.screens.entries()) {
          const file = record.screens[index]?.file;
          if (!file) continue;
          await zip.add(`${root}/${record.folder}/${file}`, screen.blob);
          bytes += screen.blob.size;
        }
        return bytes;
      },
    });
    result = await crawler.run();
  } catch (cause) {
    failure = describe(cause);
    console.error('Plainshot: the site capture failed', cause);
  } finally {
    const wasInFront = driver?.usedForeground === true;
    await driver?.close().catch(() => undefined);
    port?.disconnect();
    driver = null;
    crawler = null;
    if (wasInFront && own?.id !== undefined) {
      await chrome.tabs.update(own.id, { active: true }).catch(() => undefined);
    }
  }

  try {
    if (!result || result.pages.length === 0) {
      const first = result?.skipped.find((record) => record.reason === 'failed');
      showFailure(failure || first?.detail || result?.skipped[0]?.reason || 'unknown');
      return;
    }

    statusLine.textContent = t('crawlStatusPacking');
    const blob = await writeArchive(zip, root, result);
    archive = { url: URL.createObjectURL(blob), filename: `plainshot/${root}.zip` };
    await chrome.downloads.download({ ...archive, saveAs: false });

    doneTitle.textContent = t('crawlDoneTitle');
    doneSummary.textContent = `${t('crawlDoneSummary', result.pages.length, result.skipped.length)} ${t(END_MESSAGE[result.endReason])}`;
    doneFile.textContent = t('crawlDoneFile', archive.filename, formatBytes(blob.size));
    show('done');
  } catch (cause) {
    console.error('Plainshot: the archive could not be written', cause);
    showFailure(describe(cause));
  } finally {
    running = false;
  }
}

function restart(): void {
  if (archive) URL.revokeObjectURL(archive.url);
  archive = null;
  resultsSection.hidden = true;
  show('setup');
  startUrlInput.focus();
}

async function initialise(): Promise<void> {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const node of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n ?? '');
  }
  document.title = `${t('crawlTitle')} — Plainshot`;

  fillForm(loadPreferences());
  startUrlInput.value = new URLSearchParams(location.search).get('url') ?? '';

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void start();
  });
  stopButton.addEventListener('click', () => {
    crawler?.stop();
    stopButton.disabled = true;
    stopButton.textContent = t('crawlStopping');
  });
  element<HTMLButtonElement>('reset-skip').addEventListener('click', () => {
    skipInput.value = toLines(DEFAULT_SKIP_PATTERNS);
  });
  saveAgainButton.addEventListener('click', () => {
    if (archive) void chrome.downloads.download({ ...archive, saveAs: true });
  });
  element<HTMLButtonElement>('restart').addEventListener('click', restart);

  window.addEventListener('beforeunload', (event) => {
    if (running) event.preventDefault();
  });
  window.addEventListener('pagehide', () => {
    void driver?.close();
  });

  const environment = await readEnvironment();
  const reportUrl = buildReportUrl(environment);
  element<HTMLAnchorElement>('link-report').href = reportUrl;
  reportFailureLink.href = reportUrl;
  element<HTMLAnchorElement>('link-request').href = buildRequestUrl(environment);
  element<HTMLAnchorElement>('link-github').href = REPOSITORY_URL;
}

void initialise();
