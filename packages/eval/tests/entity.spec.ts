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
