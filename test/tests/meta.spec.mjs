import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import { collect, render } from '../../build/ts-types.mjs'

// The entry d3-hypertree/meta (src/meta: the option catalog, the values of function
// options as data, the stack format): its two bundles, and that it runs no source text
// by itself (docs/dev/architecture/REPOSITORIES.md, 3.2).

// the TypeScript names of the options' types (src/meta/ts-types.ts, tsTypes) follow the
// sources: after a change of an option's type, npm run ts-types
test('src/meta/ts-types.ts is current (npm run ts-types)', () => {
    const file = fs.readFileSync(new URL('../../src/meta/ts-types.ts', import.meta.url), 'utf8')
    expect(file).toBe(render(collect()))
})

const bundle = name => fs.readFileSync(new URL('../../dist/' + name, import.meta.url), 'utf8')

test('the meta bundles contain no eval and not the library', () => {
    for (const name of ['d3-hypertree-meta.mjs', 'd3-hypertree-meta.js']) {
        const text = bundle(name)
        expect(text, name).not.toMatch(/new Function|\beval\(/)
        // the library is imported (the package, the global hyt), not bundled a second time
        expect(text, name).not.toContain('class Hypertree')
        expect(text.length, name).toBeLessThan(300_000)
    }
    expect(bundle('d3-hypertree-meta.mjs')).toMatch(/from ["']d3-hypertree["']/)
})

test('source text becomes a function only through the caller\'s compile', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    await page.waitForFunction(() => window.harness && window.hytMeta)
    const r = await page.evaluate(() => {
        const overlay = { layout: { weight: 'n => 7' } }
        let error = null
        try { hytMeta.resolveNamed(overlay) } catch (e) { error = e.message }
        const compile = src => new Function(`return (${src})`)()
        const resolved = hytMeta.resolveNamed(overlay, undefined, compile)
        let stackError = null
        try { hytMeta.buildStack([{ name: 'mine', own: true, overlay }]) } catch (e) { stackError = e.message }
        const stack = hytMeta.buildStack([{ name: 'mine', own: true, overlay }, { name: 'infovis', enabled: false }, { name: 'highlight.cell' }], { compile })
        return {
            error, stackError, value: resolved.layout.weight({}),
            names: stack.map(e => e.name), stackValue: stack[0].overlay.layout.weight({}),
            // constants, named values and scales need no compile
            plain: typeof hytMeta.resolveNamed({ layout: { weight: '@uniform' }, draw: { node: { r: .02 } } }).layout.weight,
        }
    })
    expect(r.error).toContain('needs a compile function')
    expect(r.stackError).toContain('needs a compile function')
    expect(r.value).toBe(7)
    expect(r.names).toEqual(['mine', 'highlight.cell'])
    expect(r.stackValue).toBe(7)
    expect(r.plain).toBe('function')
})

test('an enum that also takes a function (the catalog\'s returns) and a typed option\'s member: a name stays, source text is compiled', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    await page.waitForFunction(() => window.harness && window.hytMeta)
    const r = await page.evaluate(() => {
        const compile = src => new Function(`return (${src})`)()
        const o = hytMeta.resolveNamed({
            layout: { squeeze: { at: 'n => n.depth > 1' } },
            layers: { options: { nodes: { symbol: "n => n.depth === 2 ? 'plus' : null", shape: 'square', show: 'all' } } },
            view: { renderer: 'svg' }, navigation: { start: { type: 'node', find: 'n => n.depth === 3' } },
        }, undefined, compile)
        const nodes = o.layers.options.nodes
        return { symbol: typeof nodes.symbol, plus: nodes.symbol({ depth: 2 }), shape: nodes.shape, show: nodes.show,
                 at: typeof o.layout.squeeze.at, deep: o.layout.squeeze.at({ depth: 2 }), renderer: o.view.renderer, find: o.navigation.start.find({ depth: 3 }),
                 info: ['nodes.symbol', 'nodes.shape', 'nodes.show'].map(p => !!hytMeta.layerOptionInfo('nodes', p.split('.')[1]).returns) }
    })
    expect(r).toEqual({ symbol: 'function', plus: 'plus', shape: 'square', show: 'all', at: 'function', deep: true, renderer: 'svg', find: true, info: [true, true, true] })
})

test('registered presets: named by stack entries, listed by their group, with their docs', async ({ page }) => {
    await page.goto('harness.html?gen=data')
    await page.waitForFunction(() => window.harness && window.hytMeta)
    const r = await page.evaluate(() => {
        hytMeta.registerPresets({ 'myApp.wide': o => ({ view: { diskSize: (o && o.size) || .9 } }) }, { docs: { 'myApp.wide': 'A wide disk.' } })
        const names = hytMeta.presetNames()
        const stack = hytMeta.buildStack([{ name: 'myApp.wide', options: { size: .8 }, patch: { view: { clipRadius: .5 } } }])
        return {
            app: names.app, libraryHasPlayground: names.library.includes('playground'), libraryHasApp: names.library.includes('myApp.wide'),
            kind: hytMeta.entryKind({ name: 'myApp.wide' }), unknown: hytMeta.entryKind({ name: 'nope' }), own: hytMeta.entryKind({ name: 'x', own: true }),
            doc: hytMeta.presetDocs['myApp.wide'], overlay: stack[0].overlay,
        }
    })
    expect(r.app).toEqual(['myApp.wide'])
    expect(r.libraryHasPlayground).toBe(true)
    expect(r.libraryHasApp).toBe(false)
    expect([r.kind, r.unknown, r.own]).toEqual(['app', 'unknown', 'own'])
    expect(r.doc).toBe('A wide disk.')
    expect(r.overlay).toEqual({ view: { diskSize: .8, clipRadius: .5 } })
})
