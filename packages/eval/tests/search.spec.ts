import { expect, test } from '@playwright/test';
import { blockWikidata } from './helpers.ts';

test.beforeEach(async({ page }) => {
  await blockWikidata(page);
});

test('typing part of a label suggests matching entities', async({ page }) => {
  await page.goto('./');
  await page.getByRole('searchbox').pressSequentially('Wikida', { delay: 50 });
  await expect(page.locator('.suggestions li[data-id="Q1"]')).toBeVisible();
});

test('an alias finds its entity', async({ page }) => {
  await page.goto('./');
  await page.getByRole('searchbox').fill('Wikibase instance');
  await expect(page.locator('.suggestions li[data-id="Q10"]')).toBeVisible();
});

test('typing an ID jumps straight to it', async({ page }) => {
  await page.goto('./');
  await page.getByRole('searchbox').fill('p36');
  await expect(page.locator('.suggestions li').first()).toContainText('Go to P36');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL(/#\/entity\/P36$/u);
});
