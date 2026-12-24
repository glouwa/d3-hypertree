import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The view as a tuple (node, P) in the API: a node's path of child indices (api.pathOf,
// api.nodeAt), api.find, api.view() and api.goto({ node | path, P, λ }), a start view with a
// path, and the animations to a node out of view (interaction.animation.far: 'stages',
// 'geodesic'), exact however deep the tree is.

const NARY = 'gen=nTree&depth=6&childs=3'
// (a chain far deeper than the root's coordinates hold: 150 links of 2·artanh(.3) are 93 units)
const DEEP = 'gen=deepStar&arms=4&depth=200'

test('pathOf and nodeAt: every node and its path, the same node after another childOrder, null for a path to nowhere', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, NARY)
    const r = await page.evaluate(() => {
        const ht = harness.ht, nodes = ht.data.descendants()
        const paths = new Map(nodes.map(n => [n, ht.api.pathOf(n)]))
        const roundtrip = nodes.every(n => ht.api.nodeAt(paths.get(n)) === n)
        // another order of the children (the layout's), the paths stay (the data's order)
        ht.configure({ layout: { childOrder: 'alternating' } })
        const reordered = nodes.some(n => n.children && n.children[0] !== ht.api.nodeAt([...paths.get(n), 0]))
        const stays = nodes.every(n => ht.api.nodeAt(paths.get(n)) === n && JSON.stringify(ht.api.pathOf(n)) === JSON.stringify(paths.get(n)))
        return { roundtrip, reordered, stays, root: ht.api.pathOf(ht.data), deep: paths.get(nodes[nodes.length - 1]).length,
                 nowhere: [ht.api.nodeAt([7]), ht.api.nodeAt([0, -1]), ht.api.nodeAt([0, 1.5]), ht.api.nodeAt([0, 0, 0, 0, 0, 0, 0])],
                 found: ht.api.find(n => n.depth === 2) === ht.data.children[0].children[0], none: ht.api.find(() => false) }
    })
    expect(r.roundtrip).toBe(true)
    expect(r.reordered).toBe(true)
    expect(r.stays).toBe(true)
    expect(r.root).toEqual([])
    expect(r.deep).toBe(6)
    expect(r.nowhere).toEqual([null, null, null, null])
    expect(r.found).toBe(true)
    expect(r.none).toBe(null)
    expectNoErrors(errors)
})

test('view() and goto(view): a saved view (through JSON) gives the same picture back; goto({ path, P, λ }) puts the node at P', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, NARY)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const settle = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const picture = () => new Map(ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut).map(n => [n, { re: n.cache.re, im: n.cache.im }]))
        await ht.api.goto({ re: .3, im: -.25 }, .35)
        await settle()
        const saved = JSON.stringify(ht.api.view()), before = picture()
        await ht.api.gotoHome()
        await settle()
        await ht.api.goto(JSON.parse(saved))
        await settle()
        ht.update.transformation()
        const after = picture()
        let worst = 0, missing = 0
        for (const [n, z] of before) { const w = after.get(n); if (!w) { missing++; continue } worst = Math.max(worst, Math.hypot(w.re - z.re, w.im - z.im)) }
        // a node by its path, off the middle, zoomed
        const target = ht.data.children[2].children[1].children[0]
        await ht.api.goto({ path: ht.api.pathOf(target), P: { re: .2, im: .1 }, λ: .25 })
        await settle()
        ht.update.transformation()
        const at = { re: target.cache.re, im: target.cache.im }, λ = ht.state.transformation.state.λ
        // the same with the node object, and a path to nowhere
        await ht.api.goto({ node: ht.data.children[1], λ: null })
        await settle()
        const byNode = Math.hypot(ht.data.children[1].cache.re, ht.data.children[1].cache.im)
        const rejected = await ht.api.goto({ path: [9, 9] }).then(() => false, e => String(e))
        return { view: JSON.parse(saved), visible: before.size, worst, missing, at, λ, byNode, rejected }
    })
    expect(r.view.path.length).toBeGreaterThan(0)                // the origin followed the view
    expect(Math.hypot(r.view.P.re, r.view.P.im)).toBeLessThan(.5)
    expect(r.visible).toBeGreaterThan(50)
    expect(r.missing).toBe(0)
    expect(r.worst).toBeLessThan(1e-9)
    expect(Math.hypot(r.at.re - .2, r.at.im - .1)).toBeLessThan(1e-9)
    expect(r.λ).toBeCloseTo(.25, 12)
    expect(r.byNode).toBeLessThan(1e-9)
    expect(r.rejected).toContain('no node at the path')
    expectNoErrors(errors)
})

// the frames of an animation in the deep chain: every drawn link around the middle keeps its
// length (exact positions), and something is drawn in every frame
const watchFrames = () => {
    const ht = harness.ht, λlink = () => 2 * Math.atanh(ht.state.transformation.state.λ)
    const hd = (a, b) => 2 * Math.atanh(Math.min(1 - 1e-16, Math.hypot(a.re - b.re, a.im - b.im) / Math.hypot(1 - (a.re * b.re + a.im * b.im), a.re * b.im - a.im * b.re)))
    const seen = { frames: 0, worst: 0, empty: 0, origins: new Set(), nan: 0 }
    const frame = ht.unitdisk.frame.bind(ht.unitdisk)
    ht.unitdisk.frame = (reason, keep) => {
        frame(reason, keep)
        if (!ht.transition) return
        seen.frames++
        seen.origins.add(ht.origin)
        const vis = ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut)
        if (!vis.length) seen.empty++
        for (const n of vis) {
            if (!isFinite(n.cache.re) || !isFinite(n.cache.im)) { seen.nan++; continue }
            if (n.depth > 2 && n.parent && !n.parent.isOut && Math.hypot(n.cache.re, n.cache.im) < .9)
                seen.worst = Math.max(seen.worst, Math.abs(hd(n.cache, n.parent.cache) / λlink() - 1))
        }
    }
    return () => ({ frames: seen.frames, worst: seen.worst, empty: seen.empty, origins: seen.origins.size, nan: seen.nan })
}

for (const far of ['stages', 'geodesic']) {
    test(`a node out of view, 93 units away, far: '${far}': every frame exact, the node in the middle at the end; gotoHome from there`, async ({ page }) => {
        const errors = collectErrors(page)
        // (a fixed duration: at the default speed these 93 units would take half a minute)
        await openTree(page, `${DEEP}&${S.interaction({ animation: { far, duration: 600, speed: null } })}`)
        const r = await page.evaluate(async watch => {
            const ht = harness.ht
            const settle = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
            const down = (arm, depth) => { let n = ht.data.children[arm]; while (n.depth < depth) n = n.children[0]; return n }
            await ht.api.gotoλ(.3)
            ht.updateLayoutPath_(down(1, 150))              // a node deep in one arm in the middle, without an animation
            ht.update.transformation()
            await settle()
            const stats = new Function(`return (${watch})()`)()
            const target = down(2, 150)
            await ht.api.gotoNode(target)
            await settle()
            ht.update.transformation()
            const there = { ...stats(), at: Math.hypot(target.cache.re, target.cache.im), origin: ht.origin === target, center: ht.unitdisk.cache.centerNode === target }
            // back to the root: the root in the middle at the end (stats().P: where the root is shown)
            await ht.api.gotoHome()
            await settle()
            const P = ht.stats().P
            const home = { ...stats(), rootAt: Math.hypot(P.re, P.im), λ: ht.state.transformation.state.λ }
            // and with a zoom on the way: into the arm again, by its path
            await ht.api.goto({ path: ht.api.pathOf(down(3, 120)), λ: .4 })
            await settle()
            ht.update.transformation()
            const zoomed = { ...stats(), at: Math.hypot(down(3, 120).cache.re, down(3, 120).cache.im), λ: ht.state.transformation.state.λ }
            return { there, home, zoomed }
        }, watchFrames.toString())
        for (const s of [r.there, r.home, r.zoomed]) {
            expect(s.frames, JSON.stringify(s)).toBeGreaterThan(5)
            expect(s.empty, JSON.stringify(s)).toBe(0)
            expect(s.nan, JSON.stringify(s)).toBe(0)
            expect(s.worst, JSON.stringify(s)).toBeLessThan(1e-6)
            expect(s.origins, JSON.stringify(s)).toBeGreaterThan(3)        // the origin moved along the way
        }
        expect(r.there.at).toBeLessThan(1e-9)
        expect(r.there.origin).toBe(true)
        expect(r.home.rootAt).toBeLessThan(1e-9)
        expect(r.home.λ).toBeCloseTo(.3, 12)
        expect(r.zoomed.at).toBeLessThan(1e-9)
        expect(r.zoomed.λ).toBeCloseTo(.4, 12)
        expectNoErrors(errors)
    })
}

test('far as a function decides per animation (origin, target); a node in view goes by itself, whatever far says', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, DEEP)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const calls = []
        ht.configure({ interaction: { animation: { far: (o, t) => { calls.push([o.depth, t.depth]); return 'geodesic' } } } })
        await ht.api.gotoλ(.3)
        const down = (arm, depth) => { let n = ht.data.children[arm]; while (n.depth < depth) n = n.children[0]; return n }
        await ht.api.gotoNode(down(0, 3))                   // in view: no decision
        const near = calls.length
        await ht.api.gotoNode(down(1, 60))
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        ht.update.transformation()
        return { near, calls, at: Math.hypot(down(1, 60).cache.re, down(1, 60).cache.im) }
    })
    expect(r.near).toBe(0)
    expect(r.calls.length).toBe(1)
    expect(r.calls[0][1]).toBe(60)
    expect(r.at).toBeLessThan(1e-9)
    expectNoErrors(errors)
})

test('interaction.animation.speed: an animation takes its way\'s length / speed (a far node longer, the same speed); null: duration; a zoom alone: duration', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${DEEP}&${S.interaction({ animation: { speed: 4, duration: 400 } })}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, t = ht.state.transformation
        const down = (arm, depth) => { let n = ht.data.children[arm]; while (n.depth < depth) n = n.children[0]; return n }
        const timed = async f => { const t0 = performance.now(); await f(); return performance.now() - t0 }
        // the way of a goto to n: n's hyperbolic distance from the middle (n to the middle)
        const way = n => { ht.layoutChain(n, t.state.λ); const p = t.transformPoint(n.layout.z); return 2 * Math.atanh(Math.hypot(p.re, p.im)) }
        await ht.api.gotoλ(.3)
        const out = []
        for (const n of [down(0, 3), down(1, 4), down(2, 30)]) { const w = way(n); out.push({ way: w, ms: await timed(() => ht.api.gotoNode(n)) }) }
        ht.configure({ interaction: { animation: { speed: null } } })
        const fixed = await timed(() => ht.api.gotoNode(down(3, 12)))
        const zoom = await timed(() => ht.api.gotoλ(.4))
        return { out, fixed, zoom }
    })
    for (const o of r.out) expect(Math.abs(o.ms - 1000 * o.way / 4), JSON.stringify(r)).toBeLessThan(120)
    expect(r.out[2].way).toBeGreaterThan(10)                       // (the far one: by stages)
    expect(Math.abs(r.fixed - 400)).toBeLessThan(120)
    expect(Math.abs(r.zoom - 400)).toBeLessThan(120)
    expectNoErrors(errors)
})

test('navigation.start view with a path: the node at P after the start, also deep in a chain; a path to nowhere starts at the overview', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${NARY}&${S.navigation({ start: { type: 'view', path: [2, 1, 0], P: { re: .15, im: -.1 }, λ: .25 } })}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        await ht.startPromise
        ht.update.transformation()
        const n = ht.api.nodeAt([2, 1, 0])
        return { at: { re: n.cache.re, im: n.cache.im }, λ: ht.state.transformation.state.λ, start: ht.startView().node === n }
    })
    expect(Math.hypot(r.at.re - .15, r.at.im + .1)).toBeLessThan(1e-9)
    expect(r.λ).toBeCloseTo(.25, 12)
    expect(r.start).toBe(true)

    const deepPath = [1, ...Array(149).fill(0)]
    await openTree(page, `${DEEP}&${S.navigation({ start: { type: 'view', path: deepPath, P: { re: 0, im: 0 }, λ: .3 } })}&${S.interaction({ animation: { speed: null } })}`)
    const deep = await page.evaluate(async path => {
        const ht = harness.ht
        await ht.startPromise
        ht.update.transformation()
        const n = ht.api.nodeAt(path)
        return { depth: n.depth, at: Math.hypot(n.cache.re, n.cache.im), origin: ht.origin === n }
    }, deepPath)
    expect(deep.depth).toBe(150)
    expect(deep.at).toBeLessThan(1e-9)
    expect(deep.origin).toBe(true)

    await openTree(page, `${NARY}&${S.navigation({ start: { type: 'view', path: [5, 5], P: { re: .1, im: 0 }, λ: .25 } })}`)
    const nowhere = await page.evaluate(async () => {
        const ht = harness.ht
        await ht.startPromise
        // (the overview depends on the zoom it is computed at: both now, the start view again)
        ht.configure({ navigation: { start: { type: 'view', path: [5, 5], P: { re: .1, im: 0 }, λ: .25 } } })
        const v = ht.startView(), o = ht.api.overview()
        return { node: v.node === undefined, d: Math.hypot(v.P.re - o.P.re, v.P.im - o.P.im) }
    })
    expect(nowhere.node).toBe(true)
    expect(nowhere.d).toBeLessThan(1e-9)
    expectNoErrors(errors)
})

test('a node moved to the middle is the center node, also beside the last center (nearer than the hysteresis margin)', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, NARY)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, out = []
        ht.configure({ navigation: { zoom: { min: .001 } } })
        const a = ht.data.children[1].children[1], b = a.children[1], center = () => ht.stats().centerNode
        // (so small a zoom that a and b stand closer than .02, filter/culling.ts centerMargin)
        await ht.api.goto({ node: a, λ: .01 })
        for (const n of [b, a, b]) {
            const from = center()
            await ht.api.goto({ node: n })
            await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
            out.push({ reached: center() === n, apart: Math.hypot(from.cache.re - n.cache.re, from.cache.im - n.cache.im), changed: from !== n })
        }
        return out
    })
    for (const x of r) {
        expect(x.reached).toBe(true)
        expect(x.changed).toBe(true)
        expect(x.apart).toBeGreaterThan(.002)
        expect(x.apart).toBeLessThan(.02)
    }
    expectNoErrors(errors)
})
