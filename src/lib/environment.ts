import { describeBrowser, type ReportEnvironment } from './feedback.js';

interface NavigatorWithUAData extends Navigator {
  userAgentData?: { brands: { brand: string; version: string }[] };
}

/** What a report says about where Plainshot is running. Nothing about pages. */
export async function readEnvironment(now: Date = new Date()): Promise<ReportEnvironment> {
  const platform = await chrome.runtime.getPlatformInfo();
  const nav = navigator as NavigatorWithUAData;
  return {
    version: chrome.runtime.getManifest().version,
    browser: describeBrowser(nav.userAgentData?.brands, navigator.userAgent),
    os: `${platform.os} (${platform.arch})`,
    language: chrome.i18n.getUILanguage(),
    now,
  };
}
