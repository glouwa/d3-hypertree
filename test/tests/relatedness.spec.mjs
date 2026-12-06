import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// filter.weights.relatedness (experimental, docs/dev/filter/WEIGHTS-CONCEPT.md): the culling weight and the
// label score times a factor by the relation in the tree to the center node: its
// descendants boosted (children, grandchildren), branches that leave the path to it further
// up weakened (siblings, cousins, then sharply). filter.labels.rings: the highlight path's labels
// limited per ring of the distance from the center of the view.

// (below boosts every level of this tree's center subtree: with the default [1, 3, 1.5]
// its first levels are visible anyway, the leaves level shows or hides as a whole)
const RELATEDNESS = { up: [1, .6, .3], beyond: .1, below: [1, 3, 3, 3, 3, 3] }
const ON = { scale: 'pow', exponent: 1 }

// the relation of every visible node to the center node: descendants, far relatives (the
// branch leaves the path 3 or more levels above the center), labels in the center's subtree
const stats = page => page.evaluate(() => {
    const ht = harness.ht, cache = ht.unitdisk.cache, c = cache.centerNode
    const anc = new Set(c.ancestors())
    const up = n => { let a = n; while (!anc.has(a)) a = a.parent; return c.depth - a.depth }
    const below = n => n !== c && n.ancestors().includes(c)
    const vis = cache.unculledNodes
    const labels = hyt.labelsWithHover(ht.unitdisk, { maxLabels: 25 })
    return { center: c.mergeId, depth: c.depth, n: vis.length,
             below: vis.filter(below).length, far: vis.filter(n => !below(n) && up(n) >= 3).length,
             labelsBelow: labels.filter(below).length }
})

test('weights.relatedness with the relatedness terms: more of the center node\'s subtree drawn and labeled, fewer far relatives; the count stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { count: { visibleNodes: { min: 120, max: 180 } } } })}`)
    await page.evaluate(() => harness.ht.api.gotoNode(harness.ht.data.children[0].children[1].children[2]))
    await waitForStable(page)
    const off = await stats(page)
    await page.evaluate(([r, on]) => harness.ht.configure({ filter: { weights: { relatedness: r }, culling: { terms: { relatedness: on } }, labels: { terms: { relatedness: on } } } }), [RELATEDNESS, ON])
    await waitForStable(page)
    const on = await stats(page)
    expect(on.center).toBe(off.center)                     // the same center node
    expect(off.depth).toBe(3)
    expect(on.below).toBeGreaterThan(off.below)
    expect(on.far).toBeLessThan(off.far)
    expect(on.labelsBelow).toBeGreaterThanOrEqual(off.labelsBelow)
    expect(on.n).toBeLessThanOrEqual(180 * 1.5)            // visibleNodes still steers the count
    // off again: as before
    await page.evaluate(() => harness.ht.configure({ filter: { weights: { relatedness: null } } }))
    await waitForStable(page)
    expect((await stats(page)).below).toBe(off.below)
    expectNoErrors(errors)
})

// reference 'majority' (2026-12-02): the deepest node below which more than half of the
// visible nodes within middleRadius lie, checked against counting by ancestors; below or
// at the common ancestor ('middle'); the label score gets it as its second argument
test('weights.relatedness.reference majority: the deepest node over most of the middle; the score gets the reference', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { count: { visibleNodes: { min: 120, max: 180 } } } })}`)
    await page.evaluate(() => harness.ht.api.gotoNode(harness.ht.data.children[0].children[1].children[2]))
    await waitForStable(page)
    const refOf = reference => page.evaluate(async reference => {
        const ht = harness.ht
        let seen
        ht.configure({ filter: { weights: { relatedness: { up: [1, .6, .3], beyond: .1, below: [1], reference, middleRadius: .5 }, importance: (n, ref) => { seen = ref; return 1 } },
                                 labels: { terms: { importance: { scale: 'pow', exponent: 1 }, relatedness: { scale: 'pow', exponent: 1 } } } } })
        // two frames: the reference uses the last frame's visible nodes
        for (let i = 0; i < 2; i++) { ht.frames.request('transform'); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))) }
        const cache = ht.unitdisk.cache
        hyt.labelsWithHover(ht.unitdisk, { maxLabels: 25 })
        // the majority by counting along the ancestors (O(m · d), the test's own way)
        const mid = cache.unculledNodes.filter(n => n.cachep && n.cachep.r < .5), count = new Map()
        for (const n of mid) for (const a of n.ancestors()) count.set(a, (count.get(a) || 0) + 1)
        const deepest = [...count].filter(([, c]) => c * 2 > mid.length).map(([a]) => a).sort((a, b) => b.depth - a.depth)[0]
        const ref = cache.relReference
        return { ref: ref && ref.mergeId, refDepth: ref && ref.depth, expected: deepest && deepest.mergeId, seen: seen && seen.mergeId,
                 m: mid.length, refAncestors: ref ? ref.ancestors().map(a => a.mergeId) : [] }
    }, reference)
    const majority = await refOf('majority'), middle = await refOf('middle')
    expect(majority.m).toBeGreaterThan(3)
    expect(majority.ref).toBe(majority.expected)
    expect(majority.seen).toBe(majority.ref)                   // filter.weights.importance(n, reference)
    expect(majority.refAncestors).toContain(middle.ref)        // at or below the common ancestor
    expectNoErrors(errors)
})

// filter.labels.pinned (2026-12-02): a node the application pins gets a label although its
// score alone would not give it one; it counts in maxLabels
test('filter.labels.pinned: the pinned node always labeled, within maxLabels', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { count: { visibleNodes: { min: 120, max: 180 } } } })}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht, ud = ht.unitdisk
        const args = { maxLabels: 5, highlightLabel: true }
        // the lowest scored visible labeled node (score: its depth backwards: deep nodes last)
        ht.configure({ filter: { weights: { importance: n => 1 / (1 + n.depth) }, labels: { terms: { subtree: null, importance: { scale: 'pow', exponent: 1 } }, pinned: null } } })
        const before = hyt.labelsWithHover(ud, args)
        const cands = ud.cache.unculledNodes.filter(n => n.precalc.label && !n.outOfView)
        const low = cands.reduce((a, b) => (b.depth > a.depth ? b : a))
        let seen
        ht.configure({ filter: { labels: { pinned: (c, ref) => { seen = c.length; return [low] } } } })
        const after = hyt.labelsWithHover(ud, args)
        return { lowBefore: before.includes(low), lowAfter: after.includes(low), n: after.length, seen }
    })
    expect(r.lowBefore).toBe(false)
    expect(r.lowAfter).toBe(true)
    expect(r.n).toBeLessThanOrEqual(5)
    expect(r.seen).toBeGreaterThan(5)
    expectNoErrors(errors)
})

// highlightPathMax (2026-12-02): the path's labels, the highlight label included, at most this many
// whatever maxLabels is; null: half of maxLabels
test('highlightPathMax: the highlight path at most that many labels, the highlight label included', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=9&childs=2&labels=1&${S.FILTER_OFF}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht, ud = ht.unitdisk
        let n = ht.data
        while (n.children) n = n.children[0]
        // (highlighted as the mouse or the center node does it: the state's highlight path)
        ht.highlighting.set(n, false)
        // (the path's nodes scored lowest: none of them gets a label by score, only by the quota)
        ht.configure({ filter: { weights: { importance: m => (m.pathes && m.pathes.isPartOfAnyHighlightPath ? 1e-9 : 1) }, labels: { terms: { subtree: null, importance: { scale: 'pow', exponent: 1 } } } } })
        // (not the root: the labels by score always include it, selectLabels)
        const onPath = args => hyt.labelsWithHover(ud, args).filter(m => m.parent && m.pathes && m.pathes.isPartOfAnyHighlightPath).length
        const res = { four: onPath({ maxLabels: 30, highlightLabel: true, highlightPathLabels: true, highlightPathMax: 4 }),
                      half: onPath({ maxLabels: 10, highlightLabel: true, highlightPathLabels: true, highlightPathMax: null }) }
        ht.highlighting.set(undefined, false)
        return res
    })
    expect(r.four).toBe(4)
    expect(r.half).toBe(5)                                     // half of maxLabels 10
    expectNoErrors(errors)
})

test('filter.labels.rings: the highlight path\'s labels at most the quota of their ring', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=9&childs=2&labels=1&${S.FILTER_OFF}`)
    const ringOf = (r, bounds) => { let i = 0; while (i < bounds.length && r >= bounds[i]) i++; return i }
    const pathLabels = rings => page.evaluate(rings => {
        const ht = harness.ht
        ht.configure({ filter: { labels: { rings } } })
        let n = ht.data
        while (n.children) n = n.children[n.children.length - 1]          // a leaf at the rim
        ht.api.setPathHead(ht.state.pathes[0], n)
        const labels = hyt.labelsWithHover(ht.unitdisk, { maxLabels: 25, highlightPathLabels: true })
        return labels.filter(m => m.pathes && m.pathes.isPartOfAnyHighlightPath).map(m => m.cachep.r)
    }, rings)
    const bounds = [.5, .75, .9], max = [1e9, 1e9, 2, 1]
    const free = await pathLabels(null)
    const limited = await pathLabels({ bounds, max })
    const count = (rs, i) => rs.filter(r => ringOf(r, bounds) === i).length
    expect(count(free, 3) + count(free, 2)).toBeGreaterThan(3)     // without rings: many near the rim
    expect(count(limited, 3)).toBeLessThanOrEqual(1)
    expect(count(limited, 2)).toBeLessThanOrEqual(2)
    expect(count(limited, 0) + count(limited, 1)).toBe(count(free, 0) + count(free, 1))   // inside: unchanged
    expectNoErrors(errors)
})
