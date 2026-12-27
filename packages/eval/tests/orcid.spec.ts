import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { QueryEngine } from '@comunica/query-sparql';
import { Parser } from 'n3';
import { RdfStore } from 'rdf-stores';
import { unboundedQuery } from '../../app/src/guard.ts';

const ORCID = '0000-0002-1825-0097';
const fixture = (name: string): string => readFileSync(resolve(import.meta.dirname, '../fixtures/orcid', name), 'utf8');
const engine = new QueryEngine();

function store(name: string): RdfStore {
  const s = RdfStore.createDefault();
  s.addQuads(new Parser({ format: 'N-Triples' }).parse(fixture(name)));
  return s;
}

const endpoints = {
  main: { url: /^https:\/\/query-next\.wikidata\.org\//u, store: store('main.nt') },
  scholarly: { url: /^https:\/\/query-scholarly-next\.wikidata\.org\//u, store: store('scholarly.nt') },
};
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

interface Sent {
  graph: string;
  query: string;
}

/** Answers ORCID, schema.org and both Wikidata graphs from the fixtures, and records the queries sent to Wikidata. */
async function mockSources(page: Page, options: { wikidata?: boolean } = {}): Promise<{ sent: Sent[]; orcid: string[] }> {
  const sent: Sent[] = [];
  const orcid: string[] = [];
  await page.route(/^https:\/\/pub\.orcid\.org\//u, route => {
    orcid.push(route.request().url());
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/ld+json' }, body: fixture('record.jsonld') });
  });
  await page.route(/^https:\/\/schema\.org\//u, route =>
    route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/ld+json' }, body: fixture('context.jsonld') }));
  for (const [ graph, endpoint ] of Object.entries(endpoints)) {
    await page.route(endpoint.url, async(route: Route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST' } });
      }
      const query = new URL(request.url()).searchParams.get('query') ??
        new URLSearchParams(request.postData() ?? '').get('query');
      if (!query) {
        return route.fulfill({ status: 200, headers: cors, body: '' });
      }
      sent.push({ graph, query });
      if (options.wikidata === false) {
        return route.abort('connectionrefused');
      }
      const result = await engine.query(query, { sources: [ endpoint.store ]});
      const { data } = await engine.resultToString(result, 'application/sparql-results+json');
      let body = '';
      for await (const chunk of data) {
        body += chunk;
      }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/sparql-results+json' }, body });
    });
  }
  return { sent, orcid };
}

const status = (page: Page, title: string): Promise<string | null> =>
  page.locator('.orcid-works tr', { hasText: title }).getAttribute('data-status');

test('checks the works of an ORCID record against both Wikidata graphs', async({ page }) => {
  const { sent, orcid } = await mockSources(page);
  await page.goto('./#/orcid');
  await page.locator('.orcid-form input').fill(`https://orcid.org/${ORCID}`);
  await page.locator('.orcid-form button').click();
  await expect(page).toHaveURL(new RegExp(`#/orcid/${ORCID}$`, 'u'));
  await expect(page.locator('main.orcid')).toHaveAttribute('data-state', 'done');

  await expect(page.locator('main.orcid h2').first()).toContainText('Josiah Carberry');
  await expect(page.locator('.orcid-summary')).toHaveText(
    '6 works in the ORCID record, 5 with a DOI. On Wikidata: 4, of which 2 with you as author (P50) (Q900) and 2 without. ' +
    'Not on Wikidata: 1. Wikidata lists 5 works with you as author, of which 2 are not in the ORCID record.',
  );
  expect(await status(page, 'with its author linked')).toBe('linked');
  expect(await status(page, 'in the main graph')).toBe('linked');
  expect(await status(page, 'without its author linked')).toBe('unlinked');
  expect(await status(page, 'two DOIs')).toBe('unlinked');
  expect(await status(page, 'not on Wikidata')).toBe('missing');
  expect(await status(page, 'without a DOI')).toBe('no-doi');
  await expect(page.locator('.orcid-works tr', { hasText: 'two DOIs' }).locator('a[href$="/wiki/Q1004"]')).toHaveCount(1);
  // DOIs as the record writes them, although they are compared in upper case
  await expect(page.locator('.orcid-works tr', { hasText: 'with its author linked' }).locator('td').nth(1)).toHaveText('10.1000/linked');

  // Works with Q900 as author that the record has neither by DOI (Q1001, Q1003) nor by title (Q1006)
  expect(await page.locator('.orcid-authored tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-item')).sort()))
    .toEqual([ 'Q1005', 'Q1007' ]);
  await expect(page.locator('.orcid-authored tr[data-item="Q1005"]')).toContainText('An article only on Wikidata10.1000/ONLYWD');

  await page.locator('.orcid-filter select').selectOption('missing');
  await expect(page.locator('.orcid-works tbody tr')).toHaveCount(1);

  // One download of the record for the three queries over it, and a few requests per graph, none of them unbound
  expect(orcid).toHaveLength(1);
  expect(sent.filter(s => unboundedQuery(s.query))).toEqual([]);
  expect(sent.length).toBeLessThanOrEqual(20);
  for (const graph of Object.keys(endpoints)) {
    expect(sent.filter(s => s.graph === graph && /P356/u.test(s.query) && /VALUES/u.test(s.query)).length).toBeGreaterThan(0);
    expect(sent.filter(s => s.graph === graph && /P50>/u.test(s.query) && /VALUES \?author/u.test(s.query)).length).toBe(1);
  }
  await expect(page.locator('.orcid-requests tr[data-host="pub.orcid.org"] td').nth(1)).toHaveText('1');
});

test('refuses an iD with a wrong check digit, without any request', async({ page }) => {
  const { sent, orcid } = await mockSources(page);
  await page.goto('./#/orcid/0000-0002-1825-0098');
  await expect(page.locator('main.orcid')).toHaveAttribute('data-state', 'invalid');
  await expect(page.locator('main.orcid .notice')).toContainText('not a valid ORCID iD');
  expect(orcid).toEqual([]);
  expect(sent).toEqual([]);
});

test('still lists the works when Wikidata cannot be reached', async({ page }) => {
  await mockSources(page, { wikidata: false });
  await page.goto(`./#/orcid/${ORCID}`);
  await expect(page.locator('main.orcid')).toHaveAttribute('data-state', 'done');
  await expect(page.locator('main.orcid .notice')).toContainText('Wikidata could not be checked');
  await expect(page.locator('.orcid-works tbody tr')).toHaveCount(6);
  await expect(page.locator('.orcid-works tr[data-status="missing"]')).toHaveCount(0);
  await expect(page.locator('.orcid-works tr[data-status="unknown"]')).toHaveCount(5);
  await expect(page.locator('.orcid-summary')).not.toContainText('Wikidata lists');
  await expect(page.locator('.orcid-authored')).toHaveCount(0);
});
