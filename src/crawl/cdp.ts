import { withTimeout } from './timer.js';

const PROTOCOL_VERSION = '1.3';
const DEFAULT_TIMEOUT_MS = 30_000;

export type CdpParams = Record<string, unknown>;
type Listener = (params: CdpParams) => void;

/** Raised once the browser has dropped the debugger session. */
export class DetachedError extends Error {
  constructor(reason: string) {
    super(`the debugger session ended (${reason})`);
    this.name = 'DetachedError';
  }
}

/**
 * One DevTools protocol session on one tab. The capture drives its own tab
 * through this, which needs the debugger permission and no access to sites.
 */
export class CdpSession {
  private readonly target: chrome.debugger.Debuggee;
  private readonly listeners = new Map<string, Set<Listener>>();
  private attached = false;
  private endedBecause = '';

  /** Called when the session ends without detach() having been called. */
  onEnded: ((reason: string) => void) | undefined;

  constructor(readonly tabId: number) {
    this.target = { tabId };
  }

  get ended(): boolean {
    return this.endedBecause !== '';
  }

  private readonly handleEvent = (
    source: chrome.debugger.Debuggee,
    method: string,
    params?: object,
  ): void => {
    if (source.tabId !== this.tabId) return;
    const listeners = this.listeners.get(method);
    if (!listeners) return;
    for (const listener of Array.from(listeners)) {
      listener((params ?? {}) as CdpParams);
    }
  };

  private readonly handleDetach = (source: chrome.debugger.Debuggee, reason: string): void => {
    if (source.tabId !== this.tabId) return;
    const expected = !this.attached;
    this.attached = false;
    this.endedBecause = reason || 'detached';
    this.removeBrowserListeners();
    if (!expected) this.onEnded?.(this.endedBecause);
  };

  private removeBrowserListeners(): void {
    chrome.debugger.onEvent.removeListener(this.handleEvent);
    chrome.debugger.onDetach.removeListener(this.handleDetach);
  }

  async attach(): Promise<void> {
    chrome.debugger.onEvent.addListener(this.handleEvent);
    chrome.debugger.onDetach.addListener(this.handleDetach);
    try {
      await chrome.debugger.attach(this.target, PROTOCOL_VERSION);
    } catch (cause) {
      this.removeBrowserListeners();
      throw cause;
    }
    this.attached = true;
  }

  async detach(): Promise<void> {
    if (!this.attached) return;
    this.attached = false;
    this.endedBecause = 'closed';
    this.removeBrowserListeners();
    await chrome.debugger.detach(this.target).catch(() => undefined);
  }

  async send<T = CdpParams>(
    method: string,
    params?: CdpParams,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<T> {
    if (!this.attached) throw new DetachedError(this.endedBecause || 'not attached');
    try {
      const response = await withTimeout(
        chrome.debugger.sendCommand(this.target, method, params),
        timeoutMs,
        method,
      );
      return response as unknown as T;
    } catch (cause) {
      if (!this.attached) throw new DetachedError(this.endedBecause || 'detached');
      throw cause;
    }
  }

  /** Subscribes to a protocol event. Returns a function that unsubscribes. */
  on(method: string, listener: Listener): () => void {
    let listeners = this.listeners.get(method);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(method, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
}
