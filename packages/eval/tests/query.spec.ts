import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { unboundedQuery } from '../../app/src/guard.ts';
import { blockWikidata } from './helpers.ts';

// Expected values were counted in the snapshot's N-Triples with grep, not with the app's engine.
const snapshotExamples = [
  { id: 'sites-per-host', rows: 11, first: [ 'Q8', 'Wikibase Cloud', '2334' ] },
  { id: 'mediawiki-versions', rows: 61, first: [ '1.43.5', '2018' ] },
  { id: 'extensions', rows: 20, first: [ 'Q100', 'Wikibase Repository', '34' ] },
  { id: 'sites-per-year', rows: 19 },
  { id: 'most-linked', rows: 15, first: [ 'Q1', 'Wikidata', '304' ] },
  { id: 'availability', rows: 4, first: [ 'Q54', 'online', '2531' ] },
  { id: 'construct-entity', rows: 870 },
];

async function run(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('main.query')).toHaveAttribute('data-state', /^(ready|error)$/u, { timeout: 60_000 });
}

async function firstRow(page: Page): Promise<string[]> {
  return page.locator('main.query tbody tr').first().locator('td').allTextContents();
}

for (const mode of [ 'memory', 'ranges' ]) {
  test.describe(`snapshot in ${mode}`, () => {
    for (const example of snapshotExamples) {
      test(`example ${example.id} matches the N-Triples`, async({ page }) => {
        await blockWikidata(page);
        await page.goto(`./${mode === 'ranges' ? '?snapshot=ranges' : ''}#/query`);
        await page.locator('main.query select').selectOption(example.id);
        await run(page);
        await expect(page.locator('main.query')).toHaveAttribute('data-state', 'ready');
        await expect(page.locator('main.query')).toHaveAttribute('data-rows', String(example.rows));
        if (example.first) {
          const cells = await firstRow(page);
          example.first.forEach((value, i) => expect(cells[i]).toContain(value));
        }
      });
    }
  });
}

test('the query page is not part of the entry chunk and loads only when opened', async({ page }) => {
  await blockWikidata(page);
  const scripts: string[] = [];
  page.on('request', r => r.resourceType() === 'script' && scripts.push(new URL(r.url()).pathname));
  await page.goto('./#/entity/Q10');
  await expect(page.locator('main')).toHaveAttribute('data-ready', 'true');
  expect(scripts.filter(s => s.includes('QueryPage'))).toEqual([]);
  await page.locator('header .query-link').click();
  await expect(page.locator('main.query select')).toBeVisible();
  expect(scripts.filter(s => s.includes('QueryPage'))).toHaveLength(1);
});

test('the in-memory snapshot is downloaded once and later queries send no requests', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/query');
  await run(page);
  const hdt = (): Promise<string[]> => page.evaluate(() => window.__swr.requests.filter(r => r.source === 'hdt').map(r => r.url));
  expect((await hdt()).map(u => u.split('/').pop()).sort()).toEqual([ 'data.hdt', 'data.hdt.index.v1-1' ]);
  await page.locator('main.query select').selectOption('most-linked');
  await run(page);
  await expect(page.locator('.query-stats')).toContainText('Requests: none');
  expect(await hdt()).toHaveLength(2);
});

test('a query in the link is loaded, and running a query puts it in the link', async({ page }) => {
  await blockWikidata(page);
  const query = 'ASK { <https://wikibase.world/entity/Q1> <https://wikibase.world/prop/direct/P3> <https://wikibase.world/entity/Q10> }';
  await page.goto(`./#/query?q=${encodeURIComponent(query)}`);
  await expect(page.locator('main.query textarea')).toHaveValue(query);
  await run(page);
  await expect(page.locator('.ask-result')).toHaveText('true');
  const other = 'SELECT * WHERE { ?s ?p ?o } LIMIT 3';
  await page.locator('main.query textarea').fill(other);
  await run(page);
  await expect(page.locator('main.query')).toHaveAttribute('data-rows', '3');
  expect(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q')).toBe(other);
});

test('rows beyond the limit are not shown, and the CSV download has all of them', async({ page }) => {
  await blockWikidata(page);
  await page.goto(`./#/query?q=${encodeURIComponent('SELECT ?s WHERE { ?s <https://wikibase.world/prop/direct/P3> ?o }')}`);
  await run(page);
  await expect(page.locator('main.query')).toHaveAttribute('data-rows', '1000');
  await expect(page.locator('.query-stats')).toContainText('the first 1000');
  const [ download ] = await Promise.all([ page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click() ]);
  const text = await (await download.createReadStream()).toArray();
  const lines = Buffer.concat(text).toString('utf8').trim().split(/\r?\n/u);
  expect(lines[0]).toBe('s');
  // P3 statements, counted in the N-Triples.
  expect(lines.length - 1).toBe(3170);
});

test('a CONSTRUCT result downloads as Turtle', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/query');
  await page.locator('main.query select').selectOption('construct-entity');
  await run(page);
  const [ download ] = await Promise.all([ page.waitForEvent('download'), page.getByRole('button', { name: 'Download Turtle' }).click() ]);
  expect(download.suggestedFilename()).toBe('query.ttl');
  const text = Buffer.concat(await (await download.createReadStream()).toArray()).toString('utf8');
  expect(text).toContain('<https://wikibase.world/entity/Q1>');
});

test('a query without Wikidata sends nothing to Wikidata', async({ page }) => {
  const wikidata: string[] = [];
  await page.route(/query\.wikidata\.org/u, route => {
    wikidata.push(route.request().url());
    return route.abort('connectionrefused');
  });
  await page.goto('./#/query');
  await page.locator('main.query select').selectOption('extensions');
  await run(page);
  await expect(page.locator('main.query')).toHaveAttribute('data-state', 'ready');
  expect(wikidata).toEqual([]);
});

// With the ASK checks failing, Comunica may also send snapshot patterns to Wikidata, bound per row, but never unbound.
test('a federated example fails with a message when Wikidata cannot be reached, and sends no unbound query', async({ page }) => {
  const queries: string[] = [];
  await page.route(/query\.wikidata\.org/u, route => {
    queries.push(new URL(route.request().url()).searchParams.get('query') ?? '');
    return route.abort('connectionrefused');
  });
  await page.goto('./#/query');
  await page.locator('main.query select').selectOption('inception-check');
  await expect(page.locator('main.query input[type="checkbox"]')).toBeChecked();
  await run(page);
  await expect(page.locator('main.query')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('main.query .notice')).not.toBeEmpty();
  expect(queries.length).toBeGreaterThan(0);
  expect(queries.filter(unboundedQuery)).toEqual([]);
});

test('Stop ends a running query and the next one runs normally', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/query');
  await run(page);
  await page.locator('main.query select').selectOption('property-usage');
  await page.getByRole('button', { name: 'Run' }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('main.query')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('.query-stats')).toContainText('stopped before the end');
  await page.locator('main.query select').selectOption('availability');
  await run(page);
  await expect(page.locator('main.query')).toHaveAttribute('data-rows', '4');
});

test('the page switches between the snapshot in memory and range requests, keeping other parameters', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./?backend=b#/query');
  await page.getByRole('link', { name: 'read it with range requests' }).click();
  await expect(page).toHaveURL(/\?backend=b&snapshot=ranges#\/query$/u);
  await run(page);
  const hdt = await page.evaluate(() => window.__swr.requests.filter(r => r.source === 'hdt' && r.range).length);
  expect(hdt).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Download it once instead' }).click();
  await expect(page).toHaveURL(/\?backend=b#\/query/u);
});

test('the example menu shows the loaded example, and clears when the query is edited', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/query');
  const menu = page.locator('main.query select');
  await expect(menu).toHaveValue('sites-per-host');
  await menu.selectOption('most-linked');
  await page.locator('main.query textarea').press('End');
  await page.locator('main.query textarea').pressSequentially(' ');
  await expect(menu).toHaveValue('');
});
