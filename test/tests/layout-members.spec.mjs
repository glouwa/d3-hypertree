import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// The layout types' own members (layout/layout-types.ts, their defaults: layouts.ts
// BERGE_DEFAULTS, BUCHHEIM_DEFAULTS, SPIRAL_DEFAULTS, data/fan-weight.ts FAN_DEFAULTS; Bergé's
// typed members fan and squeeze: layout-types.ts fanTypes, squeezeTypes):
// each one changes what it says; the defaults give the picture as before.

// in the page: the hyperbolic distance of two disk points, positions at a λ
const helpers = () => {
    window.__hdist = (a, b) => {
        const nr = { re: a.re - b.re, im: a.im - b.im }
        const dn = { re: 1 - (a.re * b.re + a.im * b.im), im: -(a.re * b.im - a.im * b.re) }
        return 2 * Math.atanh(Math.hypot(nr.re, nr.im) / Math.hypot(dn.re, dn.im))
    }
}

test('Bergé rootLinkLength and linkDecay: the root\'s children and the deeper links', async ({ page }) => {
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
        ht.configure({ layout: { rootLinkLength: .25 } })
        const shortRoot = measure()
        ht.configure({ layout: { rootLinkLength: .5, linkDecay: .7 } })
        const decayed = measure()
        return { base, shortRoot, decayed, λ }
    })
    expect(r.base.child).toBeCloseTo(r.λ * .5, 6)                 // default: the root's children half
    expect(r.shortRoot.child).toBeCloseTo(r.λ * .25, 6)
    expect(r.decayed.child).toBeCloseTo(r.base.child, 6)          // linkDecay starts below the root's children
    expect(r.decayed.deep).toBeLessThan(r.base.deep * .85)        // a depth-2 link: λ × .7
    expectNoErrors(errors)
})

test('Bergé fan (typed): multirow min, runDivisor, step shape the staircase; null one row', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=star&n=250')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const read = () => {
            ht.layout.place(ht.data, .05)          // (small: the rows stay inside the disk)
            const rs = ht.data.children.map(c => Math.hypot(c.layout.z.re, c.layout.z.im))
            return { run: ht.data.precalc.fanRun, spread: Math.max(...rs) - Math.min(...rs) }
        }
        const own = hyt.BergeLayout.defaults.fan, core = hyt.coreDefaults().layout.fan
        const defaults = JSON.parse(JSON.stringify(ht.args.layout.fan))
        const base = read()
        ht.configure({ layout: { fan: { runDivisor: 4 } } }); const divided = read()
        ht.configure({ layout: { fan: { runDivisor: 2, step: .3 } } }); const stepped = read()
        ht.configure({ layout: { fan: { step: .15, min: 1000 } } }); const few = read()
        ht.configure({ layout: { fan: null } }); const off = read()
        ht.configure({ layout: { fan: 'multirow' } }); const back = read(), backArgs = JSON.parse(JSON.stringify(ht.args.layout.fan))
        return { own, core, defaults, base, divided, stepped, few, off, back, backArgs }
    })
    expect(r.own).toBeNull()                                         // Bergé's own default: one row
    expect(r.core).toEqual({ type: 'multirow', min: 3, step: .15, runDivisor: 2 })   // the default configuration turns it on, its members visible
    expect(r.defaults).toEqual({ type: 'multirow', min: 3, step: .15, runDivisor: 2 })
    expect(r.base.run).toBe(Math.ceil(249 / Math.log(249) / 2))     // the default: k / ln k / 2
    expect(r.divided.run).toBe(Math.ceil(249 / Math.log(249) / 4))
    expect(r.stepped.spread).toBeGreaterThan(r.base.spread * 1.5)    // rows further apart
    expect(r.few.run).toBeUndefined()                                // below min: one row
    expect(r.few.spread).toBeLessThan(r.base.spread)
    expect(r.off.run).toBe(1)                                        // null: one row, every leaf its own angle
    expect(r.off.spread).toBeLessThan(1e-9)
    expect(r.back.run).toBe(r.base.run)                              // a name alone: { type: name }, the defaults
    expect(r.backArgs).toEqual(r.defaults)
    expectNoErrors(errors)
})

test('Bergé squeeze (typed): null by default, a type alone gets the base members\' defaults', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=fan&n=12&depth=3')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const w = c => c.precalc.angleWeight !== undefined ? c.precalc.angleWeight : c.precalc.layoutWeight
        const proportional = () => { let dev = 0; ht.data.each(n => { const cl = n.children; if (!cl) return; const s = cl.reduce((a, c) => a + w(c), 0); for (const c of cl) dev = Math.max(dev, Math.abs(c.precalc.angleShare - w(c) / s)) }); return dev }
        const off = { args: ht.args.layout.squeeze, dev: proportional() }
        ht.configure({ layout: { squeeze: 'link' } })
        const link = JSON.parse(JSON.stringify(ht.args.layout.squeeze))
        ht.configure({ layout: { squeeze: { type: 'angle', exponent: .5 } } })
        const angle = { args: JSON.parse(JSON.stringify(ht.args.layout.squeeze)), dev: proportional() }
        ht.configure({ layout: { squeeze: null } })
        return { off, link, angle, back: proportional() }
    })
    expect(r.off.args).toBeNull()
    expect(r.off.dev).toBeLessThan(1e-9)                     // null: the parts in proportion
    expect(r.link).toEqual({ type: 'link', at: 'all', exponent: .75 })
    expect(r.angle.args).toEqual({ type: 'angle', at: 'all', exponent: .5 })
    expect(r.angle.dev).toBeGreaterThan(.01)
    expect(r.back).toBeLessThan(1e-9)
    expectNoErrors(errors)
})

test('Bergé squeeze exponent: the wedge parts by the angle weight to a power', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=fan&n=12&depth=3')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const w = c => c.precalc.angleWeight !== undefined ? c.precalc.angleWeight : c.precalc.layoutWeight
        // the largest deviation of every node's share from w^e over its siblings' sum (the leaf
        // children together one such child, split among them by weight)
        // the fan (fan-weight.ts fanChildren): leaves, and inner children below 1 % of the
        // heaviest when there are at least 5 of them
        const fanOf = cl => {
            const max = Math.max(...cl.map(w)), light = cl.filter(c => c.children && c.children.length && w(c) < max * .01)
            return new Set([...cl.filter(c => !c.children || !c.children.length), ...(light.length >= 5 ? light : [])])
        }
        let fanSet = new Set()
        const inner = c => !fanSet.has(c)
        const check = e => {
            let dev = 0, minShare = 1
            ht.data.each(n => {
                if (!n.children || n.children.length < 2) return
                fanSet = fanOf(n.children)
                const leafSum = n.children.filter(c => !inner(c)).reduce((s, c) => s + w(c), 0)
                const fan = leafSum ? Math.pow(leafSum, e) : 0
                const own = c => inner(c) ? Math.pow(w(c), e) : fan * w(c) / leafSum
                const sum = n.children.filter(inner).reduce((s, c) => s + Math.pow(w(c), e), 0) + fan
                for (const c of n.children) {
                    dev = Math.max(dev, Math.abs(c.precalc.angleShare - own(c) / sum))
                    if (inner(c)) minShare = Math.min(minShare, c.precalc.angleShare)
                }
            })
            return { dev, minShare }
        }
        const one = check(1)
        ht.configure({ layout: { squeeze: { type: 'angle', exponent: .5 } } }); const half = check(.5)
        ht.configure({ layout: { squeeze: null } })
        return { one, half }
    })
    expect(r.one.dev).toBeLessThan(1e-9)
    expect(r.half.dev).toBeLessThan(1e-9)
    expect(r.half.minShare).toBeGreaterThanOrEqual(r.one.minShare)   // the smallest part grows
    expectNoErrors(errors)
})

test('Bergé squeeze exponent as a function: each node\'s children share its wedge by its own exponent', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=fan&n=12&depth=3')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        // the shares with one exponent for all, per node
        const sharesWith = e => {
            ht.configure({ layout: { squeeze: { type: 'angle', exponent: e } } })
            const m = new Map()
            ht.data.each(n => m.set(n, n.precalc.angleShare))
            return m
        }
        const half = sharesWith(.5), three = sharesWith(.75)
        // the nodes whose children's parts differ by the exponent (in the generated fan: the
        // root); .5 there, .75 at every other node; the function is asked per node
        const differ = []
        ht.data.each(n => { if (n.children && n.children.some(c => Math.abs(half.get(c) - three.get(c)) > 1e-6)) differ.push(n) })
        const chosen = new Set(differ.slice(0, 1)), asked = new Set()
        const at = n => { asked.add(n); return chosen.has(n) ? .5 : .75 }
        ht.configure({ layout: { squeeze: { type: 'angle', exponent: at } } })
        const askedByLayout = asked.size                  // (before the check below asks too)
        let dev = 0
        ht.data.each(n => {
            if (!n.parent) return
            const want = (at(n.parent) === .5 ? half : three).get(n)
            dev = Math.max(dev, Math.abs(n.precalc.angleShare - want))
        })
        ht.configure({ layout: { squeeze: null } })
        let inner = 0
        ht.data.each(n => { if (n.children && n.children.length) inner++ })
        return { dev, chosen: chosen.size, asked: askedByLayout, inner }
    })
    expect(r.dev).toBeLessThan(1e-12)
    expect(r.chosen).toBe(1)                            // a node where .5 gives other parts than .75
    expect(r.asked).toBeGreaterThanOrEqual(r.inner)     // asked at every inner node
    expectNoErrors(errors)
})

test('Bergé squeeze at dominant: the exponent only beside one dominant child', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=fan&n=12&depth=3')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const w = c => c.precalc.angleWeight !== undefined ? c.precalc.angleWeight : c.precalc.layoutWeight
        ht.configure({ layout: { squeeze: { type: 'angle', exponent: .5, at: 'dominant' } } })
        let dev = 0, dominant = 0, plain = 0
        ht.data.each(n => {
            const cl = n.children
            if (!cl || cl.length < 2) return
            const sum = cl.reduce((s, c) => s + w(c), 0)
            const top = cl.reduce((a, c) => w(c) > w(a) ? c : a, cl[0]), rest = sum - w(top)
            const dom = rest > 0 && w(top) > rest
            const a = Math.sqrt(w(top)), b = Math.sqrt(rest)
            for (const c of cl) {
                const want = !dom ? w(c) / sum : c === top ? a / (a + b) : b / (a + b) * w(c) / rest
                dev = Math.max(dev, Math.abs(c.precalc.angleShare - want))
            }
            dom ? dominant++ : plain++
        })
        ht.configure({ layout: { squeeze: null } })
        return { dev, dominant, plain }
    })
    expect(r.dev).toBeLessThan(1e-9)
    expect(r.dominant).toBeGreaterThan(0)       // the generated fans have both kinds of nodes
    expect(r.plain).toBeGreaterThan(0)
    expectNoErrors(errors)
})

test('Bergé squeeze type link: the angles in proportion, a longer link of the same gain', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=fan&n=12&depth=3')
    const r = await page.evaluate(() => {
        const ht = harness.ht, λ = .3
        const w = c => c.precalc.angleWeight !== undefined ? c.precalc.angleWeight : c.precalc.layoutWeight
        const inner = c => !!(c.children && c.children.length)
        // the parts with the compensation by angle: the gain the link must give
        ht.configure({ layout: { squeeze: { type: 'angle', exponent: .5 } } })
        const byAngle = new Map(ht.data.descendants().map(c => [c, c.precalc.angleShare]))
        const plain = new Map(ht.data.descendants().filter(c => c.parent).map(c => [c, ht.layout.linkRadius(c, λ)]))
        ht.configure({ layout: { squeeze: { type: 'link' } } })        // (the type switched, the exponent stays: a base member)
        let shareDev = 0, stretchDev = 0, radiusDev = 0, stretched = 0
        ht.data.each(n => {
            const cl = n.children
            if (!cl || !cl.length) return
            const sum = cl.reduce((s, c) => s + w(c), 0)
            for (const c of cl) {
                const own = sum ? w(c) / sum : 1 / cl.length
                shareDev = Math.max(shareDev, Math.abs(c.precalc.angleShare - own))
                const gain = byAngle.get(c) / own
                const want = inner(c) && gain > 1 ? Math.log(gain) : 0
                stretchDev = Math.max(stretchDev, Math.abs(c.precalc.linkStretch - want))
                if (c.precalc.linkStretch > 0) {
                    stretched++
                    // the child's own wedge grows by (1 + r) / (1 − r): by e^stretch more
                    const r0 = plain.get(c), r1 = ht.layout.linkRadius(c, λ)
                    if (r1 < .999) radiusDev = Math.max(radiusDev, Math.abs((1 + r1) / (1 - r1) / ((1 + r0) / (1 - r0)) - Math.exp(c.precalc.linkStretch)))
                }
            }
        })
        ht.configure({ layout: { squeeze: null } })
        const back = ht.data.descendants().every(c => c.precalc.linkStretch === 0)
        return { shareDev, stretchDev, radiusDev, stretched, back }
    })
    expect(r.shareDev).toBeLessThan(1e-9)       // the angles as without compensation
    expect(r.stretchDev).toBeLessThan(1e-9)     // the link's gain is the angle's gain
    expect(r.radiusDev).toBeLessThan(1e-6)
    expect(r.stretched).toBeGreaterThan(0)
    expect(r.back).toBe(true)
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
