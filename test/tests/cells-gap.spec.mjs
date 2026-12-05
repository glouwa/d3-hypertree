import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// Layer cells, option gap (2026-12-04): each cell shrunk by half the gap on every side, so
// the background shows between the cells; a CSS pixel size stays the same on the screen.
const TREE = `gen=nTree&depth=5&childs=3&${S.layers({ cells: { invisible: false, hideOnDrag: false } })}`

const cellStats = page => page.evaluate(() => {
    const area = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1] } return Math.abs(a) / 2 }
    const polys = [...document.querySelectorAll('#cells polygon')].map(e => (e.getAttribute('points') || '').trim().split(/\s+/).filter(Boolean).map(s => s.split(',').map(Number)))
    // the distance between two neighbouring cells: the nearest corners of the first cell's
    // neighbours (with a gap no corner of another cell touches it)
    const drawn = polys.filter(p => p.length >= 3)
    let nearest = Infinity
    const a = drawn[0]
    for (const b of drawn.slice(1)) for (const p of a) for (const q of b) nearest = Math.min(nearest, Math.hypot(p[0] - q[0], p[1] - q[1]))
    const m = document.querySelector('.unitDisc').getScreenCTM()
    return { cells: polys.length, drawn: drawn.length, area: drawn.reduce((s, p) => s + area(p), 0), nearest, unitPerPx: 1 / Math.hypot(m.a, m.b) }
})

test('cells gap: the cells shrink by half the gap on every side; a pixel gap is the same on the screen', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const none = await cellStats(page)
    await page.evaluate(() => { harness.ht.configure({ layers: { options: { cells: { gap: '6px' } } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const px = await cellStats(page)
    await page.evaluate(() => { harness.ht.configure({ layers: { options: { cells: { gap: d => d.data.depth === 1 ? .02 : 0 } } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const some = await cellStats(page)
    expect(none.cells).toBeGreaterThan(20)
    expect(none.nearest).toBeLessThan(1e-6)                       // without a gap neighbours share corners
    expect(px.area).toBeLessThan(none.area * .97)                 // with one every cell is smaller
    expect(px.area).toBeGreaterThan(none.area * .3)
    // the gap between two neighbours at least the gap (corners are farther apart than the
    // edges), in disk units of 6 px
    expect(px.nearest).toBeGreaterThan(6 * px.unitPerPx * .99)
    // a function of the cell: only some cells shrink
    expect(some.area).toBeLessThan(none.area)
    expect(some.area).toBeGreaterThan(px.area)
    expectNoErrors(errors)
})
