import { defineConfig } from '@playwright/test';
import { USER_AGENT } from './scripts/common.ts';

const port = Number(process.env.SWR_PORT ?? 4180);

export default defineConfig({
  testDir: 'tests',
  timeout: 120_000,
  workers: Number(process.env.SWR_WORKERS ?? 2),
  reporter: [ [ 'list' ] ],
  use: {
    baseURL: process.env.SWR_BASE_URL ?? `http://localhost:${port}/`,
    userAgent: USER_AGENT,
    trace: 'off',
  },
  webServer: process.env.SWR_BASE_URL ? undefined : {
    command: `node serve.mjs ../app/dist ${port}`,
    port,
    reuseExistingServer: true,
  },
});
