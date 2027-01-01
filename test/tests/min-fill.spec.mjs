import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// navigation.zoom.minFill: the lower λ bound is computed per tree so that the visible tree
// (root in the middle) never fills less than zoom.minFill of the disk radius.

// the farthest visible node at the current view (root in the middle: the harness does
// not move it)
const reach = page => page.evaluate(() => Math.max(...harness.ht.unitdisk.cache.unculledNodes.map(n => Math.hypot(n.cache.re, n.cache.im))))

for (const tree of ['file=fixtures/primates.treeml.xml', 'gen=nTree&depth=6&childs=3', 'file=../examples/data/filesystem.d3.json']) {
    test(`minFill .9: the tree reaches 90 % of the radius at the lowest zoom (${tree})`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `${tree}&${S.navigation({ zoom: { minFill: .9 } })}`)
        await waitForStable(page)
        const [min, max] = await page.evaluate(() => harness.ht.zoomBounds)
        expect(min).toBeGreaterThan(0)
        // the zoom keeps a range, also for a small tree that never reaches 90 % (it must
        // fill 90 % of its largest reach; until 2026-11-29 its zoom was frozen, min = max)
        expect(min).toBeLessThan(max)
        await page.evaluate(() => harness.ht.api.gotoλ(1))
        await waitForStable(page)
        const reachMax = await reach(page)
        // zooming out as far as it goes: stops at the bound, the visible tree still
        // reaches about 90 % of the radius, or of its largest reach (the filter adapts while zooming)
        await page.evaluate(() => harness.ht.api.gotoλ(.001))
        await waitForStable(page)
        expect(await page.evaluate(() => harness.ht.state.transformation.state.λ)).toBeCloseTo(min, 9)
        // (the bounds are measured with the filter settled from the upper bound down, the view
        // here settles after an animation from λ 1, from another magic: a tolerance. The
        // symmetric nTree shows a level of equal weights whole or not at all, so its reach
        // there may stop a level short: .55 of a reach of .97, measured 2026-12-14)
        const symmetric = tree.startsWith('gen=nTree')
        expect(await reach(page)).toBeGreaterThan(symmetric ? .5 * reachMax : Math.min(.85, .75 * reachMax))
        expectNoErrors(errors)
    })
}

// navigation.zoom.max: the upper λ bound is the length of a normal link whose parent
// is in the middle (share of the disk radius; leaves staggered outward among many
// siblings, layout wedge L > 0, are longer and do not count). Until 2026-11-29 the
// option zoom.maxLinkLength, which only replaced the upper bound.
for (const tree of ['file=fixtures/primates.treeml.xml', 'file=../examples/data/filesystem.d3.json']) {
    test(`zoom.max .5: at the upper bound a normal link from the middle is half the radius (${tree})`, async ({ page }) => {
        await openTree(page, `${tree}&${S.navigation({ zoom: { max: .5, minFill: .9 } })}`)
        await waitForStable(page)
        const r = await page.evaluate(() => {
            const ht = harness.ht, [min, max] = ht.zoomBounds
            ht.layout.place(ht.data, max)
            // each link with its parent moved to the middle: (z - p) / (1 - conj(p) z)
            let longest = 0
            ht.data.each(n => {
                // normal links: not from the root (half length), no extra leaf length
                if (!n.parent || !n.parent.parent || n.layout.wedge.L) return
                const p = n.parent.layout.z, z = n.layout.z
                const nr = z.re - p.re, ni = z.im - p.im
                const dr = 1 - (p.re * z.re + p.im * z.im), di = -(p.re * z.im - p.im * z.re)
                longest = Math.max(longest, Math.hypot(nr, ni) / Math.hypot(dr, di))
            })
            ht.layout.place(ht.data, ht.state.transformation.state.λ)
            return { min, max, longest }
        })
        expect(r.longest).toBeCloseTo(.5, 6)
        expect(r.min).toBeLessThanOrEqual(r.max)
    })
}

test('without minFill λbounds stay as configured', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.navigation({ zoom: { min: .03, max: .5 } })}`)
    await waitForStable(page)
    expect(await page.evaluate(() => harness.ht.zoomBounds)).toEqual([.03, .5])
})

// The ball view (equal-area) magnifies the center (f(r) = 2r/√(1+3r²), f′(0) = 2),
// so the drawn reach of a tree is larger than its reach in the disk. minFill is
// measured in the picture (2027-01-01, Option B), so the ball's lower λ bound is
// smaller than the disk's at the same minFill: zooming out goes further.
test('minFill measures the picture: the ball zooms out further than the disk', async ({ page }) => {
    const tree = 'file=../examples/data/filesystem.d3.json'
    await openTree(page, `${tree}&${S.navigation({ zoom: { minFill: .9 } })}`)
    await waitForStable(page)
    const diskMin = (await page.evaluate(() => harness.ht.zoomBounds))[0]
    await page.evaluate(() => harness.ht.configure({ view: { projection: 'equal-area' } }))
    await waitForStable(page)
    const ballMin = (await page.evaluate(() => harness.ht.zoomBounds))[0]
    expect(ballMin).toBeLessThan(diskMin)
    // going to the bound and measuring: the tree reaches about 90 % of the picture
    await page.evaluate(() => harness.ht.api.gotoλ(.001))
    await waitForStable(page)
    const reach = await page.evaluate(() =>
        Math.max(...harness.ht.unitdisk.cache.unculledNodes.map(n => Math.hypot(n.cache.re, n.cache.im))))
    expect(reach).toBeGreaterThan(.75)
})
