// Lists the font requests of a page with their status and content type.
//   node probe-fonts.mjs <url>
import { chromium } from '@playwright/test'

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage()
page.on('response', r => { if (/\.(ttf|woff2?|otf)(\?|$)/.test(r.url()) || r.request().resourceType() === 'font') console.log(r.status(), r.headers()['content-type'], r.url()) })
await page.goto(process.argv[2])
await page.waitForTimeout(4000)
await browser.close()
