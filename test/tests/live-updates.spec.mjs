import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// Live updates (docs/dev/LIVE-UPDATES.md): every change goes into the running tree, the
// tree is never created again. An effect implies others (config/schema.ts implies); after
// a change the tree equals a fresh one with the same configuration: the weights, the zoom
// bounds, the positions at the same λ.

test('effectsOf: an effect with everything it implies, in the order they are applied', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    const r = await page.evaluate(() => Object.fromEntries([
        'layout.multirow', 'layout.type', 'layout.rootWedge.angle', 'data.initBFS', 'data.loader', 'lang.initBFS',
        'filter.culling.weightFilter', 'filter.culling.weightFilter.rangeNodes', 'navigation.start', 'navigation.zoom.minFill',
        'draw.caption.px', 'view.projection', 'layout.inactive.berge.multirow',
    ].map(p => [p, hyt.effectsOf(p).join(' ')])))
    expect(r).toEqual({
        'layout.multirow':                        'layout bounds start frame',   // a new layout reaches elsewhere: the zoom bounds
        'layout.type':                            'layout bounds start frame',
        'layout.rootWedge.angle':                 'tree layers start frame',     // no loading, the projection takes the wedge
        'data.initBFS':                           'tree layers start frame',
        'data.loader':                            'data',
        'lang.initBFS':                           'lang',
        'filter.culling.weightFilter':            'layout bounds start frame',   // the culling weights differ with and without it
        'filter.culling.weightFilter.rangeNodes': 'frame',
        'navigation.start':                       'start',
        'navigation.zoom.minFill':                'bounds frame',
        'draw.caption.px':                        'none',
        'view.projection':                        'layers frame',
        'layout.inactive.berge.multirow':         'none',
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
    ['Bergé rootLinkLength (zoom bounds by minFill)', { navigation: { zoom: { minFill: .9 } } }, { layout: { rootLinkLength: .2 } }],
    ['the root wedge (effect tree)', {}, { layout: { rootWedge: { angle: Math.PI } } }],
    ['the weight filter switched off (the culling weights)', {}, { filter: { culling: { weightFilter: null } } }],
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

test('data.initBFS live: the icons follow, the data is not loaded again, the view stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const r = await page.evaluate(() => {
        const ht = harness.ht, data = ht.data, s = ht.state.transformation.state
        s.P = { re: .2, im: -.1 }; ht.update.transformation()
        const before = { re: s.P.re, im: s.P.im, λ: s.λ }
        const effect = ht.configure({ data: { initBFS: (h, n) => { n.precalc.icon = n.children ? undefined : '🌱' } } })
        const icons = ht.data.leaves().filter(n => n.precalc.icon === '🌱').length
        const off = ht.configure({ data: { initBFS: (h, n) => {} } })
        return { effect, off, icons, after: ht.data.leaves().filter(n => n.precalc.icon).length, sameData: ht.data === data,
                 view: { re: s.P.re, im: s.P.im, λ: s.λ }, before, labels: ht.data.descendants().filter(n => n.precalc.label !== undefined).length }
    })
    expect(r.effect).toBe('tree')
    expect(r.icons).toBeGreaterThan(100)
    expect(r.after).toBe(0)                                 // the old initBFS's icons are gone
    expect(r.sameData).toBe(true)
    expect(r.view).toEqual(r.before)
    expectNoErrors(errors)
})

test('navigation.start live: api.gotoStart goes to the new start view', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.navigation({ start: { type: 'view', P: { re: 0, im: .3 }, λ: .2 } })}`)
    await page.evaluate(() => harness.ht.startPromise)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const effect = ht.configure({ navigation: { start: { type: 'view', P: { re: .1, im: -.2 }, λ: .25 } } })
        await ht.api.gotoStart()
        const s = ht.state.transformation.state
        return { effect, P: { re: +s.P.re.toFixed(4), im: +s.P.im.toFixed(4) }, λ: +s.λ.toFixed(4) }
    })
    expect(r.effect).toBe('start')
    expect(r.P).toEqual({ re: .1, im: -.2 })
    expect(r.λ).toBe(.25)
    expectNoErrors(errors)
})
