import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';

export interface Fixture {
  id: string;
  label?: string;
  features: string[];
  statements: number;
  qualifiers: number;
  references: number;
  liveRevision: number;
  snapshotRevision?: number;
}

export const fixtures: Fixture[] = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/entities.json'), 'utf8'),
).fixtures;

/** Makes the Wikidata endpoint unreachable for this page. */
export async function blockWikidata(page: Page): Promise<void> {
  await page.route(/query\.wikidata\.org/u, route => route.abort('connectionrefused'));
}

export async function counts(page: Page): Promise<{ statements: number; qualifiers: number; references: number }> {
  return page.evaluate(() => ({
    statements: document.querySelectorAll('.statement').length,
    qualifiers: document.querySelectorAll('.qualifier-value').length,
    references: document.querySelectorAll('.reference').length,
  }));
}
