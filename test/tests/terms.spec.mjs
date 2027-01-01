import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The filters (2026-12-05, since 2026-12-13 { weight, scale? } | null, docs/dev/filter/FILTER-CONCEPT.md §4): filter.weights defines the
// values, filter.nodes.filters and filter.labels.filters the weight and scale each enters with; the product
// of the filters is the weight the culling compares and the priority the labels are ranked by.
const COUNT = { visibleNodes: { min: 80, max: 160 } }
// (keep 1: what is shown follows from the filters alone, not from what was shown before)
const TREE = `gen=nTree&depth=6&childs=3&labels=1&${S.filter({ nodes: { count: COUNT, keep: 1, filters: { centerDistance: null } } })}`

const visible = page => page.evaluate(() => {
    const c = harness.ht.unitdisk.cache, nodes = c.unculledNodes
    const center = c.centerNode
    const inCenterSubtree = n => { for (let a = n; a; a = a.parent) if (a === center) return true; return false }
    return { count: nodes.length, ids: nodes.map(n => n.mergeId).sort((a, b) => a - b).join(','),
             centerShare: nodes.filter(inCenterSubtree).length / nodes.length, effs: nodes.map(n => n.eff) }
})
const configure = async (page, f) => {
    await page.evaluate(f => { harness.ht.configure({ filter: f }); harness.ht.drawDetailFrame() }, f)
    await waitForStable(page)
}

test('the filters stay data in ht.args (not functions of the node); the defaults reproduce the weights of before', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const f = harness.ht.args.filter
        return { nodes: f.nodes.filters, labels: f.labels.filters, branchType: typeof f.nodes.filters.branchWeight,
                 weightsType: typeof f.weights.branchWeight, importance: f.weights.importance, relatedness: f.weights.relatedness,
                 // with the defaults the culling's weight of a node is its branch weight
                 same: harness.ht.unitdisk.cache.unculledNodes.every(n => n.eff === n.precalc.cullingWeight) }
    })
    expect(r.branchType).toBe('object')
    expect(r.nodes).toEqual({ branchWeight: { weight: 1 }, importance: null, relatedness: null, centerDistance: null, angle: null })
    expect(r.labels).toEqual({ branchWeight: { weight: 1 }, importance: null, relatedness: null, centerDistance: { weight: 2 } })
    expect(r.weightsType).toBe('function')
    expect(r.importance).toBeNull()
    expect(r.relatedness).toBeNull()
    expect(r.same).toBe(true)
    expectNoErrors(errors)
})

test('a filter that keeps the order of the weights (sqrt, symlog, a function) keeps the visible set; the count stays in range', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const base = await visible(page)
    expect(base.count).toBeGreaterThanOrEqual(COUNT.visibleNodes.min)
    expect(base.count).toBeLessThanOrEqual(COUNT.visibleNodes.max)
    for (const term of [{ weight: 1, scale: { scale: 'sqrt' } }, { scale: { scale: 'symlog' } }, { weight: 3 }]) {
        await configure(page, { nodes: { filters: { branchWeight: term } } })
        const r = await visible(page)
        expect(r.ids, JSON.stringify(term)).toBe(base.ids)                 // the same nodes: only the strength changed
        expect(r.effs.every(e => e > 0 && isFinite(e)), JSON.stringify(term)).toBe(true)
        // the changed term is in force (an overlay merges into the spec object in place; the
        // built function must follow its content, not the object): the weights differ
        expect(r.effs.join(), JSON.stringify(term)).not.toBe(base.effs.join())
    }
    // a function of the value
    await page.evaluate(() => { harness.ht.configure({ filter: { nodes: { filters: { branchWeight: { weight: 1, scale: x => Math.log(1 + x) } } } } }); harness.ht.drawDetailFrame() })
    await waitForStable(page)
    expect((await visible(page)).ids).toBe(base.ids)
    expectNoErrors(errors)
})

test('nodes.filters.relatedness with a larger weight keeps more of the center node\'s subtree; null switches it off', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    // zoomed in on a node, so the relatedness has a branch to prefer
    await page.evaluate(async () => { const n = harness.ht.data.descendants().filter(n => n.depth === 3)[11]; await harness.ht.api.gotoNode(n) })
    await waitForStable(page)
    const rel = { up: [1, .5, .25], beyond: .5, min: .01, below: [1] }
    await configure(page, { weights: { relatedness: rel }, nodes: { filters: { relatedness: null } } })
    const off = await visible(page)
    await configure(page, { nodes: { filters: { relatedness: { weight: 1 } } } })
    const one = await visible(page)
    await configure(page, { nodes: { filters: { relatedness: { weight: 3 } } } })
    const three = await visible(page)
    expect(one.centerShare).toBeGreaterThan(off.centerShare)
    expect(three.centerShare).toBeGreaterThanOrEqual(one.centerShare)
    expect(three.ids).not.toBe(off.ids)
    // the count: within the window, or a step below it. On this symmetric tree 146 nodes
    // share one threshold, so the controller can only show 76 or 222 there (measured
    // 2026-12-14); it stops at 76, below min, rather than above max
    for (const r of [off, one, three]) {
        expect(r.count).toBeGreaterThanOrEqual(Math.floor(COUNT.visibleNodes.min * .9))
        expect(r.count).toBeLessThanOrEqual(COUNT.visibleNodes.max)
    }
    expectNoErrors(errors)
})

// nodes.filters.centerDistance (2026-12-13): nodes near the rim weigh less, so the drawn
// nodes lie more in the middle of the view (a larger share of them inside r .75; the
// generated trees are symmetric, every node of a level weighs the same, so the term can
// only take nodes from the rim here); the term enters n.eff (a drawn node at the rim: eff
// below its subtree weight), the count stays in range, and null switches it off again
test('nodes.filters.centerDistance: a larger share of the drawn nodes in the middle of the view; null switches it off', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const middle = page => page.evaluate(() => {
        const nodes = harness.ht.unitdisk.cache.unculledNodes
        return { count: nodes.length, inner: nodes.filter(n => n.cachep.r < .75).length,
                 innerFull: nodes.filter(n => n.cachep.r < .75).every(n => n.eff === n.precalc.cullingWeight),
                 rimBelow: nodes.filter(n => n.cachep.r > .9).every(n => n.eff <= n.precalc.cullingWeight),
                 rimUnder: nodes.filter(n => n.cachep.r > .9 && n.eff < n.precalc.cullingWeight).length }
    })
    const off = await middle(page)
    await configure(page, { nodes: { filters: { centerDistance: { weight: 1, scale: { scale: 'linear', domain: [0, .66], range: [.2, 1], clamp: true } } } } })
    const on = await middle(page)
    expect(on.count).toBeGreaterThanOrEqual(COUNT.visibleNodes.min)
    expect(on.count).toBeLessThanOrEqual(COUNT.visibleNodes.max)
    expect(on.inner / on.count).toBeGreaterThan(off.inner / off.count)
    expect(on.innerFull).toBe(true)
    expect(on.rimBelow).toBe(true)
    expect(on.rimUnder).toBeGreaterThan(0)
    // weights.centerDistance is what the filter reads: a constant changes nothing, as the filter off
    await page.evaluate(() => { harness.ht.configure({ filter: { weights: { centerDistance: () => 1 } } }); harness.ht.drawDetailFrame() })
    await page.waitForTimeout(300)
    const constant = await middle(page)
    expect([constant.count, constant.inner, constant.rimUnder]).toEqual([off.count, off.inner, 0])
    await configure(page, { nodes: { filters: { centerDistance: null } } })
    const again = await middle(page)
    expect(again.count).toBe(off.count)
    expect(again.inner).toBe(off.inner)
    expect(again.rimUnder).toBe(0)
    expectNoErrors(errors)
})

test('weights.importance with nodes.filters.importance: the subtree with the most important node is kept', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        // a deep leaf far from the root: the branch down to it is light and hidden
        const leaves = ht.data.leaves(), star = leaves[leaves.length - 1]
        const before = ht.unitdisk.cache.unculledNodes.includes(star.parent)
        ht.configure({ filter: { weights: { importance: n => n === star ? 1e6 : 1 }, nodes: { filters: { importance: { weight: 1 } } } } })
        ht.drawDetailFrame()
        await new Promise(r => setTimeout(r, 400))
        const after = ht.unitdisk.cache.unculledNodes.includes(star.parent)
        const max = star.parent.precalc.importanceMax
        return { before, after, max, rootMax: ht.data.precalc.importanceMax }
    })
    expect(r.max).toBe(1e6)
    expect(r.rootMax).toBe(1e6)
    expect(r.after).toBe(true)
    expectNoErrors(errors)
})

test('filter.labels.filters.centerDistance off: labels farther from the center than with the default', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const meanDist = () => page.evaluate(() => {
        const labels = [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__).filter(Boolean)
        return labels.reduce((s, n) => s + n.distScale, 0) / labels.length
    })
    const near = await meanDist()
    await configure(page, { labels: { filters: { centerDistance: null } } })
    const far = await meanDist()
    expect(far).toBeLessThan(near)                        // a lower display scale: farther out
    expectNoErrors(errors)
})

// a function in place of the filters (2026-12-25): the same formula, the same nodes; every value
// is there, the angle too; the importance only when the function reads it
test('filter.nodes.filters as a function: the same formula hides the same nodes as the object', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const weights = { angle: { minAngle: 80 }, relatedness: { up: [1, .8, .6, .4], beyond: .3, min: .05, below: [1], boost: 2, boostRadius: .5 } }
    await configure(page, { weights, nodes: { filters: { relatedness: { weight: 1 }, centerDistance: { weight: 1.5 }, angle: { weight: 6 } } } })
    const byObject = await visible(page), culled = await page.evaluate(() => harness.ht.unitdisk.cache.angleCulled)
    await page.evaluate(() => {
        harness.ht.configure({ filter: { nodes: { filters: ({ branchWeight, relatedness, centerDistance, angle }) => branchWeight * relatedness * centerDistance ** 1.5 * angle ** 6 } } })
        harness.ht.drawDetailFrame()
    })
    await waitForStable(page)
    const byFunction = await visible(page)
    expect(culled).toBeGreaterThan(0)
    expect(byFunction.ids).toBe(byObject.ids)
    byFunction.effs.forEach((e, i) => expect(e / byObject.effs[i]).toBeCloseTo(1, 9))
    expect(await page.evaluate(() => harness.ht.unitdisk.cache.angleCulled)).toBe(culled)

    // the object again
    await configure(page, { nodes: { filters: { branchWeight: { weight: 1 }, relatedness: { weight: 1 }, centerDistance: { weight: 1.5 }, angle: { weight: 6 } } } })
    expect((await visible(page)).ids).toBe(byObject.ids)

    const calls = await page.evaluate(() => {
        let calls = 0
        const ht = harness.ht, draw = f => { ht.configure({ filter: f }); ht.drawDetailFrame() }
        draw({ weights: { importance: n => { calls++; return n.children ? 0 : n.mergeId % 7 } } })
        const unread = calls
        draw({ nodes: { filters: ({ branchWeight, importance }) => branchWeight * (1 + importance) } })
        const first = calls, nodes = ht.data.descendants().length
        ht.drawDetailFrame()
        const max = n => Math.max(n.children ? 0 : n.mergeId % 7, ...(n.children || []).map(max))
        return { unread, first, again: calls, nodes, right: ht.unitdisk.cache.unculledNodes.every(n => n.eff === n.precalc.cullingWeight * (1 + max(n))) }
    })
    expect(calls).toEqual({ unread: 0, first: calls.nodes, again: calls.nodes, nodes: calls.nodes, right: true })
    expectNoErrors(errors)
})
