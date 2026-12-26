import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable } from './helpers.mjs'

// The library's default zoom bounds, navigation.zoom.min / max 1/40 / .65. Every other test
// runs with the harness's bounds [1/40, .45] (the default until 2026-11-29, the one their
// scenes were made with); ?zoomDefaults=1 leaves them out.

test('default zoom bounds: [1/40, .65]; a small tree zooms in up to .65', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=5&childs=2&zoomDefaults=1')
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const configured = [ht.args.navigation.zoom.min, ht.args.navigation.zoom.max]
        await ht.api.gotoλ(1)
        return { configured, bounds: ht.zoomBounds, λ: ht.state.transformation.state.λ, from: hyt.whence(ht.provenance, 'navigation.zoom.max') }
    })
    expect(r.configured).toEqual([1/40, .65])
    expect(r.bounds).toEqual([1/40, .65])
    expect(r.λ).toBeCloseTo(.65, 9)
    expect(r.from).toBe('defaults')
    expectNoErrors(errors)
})

test('the harness pins the tests\' zoom bounds to [1/40, .45], below every entry', async ({ page }) => {
    await openTree(page, 'gen=nTree&depth=5&childs=2')
    await waitForStable(page)
    expect(await page.evaluate(() => [harness.ht.zoomBounds, hyt.whence(harness.ht.provenance, 'navigation.zoom.max')])).toEqual([[1/40, .45], 'tests'])
})
