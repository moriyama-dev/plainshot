// Timers in a tab that is not in front are slowed down by the browser, and the
// capture page usually is not in front while it works. The service worker's
// timers are not slowed, so waiting is done there.

export async function delay(ms: number): Promise<void> {
  if (ms <= 0) return;
  try {
    await chrome.runtime.sendMessage({ type: 'sleep', ms });
  } catch {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }
}

export class TimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} did not finish within ${Math.round(ms / 1000)} s`);
    this.name = 'TimeoutError';
  }
}

/** Rejects with a TimeoutError when `promise` takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutError(what, ms));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}
