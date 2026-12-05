import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// filter.culling.minAngle (2026-12-05): siblings closer than the angle (their links at their
// parent: the geodesics, curvature 1; their direction at p is arg((c − p) / (1 − p̄ c))) are
// drawn once, the lighter one hidden with its subtree; its
// parent has hidden children; the nodes on the way to the center node stay.
const TREE = `gen=nTree&depth=5&childs=6&${S.filter({ culling: { weightFilter: null } })}`

// the smallest angle between two visible siblings, in degrees, and what minAngle hid
const stats = page => page.evaluate(() => {
    const c = harness.ht.unitdisk.cache, nodes = c.unculledNodes
    const visible = new Set(nodes)
    let smallest = Infinity
    const byParent = new Map()
    for (const n of nodes) if (n.parent && visible.has(n.parent)) { if (!byParent.has(n.parent)) byParent.set(n.parent, []); byParent.get(n.parent).push(n) }
    for (const [p, list] of byParent) {
        const a = list.map(n => { const px = p.cache.re, py = p.cache.im, cx = n.cache.re, cy = n.cache.im; let v = Math.atan2(cy - py, cx - px) - Math.atan2(-(px * cy - py * cx), 1 - (px * cx + py * cy)); while (v <= -Math.PI) v += 2 * Math.PI; while (v > Math.PI) v -= 2 * Math.PI; return v }).sort((x, y) => x - y)
        for (let i = 1; i < a.length; i++) smallest = Math.min(smallest, (a[i] - a[i - 1]) * 180 / Math.PI)
    }
    const onPath = c.centerPath.filter(n => n.parent)
    return { visible: nodes.length, smallest, culled: c.angleCulled || 0, innerVisible: nodes.filter(n => n.children && n.children.length).length,
             pathVisible: onPath.every(n => visible.has(n) || n === c.startNode),
             lazyParents: nodes.filter(n => n.hasOutChildren).length }
})

test('culling minAngle: no two visible siblings closer than the angle; the lighter ones hidden, the center path stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const off = await stats(page)
    await page.evaluate(() => { harness.ht.configure({ filter: { culling: { minAngle: 3 } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const on = await stats(page)
    // zoomed in on a node: the way to it stays even where its siblings crowd
    await page.evaluate(async () => { const n = harness.ht.data.descendants().filter(n => n.depth === 4)[37]; await harness.ht.api.gotoNode(n) })
    await waitForStable(page)
    const moved = await stats(page)
    expect(off.smallest).toBeLessThan(3)                 // the tree has siblings closer than 3°
    expect(on.culled).toBeGreaterThan(0)
    expect(on.visible).toBeLessThan(off.visible)
    expect(on.smallest).toBeGreaterThanOrEqual(3 - 1e-9)
    expect(on.lazyParents).toBeGreaterThan(off.lazyParents)
    expect(moved.smallest).toBeGreaterThanOrEqual(3 - 1e-9)
    expect(moved.pathVisible).toBe(true)
    // a function of the parent: none inside radius .5, 3° beyond
    const perParent = await page.evaluate(() => {
        const ht = harness.ht
        ht.configure({ filter: { culling: { minAngle: p => p.cachep.r < .5 ? 0 : 3 } } }); ht.drawDetailFrame()
        const c = ht.unitdisk.cache, visible = new Set(c.unculledNodes)
        const smallest = { inner: Infinity, outer: Infinity }
        const byParent = new Map()
        for (const n of c.unculledNodes) if (n.parent && visible.has(n.parent)) { if (!byParent.has(n.parent)) byParent.set(n.parent, []); byParent.get(n.parent).push(n) }
        for (const [p, list] of byParent) {
            const a = list.map(n => { const px = p.cache.re, py = p.cache.im, cx = n.cache.re, cy = n.cache.im; let v = Math.atan2(cy - py, cx - px) - Math.atan2(-(px * cy - py * cx), 1 - (px * cx + py * cy)); while (v <= -Math.PI) v += 2 * Math.PI; while (v > Math.PI) v -= 2 * Math.PI; return v }).sort((x, y) => x - y)
            const k = p.cachep.r < .5 ? 'inner' : 'outer'
            for (let i = 1; i < a.length; i++) smallest[k] = Math.min(smallest[k], (a[i] - a[i - 1]) * 180 / Math.PI)
        }
        return smallest
    })
    expect(perParent.outer).toBeGreaterThanOrEqual(3 - 1e-9)
    // angleWeightRatio: the siblings of the generated tree weigh the same, so within a ratio of
    // 1 the inner nodes all stay (as many as with the angle off); the leaves are never
    // protected and still thin out (compared at this view: zoomed in, the culling radius hides
    // part of the tree)
    await page.evaluate(() => { harness.ht.configure({ filter: { culling: { minAngle: null } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const offHere = await stats(page)
    await page.evaluate(() => { harness.ht.configure({ filter: { culling: { minAngle: 3, angleWeightRatio: 1 } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const alike = await stats(page)
    expect(alike.innerVisible).toBe(offHere.innerVisible)
    expect(alike.culled).toBeGreaterThan(0)
    expect(alike.visible).toBeLessThan(offHere.visible)
    await page.evaluate(() => { harness.ht.configure({ filter: { culling: { angleWeightRatio: null } } }) })
    // off again: the same as before
    await page.evaluate(() => { harness.ht.configure({ filter: { culling: { minAngle: null } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    expect((await stats(page)).culled).toBe(0)
    expectNoErrors(errors)
})

// angleRatioAbove: with the weight filter on, the ratio protects only the branches above its
// threshold; far above it (a huge factor) nothing is protected and the inner nodes thin out
// as without the ratio
const FILTERED = `gen=nTree&depth=5&childs=6&${S.filter({ culling: { weightFilter: { visibleNodes: { min: 60, max: 120 } } } })}`

test('culling angleRatioAbove: the ratio protects only above the weight filter\'s threshold', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, FILTERED)
    await waitForStable(page)
    const set = o => page.evaluate(o => { harness.ht.configure({ filter: { culling: o } }); harness.ht.drawDetailFrame() }, o).then(() => page.waitForTimeout(300))
    // (a wide angle: with 60–120 visible nodes the siblings lie far apart)
    await set({ minAngle: 25 })
    const plain = await stats(page)
    await set({ minAngle: 25, angleWeightRatio: 1, angleRatioAbove: null })
    const everywhere = await stats(page)
    await set({ minAngle: 25, angleWeightRatio: 1, angleRatioAbove: 1e9 })
    const nowhere = await stats(page)
    expect(plain.culled).toBeGreaterThan(0)
    expect(everywhere.innerVisible).toBeGreaterThan(plain.innerVisible)   // the ratio keeps inner siblings
    expect(nowhere.innerVisible).toBe(plain.innerVisible)                 // above a level no branch reaches: as without it
    expectNoErrors(errors)
})
