// Loads the ORCID page against the live ORCID and Wikidata services, and records every request it sends.
// Usage: node scripts/orcid-check.ts [orcid] [--runs n] [--shots dir]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { ROOT } from '../../pipeline/src/config.ts';
import { environment, RESULTS, sleep, USER_AGENT, writeCsv } from './common.ts';

const { positionals, values: opts } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: 'string', default: '1' }, shots: { type: 'string' }, port: { type: 'string', default: '4181' } },
});
const orcid = positionals[0] ?? '0000-0001-9488-1870';
/** The most requests to Wikidata per page load; more are refused, and a 403 or 429 refuses all later ones. */
const CAP = 30;
const WIKIDATA = /^https:\/\/query(-scholarly)?-next\.wikidata\.org\//u;
const base = `http://localhost:${opts.port}/`;

const server = spawn('node', [ resolve(ROOT, 'packages/eval/serve.mjs'), resolve(ROOT, 'packages/app/dist'), opts.port ], { stdio: 'ignore' });
await sleep(1000);
const browser = await chromium.launch();
writeFileSync(resolve(RESULTS, 'environment-orcid-check.json'), `${JSON.stringify(environment({
  base, chromium: browser.version(), userAgent: USER_AGENT, orcid, runs: Number(opts.runs), cap: CAP,
}), null, 2)}\n`);

function kind(query: string): string {
  const q = query.replace(/\s+/gu, ' ');
  const predicates = [ ...new Set([ ...q.matchAll(/prop\/direct\/(P\d+)/gu) ].map(m => m[1])) ].sort().join('+');
  if (/EXISTS/u.test(q)) {
    return 'batched ASK';
  }
  return `${/VALUES/u.test(q) ? 'VALUES' : 'SELECT'} ${predicates}`;
}

const requests: Record<string, unknown>[] = [];
const runs: Record<string, unknown>[] = [];
let stopped = false;
try {
  for (let run = 1; run <= Number(opts.runs); run++) {
    const context = await browser.newContext({ userAgent: USER_AGENT, viewport: { width: 1280, height: 900 }, deviceScaleFactor: opts.shots ? 2 : 1 });
    const page = await context.newPage();
    let sent = 0;
    await page.route(WIKIDATA, route => {
      if (stopped || ++sent > CAP) {
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    const start = Date.now();
    page.on('requestfinished', async request => {
      const url = new URL(request.url());
      const response = await request.response();
      const query = url.searchParams.get('query') ?? new URLSearchParams(request.postData() ?? '').get('query') ?? '';
      const status = response?.status() ?? 0;
      if (WIKIDATA.test(request.url()) && [ 403, 429 ].includes(status)) {
        stopped = true;
      }
      if (url.host === 'localhost:' + opts.port) {
        return;
      }
      const timing = request.timing();
      requests.push({
        run, at_ms: Date.now() - start, host: url.host, method: request.method(), status,
        ms: Math.round(timing.responseEnd), bytes: (await request.sizes()).responseBodySize,
        kind: WIKIDATA.test(request.url()) ? kind(query) : url.pathname,
        dois: (query.match(/"10\.[^"]+"/gu) ?? []).length, query_chars: query.length, query,
      });
    });
    page.on('requestfailed', request => {
      requests.push({ run, at_ms: Date.now() - start, host: new URL(request.url()).host, method: request.method(), status: 0, error: request.failure()?.errorText });
    });
    await page.goto(`${base}#/orcid/${orcid}`);
    const main = page.locator('main.orcid');
    await page.locator('.orcid-summary').waitFor({ timeout: 120_000 });
    const worksMs = Date.now() - start;
    await main.and(page.locator('[data-state="done"], [data-state="error"]')).waitFor({ timeout: 300_000 });
    const doneMs = Date.now() - start;
    await sleep(1000);
    const count = (status: string): Promise<number> => page.locator(`.orcid-works tr[data-status="${status}"]`).count();
    const row = {
      run, orcid, state: await main.getAttribute('data-state'),
      works: await page.locator('.orcid-summary').getAttribute('data-works'),
      linked: await count('linked'), unlinked: await count('unlinked'), missing: await count('missing'),
      no_doi: await count('no-doi'), unknown: await count('unknown'),
      not_in_record: await page.locator('.orcid-authored tbody tr').count(),
      works_ms: worksMs, done_ms: doneMs,
      wikidata_requests: requests.filter(r => r.run === run && WIKIDATA.test(`https://${r.host}/`)).length,
      notices: (await page.locator('main.orcid .notice').allTextContents()).join(' | '),
      summary: await page.locator('.orcid-summary').textContent(),
    };
    runs.push(row);
    console.log(row);
    if (opts.shots) {
      mkdirSync(opts.shots, { recursive: true });
      await page.screenshot({ path: resolve(opts.shots, `orcid-run${run}-top.png`) });
      if (row.unlinked > 0) {
        await page.locator('.orcid-filter select').selectOption('unlinked');
        await page.screenshot({ path: resolve(opts.shots, `orcid-run${run}-unlinked.png`) });
        await page.locator('.orcid-filter select').selectOption('all');
      }
      await page.locator('main.orcid h3').scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(opts.shots, `orcid-run${run}-not-in-record.png`) });
      await page.locator('.orcid-requests').scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(opts.shots, `orcid-run${run}-requests.png`) });
    }
    await context.close();
    if (stopped) {
      console.log('Stopped: Wikidata answered 403 or 429');
      break;
    }
  }
} finally {
  writeCsv('orcid-check.csv', runs);
  writeCsv('orcid-check-requests.csv', requests);
  await browser.close();
  server.kill();
}
