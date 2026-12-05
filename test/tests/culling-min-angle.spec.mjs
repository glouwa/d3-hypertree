import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// filter.culling.minAngle (2026-12-05): siblings closer than the angle (their links at their
// parent: the geodesics, curvature 1; their direction at p is arg((c − p) / (1 − p̄ c))) are
// drawn once, the lighter one hidden with its subtree; its
// parent has hidden children; the nodes on the way to the center node stay.
// (no focus circle: inside it the angle hides nothing, so the angle's own rules show)
const FOCUS = { extension: 0, maxRadius: 0 }
const TREE = `gen=nTree&depth=5&childs=6&${S.filter({ culling: { weightFilter: null }, focus: FOCUS })}`

// the smallest angle between two visible siblings the angle may hide (not exempt: not in
// the focus circle or a child of a node in it, not on the center path), in degrees; the same
// among the inner siblings (both with children); and what minAngle hid
const stats = page => page.evaluate(() => {
    const c = harness.ht.unitdisk.cache, nodes = c.unculledNodes
    const visible = new Set(nodes)
    let smallest = Infinity, smallestInner = Infinity
    const byParent = new Map()
    const exempt = n => n.onCenterPath || n === c.startNode || !n.isOutλ || (n.parent && !n.parent.isOutλ)
    for (const n of nodes) if (n.parent && visible.has(n.parent) && !exempt(n)) { if (!byParent.has(n.parent)) byParent.set(n.parent, []); byParent.get(n.parent).push(n) }
    for (const [p, list] of byParent) {
        const dir = n => { const px = p.cache.re, py = p.cache.im, cx = n.cache.re, cy = n.cache.im; let v = Math.atan2(cy - py, cx - px) - Math.atan2(-(px * cy - py * cx), 1 - (px * cx + py * cy)); while (v <= -Math.PI) v += 2 * Math.PI; while (v > Math.PI) v -= 2 * Math.PI; return v * 180 / Math.PI }
        const a = list.map(n => ({ n, a: dir(n) })).sort((x, y) => x.a - y.a)
        for (let i = 1; i < a.length; i++) {
            const gap = a[i].a - a[i - 1].a
            smallest = Math.min(smallest, gap)
            if (a[i].n.children && a[i].n.children.length && a[i - 1].n.children && a[i - 1].n.children.length) smallestInner = Math.min(smallestInner, gap)
        }
    }
    const onPath = c.centerPath.filter(n => n.parent)
    return { visible: nodes.length, smallest, smallestInner, culled: c.angleCulled || 0, innerVisible: nodes.filter(n => n.children && n.children.length).length,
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
    // inside the focus circle nothing is hidden: a focus circle over the whole disk, and the
    // angle hides nothing
    await page.evaluate(() => { harness.ht.configure({ filter: { focus: { extension: 1000, maxRadius: .99 } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const focused = await stats(page)
    expect(focused.culled).toBe(0)
    expect(focused.visible).toBe(off.visible)              // as with the angle off
    await page.evaluate(f => { harness.ht.configure({ filter: { focus: f } }); harness.ht.drawDetailFrame() }, FOCUS)
    await page.waitForTimeout(300)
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

// angleKeep: a fan of many leaves (a star) with the weight filter on, zoomed in step by step
// (the filter admits leaves one after the other): with the preference the set of shown
// children changes by additions only, no child is swapped for another in one step; without
// it (angleKeep 1) the sweep's chain shifts and children are swapped
const STAR = `gen=star&childs=400&${S.filter({ culling: { weightFilter: { visibleNodes: { min: 60, max: 120 } }, minAngle: 4 }, focus: FOCUS })}`

const swapsWhileZooming = async (page, keep) => {
    await page.evaluate(k => { harness.ht.configure({ filter: { culling: { angleKeep: k } } }); harness.ht.drawDetailFrame() }, keep)
    await page.waitForTimeout(300)
    await page.evaluate(() => {
        const ht = harness.ht, root = ht.data
        window.sw = { frames: 0, swaps: 0, added: 0, removed: 0 }
        let last = -1, prev = null
        window.tick = () => {
            const c = ht.unitdisk.cache
            if (c.frameNo !== last) {
                last = c.frameNo; sw.frames++
                const now = new Set(c.unculledNodes.filter(n => n.parent === root))
                if (prev) {
                    let added = 0, removed = 0
                    for (const n of now) if (!prev.has(n)) added++
                    for (const n of prev) if (!now.has(n)) removed++
                    sw.added += added; sw.removed += removed; sw.swaps += Math.min(added, removed)
                }
                prev = now
            }
            if (!window.stopTick) requestAnimationFrame(tick)
        }
        window.stopTick = false; tick()
    })
    await page.mouse.move(400, 400)
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(80) }
    await waitForStable(page)
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(80) }
    await waitForStable(page)
    return page.evaluate(() => { window.stopTick = true; return sw })
}

test('culling angleKeep: the shown children of a fan stay while zooming; without it they are swapped', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, STAR)
    await waitForStable(page)
    const without = await swapsWhileZooming(page, 1)
    const withKeep = await swapsWhileZooming(page, 1.5)
    expect(without.frames).toBeGreaterThan(20)
    expect(without.added + without.removed).toBeGreaterThan(0)        // the zoom changes the shown children
    expect(withKeep.added + withKeep.removed).toBeGreaterThan(0)
    expect(without.swaps).toBeGreaterThan(withKeep.swaps)              // the preference removes most of the swaps
    expect(withKeep.swaps).toBeLessThanOrEqual(Math.max(2, without.swaps / 4))
    expectNoErrors(errors)
})

// angleRatioAbove: with the weight filter on, the ratio protects only the branches above its
// threshold: inner siblings within the angle stay together (the leaves never); far above it
// (a huge factor) nothing is protected and the inner siblings thin out as without the ratio
// (measured by the rule, not by counts: the weight filter's count control reacts to what the
// angle leaves and moves the visible set)
const FILTERED = `gen=nTree&depth=5&childs=6&${S.filter({ culling: { weightFilter: { visibleNodes: { min: 60, max: 120 } } }, focus: FOCUS })}`

test('culling angleRatioAbove: the ratio protects only above the weight filter\'s threshold', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, FILTERED)
    await waitForStable(page)
    const set = o => page.evaluate(o => { harness.ht.configure({ filter: { culling: o } }); harness.ht.drawDetailFrame() }, o).then(() => page.waitForTimeout(300))
    // (a wide angle: with 60–120 visible nodes the siblings lie far apart; angleKeep 1: with
    // the preference the result depends on what was shown before)
    await set({ minAngle: 25, angleKeep: 1 })
    const plain = await stats(page)
    await set({ minAngle: 25, angleKeep: 1, angleWeightRatio: 1, angleRatioAbove: null })
    const everywhere = await stats(page)
    await set({ minAngle: 25, angleKeep: 1, angleWeightRatio: 1, angleRatioAbove: 1e9 })
    const nowhere = await stats(page)
    expect(plain.culled).toBeGreaterThan(0)
    expect(plain.smallestInner).toBeGreaterThanOrEqual(25 - 1e-9)
    expect(everywhere.smallestInner).toBeLessThan(25)                     // the ratio keeps inner siblings together
    expect(nowhere.smallestInner).toBeGreaterThanOrEqual(25 - 1e-9)       // above a level no branch reaches: as without it
    expectNoErrors(errors)
})
