import { test, expect } from '@playwright/test'
import { S } from './helpers.mjs'

// The option descriptors (the catalog, src/meta/catalog.ts: the entry d3-hypertree/meta) and the library's defaults must
// match: every default of the core options and of every layer type is described,
// every descriptor describes an existing option (../d3-hypertree-playground/docs/PLAYGROUND.md, 3.1).

test('every core default has a descriptor, every core descriptor an option', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    await page.waitForFunction(() => window.harness && window.hytMeta)
    const r = await page.evaluate(() => {
        const defaults = hyt.coreDefaults()
        const paths = hyt.pathsOf(defaults)
        // (a typed entry inside a type's members set in the core defaults, layout.fan: described
        // under its catalog name, below)
        const nested = p => Object.keys(hyt.typedFamilies).find(f => catalogName(f) !== f && (p === f || p.startsWith(f + '.')))
        const undescribed = paths.filter(p => !hytMeta.optionInfo(p) && !(nested(p) && hytMeta.options[catalogName(nested(p))]))
        // a described path must exist in the defaults (or be an option that is undefined by default)
        const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o)
        const undefinedByDefault = ['lang.map', 'data.icons', 'data.loader']
        const has = (o, p) => { const keys = p.split('.'); const parent = keys.length > 1 ? get(o, keys.slice(0, -1).join('.')) : o; return parent != null && typeof parent === 'object' && keys[keys.length - 1] in parent }
        // typed options (config/typed.ts): the own members of every type described as
        // path@type.member, and every such descriptor a member of its type. A typed entry
        // that is a member of a type (Bergé's fan, the family layout.fan) is described as
        // layout@berge.fan, its base members below that name (layout@berge.fan.min), its
        // types' members as layout@berge.fan@multirow.step
        const families = hyt.typedFamilies
        function catalogName(path) {
            const i = path.lastIndexOf('.')
            const parent = i < 0 ? null : path.slice(0, i), f = parent && hyt.typedFamilies[parent], m = path.slice(i + 1)
            const t = f && Object.entries(f.types()).find(([, d]) => m in d)
            return t ? `${catalogName(parent)}@${t[0]}.${m}` : path
        }
        const typedMembers = Object.entries(families).flatMap(([path, f]) => {
            const name = catalogName(path)
            // (the base members of a top-level entry are core options, in the defaults)
            const base = name !== path ? f.base.map(m => `${name}.${m}`) : []
            return [...base, ...Object.entries(f.types()).flatMap(([t, d]) => Object.keys(d).map(m => `${name}@${t}.${m}`))]
        })
        const undescribedTyped = typedMembers.filter(p => !hytMeta.options[p])
        const typedDescribed = Object.keys(families).filter(p => hytMeta.options[catalogName(p)] && hytMeta.options[catalogName(p)].kind === 'typed')
        const typeDocs = Object.entries(families).flatMap(([path, f]) => {
            const info = hytMeta.options[catalogName(path)]
            return Object.keys(f.types()).filter(t => !(info && info.types && info.types[t])).map(t => `${path}: ${t}`)
        })
        const stale = Object.keys(hytMeta.options).filter(p => !undefinedByDefault.includes(p)
            && (p.includes('@') ? !typedMembers.includes(p) : !has(defaults, p)))
        return { undescribed, undescribedTyped, typedDescribed, typeDocs, stale, described: Object.keys(hytMeta.options).length }
    })
    expect(r.undescribed).toEqual([])
    expect(r.undescribedTyped).toEqual([])
    expect(r.typeDocs).toEqual([])
    expect(r.typedDescribed.sort()).toEqual(['filter.labels.quotas.areas', 'interaction.click.action', 'layout', 'layout.fan', 'layout.squeeze', 'navigation.start', 'navigation.transformation', 'view.projection'])
    expect(r.stale).toEqual([])
    expect(r.described).toBeGreaterThan(50)
})

test('every option of every layer type has a descriptor, and the other way round', async ({ page }) => {
    await page.goto('harness.html?gen=nTree&depth=3&childs=2')
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
    const r = await page.evaluate(() => {
        const problems = []
        const layers = harness.ht.unitdisk.layerStack.layers
        const types = Object.fromEntries(hyt.defaultLayers().map(s => [s.name, s.type]))
        const seen = new Set()
        for (const [name, layer] of Object.entries(layers)) {
            const type = types[name]
            seen.add(type)
            const infos = hytMeta.layerOptionInfos(type)
            for (const k of Object.keys(layer.args)) if (!infos[k]) problems.push(`${type}.${k} (layer ${name}) is not described`)
            for (const k of Object.keys(hytMeta.layerOptions[type] || {})) if (!(k in layer.args)) problems.push(`${type}.${k} is described but not an option`)
        }
        const undescribedTypes = Object.keys(hyt.layerTypes).filter(t => !hytMeta.layerOptions[t] || !hytMeta.layerDocs[t])
        return { problems, undescribedTypes, kinds: new Set(Object.values(hytMeta.options).map(o => o.kind)).size }
    })
    expect(r.problems).toEqual([])
    expect(r.undescribedTypes).toEqual([])
})

test('resolveNamed: a constant and a named value become functions; a scale stays its description (the library builds it); booleans and enums stay', async ({ page }) => {
    await page.goto('harness.html?gen=nTree&depth=3&childs=2&values=1')
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
    const r = await page.evaluate(() => {
        const o = hytMeta.resolveNamed({
            layout: { type: 'spiral', childOrder: 'balanced' },
            filter: { weights: { branchWeight: '@uniform' } },
            layers: {
                options: {
                    'nodes': { fill: '@by depth', show: 'all', highlight: 'none' },
                    'cells': { fill: { scale: 'sequential', input: 'value', interpolator: 'Turbo', opacity: .5 }, highlight: false },
                    'labels': { type: 'labels-force', background: true, style: { fill: '#ff0000' } },
                    'stem-arc': { strokeWidth: .01 },
                },
                stack: ['background', { type: 'nodes', name: 'big', options: { r: .05, fill: '@by depth' } }],
            },
            draw: {
                node: {
                    r: .02,
                },
                link: {
                    strokeWidth: { scale: 'linear', input: 'depth', range: [.001, .01] },          // (no domain: the tree's depths)
                },
            },
        })
        const root = harness.ht.data, leaf = root.leaves()[0]
        return {
            type: o.layout.type === 'spiral', childOrder: o.layout.childOrder,          // a typed option: the name stays
            weight: o.filter.weights.branchWeight(leaf), radius: o.draw.node.r(null, leaf),
            widthSpec: hyt.isScaleSpec(o.draw.link.strokeWidth), widthRoot: hyt.scaleFunction(o.draw.link.strokeWidth)(root), widthLeaf: hyt.scaleFunction(o.draw.link.strokeWidth)(leaf),
            fill: typeof o.layers.options.nodes.fill(leaf), show: o.layers.options.nodes.show, highlight: o.layers.options.nodes.highlight,
            cellFill: hyt.scaleFunction(o.layers.options.cells.fill)({ data: leaf }), cellHover: o.layers.options.cells.highlight,
            background: o.layers.options.labels.background, labelType: o.layers.options.labels.type, labelFill: typeof o.layers.options.labels.style.fill === 'function' ? o.layers.options.labels.style.fill(leaf) : o.layers.options.labels.style.fill,
            stem: o.layers.options['stem-arc'].strokeWidth(leaf),
            layers: [o.layers.stack[0], typeof o.layers.stack[1].options.r, o.layers.stack[1].options.r(leaf), typeof o.layers.stack[1].options.fill],
        }
    })
    expect(r.type).toBe(true)
    expect(r.childOrder).toBe('balanced')
    expect(r.weight).toBe(1)
    expect(r.radius).toBe(.02)
    expect(r.widthSpec).toBe(true)
    expect(r.widthRoot).toBeCloseTo(.001, 5)        // depth 0 -> the start of the range
    expect(r.widthLeaf).toBeCloseTo(.01, 5)         // the deepest -> the end
    expect(r.fill).toBe('string')
    expect(r.show).toBe('all')
    expect(r.highlight).toBe('none')
    expect(r.cellFill).toMatch(/^rgba\(/)           // opacity .5
    expect(r.cellHover).toBe(false)
    expect(r.background).toBe(true)
    expect(r.labelType).toBe('labels-force')
    expect(r.labelFill).toBe('#ff0000')
    expect(r.stem).toBe(.01)
    expect(r.layers).toEqual(['background', 'function', .05, 'function'])
})

test('the harness builds a named stack: data, presets, own entries (several stack= in order), harness', async ({ page }) => {
    await page.goto(`harness.html?gen=nTree&depth=3&childs=2&${S.stack(S.preset('infovis'), S.own('mine', { filter: { nodes: { radius: .7 } } }))}&${S.filter({ nodes: { count: { alpha: 1.1 } } })}`)
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
    const r = await page.evaluate(() => {
        const ht = harness.ht, w = p => hyt.whence(ht.provenance, p)
        return {
            names: hytMeta.parseStack(new URLSearchParams(location.search)).map(e => e.name),
            from: [w('data.loader'), w('draw.label.shrinkAtRim'), w('filter.nodes.radius'), w('filter.nodes.count.alpha'), w('interaction.click.onClick'), w('filter.alpha')],
            nodes: {
                radius: ht.args.filter.nodes.radius,
            },
            alpha: ht.args.filter.nodes.count.alpha,
        }
    })
    expect(r.names).toEqual(['infovis', 'mine', 'filter'])
    expect(r.from).toEqual(['data', 'infovis', 'mine', 'filter', 'harness', 'defaults'])   // an unknown path: its branch is the defaults'
    expect(r.nodes.radius).toBe(.7)
    expect(r.alpha).toBe(1.1)
})

test('layers.stack by name: a default layer\'s name stands for its spec', async ({ page }) => {
    await page.goto('harness.html?gen=nTree&depth=4&childs=2')
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
    const r = await page.evaluate(() => {
        harness.ht.configure({ layers: { stack: ['background', 'link-arcs', { type: 'nodes', name: 'nodes', options: { show: 'all' } }, 'labels', 'interaction'] } })
        return { names: Object.keys(harness.ht.unitdisk.layerStack.layers), circles: document.querySelectorAll('[id="nodes"] circle').length, visible: harness.ht.unitdisk.cache.unculledNodes.length }
    })
    expect(r.names).toEqual(['background', 'link-arcs', 'nodes', 'labels', 'interaction'])
    expect(r.circles).toBe(r.visible)
})

// The scale types (src/meta/scales.ts, docs/dev/config/SCALES.md "The filters' value scales"):
// the catalog names a node scale's type NodeScale and a filter's scale ValueScale; a ValueScale
// starts every mode with the value as it is and finds what breaks its rules, and where
test('scale types: NodeScale and ValueScale from the catalog, their modes and start values, a ValueScale\'s check', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    await page.waitForFunction(() => window.harness && window.hytMeta)
    const r = await page.evaluate(() => {
        // (a filter's members: in its descriptor)
        const member = p => hytMeta.optionInfo(p).members.scale
        const v = hytMeta.scaleType(member('filter.nodes.filters.centerDistance'))
        const n = hytMeta.scaleType(hytMeta.layerOptionInfo('nodes', 'fill'))
        const compile = s => new Function(`return (${s})`)()
        const msgs = (x, o) => v.check(x, o).map(e => e.message)
        return {
            kinds: [v.kind, hytMeta.scaleType(hytMeta.optionInfo('draw.node.r')).kind, n.kind, hytMeta.scaleType(hytMeta.optionInfo('layout.weight'))],
            labelValues: ['filter.labels.filters.branchWeight', 'filter.labels.filters.importance', 'filter.nodes.filters.importance'].map(p => member(p).value),
            value: v.valueName, modes: v.modes(), colorModes: n.modes(),
            startFn: v.start('function', { scale: 'symlog' }), startScale: v.start('scale'), none: v.start('none'),
            asIs: [null, { scale: 'linear' }, compile(v.start('function', { scale: 'symlog' }))].map(x => v.check(x).length),
            preset: v.check({ scale: 'linear', domain: [.243, .8, .937, 1], range: [.05, 1, 1, 10], clamp: true }).length,
            falls: msgs({ scale: 'linear', range: [10, 1] }),
            fallsAt: v.check({ scale: 'linear', range: [10, 1] })[0].values.length,
            low: msgs({ scale: 'linear', domain: [0, .5], range: [-1, 1] }),
            throws: msgs('(v) => { if (v > .5) throw new Error("too big"); return v }', { compile }),
            text: msgs(x => 'x'),
            nodeOk: n.check({ scale: 'sequential', input: 'depth', interpolator: 'Viridis' }).length,
        }
    })
    expect(r.kinds).toEqual(['valueScale', 'nodeScale', 'nodeScale', null])
    expect(r.labelValues).toEqual(['cullingWeight', 'importance', 'importanceMax'])
    expect([r.value, r.modes, r.colorModes]).toEqual(['centerDistance', ['none', 'function', 'scale', 'curve'], ['function', 'scale']])
    expect([r.startFn, r.startScale, r.none]).toEqual(['// was: {"scale":"symlog"}\n(value) => value', { scale: 'linear' }, null])
    expect([r.asIs, r.preset]).toEqual([[0, 0, 0], 0])
    expect(r.falls).toEqual(['falls from 10 at value 0 to 9.91 at value 0.01: must keep the order of the value'])
    expect(r.fallsAt).toBe(100)
    expect(r.low).toEqual(['is 0 or less for values 0.01 … 0.25: must be above 0 for every value above 0'])
    expect(r.throws).toEqual(['throws at value 0.51: too big'])
    expect(r.text).toEqual(['returns string at value 0, not a number'])
    expect(r.nodeOk).toBe(0)
})
