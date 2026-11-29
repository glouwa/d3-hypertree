import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// The layout types' own members (layout/layout-types.ts, their defaults: layouts.ts
// BERGE_DEFAULTS, BUCHHEIM_DEFAULTS, SPIRAL_DEFAULTS, data/fan-weight.ts FAN_DEFAULTS):
// each one changes what it says; the defaults give the picture as before.

// in the page: the hyperbolic distance of two disk points, positions at a λ
const helpers = () => {
    window.__hdist = (a, b) => {
        const nr = { re: a.re - b.re, im: a.im - b.im }
        const dn = { re: 1 - (a.re * b.re + a.im * b.im), im: -(a.re * b.im - a.im * b.re) }
        return 2 * Math.atanh(Math.hypot(nr.re, nr.im) / Math.hypot(dn.re, dn.im))
    }
}

test('Bergé rootChildLength and linkDecay: the root\'s children and the deeper links', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=4&childs=2')
    await page.evaluate(helpers)
    const r = await page.evaluate(() => {
        const ht = harness.ht, λ = .3
        const measure = () => {
            ht.layout.place(ht.data, λ)
            const c = ht.data.children[0], g = c.children[0]
            return { child: Math.hypot(c.layout.z.re, c.layout.z.im), deep: __hdist(c.layout.z, g.layout.z) }
        }
        const base = measure()
        ht.configure({ layout: { rootChildLength: .25 } })
        const shortRoot = measure()
        ht.configure({ layout: { rootChildLength: .5, linkDecay: .7 } })
        const decayed = measure()
        return { base, shortRoot, decayed, λ }
    })
    expect(r.base.child).toBeCloseTo(r.λ * .5, 6)                 // default: the root's children half
    expect(r.shortRoot.child).toBeCloseTo(r.λ * .25, 6)
    expect(r.decayed.child).toBeCloseTo(r.base.child, 6)          // linkDecay starts below the root's children
    expect(r.decayed.deep).toBeLessThan(r.base.deep * .85)        // a depth-2 link: λ × .7
    expectNoErrors(errors)
})

test('Bergé fanMin, fanRunDivisor, fanStep: the staircase of many leaf children', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=star&n=250')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const read = () => {
            ht.layout.place(ht.data, .05)          // (small: the rows stay inside the disk)
            const rs = ht.data.children.map(c => Math.hypot(c.layout.z.re, c.layout.z.im))
            return { run: ht.data.precalc.fanRun, spread: Math.max(...rs) - Math.min(...rs) }
        }
        const base = read()
        ht.configure({ layout: { fanRunDivisor: 4 } }); const divided = read()
        ht.configure({ layout: { fanRunDivisor: 2, fanStep: .3 } }); const stepped = read()
        ht.configure({ layout: { fanStep: .15, fanMin: 1000 } }); const none = read()
        return { base, divided, stepped, none }
    })
    expect(r.base.run).toBe(Math.ceil(249 / Math.log(249) / 2))     // the default: k / ln k / 2
    expect(r.divided.run).toBe(Math.ceil(249 / Math.log(249) / 4))
    expect(r.stepped.spread).toBeGreaterThan(r.base.spread * 1.5)    // rows further apart
    expect(r.none.run).toBeUndefined()                               // below fanMin: one row
    expect(r.none.spread).toBeLessThan(r.base.spread)
    expectNoErrors(errors)
})

test('Buchheim cousinSeparation and depthDivides change the angles; spiral nodesPerTurn and zoom', async ({ page }) => {
    const errors = collectErrors(page)
    // (leaves on different depths: the gaps divided by the depth change the angles)
    await openTree(page, `gen=fan&n=12&depth=3&${S.layoutType('buchheim')}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const angles = () => { ht.layout.place(ht.data, .3); return ht.data.leaves().map(n => +Math.atan2(n.layout.z.im, n.layout.z.re).toFixed(5)).join() }
        const base = angles()
        ht.configure({ layout: { cousinSeparation: 4 } }); const cousins = angles()
        ht.configure({ layout: { cousinSeparation: 2, depthDivides: false } }); const flat = angles()
        ht.configure({ layout: { depthDivides: true } }); const back = angles()
        ht.configure({ layout: { type: 'spiral' } })
        const spiral = (λ) => { ht.layout.place(ht.data, λ); const n = ht.data.descendants()[10]; return [+n.layout.z.re.toFixed(5), +n.layout.z.im.toFixed(5)].join() }
        const fixed = [spiral(.2), spiral(.4)]
        ht.configure({ layout: { zoom: true } })
        const zoomed = [spiral(.2), spiral(.4)]
        ht.configure({ layout: { zoom: false, nodesPerTurn: 6 } })
        const turns = spiral(.2)
        return { base, cousins, flat, back, fixed, zoomed, turns, wedges: ht.layout.spreadsInWedges }
    })
    expect(r.cousins).not.toBe(r.base)
    expect(r.flat).not.toBe(r.base)
    expect(r.back).toBe(r.base)
    expect(r.fixed[0]).toBe(r.fixed[1])                 // a fixed spiral ignores λ
    expect(r.zoomed[0]).not.toBe(r.zoomed[1])           // zoom: it follows λ
    expect(r.turns).not.toBe(r.fixed[0])
    expect(r.wedges).toBe(false)                        // keepTreeInView does not bound the spiral
    expectNoErrors(errors)
})
