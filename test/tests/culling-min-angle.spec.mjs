import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// filter.nodes.filters.angle (weights.angle.minAngle, 2026-12-05): siblings closer than the angle (their links at their
// parent: the geodesics, curvature 1; their direction at p is arg((c − p) / (1 − p̄ c))) are
// drawn once, the lighter one hidden with its subtree; its
// parent has hidden children; the nodes on the way to the center node stay.
// (without the center distance filter, the default's strong middle, so the weights are the
// branch weights; until 2026-12-14 without the focus circle, which the angle never hid in; the
// first tests with HARD, which leaves every loser a billionth of its weight (the filters'
// floor), and a count filter that never moves its threshold (every number of nodes is in its
// range), set by hand between the losers' weights and the others': so every loser is hidden and
// no other node, and the sweep's geometry shows.)
const PLAIN = { centerDistance: null }
const TREE = `gen=nTree&depth=5&childs=6&${S.filter({ nodes: { count: { visibleNodes: { min: 1, max: 1e9 } }, filters: PLAIN } })}`
const HARD = { weight: 1, scale: { scale: 'linear', domain: [0, 1 - 1e-12, 1], range: [0, 0, 1], clamp: true } }
// a configuration, then a frame with the threshold .001: under the weight of every node, over a loser's with HARD
const draw = (page, filter) => page.evaluate(f => {
    const ht = harness.ht
    if (f) ht.configure({ filter: f })
    ht.state.magic = 1e3
    ht.drawDetailFrame()
}, filter).then(() => page.waitForTimeout(300))

// the smallest angle between two visible siblings the angle may hide (not exempt: not the
// start node, not on the center path), in degrees; the same
// among the inner siblings (both with children); and what minAngle hid
const stats = page => page.evaluate(() => {
    const c = harness.ht.unitdisk.cache, nodes = c.unculledNodes
    const visible = new Set(nodes)
    let smallest = Infinity, smallestInner = Infinity
    const byParent = new Map()
    const exempt = n => n.onCenterPath || n === c.startNode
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
    await draw(page)
    const off = await stats(page)
    await draw(page, { weights: { angle: { minAngle: 3 } }, nodes: { filters: { angle: HARD } } })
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
        ht.configure({ filter: { weights: { angle: { minAngle: p => p.cachep.r < .5 ? 0 : 3 } } } }); ht.drawDetailFrame()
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
    // the same angles from a scale of r hide the same nodes as the function
    const ids = () => page.evaluate(() => harness.ht.unitdisk.cache.unculledNodes.map(n => n.mergeId).sort().join())
    await page.evaluate(() => harness.ht.configure({ filter: { weights: { angle: { minAngle: p => 6 * Math.min(1, Math.max(0, (p.cachep.r - .3) / .5)) } } } }))
    await draw(page); await draw(page)
    const byFunction = await ids(), culled = (await stats(page)).culled
    await draw(page, { weights: { angle: { minAngle: { scale: 'linear', input: 'r', domain: [.8, .3], range: [6, 0], clamp: true } } } })
    expect(culled).toBeGreaterThan(0)
    expect(await ids()).toBe(byFunction)
    // off again: nothing culled
    await draw(page, { nodes: { filters: { angle: null } } })
    expect((await stats(page)).culled).toBe(0)
    expectNoErrors(errors)
})

// The lighter sibling within the angle keeps a part of its weight (gap / minAngle to the power
// of the filter's weight) instead of going, and the threshold decides: HARD hides every
// loser, weight 0 none, weight 2 fewer than HARD; without the count filter there is no
// threshold and the angle hides nothing.
test('culling filters.angle: the loser goes only under the weight filter\'s threshold', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const angle = async (a, more = {}) => { await draw(page, { ...more, nodes: { filters: { angle: a } } }); return stats(page) }
    const squared = await angle({ weight: 2 }, { weights: { angle: { minAngle: 3, keep: 1 } } })
    const hard = await angle(HARD)
    const zero = await angle({ weight: 0, scale: null })
    const off = await angle(null)
    await draw(page, { nodes: { count: null, filters: { angle: HARD } } })
    const noCount = await stats(page)
    await draw(page, { nodes: { filters: { angle: null } } })
    const noCountOff = await stats(page)
    expect(hard.culled).toBeGreaterThan(0)
    expect(squared.culled).toBeLessThan(hard.culled)
    expect(squared.visible).toBeGreaterThan(hard.visible)
    expect(zero.culled).toBe(0)
    expect(zero.visible).toBe(off.visible)
    expect(noCount.culled).toBe(0)
    expect(noCount.visible).toBe(noCountOff.visible)
    // with a count filter that decides: weight 2 hides at most what HARD hides,
    // and the losers it keeps lie closer than the angle
    await openTree(page, FILTERED)
    await waitForStable(page)
    const counted = f => page.evaluate(f => { harness.ht.configure({ filter: f }); harness.ht.drawDetailFrame() }, f).then(() => page.waitForTimeout(300)).then(() => stats(page))
    const hardCount = await counted({ weights: { angle: { minAngle: 25, keep: 1 } }, nodes: { filters: { angle: HARD } } })
    const soft = await counted({ nodes: { filters: { angle: { weight: 2, scale: null } } } })
    expect(hardCount.culled).toBeGreaterThan(0)
    expect(soft.culled).toBeLessThanOrEqual(hardCount.culled)
    expect(soft.smallest).toBeLessThanOrEqual(hardCount.smallest)
    expectNoErrors(errors)
})

// the Winkelsweep compares siblings by the branch weight (precalc.cullingWeight) alone, also
// with the filter branchWeight off (2026-12-14, the user: "Sweep immer nach Astgewicht"):
// with an angle of 359° every two children of a parent are within it, the sweep keeps the
// heaviest branch only. The own weights vary by the child's index, so the heaviest is rarely
// the first in order (before, by n.eff, the siblings weighed the same and the first stayed)
test('culling angle: the sweep keeps the heavier branch, whatever the filters are', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const kept = () => page.evaluate(() => {
        const ht = harness.ht
        const c = ht.unitdisk.cache, visible = new Set(c.unculledNodes)
        const exempt = n => n.onCenterPath || n === c.startNode
        let parents = 0, heaviest = 0
        for (const p of c.unculledNodes) {
            const ch = p.children
            if (!ch || ch.length < 2 || ch.some(exempt)) continue
            const shown = ch.filter(n => visible.has(n))
            if (!shown.length) continue
            parents++
            const max = Math.max(...ch.map(n => n.precalc.cullingWeight))
            if (shown.length === 1 && shown[0].precalc.cullingWeight === max) heaviest++
        }
        return { parents, heaviest }
    })
    for (const branchWeight of [{ weight: 1 }, null]) {
        await page.evaluate(([bw, hard]) => harness.ht.configure({ filter: {
            weights: { branchWeight: n => (n.depth * 31 + (n.parent ? n.parent.children.indexOf(n) : 0) * 17) % 11 + 1,
                       angle: { minAngle: 359, keep: 1 } },
            nodes: { filters: { branchWeight: bw, angle: hard } } } }), [branchWeight, HARD])
        await page.waitForTimeout(300)
        await draw(page)
        const r = await kept()
        expect(r.parents).toBeGreaterThan(0)
        expect(r.heaviest).toBe(r.parents)
    }
    expectNoErrors(errors)
})

// angle.keep: a fan of many leaves (a star) with the weight filter on, zoomed in step by step
// (the filter admits leaves one after the other): with the preference the set of shown
// children changes by additions only, no child is swapped for another in one step; without
// it (keep 1) the sweep's chain shifts and children are swapped
const STAR = `gen=star&childs=400&${S.filter({ nodes: { count: { visibleNodes: { min: 60, max: 120 } }, filters: { ...PLAIN, angle: { weight: 2 } } }, weights: { angle: { minAngle: 4 } } })}`

const swapsWhileZooming = async (page, keep) => {
    await page.evaluate(k => { harness.ht.configure({ filter: { weights: { angle: { keep: k } } } }); harness.ht.drawDetailFrame() }, keep)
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

test('culling angle.keep: the shown children of a fan stay while zooming; without it they are swapped', async ({ page }) => {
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

// angle.keep with the filter: a loser that stays visible is a survivor. The same view drawn
// again selects the same children (until the evening of 2026-12-12 a visible loser was no
// survivor: a newcomer came in beside it, the next frame swapped the two, and a fan showed
// another set of children in every frame of a pan), and a slow pan swaps few of them
test('culling angle.keep with filters.angle: the same frame again shows the same fan children; a pan swaps few', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, STAR)
    await waitForStable(page)
    const draw = () => page.evaluate(() => harness.ht.drawDetailFrame()).then(() => page.waitForTimeout(200))
    await page.evaluate(() => harness.ht.configure({ filter: { weights: { angle: { keep: 1.5 } } } }))
    await draw(); await draw()
    const children = () => page.evaluate(() => harness.ht.unitdisk.cache.unculledNodes.filter(n => n.parent === harness.ht.data).map(n => n.mergeId).sort())
    const a = await children()
    await draw()
    const b = await children()
    await draw()
    const c = await children()
    expect(a.length).toBeGreaterThan(10)
    expect(b).toEqual(a)
    expect(c).toEqual(a)
    // a slow pan: the children change by the geometry only, no swapping back and forth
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
    await page.mouse.move(400, 400); await page.mouse.down()
    await page.mouse.move(440, 420, { steps: 40 })
    await page.mouse.up()
    await waitForStable(page)
    const sw = await page.evaluate(() => { window.stopTick = true; return sw })
    expect(sw.frames).toBeGreaterThan(20)
    expect(sw.swaps).toBeLessThanOrEqual(Math.max(3, sw.frames / 10))
    expectNoErrors(errors)
})

// (the tree with the count filter on, for the soft loser above)
const FILTERED = `gen=nTree&depth=5&childs=6&${S.filter({ nodes: { count: { visibleNodes: { min: 60, max: 120 } }, filters: PLAIN } })}`
