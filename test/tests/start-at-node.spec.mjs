import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// A node shown where it stood on another page of the same tree: api.view(n) gives its disk
// position P and the zoom λ; navigation.start 'node' with P and animate false shows it so in the
// first frame, nothing moves, the picture not turned. And the nodes layer's nodeAt, which finds
// the node whose disk is under a view position.

const filterOpt = S.filter({ nodes: { count: { visibleNodes: { min: 60, max: 120 } } } })
const TREE = `gen=nTree&depth=7&childs=3&${filterOpt}`

const frames = 'new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))'

test('api.view(n) and navigation.start node with P and animate false: the node where it was, without an animation, the picture not turned', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const r = await page.evaluate(async (frames) => {
        const ht = harness.ht, wait = () => eval(frames)
        // a drawn node of depth 3 off the middle
        const drawn = ht.unitdisk.cache.unculledNodes
        const n = drawn.find(m => m.depth === 3 && Math.hypot(m.cache.re, m.cache.im) > .2)
        const v = ht.api.view(n)
        const P = { re: v.P.re, im: v.P.im }, λ = v.λ * 1.1
        const rotation = { ...ht.state.rotation }
        ht.configure({ navigation: { start: { type: 'node', find: m => m === n, P, λ, animate: false } } })
        const λs = []
        const tick = () => { λs.push(ht.state.transformation.state.λ); if (λs.length < 30) requestAnimationFrame(tick) }
        await ht.playStart()
        requestAnimationFrame(tick)
        await wait(); await new Promise(ok => setTimeout(ok, 600)); await wait()
        const w = ht.api.view(n)
        return {
            transition: !!ht.transition,
            moved: Math.hypot(w.P.re - P.re, w.P.im - P.im),
            λ: w.λ, wantλ: ht.clampλ(λ),
            λmin: Math.min(...λs), λmax: Math.max(...λs),
            rotation, after: ht.state.rotation,
            keys: Object.keys(w).sort(),
        }
    }, frames)
    expect(r.transition).toBe(false)
    expect(r.moved).toBeLessThan(1e-6)               // disk units (the radius 1)
    expect(r.λ).toBeCloseTo(r.wantλ, 9)
    expect(r.λmin).toBeCloseTo(r.wantλ, 9)           // no zoom from a point: λ the same in every frame
    expect(r.λmax).toBeCloseTo(r.wantλ, 9)
    expect(r.after).toEqual(r.rotation)              // the picture's turn at the root stays
    expect(r.keys).toEqual(['P', 'path', 'λ'])
    expectNoErrors(errors)
})

test('nodes layer nodeAt: the node whose disk is under a view position, at least minPx around its middle; nothing beside', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, layer = ht.unitdisk.layerStack.layers['nodes']
        const drawn = ht.unitdisk.cache.unculledNodes
        const n = drawn.find(m => m.depth === 3)
        const c = n.cacheDisk || n.cache
        // a view position as onClick gets it: the disk position (svg plane units)
        const near = layer.nodeAt({ re: c.re, im: c.im })
        // 30 css px beside the node, and the empty corner of the view
        const m = layer.d3updatePattern.group.getScreenCTM()
        const px = 1 / m.a
        const beside = { re: c.re + 30 * px, im: c.im }
        const nearest = drawn.filter(o => o !== n).reduce((d, o) => Math.min(d, Math.hypot((o.cacheDisk || o.cache).re - beside.re, (o.cacheDisk || o.cache).im - beside.im)), 1e9)
        return {
            near: near === n,
            beside: layer.nodeAt(beside) === n,
            besideWide: layer.nodeAt(beside, 40) === n || (nearest < 40 * px),
            corner: layer.nodeAt({ re: .99, im: .99 }) === undefined,
        }
    })
    expect(r.near).toBe(true)
    expect(r.beside).toBe(false)
    expect(r.besideWide).toBe(true)                  // 40 css px around it (or another node nearer)
    expect(r.corner).toBe(true)
    expectNoErrors(errors)
})
