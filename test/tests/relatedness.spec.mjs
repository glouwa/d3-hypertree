import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// filter.weights.relatedness (experimental, docs/dev/filter/WEIGHTS-CONCEPT.md): the culling weight and the
// label score times a factor by the relation in the tree to the center node: its
// descendants boosted (children, grandchildren), branches that leave the path to it further
// up weakened (siblings, cousins, then sharply). And the label quotas that follow a rule:
// pinned (the application's nodes) and path (the highlight path).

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
    const labels = hyt.chooseLabels(ht.unitdisk)
    return { center: c.mergeId, depth: c.depth, n: vis.length,
             below: vis.filter(below).length, far: vis.filter(n => !below(n) && up(n) >= 3).length,
             labelsBelow: labels.filter(below).length }
})

test('weights.relatedness with the culling term and the label filter: more of the center node\'s subtree drawn and labeled, fewer far relatives; the count stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { count: { visibleNodes: { min: 120, max: 180 } } } })}`)
    await page.evaluate(() => harness.ht.api.gotoNode(harness.ht.data.children[0].children[1].children[2]))
    await waitForStable(page)
    const off = await stats(page)
    await page.evaluate(([r, on]) => harness.ht.configure({ filter: { weights: { relatedness: r }, culling: { terms: { relatedness: on } }, labels: { filters: { relatedness: { on: true } } } } }), [RELATEDNESS, ON])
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

// reference 'majority': the deepest node below which more than half of the visible nodes
// within middleRadius lie, checked against counting by ancestors; below or at the common
// ancestor ('middle'); the label score gets it as its second argument
test('weights.relatedness.reference majority: the deepest node over most of the middle; the score gets the reference', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { count: { visibleNodes: { min: 120, max: 180 } } } })}`)
    await page.evaluate(() => harness.ht.api.gotoNode(harness.ht.data.children[0].children[1].children[2]))
    await waitForStable(page)
    const refOf = reference => page.evaluate(async reference => {
        const ht = harness.ht
        let seen
        ht.configure({ filter: { weights: { relatedness: { up: [1, .6, .3], beyond: .1, below: [1], reference, middleRadius: .5 }, importance: (n, ref) => { seen = ref; return 1 } },
                                 labels: { filters: { importance: { on: true }, relatedness: { on: true } } } } })
        // two frames: the reference uses the last frame's visible nodes
        for (let i = 0; i < 2; i++) { ht.frames.request('transform'); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))) }
        const cache = ht.unitdisk.cache
        hyt.chooseLabels(ht.unitdisk)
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

// quotas.pinned: a node the application pins gets a label although its score alone would
// not give it one; it counts in the pinned quota, on top of the areas
test('quotas.pinned: the pinned node labeled, the areas unchanged in number', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { count: { visibleNodes: { min: 120, max: 180 } } } })}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht, ud = ht.unitdisk
        // the lowest scored visible labeled node (score: its depth backwards: deep nodes last)
        ht.configure({ filter: { weights: { importance: n => 1 / (1 + n.depth) },
                                 labels: { filters: { subtree: { on: false }, importance: { on: true } }, quotas: { root: { max: 0 }, pinned: { max: 0, nodes: null }, areas: { max: [4] } } } } })
        const before = hyt.chooseLabels(ud)
        const cands = ud.cache.unculledNodes.filter(n => n.precalc.label && !n.outOfView)
        const low = cands.reduce((a, b) => (b.depth > a.depth ? b : a))
        let seen
        ht.configure({ filter: { labels: { quotas: { pinned: { max: 1, nodes: (c, ref) => { seen = c.length; return [low] } } } } } })
        const after = hyt.chooseLabels(ud)
        return { lowBefore: before.includes(low), lowAfter: after.includes(low), before: before.length, n: after.length, seen }
    })
    expect(r.lowBefore).toBe(false)
    expect(r.lowAfter).toBe(true)
    expect(r.before).toBe(4)
    expect(r.n).toBe(5)                                        // the areas' 4 and the pinned one
    expect(r.seen).toBeGreaterThan(5)                          // the candidates, without the ones taken before
    expectNoErrors(errors)
})

// quotas.path: the highlight path's labels, nearest first, at most its max; with
// quotas.highlighted the highlighted node counts there, not in the path
test('quotas.path: the highlight path at most that many labels; the highlighted node in its own quota', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=9&childs=2&labels=1&${S.FILTER_OFF}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht, ud = ht.unitdisk
        let n = ht.data
        while (n.children) n = n.children[0]
        // (highlighted as the mouse or the center node does it: the state's highlight path)
        ht.highlighting.set(n, false)
        // (the path's nodes scored lowest: none of them gets a label by score, only by the quota)
        ht.configure({ filter: { weights: { importance: m => (m.pathes && m.pathes.isPartOfAnyHighlightPath ? 1e-9 : 1) },
                                 labels: { filters: { subtree: { on: false }, importance: { on: true } }, quotas: { root: { max: 0 }, areas: { max: [10] } } } } })
        const onPath = quotas => {
            ht.configure({ filter: { labels: { quotas } } })
            const labels = hyt.chooseLabels(ud)
            return { path: labels.filter(m => m.pathes && m.pathes.isPartOfAnyHighlightPath).length, head: labels.includes(n),
                     kept: labels.filter(m => hyt.keptInView(ud.cache, m)).length }
        }
        const res = { four: onPath({ highlighted: { max: 0 }, path: { max: 4 } }),
                      none: onPath({ highlighted: { max: 0 }, path: { max: 0 } }),
                      head: onPath({ highlighted: { max: 1 }, path: { max: 3 } }),
                      kept: onPath({ highlighted: { max: 1, show: 'evenIfNotVisible' }, path: { max: 3, show: 'evenIfNotVisible' } }) }
        ht.highlighting.set(undefined, false)
        return res
    })
    expect(r.four).toMatchObject({ path: 4, head: true, kept: 0 })     // the highlighted node and the 3 nearest
    expect(r.none).toMatchObject({ path: 0, head: false })
    expect(r.head).toMatchObject({ path: 4, head: true, kept: 0 })     // 1 + 3
    expect(r.kept).toMatchObject({ path: 4, kept: 4 })                 // show evenIfNotVisible: kept inside the view
    expectNoErrors(errors)
})
