import type { InstanceConfig } from './config.ts';

export class FetchStop extends Error {}

const sleep = (ms: number): Promise<void> => new Promise(res => setTimeout(res, ms));

function retryAfterMs(header: string | null, fallback: number): number {
  if (!header) {
    return fallback;
  }
  const seconds = Number(header);
  if (!Number.isNaN(seconds)) {
    return seconds * 1000;
  }
  const date = Date.parse(header);
  return Number.isNaN(date) ? fallback : Math.max(0, date - Date.now());
}

/**
 * Sequential, rate-limited fetcher that honors Retry-After and stops on anything that looks like a block.
 */
export class PoliteFetcher {
  private last = 0;
  public requests = 0;
  public bytes = 0;
  public rateLimited = 0;
  public delayMs: number;
  private successes = 0;

  private readonly config: InstanceConfig;

  public constructor(config: InstanceConfig) {
    this.config = config;
    this.delayMs = config.fetch.delayMs;
  }

  public async get(url: string, accept: string): Promise<{ status: number; body: string; contentType: string }> {
    const { maxRetries } = this.config.fetch;
    const contact = process.env.SWR_CONTACT ? ` ${process.env.SWR_CONTACT}` : '';
    for (let attempt = 0; ; attempt++) {
      const delayMs = this.delayMs;
      const wait = this.last + delayMs - Date.now();
      if (wait > 0) {
        await sleep(wait);
      }
      this.last = Date.now();
      let res: Response;
      try {
        res = await fetch(url, { headers: { 'user-agent': this.config.fetch.userAgent + contact, accept } });
      } catch (error: unknown) {
        if (attempt >= maxRetries) {
          throw error;
        }
        await sleep(delayMs * 2 ** (attempt + 1));
        continue;
      }
      this.requests++;
      const body = await res.text();
      this.bytes += body.length;
      const contentType = res.headers.get('content-type') ?? '';
      if (res.status === 429 || res.status === 503) {
        if (attempt >= maxRetries) {
          throw new FetchStop(`Rate limited (${res.status}) at ${url} after ${attempt + 1} attempts`);
        }
        this.rateLimited++;
        this.successes = 0;
        // Slow down for the following requests too, not only for this one.
        this.delayMs = Math.min(this.delayMs * 1.5, 10_000);
        const ms = retryAfterMs(res.headers.get('retry-after'), delayMs * 2 ** (attempt + 2));
        console.error(`  ${res.status} on ${url}, waiting ${Math.round(ms / 1000)}s, delay now ${Math.round(this.delayMs)}ms`);
        await sleep(ms);
        continue;
      }
      if (res.status === 403 || res.status === 401) {
        throw new FetchStop(`Access refused (${res.status}) at ${url}. Not working around it.`);
      }
      if (res.ok && !accept.includes('html') && contentType.includes('text/html')) {
        throw new FetchStop(`Got an HTML page instead of ${accept} at ${url}, probably a bot check. Stopping.`);
      }
      // After a run of successes, return gradually to the configured pace.
      if (++this.successes >= 50 && this.delayMs > this.config.fetch.delayMs) {
        this.delayMs = Math.max(this.config.fetch.delayMs, this.delayMs / 1.5);
        this.successes = 0;
        console.error(`  50 requests without a rate limit, delay now ${Math.round(this.delayMs)}ms`);
      }
      return { status: res.status, body, contentType };
    }
  }
}
