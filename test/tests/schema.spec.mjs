import { test, expect } from '@playwright/test'
import { openTree } from './helpers.mjs'

// playground/schema.js: the JSON Schema of the configuration for the tree editor, built
// from the descriptors (docs/dev/PLAYGROUND-2.md, section 4)

test.beforeEach(async ({ page }) => {
    await openTree(page, 'gen=nTree&depth=4&childs=2')
    await page.addScriptTag({ url: '../playground/schema.js' })
})

test('every described option is in the schema, at its path', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args })
        const at = path => path.split('.').reduce((n, k) => n && n.properties && n.properties[k], s)
        const missing = Object.keys(hytOptions.options).filter(p => !at(p))
        return { missing, top: Object.keys(s.properties).sort() }
    })
    expect(r.missing).toEqual([])
    expect(r.top).toEqual(expect.arrayContaining(['layout', 'filter', 'geometry', 'interaction']))
})

test('the kinds as JSON Schema: numbers with bounds, enums, nullable, points, ranges, functions with their modes, state', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args, defaultOf: p => p.split('.').reduce((v, k) => v && v[k], hyt.coreDefaults()) })
        const at = path => path.split('.').reduce((n, k) => n && n.properties && n.properties[k], s)
        const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]))
        return {
            cullingRadius: pick(at('filter.cullingRadius'), ['type', 'minimum', 'maximum', 'multipleOf', 'default']),
            projection:    at('geometry.projection').enum.slice(0, 3),
            growth:        at('geometry.growth').enum.includes(null),
            rootLinkLength: at('layout.rootLinkLength').type,
            startPosition: Object.keys(at('geometry.startPosition').properties),
            rangeNodes:    Object.keys(at('filter.weightFilter.rangeNodes').properties),
            ranges:        [at('filter.weightFilter.rangeNodes').format, at('filter.weightFilter.rangeNodes').maximum, at('interaction.λbounds').format, at('interaction.λbounds').type],
            weightFilter:  at('filter.weightFilter').type,
            linkWidth:     at('geometry.linkWidth')['x-function'],
            linkWidthModes: at('geometry.linkWidth')['x-modes'],
            layoutType:    at('layout.type')['x-modes'],
            onNodeClick:   at('interaction.onNodeClick')['x-callback'],
            transformation: at('geometry.transformation').readOnly,
            orientation:   at('layout.rootWedge.orientation')['x-unit'],
        }
    })
    expect(r.cullingRadius).toEqual({ type: 'number', minimum: .5, maximum: 1, multipleOf: .01, default: expect.any(Number) })
    expect(r.projection).toEqual(['poincare', 'cayley', 'schwarz-christoffel'])
    expect(r.growth).toBe(true)
    expect(r.rootLinkLength).toEqual(['number', 'null'])
    expect(r.startPosition).toEqual(['re', 'im'])
    expect(r.rangeNodes).toEqual(['min', 'max'])
    expect(r.ranges).toEqual(['range', 5000, 'range', 'array'])           // ranges as one value
    expect(r.weightFilter).toEqual(['object', 'null'])
    expect(r.linkWidth).toEqual({ returns: 'number' })
    expect(r.linkWidthModes).toEqual(expect.arrayContaining(['thin', 'by distance only']))
    expect(r.layoutType).toEqual(expect.arrayContaining(['berge', 'spiral', 'buchheim']))
    expect(r.onNodeClick).toBe(true)
    expect(r.transformation).toBe(true)
    expect(r.orientation).toBe('rad')
})

test('the layer options: every default layer with the options of its type; the layer specs as polymorphic values', async ({ page }) => {
    const r = await page.evaluate(() => {
        const s = hytSchema.build({ model: () => harness.ht.args })
        const lo = s.properties.geometry.properties.layerOptions
        const wrong = hyt.defaultLayers().filter(spec => {
            const p = lo.properties[spec.name]
            const expected = Object.keys(hytOptions.layerOptionInfos(spec.type)).filter(k => k !== 'data' && k !== 'removed').sort()
            return !p || JSON.stringify(Object.keys(p.properties).sort()) !== JSON.stringify(expected)
        }).map(s => s.name)
        const specs = s.properties.geometry.properties.layers.items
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

test('x-when asks the resolved model: highlightDelay only with highlightUpdate settled; a layer option by its layer', async ({ page }) => {
    const r = await page.evaluate(() => {
        let model = harness.ht.args
        const s = hytSchema.build({ model: () => model, layer: n => harness.harness ? {} : (harness.ht.unitdisk.layerStack.layers[n] || {}).args || {} })
        const delay = s.properties.interaction.properties.highlightDelay
        const live = delay['x-when']()
        model = Object.assign({}, model, { interaction: Object.assign({}, model.interaction, { highlightUpdate: 'settled' }) })
        const settled = delay['x-when']()
        const hover = s.properties.geometry.properties.layerOptions.properties['labels-force'].properties.hoverTransition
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
