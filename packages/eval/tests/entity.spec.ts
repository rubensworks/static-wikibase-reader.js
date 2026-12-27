import { expect, test } from '@playwright/test';
import { blockWikidata, counts, fixtures } from './helpers.ts';

// The local read view never depends on Wikidata, so these tests run with it blocked.
for (const backend of [ 'a', 'b' ]) {
  test.describe(`backend ${backend}`, () => {
    for (const fixture of fixtures) {
      test(`${fixture.id} matches live statement, qualifier and reference counts`, async({ page }) => {
        await blockWikidata(page);
        await page.goto(`./?backend=${backend}#/entity/${fixture.id}`);
        await expect(page.locator(`main[data-entity="${fixture.id}"]`)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
        if (fixture.label) {
          await expect(page.locator('h1')).toContainText(fixture.label);
        }
        expect(await counts(page)).toEqual({
          statements: fixture.statements,
          qualifiers: fixture.qualifiers,
          references: fixture.references,
        });
      });
    }
  });
}

test('a redirected item resolves to its target', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/entity/Q47');
  await expect(page).toHaveURL(/#\/entity\/Q24$/u);
  await expect(page.locator('main[data-entity="Q24"]')).toHaveAttribute('data-ready', 'true');
});

test('a property page shows its datatype', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/entity/P36');
  await expect(page.locator('.datatype')).toContainText('ExternalId');
});

test('backend A loads one entity document per page', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/entity/Q10');
  await expect(page.locator('main')).toHaveAttribute('data-ready', 'true');
  const summary = await page.evaluate(() => window.__swr.summary());
  expect(summary['entity-doc'].requests).toBe(1);
  expect(summary.hdt).toBeUndefined();
});

test('backend A reads an entity without a Wikidata link without loading the query engine', async({ page }) => {
  await blockWikidata(page);
  const scripts: string[] = [];
  page.on('request', r => r.resourceType() === 'script' && scripts.push(new URL(r.url()).pathname));
  await page.goto('./#/entity/Q10');
  await expect(page.locator('main')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.wikidata')).toHaveAttribute('data-wikidata', 'none');
  expect(scripts.some(s => s.includes('/assets/'))).toBe(true);
  expect(scripts.filter(s => /\/comunica-[\w-]+\.js$/u.test(s))).toEqual([]);
});

test('navigating in the app never shows the previous entity under the new ID', async({ page }) => {
  await blockWikidata(page);
  await page.goto('./#/entity/Q1');
  await expect(page.locator('main[data-entity="Q1"]')).toHaveAttribute('data-ready', 'true');
  const states = await page.evaluate(() => new Promise<string[]>(resolve => {
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      const main = document.querySelector<HTMLElement>('main')!;
      seen.push(`${main.dataset.entity} ${main.dataset.ready} ${main.dataset.statements ?? ''}`);
      if (main.dataset.entity === 'Q10' && main.dataset.ready === 'true') {
        observer.disconnect();
        resolve(seen);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    location.hash = '#/entity/Q10';
  }));
  const q10 = fixtures.find(f => f.id === 'Q10')!;
  expect(states.filter(s => s.startsWith('Q10 true')).every(s => s === `Q10 true ${q10.statements}`)).toBe(true);
});

for (const backend of [ 'a', 'b' ]) {
  test(`an entity outside the snapshot says so on backend ${backend}`, async({ page }) => {
    await blockWikidata(page);
    await page.goto(`./?backend=${backend}#/entity/Q999999`);
    await expect(page.locator('main[data-entity="Q999999"]')).toHaveAttribute('data-ready', 'error', { timeout: 60_000 });
    await expect(page.locator('main .notice')).toContainText('not in the snapshot');
  });
}
