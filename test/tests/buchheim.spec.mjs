import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, expectPlausibleScene, S } from './helpers.mjs'

// layout.type 'buchheim' (layout/layout-types.ts, layouts.ts layoutBuchheim): the tidy tree of Buchheim, Jünger and
// Leipert (d3.tree), radial, the depth at the hyperbolic distance d · 2 artanh λ. With
// the filter on (the default) the filter and the zoom lay out node by node
// (noRecursion); until v2 every such call made the node a root at the center.

const TREE = `gen=nTree&depth=6&childs=3&${S.layoutType('buchheim')}`

// every node's position against the formula, from its tidy angle; the leaves in order
const check = () => {
    const ht = harness.ht, λ = ht.state.transformation.state.λ, a = Math.atanh(λ)
    let maxErr = 0, n = 0, outside = 0, unordered = 0, prev = -Infinity
    const w = ht.data.layout.wedge, width = (((w.Ω - w.α) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI
    ht.data.eachBefore(m => {
        const L = m.layout
        if (!L || !L.z) return
        const r = Math.tanh(m.depth * a)
        const e = { re: r * Math.cos(L.tidyθ), im: r * Math.sin(L.tidyθ) }
        maxErr = Math.max(maxErr, Math.hypot(L.z.re - e.re, L.z.im - e.im))
        if (L.tidyθ < w.α - 1e-9 || L.tidyθ > w.α + width + 1e-9) outside++
        if (!m.children) { if (L.tidyθ <= prev) unordered++; prev = L.tidyθ }
        n++
    })
    return { n, maxErr, outside, unordered, λ }
}

test('buchheim: every node at its tidy angle, its depth at the hyperbolic distance of λ', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    // the whole tree laid out for the current λ (the filter lays out only what it visits)
    await page.evaluate(() => harness.ht.layout.place(harness.ht.data, harness.ht.state.transformation.state.λ))
    const r = await page.evaluate(`(${check})()`)
    expect(r.n).toBe(1093)
    expect(r.maxErr).toBeLessThan(1e-12)
    expect(r.outside).toBe(0)                     // within the root wedge
    expect(r.unordered).toBe(0)                   // the leaves in their order around it
    // the root's children: λ from the center
    const d1 = await page.evaluate(() => harness.ht.data.children.map(c => Math.hypot(c.layout.z.re, c.layout.z.im)))
    for (const d of d1) expect(d).toBeCloseTo(r.λ, 12)
    await expectPlausibleScene(page)
    expectNoErrors(errors)
})

test('buchheim: a node laid out alone (noRecursion) lands where the whole layout puts it', async ({ page }) => {
    await openTree(page, TREE)
    const r = await page.evaluate(() => {
        const ht = harness.ht, type = (n, l, single) => ht.layout.place(n, l, single), λ = .37
        type(ht.data, λ)
        const full = new Map(); ht.data.each(n => full.set(n, { ...n.layout.z }))
        // the nodes in a shuffled order, one by one (deepest first: no parent needed)
        const ns = ht.data.descendants().reverse()
        let maxErr = 0, root = 0
        type(ht.data, .2)
        for (const n of ns) {
            type(n, λ, true)
            const f = full.get(n)
            maxErr = Math.max(maxErr, Math.hypot(n.layout.z.re - f.re, n.layout.z.im - f.im))
            if (n.parent && Math.hypot(n.layout.z.re, n.layout.z.im) < 1e-9) root++
        }
        return { maxErr, root }
    })
    expect(r.root).toBe(0)                        // no node but the root at the center
    expect(r.maxErr).toBeLessThan(1e-12)
})

test('buchheim: zooming changes the link length; the tree stays consistent', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const before = await page.evaluate(() => harness.ht.state.transformation.state.λ)
    // a zoom step on a node of depth 3 (what the wheel does: λ, then its chain laid out)
    await page.evaluate(() => {
        const ht = harness.ht, t = ht.state.transformation
        t.state.λ = t.state.λ * 1.5
        ht.updateLayoutPath_(ht.data.children[1].children[0].children[2])
        ht.update.transformation()
    })
    // the filter settles over a few frames
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, t = ht.state.transformation
        const node = ht.data.children[1].children[0].children[2]
        // the visible nodes: laid out by the filter for the new λ
        const visible = ht.unitdisk.cache.unculledNodes
        const λ = t.state.λ, a = Math.atanh(λ)
        let maxErr = 0
        for (const m of visible) {
            const rr = Math.tanh(m.depth * a)
            maxErr = Math.max(maxErr, Math.hypot(m.layout.z.re - rr * Math.cos(m.layout.tidyθ), m.layout.z.im - rr * Math.sin(m.layout.tidyθ)))
        }
        return { λ, maxErr, visible: visible.length, nodeR: Math.hypot(node.layout.z.re, node.layout.z.im) }
    })
    expect(r.λ).toBeCloseTo(before * 1.5, 9)
    expect(r.visible).toBeGreaterThan(10)        // zoomed in: λ ≈ .6, few levels in view
    expect(r.maxErr).toBeLessThan(1e-12)
    expect(r.nodeR).toBeCloseTo(Math.tanh(3 * Math.atanh(r.λ)), 9)
    await expectPlausibleScene(page)
    expectNoErrors(errors)
})

test('buchheim: with the filter on, a large tree is drawn and zooms', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `file=../examples/data/filesystem.d3.json&${S.layoutType('buchheim')}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const vis = ht.unitdisk.cache.unculledNodes
        const zs = vis.filter(n => n.parent).map(n => Math.hypot(n.layout.z.re, n.layout.z.im))
        return { visible: vis.length, atCenter: zs.filter(r => r < 1e-9).length }
    })
    expect(r.visible).toBeGreaterThan(30)
    expect(r.atCenter).toBe(0)
    await page.evaluate(() => harness.ht.api.gotoλ(.15))
    await waitForStable(page)
    await expectPlausibleScene(page)
    expectNoErrors(errors)
})
