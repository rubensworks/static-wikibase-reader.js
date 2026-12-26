import { cpus, totalmem, release, platform } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CDPSession, Page, Request } from '@playwright/test';
import { ROOT } from '../../pipeline/src/config.ts';

/** Wikimedia's edge refuses headless browser user agents from datacenter IPs; its policy asks for a descriptive one. */
export const USER_AGENT = 'static-wikibase-reader-eval/0.1 (+https://github.com/rubensworks/static-wikibase-reader.js; automated test run by an AI agent) AI-Scraper';

export const RESULTS = resolve(ROOT, 'packages/eval/results');

/** The planned 4G profile: 150 ms round trip, 1.6 Mbps down, 750 kbps up. */
export const PROFILES = {
  none: undefined,
  '4g': { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 },
} as const;
export type Profile = keyof typeof PROFILES;

export class Stop extends Error {}

export const sleep = (ms: number): Promise<void> => new Promise(res => setTimeout(res, ms));

export function quantile(values: number[], q: number): number {
  if (values.length === 0) {
    return Number.NaN;
  }
  const sorted = [ ...values ].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function writeCsv(name: string, rows: Record<string, unknown>[]): string {
  mkdirSync(RESULTS, { recursive: true });
  const columns = [ ...new Set(rows.flatMap(r => Object.keys(r))) ];
  const cell = (v: unknown): string => {
    const s = v === undefined || v === null ? '' : typeof v === 'number' ? String(Math.round(v * 10) / 10) : String(v);
    return /[",\n]/u.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const file = resolve(RESULTS, name);
  writeFileSync(file, `${[ columns.join(','), ...rows.map(r => columns.map(c => cell(r[c])).join(',')) ].join('\n')}\n`);
  return file;
}

export function readCsv(file: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = readFileSync(file, 'utf8');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  const [ header, ...body ] = rows;
  return body.map(r => Object.fromEntries(header.map((h, i) => [ h, r[i] ?? '' ])));
}

export function environment(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    date: new Date().toISOString(),
    cpu: `${cpus().length} x ${cpus()[0]?.model}`,
    memoryGb: Math.round(totalmem() / 1e9),
    os: `${platform()} ${release()}`,
    node: process.version,
    network: 'Cloud container; all outbound HTTPS passes through an egress proxy.',
    ...extra,
  };
}

export type SourceKind = 'app' | 'entity-doc' | 'hdt' | 'search' | 'wikidata' | 'wiki' | 'other';

export interface NetEntry {
  url: string;
  kind: SourceKind;
  bytes: number;
  cached: boolean;
  status?: number;
  failed?: string;
  done: boolean;
}

/**
 * Counts requests and transferred bytes of one page through the DevTools protocol, and applies a network profile.
 */
export class NetLog {
  public entries = new Map<string, NetEntry>();
  public cdp!: CDPSession;
  private readonly classify: (url: string) => SourceKind;

  public constructor(classify: (url: string) => SourceKind) {
    this.classify = classify;
  }

  public async attach(page: Page, profile: Profile): Promise<void> {
    this.cdp = await page.context().newCDPSession(page);
    await this.cdp.send('Network.enable');
    const conditions = PROFILES[profile];
    if (conditions) {
      await this.cdp.send('Network.emulateNetworkConditions', conditions);
    }
    // Pagefind fetches from a Web Worker, which this page-level session does not see; those come from Playwright.
    const workerKeys = new WeakMap<Request, string>();
    let counter = 0;
    page.on('request', r => {
      if (this.classify(r.url()) === 'search') {
        const key = `pw-${++counter}`;
        workerKeys.set(r, key);
        this.entries.set(key, { url: r.url(), kind: 'search', bytes: 0, cached: false, done: false });
      }
    });
    const finish = async(r: Request, failed?: string): Promise<void> => {
      const entry = this.entries.get(workerKeys.get(r) ?? '');
      if (!entry) {
        return;
      }
      const sizes = failed ? undefined : await r.sizes().catch(() => undefined);
      entry.bytes = sizes ? sizes.responseBodySize + sizes.responseHeadersSize : 0;
      // The worker script reports no encoded size; its decoded size is counted instead, which overstates it.
      if (sizes && sizes.responseBodySize === 0) {
        const body = await (await r.response())?.body().catch(() => undefined);
        entry.bytes += body?.length ?? 0;
      }
      entry.failed = failed;
      entry.done = true;
    };
    page.on('requestfinished', r => void finish(r));
    page.on('requestfailed', r => void finish(r, r.failure()?.errorText ?? 'failed'));
    this.cdp.on('Network.requestWillBeSent', e => {
      if (e.request.url.startsWith('data:') || e.request.url.startsWith('blob:') || this.classify(e.request.url) === 'search') {
        return;
      }
      this.entries.set(e.requestId, { url: e.request.url, kind: this.classify(e.request.url), bytes: 0, cached: false, done: false });
    });
    this.cdp.on('Network.requestServedFromCache', e => {
      const entry = this.entries.get(e.requestId);
      if (entry) {
        entry.cached = true;
      }
    });
    this.cdp.on('Network.responseReceived', e => {
      const entry = this.entries.get(e.requestId);
      if (entry) {
        entry.status = e.response.status;
        entry.cached ||= Boolean(e.response.fromDiskCache || e.response.fromPrefetchCache || e.response.fromServiceWorker);
      }
    });
    this.cdp.on('Network.loadingFinished', e => {
      const entry = this.entries.get(e.requestId);
      if (entry) {
        entry.bytes = e.encodedDataLength;
        entry.done = true;
      }
    });
    this.cdp.on('Network.loadingFailed', e => {
      const entry = this.entries.get(e.requestId);
      if (entry) {
        entry.failed = e.errorText;
        entry.done = true;
      }
    });
  }

  public reset(): void {
    this.entries.clear();
  }

  /** Network requests (cache hits excluded) and transferred bytes, in total and per kind. */
  public totals(): Record<string, number> {
    const out: Record<string, number> = { requests: 0, bytes: 0, cached: 0, failed: 0 };
    for (const e of this.entries.values()) {
      if (e.cached) {
        out.cached++;
        continue;
      }
      if (e.failed) {
        out.failed++;
      }
      out.requests++;
      out.bytes += e.bytes;
      out[`${e.kind}_requests`] = (out[`${e.kind}_requests`] ?? 0) + 1;
      out[`${e.kind}_bytes`] = (out[`${e.kind}_bytes`] ?? 0) + e.bytes;
    }
    return out;
  }
}

declare global {
  interface Window {
    __swr: {
      requests: { source: string; url: string; bytes: number; ms: number; start: number; cached: boolean; skipped?: boolean; range?: string }[];
      marks: { name: string; at: number }[];
      errors: string[];
      summary: () => Record<string, { requests: number; bytes: number; cached: number }>;
    };
  }
}
