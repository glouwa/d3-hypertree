import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, expectPlausibleScene, S } from './helpers.mjs'

// Every preset the stack can name (test/config.js presetNames: the library's and the
// playground's) opens on its own and in a typical pair: a plausible scene, no errors. New
// presets are covered without a test of their own. (An application's presets are its own
// tests' business; until 2026-11-30 the library kept a copy of hypertree-of-life's.)

const tree = 'gen=nTree&depth=5&childs=3&labels=1&icons=1&values=1'

test('every preset opens on its own: a plausible scene, no errors', async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto(`harness.html?${tree}`)
    await page.waitForFunction(() => window.hypertreeConfig)
    const names = await page.evaluate(() => { const n = hypertreeConfig.presetNames(); return [...n.library, ...n.app] })
    expect(names.length).toBeGreaterThan(4)
    for (const name of names) {
        const errors = collectErrors(page)
        await openTree(page, `${tree}&${S.stack(S.preset(name))}`)
        expect(await page.evaluate(() => harness.scene().nodes.length), name).toBeGreaterThan(5)
        await expectPlausibleScene(page)
        expectNoErrors(errors)
    }
})

// presets made to be stacked
const PAIRS = [
    ['infovis', 'highlight.marker'],
    ['infovis.files', 'highlight.cell'],
    ['playground', 'infovis.emoji'],
]
for (const pair of PAIRS) {
    test(`stacked presets: ${pair.join(' + ')}`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `${tree}&${S.stack(...pair.map(n => S.preset(n)))}`)
        const names = await page.evaluate(() => hypertreeConfig.parseStack(new URLSearchParams(location.search)).map(e => e.name))
        expect(names).toEqual(pair)
        expect(await page.evaluate(() => harness.scene().nodes.length)).toBeGreaterThan(5)
        await expectPlausibleScene(page)
        expectNoErrors(errors)
    })
}
