import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { blockWikidata, counts, fixtures } from './helpers.ts';

test('no query uses a SERVICE clause', () => {
  const dir = resolve(import.meta.dirname, '../../app/src/queries');
  for (const file of readdirSync(dir)) {
    const text = readFileSync(resolve(dir, file), 'utf8').replace(/#.*$/gmu, '');
    expect(text, file).not.toMatch(/\bSERVICE\b/iu);
  }
});

test('F2: the From Wikidata panel joins the counterpart', async({ page }) => {
  await page.goto('./#/entity/Q1');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', 'ready', { timeout: 60_000 });
  await expect(page.locator('.wikidata')).toContainText('Q2013');
  const summary = await page.evaluate(() => window.__swr.summary());
  expect(summary.wikidata.requests).toBeGreaterThan(0);
  expect(summary['entity-doc'].requests).toBe(1);
});

// In this instance every quantity unit is "unitless", so Wikidata items appear as values only in the panel.
test('F1: Wikidata items shown as values get labels from Wikidata', async({ page }) => {
  await page.goto('./#/entity/Q1');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', 'ready', { timeout: 60_000 });
  const runs = await page.evaluate(() => (window.__swr as unknown as { queries: { name: string; sources: number; rows: number }[] }).queries);
  expect(runs.find(r => r.name === 'wikidata-panel')?.sources).toBe(2);
  const items = page.locator('.wikidata .wd-value a[href^="http://www.wikidata.org/entity/"]');
  expect(await items.count()).toBeGreaterThan(0);
  for (const text of await items.allTextContents()) {
    expect(text).not.toMatch(/^Q\d+$/u);
  }
});

test('F2: the panel is joined by Comunica, not by the app', async({ page }) => {
  await page.goto('./#/entity/Q1');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', 'ready', { timeout: 60_000 });
  const runs = await page.evaluate(() => (window.__swr as unknown as { queries: { name: string; sources: number }[] }).queries);
  const panel = runs.filter(r => r.name.startsWith('wikidata-') && r.name !== 'wikidata-labels');
  expect(panel.map(r => r.name).sort()).toEqual([ 'wikidata-description', 'wikidata-panel' ]);
  expect(panel.every(r => r.sources === 2)).toBe(true);
});

test('no unbound query is sent to Wikidata', async({ page }) => {
  const sent: string[] = [];
  page.on('request', r => {
    if (r.url().startsWith('https://query.wikidata.org/sparql?')) {
      sent.push(new URL(r.url()).searchParams.get('query') ?? '');
    }
  });
  await page.goto('./#/entity/Q1');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', 'ready', { timeout: 60_000 });
  const selects = sent.filter(q => !/^\s*ASK\b/u.test(q));
  expect(selects.length).toBeGreaterThan(0);
  for (const q of selects) {
    expect(q).toMatch(/VALUES|<http:\/\/www\.wikidata\.org\/entity\/Q\d+>\s+</u);
  }
});

test('pages render completely with Wikidata unreachable', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/entity/Q1');
  await expect(page.locator('main')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', 'error', { timeout: 60_000 });
  await expect(page.locator('.wikidata .notice')).toBeVisible();
  const q1 = fixtures.find(f => f.id === 'Q1')!;
  expect((await counts(page)).statements).toBe(q1.statements);
});

test('every request is logged per source', async({ page }) => {
  await page.goto('./#/entity/Q1');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', /ready|error/u, { timeout: 60_000 });
  const log = await page.evaluate(() => window.__swr.requests);
  expect(new Set(log.map(r => r.source))).toContain('entity-doc');
  expect(log.every(r => typeof r.bytes === 'number')).toBe(true);
});
