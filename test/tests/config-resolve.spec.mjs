import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The configuration (src/config/): the defaults and the overlays resolved into one
// model with the provenance of every value, the merge rules, the migration of v1
// option names, and configure() at runtime (docs/dev/architecture/REFACTORING.md, section 2).

test('resolveModel: the defaults with the overlays applied, every value with its provenance', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    const r = await page.evaluate(() => {
        const { model, provenance } = hyt.resolveModel(hyt.defaults(), [
            { name: 'preset', overlay: { filter: { culling: { radius: .5 } }, navigation: { zoom: { min: .1, max: .2 } } } },
            { name: 'app',    overlay: { filter: { culling: { count: { visibleNodes: { min: 7, max: 9 } } } }, navigation: { zoom: { max: .4 } } } },
        ])
        return {
            alpha: model.filter.culling.count.alpha,
            range: model.filter.culling.count.visibleNodes,
            layers: model.layers.stack.length,
            whence: ['filter.culling.radius', 'filter.culling.count.alpha', 'filter.culling.count.visibleNodes.min', 'navigation.zoom.min', 'navigation.zoom.max', 'layers.stack']
                .map(p => [p, hyt.whence(provenance, p)]),
            λbounds: [model.navigation.zoom.min, model.navigation.zoom.max],
            culling: {
                radius: model.filter.culling.radius,
            },
        }
    })
    expect(r.culling.radius).toBe(.5)
    expect(r.alpha).toBe(1.05)                    // a default next to an overridden sibling stays
    expect(r.range).toEqual({ min: 7, max: 9 })
    expect(r.λbounds).toEqual([.1, .4])           // objects merge: the later overlay wins where it sets a member
    expect(r.layers).toBeGreaterThan(10)
    expect(r.whence).toEqual([
        ['filter.culling.radius', 'preset'], ['filter.culling.count.alpha', 'defaults'], ['filter.culling.count.visibleNodes.min', 'app'],
        ['navigation.zoom.min', 'preset'], ['navigation.zoom.max', 'app'], ['layers.stack', 'defaults'],
    ])
})

test('merge rules: null switches off, undefined is ignored, functions and class instances replace', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    const r = await page.evaluate(() => {
        const d = hyt.defaults()
        class Own { constructor() { this.kind = 'own' } }
        const t = new Own()
        const { model } = hyt.resolveModel(d, [{ name: 'app', overlay: {
            filter: { culling: { count: null, radius: undefined } },
            layout: { weight: n => 42 },
            view: {
                projection: t,
            },
        } }])
        return {
        weight: model.layout.weight({}),
        sameTransformation: model.view.projection.type === t,      // a typed option: the instance stands for { type: it }
        culling: {
            count: model.filter.culling.count,
            radius: model.filter.culling.radius,
        },
        }
    })
    expect(r.culling.count).toBeNull()
    expect(r.culling.radius).toBe(.99)
    expect(r.weight).toBe(42)
    expect(r.sameTransformation).toBe(true)
})

// typed options (config/typed.ts): { type, ...members }; a type switch keeps the old
// type's members in inactive and brings them back; the type's defaults fill the rest;
// the members every type has stay; same names in two types are separate values
test('typed options: a type switch keeps the values in inactive, switching back restores them; defaults; reports', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    const r = await page.evaluate(() => {
        const d = hyt.defaults()
        const run = (...overlays) => { const res = hyt.resolveModel(d, overlays.map((o, i) => ({ name: `o${i}`, overlay: o }))); return res }
        const warn = console.warn, reports = []
        console.warn = (...a) => reports.push(a.join(' '))
        try {
            const a = run({ layout: { rootLinkLength: .1, childOrder: 'balanced' } }, { layout: { type: 'buchheim' } })
            const b = run({ layout: { rootLinkLength: .1 } }, { layout: 'buchheim' }, { layout: { type: 'berge' } })
            const c = run({ layout: { type: 'buchheim', inactive: { berge: { fan: null } } } })
            const e = run({ layout: { type: 'buchheim', turns: 3, inactive: { nope: { x: 1 }, berge: { gone: 1 } } } })
            const f = run({ navigation: { start: 'overview' } }, { navigation: { start: { type: 'view', λ: .2 } } })
            const g = run({ interaction: { click: { action: 'link' } } })
            return {
                switched: { type: a.model.layout.type, rootLinkLength: a.model.layout.rootLinkLength, childOrder: a.model.layout.childOrder,
                            inactive: a.model.layout.inactive, from: a.provenance['layout.inactive.berge.rootLinkLength'] },
                back:     { type: b.model.layout.type, rootLinkLength: b.model.layout.rootLinkLength, fan: b.model.layout.fan,
                            inactive: b.model.layout.inactive, from: b.provenance['layout.rootLinkLength'] },
                kept:     c.model.layout.inactive,
                pruned:   e.model.layout.inactive,
                start:    { type: f.model.navigation.start.type, P: f.model.navigation.start.P, λ: f.model.navigation.start.λ, size: f.model.navigation.start.size },
                link:     g.model.interaction.click.action,
                reports,
                effect:   [hyt.effectOf('layout.inactive.berge.fan'), hyt.effectOf('layout.fan')],
            }
        } finally { console.warn = warn }
    })
    // only what was set: no type defaults kept (the core defaults' fan is set, so it is kept:
    // a switch back to Bergé brings the staircase back)
    expect(r.switched).toEqual({ type: 'buchheim', rootLinkLength: undefined, childOrder: 'balanced', inactive: { berge: { fan: { type: 'multirow', min: 3, step: .15, runDivisor: 2 }, rootLinkLength: .1 } }, from: 'o0' })
    expect(r.back).toEqual({ type: 'berge', rootLinkLength: .1, fan: { type: 'multirow', min: 3, step: .15, runDivisor: 2 }, inactive: undefined, from: 'o0' })
    expect(r.kept).toEqual({ berge: { fan: null } })
    expect(r.pruned).toEqual({ berge: { fan: { type: 'multirow', min: 3, step: .15, runDivisor: 2 } } })   // nope and gone dropped, the core defaults' fan kept
    expect(r.start).toEqual({ type: 'view', P: { re: 0, im: 0 }, λ: .2, size: undefined })   // overview had no members; view's defaults
    expect(r.link).toEqual({ type: 'link', field: 'href', newWindow: false })
    expect(r.reports.some(s => s.includes('layout.turns') && s.includes('buchheim'))).toBe(true)
    expect(r.reports.some(s => s.includes('layout.inactive.nope'))).toBe(true)
    expect(r.reports.some(s => s.includes('layout.inactive.berge.gone'))).toBe(true)
    expect(r.effect).toEqual(['none', 'layout'])
})

test('the model given to the component is an overlay: ht.args is the resolved model, ht.provenance says where a value came from', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=2&${S.interaction({ wheelFactor: 1.5 })}`)
    const r = await page.evaluate(() => ({
        from: [hyt.whence(harness.ht.provenance, 'interaction.wheelFactor'), hyt.whence(harness.ht.provenance, 'interaction.hold.duration')],
        layerArgs: harness.ht.unitdisk.layerStack.layers['nodes'].args.lazyScale,
        wheelFactor: harness.ht.args.interaction.wheelFactor,
        holdDuration: harness.ht.args.interaction.hold.duration,
    }))
    expect(r.wheelFactor).toBe(1.5)
    expect(r.holdDuration).toBe(500)
    expect(r.from).toEqual(['interaction', 'defaults'])   // the provenance names the stack's entries (the test's own entry "interaction")
    expect(r.layerArgs).toBe(1.2)                   // a layer's default comes from the layer class
    expectNoErrors(errors)
})

// a language loader replaced before it delivered (a quick second language switch): its
// late map is dropped, the newer one stays (hypertree.ts setLangloader)
test('setLangloader: a superseded loader\'s late map does not overwrite the newer one', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=3&childs=2&labels=1`)
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        let lateOk = 0, newOk = 0
        const slow = ok => setTimeout(() => ok({ 'Node 0': 'slow' }), 300)
        const fast = ok => ok({ 'Node 0': 'fast' })
        ht.api.setLangloader(() => lateOk++, () => {}, slow)
        ht.api.setLangloader(() => newOk++, () => {}, fast)
        await new Promise(r => setTimeout(r, 500))
        return { name: ht.langMap['Node 0'], lateOk, newOk, loader: ht.args.lang.loader === fast }
    })
    expect(r.name).toBe('fast')
    expect(r.lateOk).toBe(0)
    expect(r.newOk).toBe(1)
    expect(r.loader).toBe(true)
    expectNoErrors(errors)
})

test('configure(): changes options at runtime and updates what they affect', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=5&childs=3&labels=1&${S.layers({ labels: { background: true } })}`)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const heightBefore = document.querySelector('[id="labels"] rect.caption-background').getAttribute('height')
        const effects = [
            // the label line height (ht.state.labelHeight) measured again from size × ratio,
            // the labels measured again and redrawn (by caption-px.ts, not by the effect)
            ht.configure({ draw: { label: { lineHeight: 3 } } }),
            ht.configure({ interaction: { wheelFactor: 2 } }),                       // none: read at the next wheel
            ht.configure({ layers: { options: { cells: { hidden: false } } } }),   // layers: the stack is built again
        ]
        const heightAfter = document.querySelector('[id="labels"] rect.caption-background').getAttribute('height')
        return {
        effects,
        heightBefore: +heightBefore,
        heightAfter: +heightAfter,
        from: hyt.whence(ht.provenance, 'interaction.wheelFactor'),
        cells: document.querySelectorAll('[id="cells"] polygon').length,
        wheelFactor: ht.args.interaction.wheelFactor,
        }
    })
    expect(r.effects).toEqual(['none', 'none', 'layers'])
    expect(r.heightAfter).toBeGreaterThan(r.heightBefore * 2)
    expect(r.wheelFactor).toBe(2)
    expect(r.from).toBe('configure')
    expect(r.cells).toBeGreaterThan(10)
    expectNoErrors(errors)
})

test('configure the zoom bounds: computed again (effect bounds), λ clamped, the tree not loaded again', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.navigation({ zoom: { max: .5 } })}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht, data = ht.data, state = ht.state.transformation.state
        state.λ = .45
        const effect = ht.configure({ navigation: { zoom: { max: .3 } } })
        return { effect, same: ht.data === data, λ: state.λ, max: ht.zoomBounds[1] }
    })
    expect(r.effect).toBe('bounds')
    expect(r.same).toBe(true)
    expect(r.max).toBe(.3)
    expect(r.λ).toBeLessThanOrEqual(.3)
    expectNoErrors(errors)
})

test('reconfigure: the configuration replaced; what the old overlay set returns to its default; data and view stay', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=5&childs=3&labels=1')
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        // a loader that counts its calls: the tree must not be loaded again
        let loads = 0
        const loader = ok => { loads++; hyt.generators.nTree(5, 3)(ok) }
        const base = { layers: { options: { 'labels-force': { hidden: false } } }, data: { loader: loader } }
        const rect = { view: { projection: 'schwarz-christoffel' }, layers: { options: { 'emojis': { scale: 1.5 } } }, navigation: { zoom: { max: .75 } } }
        await ht.api.setModel([{ name: 'base', overlay: base }, { name: 'view', overlay: rect }])
        await new Promise(ok => setTimeout(ok, 300))
        const data1 = ht.data
        // (setModel created a new model and transformation)
        const state = ht.state.transformation.state
        // a zoom the disk does not allow (above its λ bound), and a grandchild of the
        // root a little beside the center
        state.λ = .7
        ht.layout.place(ht.data, state.λ)
        const g = ht.data.children[0].children[1], z = g.layout.z
        state.P = { re: -z.re + .04, im: -z.im - .03 }
        ht.update.transformation()
        await new Promise(ok => setTimeout(ok, 500))
        const anchor = ht.unitdisk.cache.centerNode, pos = n => n.cacheDisk || n.cache
        const anchorAt = { re: pos(anchor).re, im: pos(anchor).im }
        const before = { projection: ht.projection.kind, scale: ht.unitdisk.layerStack.layers['emojis'].args.scale, max: ht.zoomBounds[1] }
        // the disk: no projection, no scale, no zoom.max in the new overlay
        const effect = ht.reconfigure([{ name: 'base', overlay: base }, { name: 'view', overlay: {} }])
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        return {
            effect, loads, sameData: ht.data === data1,
            before,
            after: { projection: ht.projection.kind, scale: ht.unitdisk.layerStack.layers['emojis'].args.scale,
                     max: ht.zoomBounds[1], λ: state.λ, from: hyt.whence(ht.provenance, 'view.projection'),
                     // the center node where it was in the disk (λ clamped, the layout changed)
                     anchorMoved: Math.hypot(pos(anchor).re - anchorAt.re, pos(anchor).im - anchorAt.im), anchorAt,
                     layersFrom: hyt.whence(ht.provenance, 'layers.options.labels-force.hidden') },
            drawn: document.querySelectorAll('#tree #link-arcs path').length,
        }
    })
    expect(r.before).toEqual({ projection: 'schwarz-christoffel', scale: 1.5, max: .75 })
    expect(r.effect).toBe('layers')
    expect(r.loads).toBe(1)                                 // loaded by setModel only
    expect(r.sameData).toBe(true)
    expect(r.after.projection).toBe('poincare')
    expect(r.after.scale).toBe(1)                           // the layer's default again
    expect(r.after.max).toBe(.65)                           // the defaults' zoom.max
    expect(r.after.λ).toBeLessThanOrEqual(r.after.max)              // clamped to the disk's bound
    expect(Math.hypot(r.after.anchorAt.re, r.after.anchorAt.im)).toBeGreaterThan(.01)   // a real test: off the center
    expect(r.after.anchorMoved).toBeLessThan(1e-6)
    expect(r.after.from).toBe('defaults')
    expect(r.after.layersFrom).toBe('base')
    expect(r.drawn).toBeGreaterThan(20)
    expectNoErrors(errors)
})

test('layers.stack as data: an own stack with a spec per layer, options and removed', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('harness.html?gen=nTree&depth=4&childs=3&labels=1')
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
    const r = await page.evaluate(() => {
        const ht = harness.ht
        ht.configure({
        layers: {
            stack: [
            { type: 'background' },
            { type: 'arcs', name: 'my-links', options: { curvature: 0 } },
            { type: 'nodes', name: 'nodes', options: { show: 'all' } },
            { type: 'labels', name: 'labels', removed: true },
            { type: 'interaction', name: 'interaction' },
        ],
        },
        })
        return { names: Object.keys(ht.unitdisk.layerStack.layers), straight: document.querySelectorAll('[id="my-links"] path').length,
                 circles: document.querySelectorAll('[id="nodes"] circle').length, visible: ht.unitdisk.cache.unculledNodes.length,
                 firstD: document.querySelector('[id="my-links"] path').getAttribute('d') }
    })
    expect(r.names).toEqual(['background', 'my-links', 'nodes', 'interaction'])
    expect(r.straight).toBeGreaterThan(10)
    expect(r.firstD).toMatch(/^M [^A]* L /)         // straight links (curvature 0)
    expect(r.circles).toBe(r.visible)               // show: 'all'
    expectNoErrors(errors)
})
