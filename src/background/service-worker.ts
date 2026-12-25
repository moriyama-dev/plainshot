import { captureWithDebugger } from '../capture/cdp-capture.js';
import { preloadLazyContent } from '../capture/injected.js';
import { captureByScrolling } from '../capture/scroll-capture.js';
import { readEnvironment } from '../lib/environment.js';
import { REPOSITORY_URL, buildReportUrl, buildRequestUrl } from '../lib/feedback.js';
import { buildFilename } from '../lib/filename.js';
import { runInPage } from '../lib/inject.js';
import type { CaptureResult, PageMetrics } from '../types.js';

const CAPTURE_COMMAND = 'capture-full-page';
const SITE_COMMAND = 'capture-site';
const MENU_SITE = 'capture-site';
const MENU_SEPARATOR = 'separator';
const MENU_REPORT = 'report-problem';
const MENU_REQUEST = 'request-feature';
const MENU_GITHUB = 'open-github';

const SITE_CAPTURE_PAGE = 'crawl/crawl.html';
const SITE_CAPTURE_PORT = 'site-capture';
const MAX_SLEEP_MS = 60_000;

// Browser-owned pages never allow script injection or tab capture.
const RESTRICTED_SCHEME = /^(chrome|edge|about|devtools|view-source|chrome-extension):/i;
const RESTRICTED_HOSTS = new Set(['chromewebstore.google.com', 'microsoftedge.microsoft.com']);

const LAZY_STEP_DELAY_MS = 120;
const LAZY_MAX_STEPS = 40;
const BADGE_CLEAR_MS = 2500;

function isRestricted(url: string | undefined): boolean {
  if (!url) return true;
  if (RESTRICTED_SCHEME.test(url)) return true;
  try {
    return RESTRICTED_HOSTS.has(new URL(url).hostname);
  } catch {
    return true;
  }
}

async function setBadge(text: string, color: string): Promise<void> {
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
}

function clearBadgeLater(): void {
  setTimeout(() => {
    void chrome.action.setBadgeText({ text: '' });
  }, BADGE_CLEAR_MS);
}

async function capture(tab: chrome.tabs.Tab): Promise<void> {
  const tabId = tab.id;
  if (tabId === undefined) return;

  if (isRestricted(tab.url)) {
    console.warn(`Plainshot: ${chrome.i18n.getMessage('errRestrictedPage')} (${tab.url ?? ''})`);
    await setBadge('!', '#c62828');
    clearBadgeLater();
    return;
  }

  await setBadge('...', '#3b6fd4');

  try {
    // Walking the page first gives lazy loaders a chance to fill in, and hands
    // the fallback path its geometry for free.
    let metrics: PageMetrics | undefined;
    try {
      metrics = await runInPage(tabId, preloadLazyContent, [LAZY_STEP_DELAY_MS, LAZY_MAX_STEPS]);
    } catch (cause) {
      console.warn('Plainshot: skipped the lazy-load pass', cause);
    }

    let result: CaptureResult;
    try {
      result = await captureWithDebugger(tabId);
    } catch (cause) {
      console.warn('Plainshot: falling back to scroll-and-stitch', cause);
      result = await captureByScrolling(tabId, tab.windowId, metrics);
    }

    await chrome.downloads.download({
      url: result.dataUrl,
      filename: buildFilename(tab.url, new Date(), 'png'),
      saveAs: false,
    });

    console.warn(`Plainshot: captured ${result.width}x${result.height} via ${result.method}`);
    await setBadge('OK', '#2e7d32');
  } catch (cause) {
    console.error(`Plainshot: ${chrome.i18n.getMessage('errCaptureFailed')}`, cause);
    await setBadge('!', '#c62828');
  }

  clearBadgeLater();
}

chrome.action.onClicked.addListener((tab) => {
  void capture(tab);
});

/**
 * Opens the site capture page next to the tab it was asked for, with that
 * tab's address filled in as the place to start.
 */
async function openSiteCapture(tab: chrome.tabs.Tab | undefined): Promise<void> {
  const page = new URL(chrome.runtime.getURL(SITE_CAPTURE_PAGE));
  if (tab?.url && /^https?:/i.test(tab.url) && !isRestricted(tab.url)) {
    page.searchParams.set('url', tab.url);
  }
  await chrome.tabs.create({
    url: page.href,
    ...(tab ? { index: tab.index + 1, windowId: tab.windowId } : {}),
  });
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== CAPTURE_COMMAND && command !== SITE_COMMAND) return;
  const run = (target: chrome.tabs.Tab): void => {
    void (command === SITE_COMMAND ? openSiteCapture(target) : capture(target));
  };
  if (tab) {
    run(tab);
    return;
  }
  void chrome.tabs.query({ active: true, currentWindow: true }).then(([active]) => {
    if (active) run(active);
  });
});

// Everything other than the one-click capture lives on the toolbar button's
// right-click menu, since a click on the button itself must stay a capture.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    const entries: [string, string][] = [
      [MENU_SITE, 'menuCaptureSite'],
      [MENU_SEPARATOR, ''],
      [MENU_REPORT, 'menuReportProblem'],
      [MENU_REQUEST, 'menuRequestFeature'],
      [MENU_GITHUB, 'menuGitHub'],
    ];
    for (const [id, message] of entries) {
      chrome.contextMenus.create(
        message
          ? { id, title: chrome.i18n.getMessage(message), contexts: ['action'] }
          : { id, type: 'separator', contexts: ['action'] },
      );
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_SITE) {
    void openSiteCapture(tab);
  } else if (info.menuItemId === MENU_GITHUB) {
    void chrome.tabs.create({ url: REPOSITORY_URL });
  } else if (info.menuItemId === MENU_REPORT) {
    void readEnvironment().then((env) => chrome.tabs.create({ url: buildReportUrl(env) }));
  } else if (info.menuItemId === MENU_REQUEST) {
    void readEnvironment().then((env) => chrome.tabs.create({ url: buildRequestUrl(env) }));
  }
});

// The site capture page waits through this worker, because timers in a tab
// that is not in front are slowed down and a worker's are not.
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const request = message as { type?: unknown; ms?: unknown } | null;
  if (request?.type !== 'sleep' || typeof request.ms !== 'number') return false;
  setTimeout(
    () => {
      sendResponse(true);
    },
    Math.max(0, Math.min(MAX_SLEEP_MS, request.ms)),
  );
  return true;
});

// If the site capture page goes away in the middle of a run, its capture tab
// would be left behind with the debugger still attached. Clean up after it.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== SITE_CAPTURE_PORT || port.sender?.id !== chrome.runtime.id) return;
  let tabId: number | undefined;
  port.onMessage.addListener((message: unknown) => {
    const claimed = (message as { tabId?: unknown } | null)?.tabId;
    if (typeof claimed === 'number') tabId = claimed;
  });
  port.onDisconnect.addListener(() => {
    if (tabId === undefined) return;
    void chrome.debugger.detach({ tabId }).catch(() => undefined);
    void chrome.tabs.remove(tabId).catch(() => undefined);
  });
});
