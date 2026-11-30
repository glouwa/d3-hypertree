// Opens a page and prints its console errors and whether window.harness appears.
//   node probe.mjs <url> [expression]
import { chromium } from '@playwright/test'

const [url, expr = 'typeof window.harness'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage()
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text()) })
page.on('pageerror', e => console.log('[pageerror]', e.message))
page.on('requestfailed', r => console.log('[failed]', r.url()))
page.on('response', r => { if (r.status() >= 400) console.log(`[${r.status()}]`, r.url()) })
await page.goto(url)
await page.waitForTimeout(3000)
console.log('result:', await page.evaluate(expr).catch(e => 'evaluate failed: ' + e.message))
await browser.close()
