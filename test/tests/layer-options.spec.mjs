import { test, expect } from '@playwright/test'

// The layers' options complete in the resolved model (config/layer-options.ts):
// ht.args.layers.options[name] holds every option of every layer with the value in
// effect, ht.provenance where it comes from. And ht.defaultArgs(), ht.stats().

const open = async (page, query) => {
    await page.goto('harness.html?' + query)
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
}
const own = overlay => 'stack=' + encodeURIComponent(JSON.stringify([{ name: 'mine', own: true, overlay }]))

test('every layer of the stack has all its options in ht.args, equal to what the layer uses', async ({ page }) => {
    await open(page, 'gen=nTree&depth=4&childs=3&' + own({ layers: { options: { nodes: { show: 'all' }, cells: { hidden: false } } } }))
    const r = await page.evaluate(() => {
        const options = harness.ht.args.layers.options, layers = harness.ht.unitdisk.layerStack.layers
        const plain = v => typeof v === 'function' ? 'ƒ ' + v.toString() : JSON.stringify(v)
        const differing = []
        for (const [name, layer] of Object.entries(layers))
            for (const k of Object.keys(layer.args)) {
                if (k.startsWith('__')) continue
                if (!options[name] || plain(options[name][k]) !== plain(layer.args[k])) differing.push(`${name}.${k}`)
            }
        const from = p => hyt.whence(harness.ht.provenance, p)
        return {
            differing, layers: Object.keys(layers).length, described: Object.keys(options).length,
            show: options.nodes.show, showFrom: from('layers.options.nodes.show'),
            highlight: options.nodes.highlight, hoverFrom: from('layers.options.nodes.highlight'),
            cellsFrom: from('layers.options.cells.hidden'), arcsFrom: from('layers.options.link-arcs.stroke'),
        }
    })
    expect(r.differing).toEqual([])
    expect(r.layers).toBeGreaterThan(15)
    expect(r.described).toBeGreaterThanOrEqual(r.layers)
    expect([r.show, r.showFrom]).toEqual(['all', 'mine'])                  // what the entry set
    expect([r.highlight, r.hoverFrom]).toEqual(['path', 'defaults'])           // the type's default
    expect(r.cellsFrom).toBe('mine')
    expect(r.arcsFrom).toBe('defaults')
})

test('a default follows the model, an entry\'s value stays: the arcs\' curvature after configure', async ({ page }) => {
    await open(page, 'gen=nTree&depth=4&childs=3&' + own({ layers: { options: { 'stem-arc': { curvature: .5 } } } }))
    const r = await page.evaluate(() => {
        const ht = harness.ht, o = ht.args.layers.options
        const before = [o['link-arcs'].curvature, o['stem-arc'].curvature]
        const effect = ht.configure({ draw: { link: { curvature: -1 } } })
        return { before, after: [o['link-arcs'].curvature, o['stem-arc'].curvature], effect,
                 layer: ht.unitdisk.layerStack.layers['link-arcs'].args.curvature,
                 from: [hyt.whence(ht.provenance, 'layers.options.link-arcs.curvature'), hyt.whence(ht.provenance, 'layers.options.stem-arc.curvature')] }
    })
    expect(r.before).toEqual([1, .5])
    expect(r.after).toEqual([-1, .5])                 // the default follows, the entry's value stays
    expect(r.layer).toBe(-1)
    expect(r.effect).toBe('layers')
    expect(r.from).toEqual(['defaults', 'mine'])
})

test('reconfigure with the same stack changes nothing (the completed defaults do not count as changes); a removed value returns to the default', async ({ page }) => {
    const overlay = { layers: { options: { nodes: { show: 'all' } } }, view: { diskSize: .9 } }
    await open(page, 'gen=nTree&depth=4&childs=3&' + own(overlay))
    const r = await page.evaluate(overlay => {
        const ht = harness.ht
        const same = ht.reconfigure([{ name: 'data', overlay: { data: { loader: ht.args.data.loader, initBFS: ht.args.data.initBFS }, lang: { loader: ht.args.lang.loader, initBFS: ht.args.lang.initBFS } } },
                                     { name: 'tests', overlay: { navigation: { zoom: { min: 1 / 40, max: .45 } } } }, { name: 'mine', overlay },
                                     { name: 'harness', overlay: { interaction: { click: { onClick: ht.args.interaction.click.onClick }, hold: { onHold: ht.args.interaction.hold.onHold },
                                       highlight: { onChange: ht.args.interaction.highlight.onChange }, selection: { onChange: ht.args.interaction.selection.onChange },
                                       onCenterNodeChange: ht.args.interaction.onCenterNodeChange } } }])
        const showBefore = ht.args.layers.options.nodes.show
        const back = ht.reconfigure([{ name: 'data', overlay: { data: { loader: ht.args.data.loader, initBFS: ht.args.data.initBFS }, lang: { loader: ht.args.lang.loader, initBFS: ht.args.lang.initBFS } } }])
        return { same, showBefore, back, show: ht.args.layers.options.nodes.show, from: hyt.whence(ht.provenance, 'layers.options.nodes.show'),
                 layer: ht.unitdisk.layerStack.layers.nodes.args.show }
    }, overlay)
    expect(r.same).toBe('none')
    expect(r.showBefore).toBe('all')
    expect(r.back).not.toBe('none')
    expect([r.show, r.from, r.layer]).toEqual(['innerleaves', 'defaults', 'innerleaves'])
})

test('the defaults\' functions stay valid after the unit disk is built again', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await open(page, 'gen=nTree&depth=4&childs=3')
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const r0 = ht.args.layers.options.nodes.r(ht.data.children[0])
        ht.configure({ view: { projection: 'band' } })                 // 'layers': the unit disk built again
        ht.configure({ draw: { node: { r: () => .033 } } })
        await new Promise(ok => setTimeout(ok, 300))
        return { r0, r1: ht.args.layers.options.nodes.r(ht.data.children[0]), circles: document.querySelectorAll('#nodes circle').length }
    })
    expect(r.r0).toBeGreaterThan(0)
    expect(r.r1).toBe(.033)                           // the default reads the model in use, through the tree's context
    expect(r.circles).toBeGreaterThan(10)
    expect(errors).toEqual([])
})

test('defaultArgs: the defaults with every default layer\'s options, whatever the tree\'s entries set', async ({ page }) => {
    await open(page, 'gen=nTree&depth=4&childs=3&' + own({ layers: { options: { nodes: { show: 'all' } } }, view: { diskSize: .5 } }))
    const r = await page.evaluate(() => {
        const d = harness.ht.defaultArgs()
        return { show: d.layers.options.nodes.show, diskSize: d.view.diskSize, inUse: harness.ht.args.layers.options.nodes.show,
                 layers: Object.keys(d.layers.options).length, stack: d.layers.stack.length }
    })
    expect(r).toMatchObject({ show: 'innerleaves', diskSize: .96, inUse: 'all' })
    expect(r.layers).toBe(r.stack)
})

test('stats: nodes, visible nodes, the view, the center node and the layers\' time of the last frame', async ({ page }) => {
    await open(page, 'gen=nTree&depth=5&childs=3')
    const r = await page.evaluate(() => {
        const s = harness.ht.stats()
        return { nodes: s.nodes, visible: s.visible, λ: s.λ, P: s.P, center: s.centerNode && s.centerNode.mergeId !== undefined,
                 layers: Object.keys(s.layerMs), sum: Object.values(s.layerMs).reduce((a, b) => a + b, 0), frameMs: s.frameMs,
                 drawn: document.querySelectorAll('#nodes circle').length }
    })
    expect(r.nodes).toBe(364)
    expect(r.visible).toBeGreaterThan(0)
    expect(r.visible).toBeLessThanOrEqual(364)
    expect(r.λ).toBeGreaterThan(0)
    expect(r.P).toEqual({ re: expect.any(Number), im: expect.any(Number) })
    expect(r.center).toBe(true)
    expect(r.layers).toEqual(expect.arrayContaining(['nodes', 'link-arcs']))
    expect(r.frameMs).toBeCloseTo(r.sum, 6)
})
