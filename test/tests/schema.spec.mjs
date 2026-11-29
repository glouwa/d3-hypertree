import { test, expect } from '@playwright/test'
import { openTree } from './helpers.mjs'
import fs from 'node:fs'
import { collect, render } from '../../build/ts-types.mjs'

// the TypeScript names of the editor's tooltips (playground/ts-types.js) follow the
// sources: after a change of an option's type, npm run ts-types
test('playground/ts-types.js is current (npm run ts-types)', () => {
    const file = fs.readFileSync(new URL('../../playground/ts-types.js', import.meta.url), 'utf8')
    expect(file).toBe(render(collect()))
})

// playground/schema.js: the JSON Schema of the configuration for the tree editor, built
// from the descriptors (docs/dev/PLAYGROUND-2.md, section 4)

test.beforeEach(async ({ page }) => {
    await openTree(page, 'gen=nTree&depth=4&childs=2')
    await page.addScriptTag({ url: '../playground/schema.js' })
})

test('every described option is in the schema, at its path', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args })
        // a typed option: path@type.member in the type's variant, path.member in every variant
        const step = (n, k) => { if (n && n.oneOf && !n.properties) n = n.oneOf[0]; return n && n.properties && n.properties[k] }
        const at = path => {
            const [head, typed] = path.split('@')
            const n = head.split('.').reduce(step, s)
            if (!typed) return n
            const [type, ...rest] = typed.split('.')
            const v = n && n.oneOf && n.oneOf.find(x => x.title === type)
            return rest.reduce((m, k) => m && m.properties && m.properties[k], v)
        }
        const missing = Object.keys(hytOptions.options).filter(p => !at(p))
        return { missing, top: Object.keys(s.properties).sort() }
    })
    expect(r.missing).toEqual([])
    expect(r.top).toEqual(expect.arrayContaining(['data', 'lang', 'layout', 'filter', 'view', 'layers', 'draw', 'navigation', 'interaction']))
})

test('the kinds as JSON Schema: numbers with bounds, enums, nullable, points, ranges, functions with their modes, state', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args, defaultOf: p => p.split('.').reduce((v, k) => v && v[k], hyt.coreDefaults()) })
        const at = path => path.split('.').reduce((n, k) => n && n.properties && n.properties[k], s)
        const variant = (path, type) => at(path).oneOf.find(v => v.title === type)
        const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]))
        return {
            projection:    at('view.projection').oneOf.slice(0, 3).map(v => v.title),
            growth:        at('view.growth').enum.includes(null),
            rootLinkLength: variant('layout', 'berge').properties.rootLinkLength.type,
            // the layout: a typed option, a variant per type, the base members in each,
            // the other type's values kept (the editor's x-inactive)
            layout: {
                types:    at('layout').oneOf.map(v => v.title),
                kept:     at('layout').discriminator['x-inactive'],
                weight:   !!variant('layout', 'buchheim').properties.weight['x-function'],
                inactive: Object.keys(variant('layout', 'buchheim').properties.inactive.properties),
            },
            rangeNodes:    Object.keys(at('filter.culling.weightFilter.rangeNodes').properties),
            ranges:        [at('filter.culling.weightFilter.rangeNodes').format, at('filter.culling.weightFilter.rangeNodes').maximum],
            zoom:          [at('navigation.zoom.min').type, at('navigation.zoom.max').maximum],
            linkWidthModes: at('draw.link.width')['x-modes'],
            onNodeClick:   at('interaction.click.onClick')['x-callback'],
            // the state is ht.state, not part of the model (no schema); the
            // transformation a typed option (no members: nothing to keep)
            transformation: !at('objects') && at('navigation.transformation').oneOf.map(v => v.title).join() === 'hyperbolic'
                && !at('navigation.transformation').discriminator['x-inactive'],
            orientation:   variant('layout', 'berge').properties.rootWedge.properties.orientation['x-unit'],
            culling: {
                radius: pick(at('filter.culling.radius'), ['type', 'minimum', 'maximum', 'multipleOf', 'default']),
                weightFilter: at('filter.culling.weightFilter').type,
            },
            start: {
                position: Object.keys(variant('navigation.start', 'fit').properties.position.properties),
                types:    at('navigation.start').oneOf.map(v => v.title),
            },
            clickLinkField: variant('interaction.click.action', 'link').properties.field.type,
            link: {
                width: at('draw.link.width')['x-function'],
            },
        }
    })
    expect(r.culling.radius).toEqual({ type: 'number', minimum: .5, maximum: .995, multipleOf: .005, default: expect.any(Number) })
    expect(r.projection).toEqual(['poincare', 'cayley', 'schwarz-christoffel'])
    expect(r.growth).toBe(true)
    expect(r.rootLinkLength).toBe('number')
    expect(r.start.position).toEqual(['re', 'im'])
    expect(r.start.types).toEqual(['fit', 'overview', 'view'])
    expect(r.layout).toEqual({ types: ['berge', 'buchheim', 'spiral', 'unitLines', 'unitVectors'], kept: 'inactive', weight: true, inactive: ['berge', 'spiral'] })
    expect(r.clickLinkField).toBe('string')
    expect(r.rangeNodes).toEqual(['min', 'max'])
    expect(r.ranges).toEqual(['range', 3000])                             // a range as one value
    expect(r.zoom).toEqual(['number', .8])                                // the zoom's ends as two numbers (until 2026-11-29 a pair)
    expect(r.culling.weightFilter).toEqual(['object', 'null'])
    expect(r.link.width).toEqual({ returns: 'number' })
    expect(r.linkWidthModes).toEqual(expect.arrayContaining(['thin', 'by distance only']))
    expect(r.onNodeClick).toBe(true)
    expect(r.transformation).toBe(true)
    expect(r.orientation).toBe('rad')
})

test('the layer options: every default layer with the options of its type; the layer specs as polymorphic values', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args })
        const lo = s.properties.layers.properties.options
        const wrong = hyt.defaultLayers().filter(spec => {
            const p = lo.properties[spec.name]
            const expected = Object.keys(hytOptions.layerOptionInfos(spec.type)).filter(k => k !== 'data' && k !== 'removed').sort()
            return !p || JSON.stringify(Object.keys(p.properties).sort()) !== JSON.stringify(expected)
        }).map(s => s.name)
        const specs = s.properties.layers.properties.stack.items
        return { wrong, count: Object.keys(lo.properties).length, layers: hyt.defaultLayers().length, own: !!lo.additionalProperties,
                 variants: specs.oneOf.map(v => v.title), discriminator: specs.discriminator.propertyName }
    })
    expect(r.wrong).toEqual([])
    expect(r.count).toBe(r.layers)
    expect(r.own).toBe(true)
    expect(r.variants[0]).toBe('default layer')
    expect(r.variants).toEqual(expect.arrayContaining(['arcs', 'nodes', 'labels-force', 'stem']))
    expect(r.discriminator).toBe('type')
})

test('x-when asks the resolved model: highlight.delay only with highlight.update settled; a layer option by its layer', async ({ page }) => {
    const r = await page.evaluate(() => {
        let model = harness.ht.args
        const s = hytSchema.build({ model: () => model, layer: n => harness.harness ? {} : (harness.ht.unitdisk.layerStack.layers[n] || {}).args || {} })
        const delay = s.properties.interaction.properties.highlight.properties.delay
        const live = delay['x-when']()
        model = Object.assign({}, model, { interaction: Object.assign({}, model.interaction, { highlight: Object.assign({}, model.interaction.highlight, { update: 'settled' }) }) })
        const settled = delay['x-when']()
        const hover = s.properties.layers.properties.options.properties['labels-force'].properties.hoverTransition
        return { live, settled, note: delay['x-note'], hoverWhen: typeof hover['x-when'] }
    })
    expect(r).toEqual({ live: false, settled: true, note: expect.stringContaining('settled'), hoverWhen: 'function' })
})

test('the schema is JSON but the conditions (x-when)', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args })
        const fns = []
        const walk = (v, p) => {
            if (typeof v === 'function') { if (!p.endsWith('x-when')) fns.push(p); return }
            if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, p + '.' + k)
        }
        walk(s, '')
        return { fns, size: JSON.stringify(s).length }
    })
    expect(r.fns).toEqual([])
    expect(r.size).toBeGreaterThan(10000)
})
