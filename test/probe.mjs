// Opens a page in Edge and prints what a look at the browser's developer tools would show:
// console errors and warnings, failed requests, and the value of an expression.
//
//   node probe.mjs <url> [expression]     the expression's value (default: typeof window.harness)
//   node probe.mjs <url> --fonts          the font requests with status and content type
//                                         (a font answered with a page is the server's fallback)
import { chromium } from '@playwright/test'

const args = process.argv.slice(2)
const fonts = args.includes('--fonts')
const [url, expr = 'typeof window.harness'] = args.filter(a => a !== '--fonts')
if (!url) { console.error('usage: node probe.mjs <url> [expression | --fonts]'); process.exit(2) }

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage()
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text()) })
page.on('pageerror', e => console.log('[pageerror]', e.message))
page.on('requestfailed', r => console.log('[failed]', r.url()))
page.on('response', r => {
    if (r.status() >= 400) console.log(`[${r.status()}]`, r.url())
    if (fonts && (/\.(ttf|woff2?|otf)(\?|$)/.test(r.url()) || r.request().resourceType() === 'font'))
        console.log('[font]', r.status(), r.headers()['content-type'], r.url())
})
await page.goto(url)
await page.waitForTimeout(fonts ? 4000 : 3000)
if (!fonts) console.log('result:', await page.evaluate(expr).catch(e => 'evaluate failed: ' + e.message))
await browser.close()
