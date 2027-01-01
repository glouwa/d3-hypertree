import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// filter.nodes.keep as a function of the node (filter/keep.ts): the factor per node, read once
// per tree; a node counts with the largest factor in its subtree.
//
// A regular tree, the weights the branch weights alone (no center distance filter), a count
// filter that never moves its threshold (every number of nodes is in its range): the threshold
// is set by hand, first under the weight of the nodes of two depths (they are shown), then
// between the two weights. A node shown in the last frame stays while its weight is over
// threshold / factor.
const TREE = `gen=nTree&depth=5&childs=6&${S.filter({ nodes: { count: { visibleNodes: { min: 1, max: 1e9 } }, filters: { centerDistance: null } } })}`

// the nodes of depth 2 and 3 shown with the low threshold, then the ones still shown with the high one
const run = (page, keep) => page.evaluate(async keep => {
    const ht = harness.ht, wait = () => new Promise(r => setTimeout(r, 120))
    const factor = keep === 'function' ? (n => n.depth === 3 && n.parent.mergeId % 2 === 0 ? 10 : 1)
                 : keep === 'same'     ? (() => 10)
                 : keep
    ht.configure({ filter: { nodes: { keep: factor } } })
    const all = ht.data.descendants()
    const w = d => all.find(n => n.depth === d).precalc.cullingWeight, w2 = w(2), w3 = w(3)
    const shown = d => ht.unitdisk.cache.unculledNodes.filter(n => n.depth === d)
    const draw = async threshold => { ht.state.magic = 1 / threshold; ht.drawDetailFrame(); await wait() }
    // under both weights, twice: shown in the last frame
    await draw(w3 / 2); await draw(w3 / 2)
    const before = { parents: shown(2), children: shown(3) }
    // over a parent's weight; within the factor 10 of a child's (w2 < 10 w3)
    const high = Math.sqrt(w2 * 10 * w3)
    await draw(high)
    const first = { parents: shown(2), children: shown(3) }
    await draw(high)
    const again = { parents: shown(2), children: shown(3) }
    const even = n => n.mergeId % 2 === 0, ids = l => l.map(n => n.mergeId).sort((a, b) => a - b)
    return {
        w2, w3, high, parents: before.parents.length, children: before.children.length,
        evenParents: before.parents.filter(even).length,
        held: ids(first.parents), heldChildren: ids(first.children),
        expectedParents: ids(before.parents.filter(even)),
        expectedChildren: ids(before.children.filter(n => even(n.parent))),
        allParents: ids(before.parents), allChildren: ids(before.children),
        stable: JSON.stringify(ids(again.parents)) === JSON.stringify(ids(first.parents)) && JSON.stringify(ids(again.children)) === JSON.stringify(ids(first.children)),
    }
}, keep)

test('filter.nodes.keep as a function: the nodes with a larger factor stay at the threshold, and their ancestors with them', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const r = await run(page, 'function')
    // the scene: parents heavier than children, the high threshold between them and within the factor
    expect(r.w2).toBeGreaterThan(r.w3)
    expect(r.high).toBeGreaterThan(r.w2)
    expect(r.high).toBeLessThan(10 * r.w3)
    expect(r.evenParents).toBeGreaterThan(2)
    expect(r.evenParents).toBeLessThan(r.parents)
    // the children of every second parent have the factor 10: they stay, and their parents,
    // whose own factor is 1 and whose weight is under the threshold, stay with them; the others go
    expect(r.heldChildren).toEqual(r.expectedChildren)
    expect(r.held).toEqual(r.expectedParents)
    expect(r.stable).toBe(true)
    expectNoErrors(errors)
})

test('filter.nodes.keep: a function that gives every node the same factor acts as the number; 1 keeps none', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const number = await run(page, 10)
    const same = await run(page, 'same')
    const none = await run(page, 1)
    // the factor 10 for all: every shown node of both depths stays
    expect(number.held).toEqual(number.allParents)
    expect(number.heldChildren).toEqual(number.allChildren)
    expect(same.held).toEqual(number.held)
    expect(same.heldChildren).toEqual(number.heldChildren)
    // no preference: the threshold is over both weights, none of them stays
    expect(none.held).toEqual([])
    expect(none.heldChildren).toEqual([])
    expectNoErrors(errors)
})

test('filter.nodes.keep as a function is asked once per node of the tree, not per frame; api.refreshNodeFlags asks again', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, wait = () => new Promise(r => setTimeout(r, 120))
        let calls = 0
        // by a field of the node the application sets: its icon
        ht.configure({ filter: { nodes: { keep: n => { calls++; return n.precalc.icon ? 10 : 1 } } } })
        const all = ht.data.descendants()
        const w = d => all.find(n => n.depth === d).precalc.cullingWeight, w2 = w(2), w3 = w(3), high = Math.sqrt(w2 * 10 * w3)
        const shown = d => ht.unitdisk.cache.unculledNodes.filter(n => n.depth === d).length
        const draw = async threshold => { ht.state.magic = 1 / threshold; ht.drawDetailFrame(); await wait() }
        // the nodes of depth 3 shown, then the threshold over their weight and within the factor
        const round = async () => { await draw(w3 / 2); await draw(w3 / 2); const before = shown(3); await draw(high); return { before, held: shown(3), calls } }
        const none = await round(), again = await round()
        // the nodes of depth 3 get an icon: not seen until the tree is told
        for (const n of all) if (n.depth === 3) n.precalc.icon = '🙂'
        const unseen = await round()
        ht.api.refreshNodeFlags()
        const seen = await round()
        return { nodes: all.length, none, again, unseen, seen }
    })
    expect(r.none.before).toBeGreaterThan(5)
    expect(r.none).toEqual({ before: r.none.before, held: 0, calls: r.nodes })
    expect(r.again).toEqual(r.none)
    expect(r.unseen).toEqual(r.none)
    expect(r.seen).toEqual({ before: r.none.before, held: r.none.before, calls: 2 * r.nodes })
    expectNoErrors(errors)
})
