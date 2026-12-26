// A screenshot of the test harness, for a look at what a configuration draws.
//
//   node shot.mjs "<query>" <file.png> [expression]
//
// query: the harness' URL parameters (gen=nTree&depth=6&childs=2&stack=…, as the tests give
// them); expression: evaluated in the page after the tree is loaded and before the shot (an
// async function body, harness and hyt in scope), e.g. "await harness.ht.api.gotoλ(.3)".
// Prints what the expression returned. Starts the test server itself when none is running.
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [query, file, expression] = process.argv.slice(2)
if (!query || !file) { console.error('usage: node shot.mjs "<query>" <file.png> [expression]'); process.exit(2) }

const port = 4180, base = `http://localhost:${port}/test/harness.html`
const up = async ()=> { try { return (await fetch(base)).ok } catch { return false } }
let server = null
if (!await up()) {
    server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(port)], { stdio: 'ignore' })
    for (let i = 0; i < 50 && !await up(); i++) await new Promise(r => setTimeout(r, 100))
}

const browser = await chromium.launch({ channel: 'msedge' })
try {
    const page = await browser.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1 })
    page.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text()) })
    page.on('pageerror', e => console.log('[pageerror]', e.message))
    await page.goto(`${base}?${query}`)
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
    await page.waitForTimeout(800)
    if (expression) {
        const result = await page.evaluate(src => new (Object.getPrototypeOf(async function () {}).constructor)(src)(), expression)
        if (result !== undefined) console.log(JSON.stringify(result))
        await page.waitForTimeout(800)
    }
    await page.locator('#tree').screenshot({ path: file })
}
finally {
    await browser.close()
    if (server) server.kill()
}
