import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The nodes layer's options shape and symbol (layers/node-drawings.ts): a name of
// nodeShapes / nodeSymbols, a drawing { d }, null, or a function of the node. svg: paths in
// the groups .node-shapes and .node-symbols of the layer (a shaped node's circle hidden);
// WebGL: the nodes with a drawing as one instance each, from the drawings' distance texture.

const filterOpt = S.filter({ nodes: { count: { visibleNodes: { min: 60, max: 120 } } } })
const TREE = `gen=nTree&depth=7&childs=3&${filterOpt}`

const svgMarks = page => page.evaluate(() => {
    const g = document.querySelector('[id="nodes"]')
    const data = el => el.__data__
    const circles = [...g.querySelectorAll('circle')]
    const shapes = [...g.querySelectorAll('.node-shapes path')], symbols = [...g.querySelectorAll('.node-symbols path')]
    return {
        circles: circles.length,
        hiddenCircles: circles.filter(c => c.style.display === 'none').map(c => c.__data__.depth),
        shapes: shapes.map(p => ({ depth: data(p)[0].depth, cls: p.getAttribute('class') })),
        symbols: symbols.map(p => ({ lazy: data(p)[0].hasOutChildren, root: !data(p)[0].parent, cls: p.getAttribute('class'), fill: getComputedStyle(p).fill, stroke: getComputedStyle(p).stroke })),
        lazyCircles: circles.filter(c => c.__data__.hasOutChildren).length,
        deepCircles: circles.filter(c => c.__data__.depth >= 3).length,
        last: g.lastElementChild.getAttribute('class'),
    }
})

test('node drawings: by default a star on the root (the layer symbols is gone), no other shape', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const m = await svgMarks(page)
    expect(m.shapes).toEqual([])
    expect(m.hiddenCircles).toEqual([])
    expect(m.symbols.length).toBeGreaterThanOrEqual(1)
    expect(m.symbols.some(s => s.root)).toBe(true)
    // the class node-symbol, on the root also on-root (the light theme: the root's orange)
    expect(m.symbols.every(s => s.cls === (s.root ? 'node-symbol on-root' : 'node-symbol'))).toBe(true)
    expect(m.symbols.find(s => s.root).fill).toBe('rgb(239, 108, 0)')
    expect(await page.evaluate(() => harness.layerNames())).not.toContain('symbols')
    // null: no symbol at all
    await page.evaluate(() => harness.ht.configure({ layers: { options: { nodes: { symbol: null } } } }))
    await waitForStable(page)
    expect((await svgMarks(page)).symbols).toEqual([])
    expectNoErrors(errors)
})

test('node drawings: shape and symbol as functions of the node, in svg; the path scales with the node\'s radius', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { nodes: {
        shape:  n => n.depth >= 3 ? 'square' : 'disk',
        symbol: n => n.hasOutChildren ? 'plus' : null,
    } } } }))
    await waitForStable(page)
    const m = await svgMarks(page)
    expect(m.shapes.length).toBe(m.deepCircles)
    expect(m.shapes.length).toBeGreaterThan(0)
    expect(m.shapes.every(s => s.depth >= 3)).toBe(true)
    expect(m.hiddenCircles.length).toBe(m.deepCircles)          // their circles hidden: one drawing per node
    expect(m.shapes.every(s => s.cls.split(' ').includes('node'))).toBe(true)   // the node's classes, its colors
    expect(m.symbols.length).toBe(m.lazyCircles)
    expect(m.symbols.length).toBeGreaterThan(0)
    expect(m.symbols[0].stroke).toBe('rgb(255, 255, 255)')      // the light theme's .node-symbol (a plus: lines)
    expect(m.last).toBe('node-symbols')                         // above the shapes and the circles
    // a square of half side .86 at radius r: its box 1.72 r wide (r: the circle's attribute)
    const ratio = await page.evaluate(() => {
        const p = document.querySelector('[id="nodes"] .node-shapes path'), d = p.__data__[0]
        const c = [...document.querySelectorAll('[id="nodes"] circle')].find(c => c.__data__ === d)
        return p.getBBox().width / +c.getAttribute('r')
    })
    expect(ratio).toBeCloseTo(1.72, 2)
    expectNoErrors(errors)
})

test('node drawings: own drawings by name in nodeShapes / nodeSymbols or given directly; an unknown name is an error', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        hyt.nodeShapes.house = { d: 'M-1 1V-.2L0-1L1-.2V1Z' }
        harness.ht.configure({ layers: { options: { nodes: { shape: 'house', symbol: { d: 'M-.45 0L-.1 .35L.5-.35', strokeWidth: .22 } } } } })
        const shapes = [...document.querySelectorAll('[id="nodes"] .node-shapes path')]
        const symbols = [...document.querySelectorAll('[id="nodes"] .node-symbols path')]
        // (read before the next configure: it builds the layer again)
        const r = { shapes: shapes.length, circles: document.querySelectorAll('[id="nodes"] circle').length,
                    house: shapes[0] && shapes[0].getAttribute('d').startsWith('M-'),
                    lines: symbols[0] && getComputedStyle(symbols[0]).fill === 'none' && parseFloat(getComputedStyle(symbols[0]).strokeWidth) > 0,
                    symbols: symbols.length, message: '' }
        try { harness.ht.configure({ layers: { options: { nodes: { shape: 'hexagon' } } } }) } catch (e) { r.message = e.message }
        return r
    })
    expect(r.shapes).toBe(r.circles)
    expect(r.house).toBe(true)
    expect(r.symbols).toBe(r.circles)
    expect(r.lines).toBe(true)
    expect(r.message).toContain("unknown node shape 'hexagon'")
    expect(errors.filter(e => !e.includes('hexagon'))).toEqual([])
})

// the light theme's node fill (.node: #5eb561)
const NODE = [0x5e, 0xb5, 0x61]
// the canvas drawn again and its pixels of one color counted (as webgl.spec.mjs)
const pixelsOf = (page, rgb) => page.evaluate(rgb => {
    const c = document.querySelector('canvas.hypertree-webgl')
    harness.ht.update.data()
    const gl = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    let n = 0, drawn = 0
    for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] > 8) drawn++
        if (px[i + 3] > 200 && Math.abs(px[i] - rgb[0]) < 12 && Math.abs(px[i + 1] - rgb[1]) < 12 && Math.abs(px[i + 2] - rgb[2]) < 12) n++
    }
    return { n, drawn }
}, rgb)

test('node drawings: WebGL draws shapes and symbols, in the symbol class\'s color, nothing of them in the svg', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    await waitForStable(page)
    // the symbols in a color nothing else has
    await page.addStyleTag({ content: '.node-symbol { fill: #ff00ff !important; stroke: #ff00ff !important }' })
    await page.evaluate(() => harness.ht.configure({ layers: { options: { nodes: { show: 'all', r: () => .03, symbol: null } } } }))
    await waitForStable(page)
    const none = await pixelsOf(page, [255, 0, 255])
    none.node = (await pixelsOf(page, NODE)).n
    await page.evaluate(() => harness.ht.configure({ layers: { options: { nodes: { symbol: 'arrow' } } } }))
    await waitForStable(page)
    const arrows = await pixelsOf(page, [255, 0, 255])
    expect(none.n).toBe(0)
    expect(arrows.n).toBeGreaterThan(200)
    // a diamond covers less than the disk of the same radius (2 · 1.1² against π)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { nodes: { symbol: null, shape: 'diamond' } } } }))
    await waitForStable(page)
    const diamonds = await pixelsOf(page, NODE)
    const disks = none.node
    expect(diamonds.n).toBeLessThan(disks * .9)
    expect(diamonds.n).toBeGreaterThan(disks * .5)
    expect(await page.evaluate(() => document.querySelectorAll('[id="nodes"] path, [id="nodes"] circle').length)).toBe(0)
    expectNoErrors(errors)
})

// WebGL makes a drawing's cell of the distance texture when the drawing is first drawn, in
// that frame; api.prepareImages makes the cells of every node's drawings before
test('node drawings: api.prepareImages makes the WebGL cells of the tree\'s drawings before a frame draws them', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const nodes = ht.data.descendants(), deepest = Math.max(...nodes.map(n => n.depth))
        const drawing = { d: 'M-.5-.5H.5V.5H-.5Z' }
        // a symbol only the deepest nodes have; none of them is drawn in the start view
        ht.configure({ layers: { options: { nodes: { show: 'all', symbol: n => n.depth === deepest ? drawing : null } } } })
        ht.update.data()
        // (the layers' renderer after configure: it builds the layers again)
        const atlas = ht.unitdisk.layerStack.gl.batch.atlas
        const deep = () => ht.unitdisk.cache.unculledNodes.filter(n => n.depth === deepest).length
        const r = { deepDrawn: deep(), before: atlas.version, prepared: 0, progress: [] }
        await ht.api.prepareImages(f => r.progress.push(f))
        r.prepared = atlas.version
        window.deepNode = nodes.find(n => n.depth === deepest)
        return r
    })
    expect(r.deepDrawn).toBe(0)
    expect(r.prepared).toBe(r.before + 1)                      // the one new drawing's cell
    expect(r.progress[r.progress.length - 1]).toBe(1)
    // a deepest node comes into view: drawn from the cell that is there, none made in a frame
    await page.evaluate(() => harness.ht.api.gotoNode(window.deepNode))
    await waitForStable(page)
    const shown = await page.evaluate(() => {
        const ht = harness.ht, depth = window.deepNode.depth
        ht.update.data()
        return { deepDrawn: ht.unitdisk.cache.unculledNodes.filter(n => n.depth === depth).length, version: ht.unitdisk.layerStack.gl.batch.atlas.version }
    })
    expect(shown.deepDrawn).toBeGreaterThan(0)
    expect(shown.version).toBe(r.prepared)
    expectNoErrors(errors)
})
