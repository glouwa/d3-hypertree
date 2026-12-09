import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The filters' terms (2026-12-05, docs/dev/filter/FILTER-CONCEPT.md §4): filter.weights defines the
// values, filter.culling.terms and filter.labels.filters the scale or weight each enters with; the product
// of the terms is the weight the culling compares and the priority the labels are ranked by.
const COUNT = { visibleNodes: { min: 80, max: 160 } }
const TREE = `gen=nTree&depth=6&childs=3&labels=1&${S.filter({ culling: { count: COUNT }, focus: { extension: 0, maxRadius: 0 } })}`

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

test('the terms stay scale descriptions in ht.args (not functions of the node); the defaults reproduce the weights of before', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const f = harness.ht.args.filter
        return { culling: f.culling.terms, labels: f.labels.filters, subtreeType: typeof f.culling.terms.subtree,
                 weightsType: typeof f.weights.subtree, importance: f.weights.importance, relatedness: f.weights.relatedness,
                 // with the defaults the culling's weight of a node is its subtree weight
                 same: harness.ht.unitdisk.cache.unculledNodes.every(n => n.eff === n.precalc.cullingWeight) }
    })
    expect(r.subtreeType).toBe('object')
    expect(r.culling).toEqual({ subtree: { scale: 'pow', exponent: 1 }, importance: null, relatedness: null })
    expect(r.labels).toEqual({ subtree: { on: true, weight: 1, scale: { scale: 'pow', exponent: 1 } }, importance: { on: false, weight: 1, scale: { scale: 'pow', exponent: 1 } },
                               relatedness: { on: false, weight: 1 }, centerDistance: { on: true, weight: 2 } })
    expect(r.weightsType).toBe('function')
    expect(r.importance).toBeNull()
    expect(r.relatedness).toBeNull()
    expect(r.same).toBe(true)
    expectNoErrors(errors)
})

test('a term that keeps the order of the weights (sqrt, symlog, a function) keeps the visible set; the count stays in range', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const base = await visible(page)
    expect(base.count).toBeGreaterThanOrEqual(COUNT.visibleNodes.min)
    expect(base.count).toBeLessThanOrEqual(COUNT.visibleNodes.max)
    for (const term of [{ scale: 'sqrt' }, { scale: 'symlog' }, { scale: 'pow', exponent: 3 }]) {
        await configure(page, { culling: { terms: { subtree: term } } })
        const r = await visible(page)
        expect(r.ids, JSON.stringify(term)).toBe(base.ids)                 // the same nodes: only the strength changed
        expect(r.effs.every(e => e > 0 && isFinite(e)), JSON.stringify(term)).toBe(true)
    }
    // a function of the value
    await page.evaluate(() => { harness.ht.configure({ filter: { culling: { terms: { subtree: x => Math.log(1 + x) } } } }); harness.ht.drawDetailFrame() })
    await waitForStable(page)
    expect((await visible(page)).ids).toBe(base.ids)
    expectNoErrors(errors)
})

test('culling.terms.relatedness with a larger exponent keeps more of the center node\'s subtree; null switches it off', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    // zoomed in on a node, so the relatedness has a branch to prefer
    await page.evaluate(async () => { const n = harness.ht.data.descendants().filter(n => n.depth === 3)[11]; await harness.ht.api.gotoNode(n) })
    await waitForStable(page)
    const rel = { up: [1, .5, .25], beyond: .5, min: .01, below: [1] }
    await configure(page, { weights: { relatedness: rel }, culling: { terms: { relatedness: null } } })
    const off = await visible(page)
    await configure(page, { culling: { terms: { relatedness: { scale: 'pow', exponent: 1 } } } })
    const one = await visible(page)
    await configure(page, { culling: { terms: { relatedness: { scale: 'pow', exponent: 3 } } } })
    const three = await visible(page)
    expect(one.centerShare).toBeGreaterThan(off.centerShare)
    expect(three.centerShare).toBeGreaterThanOrEqual(one.centerShare)
    expect(three.ids).not.toBe(off.ids)
    for (const r of [off, one, three]) {
        expect(r.count).toBeGreaterThanOrEqual(COUNT.visibleNodes.min)
        expect(r.count).toBeLessThanOrEqual(COUNT.visibleNodes.max)
    }
    expectNoErrors(errors)
})

test('weights.importance with culling.terms.importance: the subtree with the most important node is kept', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        // a deep leaf far from the root: the branch down to it is light and hidden
        const leaves = ht.data.leaves(), star = leaves[leaves.length - 1]
        const before = ht.unitdisk.cache.unculledNodes.includes(star.parent)
        ht.configure({ filter: { weights: { importance: n => n === star ? 1e6 : 1 }, culling: { terms: { importance: { scale: 'pow', exponent: 1 } } } } })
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
    await configure(page, { labels: { filters: { centerDistance: { on: false } } } })
    const far = await meanDist()
    expect(far).toBeLessThan(near)                        // a lower display scale: farther out
    expectNoErrors(errors)
})
