import { defineConfig } from '@playwright/test'
import { cpus } from 'node:os'

const port = 4180

export default defineConfig({
    testDir: './tests',
    timeout: 60_000,
    // the tests are independent: in parallel (CI runners have 4 cores; locally up to 8,
    // at most half the cores). 6.5 min with one worker, 1 min with eight
    fullyParallel: true,
    workers: process.env.CI ? 2 : Math.max(1, Math.min(8, Math.floor(cpus().length / 2))),
    reporter: [['list']],
    expect: {
        // Generated trees render deterministically; keep a tiny margin.
        toHaveScreenshot: { maxDiffPixels: 50, animations: 'disabled' },
    },
    snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
    use: {
        baseURL: `http://localhost:${port}/test/`,
        // Playwright's headless shell (once: npx playwright install chromium-headless-shell).
        // It creates no window per page. The installed Edge does, a hidden one, also when
        // headless: Windows Explorer keeps GDI objects for them and ends itself at 10000
        // (explorer-gdi.ps1 counts them).
        browserName: 'chromium',
        // without it the shell draws WebGL in software
        launchOptions: { args: ['--enable-gpu'] },
        viewport: { width: 900, height: 900 },
        deviceScaleFactor: 1,
    },
    webServer: {
        command: `node serve.mjs ${port}`,
        url: `http://localhost:${port}/test/harness.html`,
        reuseExistingServer: true,
    },
})
