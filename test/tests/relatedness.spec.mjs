import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// filter.relatedness (experimental, docs/dev/WEIGHTS-CONCEPT.md): the culling weight and the
// label score times a factor by the relation in the tree to the center node: its
// descendants boosted (children, grandchildren), branches that leave the path to it further
// up weakened (siblings, cousins, then sharply). filter.labels.rings: the hover path's labels
// limited per ring of the distance from the center of the view.

// (below boosts every level of this tree's center subtree: with the default [1, 3, 1.5]
// its first levels are visible anyway, the leaves level shows or hides as a whole)
const RELATEDNESS = { up: [1, .6, .3], beyond: .1, below: [1, 3, 3, 3, 3, 3], culling: true, labels: true }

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

test('filter.relatedness: more of the center node\'s subtree drawn and labeled, fewer far relatives; the count stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { weightFilter: { visibleNodes: { min: 120, max: 180 } } } })}`)
    await page.evaluate(() => harness.ht.api.gotoNode(harness.ht.data.children[0].children[1].children[2]))
    await waitForStable(page)
    const off = await stats(page)
    await page.evaluate(r => harness.ht.configure({ filter: { relatedness: r } }), RELATEDNESS)
    await waitForStable(page)
    const on = await stats(page)
    expect(on.center).toBe(off.center)                     // the same center node
    expect(off.depth).toBe(3)
    expect(on.below).toBeGreaterThan(off.below)
    expect(on.far).toBeLessThan(off.far)
    expect(on.labelsBelow).toBeGreaterThanOrEqual(off.labelsBelow)
    expect(on.n).toBeLessThanOrEqual(180 * 1.5)            // visibleNodes still steers the count
    // off again: as before
    await page.evaluate(() => harness.ht.configure({ filter: { relatedness: null } }))
    await waitForStable(page)
    expect((await stats(page)).below).toBe(off.below)
    expectNoErrors(errors)
})

// reference 'majority' (2026-12-02): the deepest node below which more than half of the
// visible nodes within middleRadius lie, checked against counting by ancestors; below or
// at the common ancestor ('middle'); the label score gets it as its second argument
test('filter.relatedness.reference majority: the deepest node over most of the middle; the score gets the reference', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ culling: { weightFilter: { visibleNodes: { min: 120, max: 180 } } } })}`)
    await page.evaluate(() => harness.ht.api.gotoNode(harness.ht.data.children[0].children[1].children[2]))
    await waitForStable(page)
    const refOf = reference => page.evaluate(async reference => {
        const ht = harness.ht
        let seen
        ht.configure({ filter: { relatedness: { up: [1, .6, .3], beyond: .1, below: [1], culling: false, labels: true, reference, middleRadius: .5 },
                                 labels: { score: (n, ref) => { seen = ref; return 1 } } } })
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
    expect(majority.seen).toBe(majority.ref)                   // filter.labels.score(n, reference)
    expect(majority.refAncestors).toContain(middle.ref)        // at or below the common ancestor
    expectNoErrors(errors)
})

test('filter.labels.rings: the hover path\'s labels at most the quota of their ring', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=9&childs=2&labels=1&${S.FILTER_OFF}`)
    const ringOf = (r, bounds) => { let i = 0; while (i < bounds.length && r >= bounds[i]) i++; return i }
    const pathLabels = rings => page.evaluate(rings => {
        const ht = harness.ht
        ht.configure({ filter: { labels: { rings } } })
        let n = ht.data
        while (n.children) n = n.children[n.children.length - 1]          // a leaf at the rim
        ht.api.setPathHead(ht.state.pathes[0], n)
        const labels = hyt.labelsWithHover(ht.unitdisk, { maxLabels: 25, hoverPathLabels: true })
        return labels.filter(m => m.pathes && m.pathes.isPartOfAnyHoverPath).map(m => m.cachep.r)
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
