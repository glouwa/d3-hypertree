import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, diskBox, waitForStable, S } from './helpers.mjs'

// Live updates (docs/dev/architecture/LIVE-UPDATES.md): every change goes into the running tree, the
// tree is never created again. An effect implies others (config/schema.ts implies); after
// a change the tree equals a fresh one with the same configuration: the weights, the zoom
// bounds, the positions at the same λ.

test('effectsOf: an effect with everything it implies, in the order they are applied', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    const r = await page.evaluate(() => Object.fromEntries([
        'layout.fan', 'layout.type', 'layout.rootWedge.angle', 'data.initBFS', 'data.loader', 'lang.initBFS',
        'filter.nodes.count', 'filter.nodes.count.visibleNodes', 'filter.nodes.filters.branchWeight', 'filter.nodes.filters.relatedness',
        'filter.labels.filters.branchWeight', 'filter.labels.filters.centerDistance', 'filter.labels.filters', 'filter.labels.quotas.areas', 'navigation.start', 'navigation.zoom.minFill',
        'draw.label.fontSize', 'view.projection', 'layout.inactive.berge.fan',
    ].map(p => [p, hyt.effectsOf(p).join(' ')])))
    expect(r).toEqual({
        'layout.fan':                             'layout bounds start frame',   // a new layout reaches elsewhere: the zoom bounds
        'layout.type':                            'layout bounds start frame',
        'layout.rootWedge.angle':                 'tree layers start frame',     // no loading, the projection takes the wedge
        'data.initBFS':                           'tree layers start frame',
        'data.loader':                            'data',
        'lang.initBFS':                           'lang',
        'filter.nodes.count':                   'frame',                       // the weights are summed with or without it (since 2026-12-05)
        'filter.nodes.count.visibleNodes': 'frame',
        // the terms of the tree's static values are applied with the weights, once per node (2026-12-05)
        'filter.nodes.filters.branchWeight':           'layout bounds start frame',
        'filter.nodes.filters.relatedness':       'frame',
        'filter.labels.filters.branchWeight':          'layout bounds start frame',
        'filter.labels.filters.centerDistance':   'frame',
        'filter.labels.filters':                  'layout bounds start frame',
        'filter.labels.quotas.areas':             'frame',
        'navigation.start':                       'start',
        'navigation.zoom.minFill':                'bounds frame',
        'draw.label.fontSize':                      'none',
        'view.projection':                        'layers frame',
        'layout.inactive.berge.fan':              'none',
    })
})

// what makes a tree comparable: the weights, the zoom bounds, the positions at one λ
const snapshot = page => page.evaluate(() => {
    const ht = harness.ht
    ht.layout.place(ht.data, .3)
    const nodes = ht.data.descendants().slice(0, 60)
    return {
        bounds: ht.zoomBounds.map(x => +x.toFixed(6)),
        culling: nodes.map(n => n.precalc.cullingWeight),
        icons: nodes.filter(n => n.precalc.icon).length,
        z: nodes.map(n => n.layout && n.layout.z ? [+n.layout.z.re.toFixed(6), +n.layout.z.im.toFixed(6)] : null),
    }
})

const TREE = 'gen=nTree&depth=5&childs=3'
for (const [name, base, change] of [
    ['layout type (zoom bounds by minFill)', { navigation: { zoom: { minFill: .9 } } }, { layout: { type: 'buchheim' } }],
    ['Bergé rootLinkLength with its ramp (zoom bounds by minFill)', { navigation: { zoom: { minFill: .9 } } }, { layout: { rootLinkLength: .2, rootLinkRamp: true } }],
    ['the root wedge (effect tree)', {}, { layout: { rootWedge: { angle: Math.PI } } }],
    ['the count filter switched off', {}, { filter: { nodes: { count: null } } }],
    ['minFill off after on (the configured bounds again)', { navigation: { zoom: { minFill: .9 } } }, { navigation: { zoom: { minFill: null } } }],
]) {
    test(`configure equals a fresh tree: ${name}`, async ({ page }) => {
        const errors = collectErrors(page)
        // fresh with base and change together
        const both = JSON.parse(JSON.stringify(base))
        const merge = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && a[k] !== null ? merge(a[k], v) : v; return a }
        merge(both, change)
        await openTree(page, `${TREE}&${S.model(both)}`)
        const fresh = await snapshot(page)
        // base, then the change live
        await openTree(page, `${TREE}&${S.model(base)}`)
        await page.evaluate(c => harness.ht.configure(c), change)
        await page.waitForTimeout(200)
        const live = await snapshot(page)
        expect(live).toEqual(fresh)
        expectNoErrors(errors)
    })
}

// a change is drawn in one data frame: the unit disk built again (effect 'layers', implied by
// 'tree') draws in the frame at the end of the effects, not in one of its own before it
// (until 2026-12-11 two data frames, the first before the labels and the bounds were done).
// The frames of the unit disk's class: a 'layers' change makes a new one.
for (const [name, change] of [
    ['the projection (effect layers)', { view: { projection: 'equal-area' } }],
    ['the root wedge (effect tree, implies layers)', { layout: { rootWedge: { angle: Math.PI / 2 } } }],
    ['the layout type (effect layout)', { layout: { type: 'buchheim' } }],
    // (the language loader's callback draws; the harness's loader calls back at once)
    ['the language map (effect lang)', { lang: { map: { a: 'b' } } }],
]) {
    test(`configure draws one data frame: ${name}`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, TREE)
        const reasons = await page.evaluate(c => {
            const ht = harness.ht, UD = Object.getPrototypeOf(ht.unitdisk), frame = UD.frame, log = []
            UD.frame = function (reason, ...a) { log.push(reason); return frame.call(this, reason, ...a) }
            try { ht.configure(c) } finally { UD.frame = frame }
            return log
        }, change)
        expect(reasons.filter(r => r === 'data')).toEqual(['data'])
        expectNoErrors(errors)
    })
}

// away from the root by a drag, then at rest: the node in the middle is another
const dragAway = async page => {
    const box = await diskBox(page)
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx - box.width * .3, cy - box.height * .2, { steps: 15 })
    await page.mouse.up()
    await waitForStable(page)
}

// navigation.zoom.minFill measures the zoom bounds with the root in the middle of the view;
// then the view goes back to where it was. Until 2026-12-12 it stayed there: a change of
// the zoom bounds, the layout or the filter weights at runtime put the root in the middle
// (the tree jumped). The bounds computed again leave the view exactly as it was (its
// translation, its turn, its origin), also without configure, which keeps the node in the
// middle in any case (below).
test('zoom.minFill: computing the zoom bounds again leaves the view as it is', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&labels=1&${S.model({ navigation: { zoom: { minFill: .9 } } })}`)
    await dragAway(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, t = ht.state.transformation
        const view = () => ({ P: { ...t.state.P }, θ: { ...t.state.θ }, λ: t.state.λ, origin: ht.origin.mergeId, center: t.cache.centerNode.mergeId })
        const before = view()
        ht.updateBounds()
        return { before, after: view(), root: ht.data.mergeId }
    })
    expect(r.before.origin).not.toBe(r.root)
    expect(r.after).toEqual(r.before)
    expectNoErrors(errors)
})
for (const [name, change] of [
    ['the zoom bounds (effect bounds)', { navigation: { zoom: { minFill: .8 } } }],
    ['a culling filter (effect layout, implies bounds)', { filter: { nodes: { filters: { branchWeight: { weight: 1.2 } } } } }],
]) {
    test(`configure keeps the view with zoom.minFill: ${name}`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `${TREE}&labels=1&${S.model({ navigation: { zoom: { minFill: .9 } } })}`)
        await dragAway(page)
        // the node in the middle and where it is shown, the zoom
        const view = () => page.evaluate(() => {
            const ht = harness.ht, n = ht.state.transformation.cache.centerNode
            return { center: n.mergeId, root: ht.data.mergeId, at: { re: n.cache.re, im: n.cache.im }, λ: ht.state.transformation.state.λ }
        })
        const before = await view()
        expect(before.center).not.toBe(before.root)
        const effect = await page.evaluate(c => harness.ht.configure(c), change)
        expect(['bounds', 'layout']).toContain(effect)
        const after = await view()
        expect(after.λ).toBe(before.λ)                                  // (within the new bounds)
        expect(after.center).toBe(before.center)
        expect(Math.hypot(after.at.re - before.at.re, after.at.im - before.at.im)).toBeLessThan(1e-9)
        expectNoErrors(errors)
    })
}

// configure keeps the node in the middle of the view at its place, as reconfigure does (the
// user's choice, 2026-12-12). Before, a layout change by configure moved it: Bergé's
// rootLinkLength .2 by 0.083 of the disk radius, the layout type buchheim put another node
// in the middle.
for (const [name, change] of [
    ['Bergé rootLinkLength', { layout: { rootLinkLength: .2 } }],
    ['the layout type', { layout: { type: 'buchheim' } }],
]) {
    test(`configure keeps the node in the middle at its place: ${name}`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `${TREE}&labels=1`)
        await dragAway(page)
        const before = await page.evaluate(() => {
            const ht = harness.ht, n = ht.state.transformation.cache.centerNode
            return { id: n.mergeId, root: ht.data.mergeId, at: { re: n.cache.re, im: n.cache.im } }
        })
        expect(before.id).not.toBe(before.root)
        const after = await page.evaluate(([c, id]) => {
            harness.ht.configure(c)
            const n = harness.ht.data.descendants().find(n => n.mergeId === id)
            return { re: n.cache.re, im: n.cache.im }
        }, [change, before.id])
        expect(Math.hypot(after.re - before.at.re, after.im - before.at.im)).toBeLessThan(1e-9)
        expectNoErrors(errors)
    })
}

// after a change the navigation works: the wheel zooms in and out, a drag moves the view
// (reported 2026-11-29: after changing values one often could not navigate)
for (const [name, change] of [
    ['the layout type', { layout: { type: 'buchheim' } }],
    ['minFill on', { navigation: { zoom: { minFill: .9 } } }],
    ['the root wedge', { layout: { rootWedge: { angle: Math.PI / 2 } } }],
    ['the projection', { view: { projection: 'equal-area' } }],
    ['the spiral (not in wedges)', { layout: { type: 'spiral' } }],
]) {
    test(`navigation after a change: ${name}`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `${TREE}&labels=1`)
        await page.evaluate(c => harness.ht.configure(c), change)
        await page.waitForTimeout(300)
        const box = await diskBox(page)
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2
        const view = () => page.evaluate(() => { const s = harness.ht.state.transformation.state; return { re: s.P.re, im: s.P.im, λ: s.λ } })
        await page.mouse.move(cx, cy)
        const v0 = await view()
        for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(60) }
        await page.waitForTimeout(400)
        const out = await view()
        for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(60) }
        await page.waitForTimeout(400)
        const inn = await view()
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        await page.mouse.move(cx + box.width * .1, cy + box.height * .05, { steps: 15 })
        await page.mouse.up()
        await page.waitForTimeout(300)
        const dragged = await view()
        const [lo, hi] = await page.evaluate(() => harness.ht.zoomBounds)
        // the wheel moves λ in both directions unless it is at a bound already
        if (v0.λ > lo + 1e-6) expect(out.λ).toBeLessThan(v0.λ)
        expect(inn.λ).toBeGreaterThan(out.λ)
        expect(inn.λ).toBeLessThanOrEqual(hi + 1e-9)
        expect(Math.hypot(dragged.re - inn.re, dragged.im - inn.im)).toBeGreaterThan(1e-3)
        expectNoErrors(errors)
    })
}

test('data.initBFS live: the icons follow, the data is not loaded again, the view stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const r = await page.evaluate(() => {
        const ht = harness.ht, data = ht.data, s = ht.state.transformation.state
        // (the view as where the root is shown: with the root as the origin P itself; read
        // back the same way, whatever node the origin is by then)
        const view = () => { const v = ht.stats(); return { re: v.P.re, im: v.P.im, λ: v.λ } }
        ht.setOrigin(null); s.P = { re: .2, im: -.1 }; ht.update.transformation()
        const before = view()
        const effect = ht.configure({ data: { initBFS: (h, n) => { n.precalc.icon = n.children ? undefined : '🌱' } } })
        const icons = ht.data.leaves().filter(n => n.precalc.icon === '🌱').length
        const off = ht.configure({ data: { initBFS: (h, n) => {} } })
        return { effect, off, icons, after: ht.data.leaves().filter(n => n.precalc.icon).length, sameData: ht.data === data,
                 view: view(), before, labels: ht.data.descendants().filter(n => n.precalc.label !== undefined).length }
    })
    expect(r.effect).toBe('tree')
    expect(r.icons).toBeGreaterThan(100)
    expect(r.after).toBe(0)                                 // the old initBFS's icons are gone
    expect(r.sameData).toBe(true)
    expect(Math.hypot(r.view.re - r.before.re, r.view.im - r.before.im)).toBeLessThan(1e-12)
    expect(r.view.λ).toBe(r.before.λ)
    expectNoErrors(errors)
})

// Where the root is shown, not state.P: P is relative to the origin, and the origin is the
// root after the animation only when it had enough frames. With a busy main thread it ends
// at a child of the root that is a little nearer to the middle (the same picture, P the
// child's place: −.0202, −.203); so the test failed once in a full run under load, 2026-12-29.
// busy: the main thread kept busy that many ms in each of the animation's first frames
for (const busy of [0, 250])
test(`navigation.start live: api.gotoStart goes to the new start view${busy ? ', also when the animation gets only a few frames' : ''}`, async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.navigation({ start: { type: 'view', P: { re: 0, im: .3 }, λ: .2 } })}`)
    await page.evaluate(() => harness.ht.startPromise)
    const r = await page.evaluate(async (busy) => {
        const ht = harness.ht
        const effect = ht.configure({ navigation: { start: { type: 'view', P: { re: .1, im: -.2 }, λ: .25 } } })
        const there = ht.api.gotoStart()
        for (let k = 0; busy && k < 4; k++) {
            await new Promise(ok => requestAnimationFrame(ok))
            for (const until = performance.now() + busy; performance.now() < until;) {}
        }
        await there
        const s = ht.state.transformation.state, at = ht.data.cache
        return { effect, root: { re: +at.re.toFixed(4), im: +at.im.toFixed(4) }, λ: +s.λ.toFixed(4) }
    }, busy)
    expect(r.effect).toBe('start')
    expect(r.root).toEqual({ re: .1, im: -.2 })
    expect(r.λ).toBe(.25)
    expectNoErrors(errors)
})

// navigation.start 'node' (2026-12-04): the node find accepts in the middle, at λ; no such
// node: the overview
test('navigation.start node: the start view puts the found node in the middle, at its λ', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const target = ht.data.descendants().find(n => n.depth === 3 && n.children)
        const effect = ht.configure({ navigation: { start: { type: 'node', find: n => n === target, λ: .25 } } })
        await ht.api.gotoStart()
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const s = ht.state.transformation.state
        const none = ht.configure({ navigation: { start: { type: 'node', find: n => false, λ: .25 } } })
        const overview = ht.api.overview(), start = ht.startView()
        return { effect, none, λ: +s.λ.toFixed(4), off: Math.hypot(target.cache.re, target.cache.im),
                 fallback: Math.hypot(start.P.re - overview.P.re, start.P.im - overview.P.im) }
    })
    expect(r.effect).toBe('start')
    expect(r.λ).toBe(.25)
    expect(r.off).toBeLessThan(.01)               // in the middle (view units, the radius 1)
    expect(r.fallback).toBeLessThan(1e-9)         // no node found: the overview
    expectNoErrors(errors)
})

test('lang.initBFS and lang.map live (effect lang): the labels follow, the data stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&labels=1`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, data = ht.data
        const effect = ht.configure({ lang: { initBFS: (h, n) => { n.precalc.label = (h.langMap && h.langMap[n.data.name]) || 'x' + n.depth } } })
        await new Promise(ok => setTimeout(ok, 50))
        const byDepth = ht.data.descendants().filter(n => n.precalc.label === 'x' + n.depth).length
        const name = ht.data.children[0].data.name
        const map = ht.configure({ lang: { map: { [name]: 'mapped' } } })
        await new Promise(ok => setTimeout(ok, 50))
        return { effect, map, byDepth, mapped: ht.data.children[0].precalc.label, sameData: ht.data === data, nodes: ht.data.descendants().length }
    })
    expect(r.effect).toBe('lang')
    expect(r.map).toBe('lang')
    expect(r.byDepth).toBe(r.nodes)
    expect(r.mapped).toBe('mapped')
    expect(r.sameData).toBe(true)
    expectNoErrors(errors)
})
