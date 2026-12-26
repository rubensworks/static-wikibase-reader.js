import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const lists = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../config/instance.json'), 'utf8')).lists;

for (const list of lists) {
  test(`F3: ${list.id} joins the snapshot with Wikidata in one query`, async({ page }) => {
    await page.goto(`./#/list/${list.id}`);
    await expect(page.locator('main.list')).toHaveAttribute('data-ready', 'true', { timeout: 90_000 });
    expect(await page.locator('tbody tr').count()).toBeGreaterThan(0);
    const queries = await page.evaluate(() => (window.__swr as any).queries);
    expect(queries.find((q: any) => q.name.startsWith('wikidata-list')).sources).toBe(2);
  });
}

test('what links here comes from data.hdt', async({ page }) => {
  await page.route(/query\.wikidata\.org/u, route => route.abort());
  await page.goto('./?backend=b#/entity/Q10');
  await expect(page.locator('.links')).toHaveAttribute('data-links', 'ready', { timeout: 60_000 });
  expect(await page.locator('.link-list li').count()).toBeGreaterThan(10);
});
