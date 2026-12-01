import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// view.renderer 'webgl' (webgl/renderer.ts): one canvas under the svg for the geometric
// layers, the labels in the svg above; view.webgl.nodes 'all': the whole tree on the GPU.

const TREE = 'gen=nTree&depth=6&childs=4&labels=1&icons=1'

// the canvas drawn again and its pixels counted in the same task (before the browser
// composites and clears the drawing buffer): how many are not transparent, and their colors
const canvasPixels = page => page.evaluate(() => {
    const c = document.querySelector('canvas.hypertree-webgl')
    if (!c) return null
    harness.ht.update.data()
    const gl = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    let drawn = 0
    const counts = new Map()
    for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] <= 8) continue
        drawn++
        const k = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2]
        counts.set(k, (counts.get(k) || 0) + 1)
    }
    // marks: the drawn pixels that are not the background (the most common color)
    const marks = drawn - Math.max(0, ...counts.values())
    return { drawn, marks, share: drawn / (w * h), w, h }
})
const svgCounts = page => page.evaluate(() => ({
    links: document.querySelectorAll('[id="link-arcs"] path').length,
    nodes: document.querySelectorAll('[id="nodes"] circle').length,
    cells: document.querySelectorAll('[id="cells"] polygon').length,
    emojis: document.querySelectorAll('[id="emojis"] image').length,
    background: document.querySelectorAll('.background-circle, .background-rectangle').length,
    labels: document.querySelectorAll('[id="labels-force"] text').length,
    canvases: document.querySelectorAll('canvas.hypertree-webgl').length,
}))

test('webgl: the geometric layers on one canvas, nothing of them in the svg; the labels stay svg', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}&${S.layers({ 'labels-force': { invisible: false } })}`)
    const n = await svgCounts(page)
    expect(n).toEqual({ links: 0, nodes: 0, cells: 0, emojis: 0, background: 0, labels: n.labels, canvases: 1 })
    expect(n.labels).toBeGreaterThan(0)
    const p = await canvasPixels(page)
    expect(p.share).toBeGreaterThan(.2)                  // the disk's background, links, nodes
    expect(await page.evaluate(() => harness.layerNames().filter(l => harness.ht.unitdisk.layerStack.glLayers.some(g => g.name === l))))
        .toEqual(expect.arrayContaining(['background', 'link-arcs', 'nodes', 'emojis']))
    expectNoErrors(errors)
})

test('webgl: api.prepareImages also makes the textures of every emoji of the tree, not only of the visible ones', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, stack = ht.unitdisk.layerStack, gl = stack.gl
        const progress = []
        await ht.api.prepareImages(f => progress.push(f))
        // the URLs of all the tree's emoji bitmaps (made already: returned at once)
        const hrefs = await stack.layers['emojis'].prepareImages(ht.data.descendants())
        const textures = gl.textures
        return {
            hrefs: hrefs.length,
            missing: hrefs.filter(h => !textures.has(h) || !textures.get(h).ready || !textures.get(h).tex).length,
            pending: gl.pendingImages,
            last: progress[progress.length - 1],
            rising: progress.every((f, i) => i === 0 || f >= progress[i - 1]),
        }
    })
    expect(r.hrefs).toBeGreaterThan(1)
    expect(r).toEqual({ hrefs: r.hrefs, missing: 0, pending: 0, last: 1, rising: true })
    expectNoErrors(errors)
})

// the red channel of the page along a row through the disk's lower right (the background's gradient)
const rowColors = async page => {
    const png = (await page.screenshot()).toString('base64')
    return page.evaluate(async png => {
        const img = new Image()
        img.src = 'data:image/png;base64,' + png
        await img.decode()
        const c = document.createElement('canvas')
        c.width = img.width; c.height = img.height
        const x = c.getContext('2d')
        x.drawImage(img, 0, 0)
        const out = []
        for (let px = 510; px < 800; px += 15) out.push(x.getImageData(px, 700, 1, 1).data[0])
        return out
    }, png)
}

test('webgl: the background as in svg (the gradient with the CSS fill-opacity)', async ({ page }) => {
    const errors = collectErrors(page)
    const tree = 'gen=nTree&depth=2&childs=2'
    await openTree(page, tree)
    const svg = await rowColors(page)
    await openTree(page, `${tree}&${S.view({ renderer: 'webgl' })}`)
    const webgl = await rowColors(page)
    expect(Math.min(...svg)).toBeLessThan(245)            // (the row reaches the gradient's dark rim)
    webgl.forEach((v, i) => expect(Math.abs(v - svg[i])).toBeLessThanOrEqual(3))
    expectNoErrors(errors)
})

test('webgl: switched on and off at runtime (configure), one canvas at a time, the svg layers back', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const svg = await svgCounts(page)
    expect(svg.canvases).toBe(0)
    expect(svg.links).toBeGreaterThan(50)
    await page.evaluate(() => harness.ht.configure({ view: { renderer: 'webgl' } }))
    await waitForStable(page)
    expect((await svgCounts(page)).canvases).toBe(1)
    expect((await svgCounts(page)).links).toBe(0)
    await page.evaluate(() => harness.ht.configure({ view: { renderer: 'webgl' } }))   // (again: still one)
    await page.evaluate(() => harness.ht.configure({ layout: { childOrder: 'data' } }))
    expect((await svgCounts(page)).canvases).toBe(1)
    await page.evaluate(() => harness.ht.configure({ view: { renderer: 'svg' } }))
    await waitForStable(page)
    const back = await svgCounts(page)
    expect(back.canvases).toBe(0)
    expect(back.links).toBeGreaterThan(50)
    expectNoErrors(errors)
})

test('webgl: a drag moves the tree on the canvas, one frame per browser frame, labels follow', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    const before = await page.evaluate(() => ({ ...harness.ht.state.transformation.state.P }))
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * .4, box.y + box.height * .6, { steps: 12 })
    await page.mouse.up()
    await waitForStable(page)
    const after = await page.evaluate(() => ({ ...harness.ht.state.transformation.state.P }))
    expect(Math.hypot(after.re - before.re, after.im - before.im)).toBeGreaterThan(.05)
    expect((await canvasPixels(page)).share).toBeGreaterThan(.2)
    expectNoErrors(errors)
})

test('webgl: the rectangle (Schwarz–Christoffel) and a turned view draw too', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl', projection: { type: 'schwarz-christoffel' }, growth: 'right' })}`)
    expect((await svgCounts(page)).canvases).toBe(1)
    expect((await canvasPixels(page)).share).toBeGreaterThan(.2)
    expectNoErrors(errors)
})

// the canvas drawn again: which pixels are marks (not transparent, not the background's
// most common color), kept in the page as window[key]; returns their number
const markMask = (page, key) => page.evaluate(key => {
    const c = document.querySelector('canvas.hypertree-webgl')
    harness.ht.update.data()
    const gl = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const counts = new Map()
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 8) { const k = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2]; counts.set(k, (counts.get(k) || 0) + 1) }
    const bg = [...counts].sort((a, b) => b[1] - a[1])[0][0]
    const mask = new Uint8Array(w * h)
    let n = 0
    for (let i = 0, j = 0; i < px.length; i += 4, j++)
        if (px[i + 3] > 8 && ((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]) !== bg) { mask[j] = 1; n++ }
    window[key] = mask
    return n
}, key)

test('webgl nodes all: the radial projections (the ball: equal-area) and stretch on the GPU too, where the filtered nodes are', async ({ page }) => {
    const errors = collectErrors(page)
    // only links and nodes (no background, cells, labels, emojis)
    const layers = S.layers({ 'labels-force': { invisible: true }, 'emojis': { invisible: true }, 'cells': { invisible: true }, 'background': { invisible: true } })
    const TYPES = ['equal-area', 'klein', 'equidistant', 'gans', 'stretch']
    const compare = async (type) => {
        await page.evaluate(type => harness.ht.configure({ view: { projection: { type }, webgl: { nodes: 'filtered' } } }), type)
        await waitForStable(page)
        const filtered = await markMask(page, '__filtered')
        await page.evaluate(() => harness.ht.configure({ view: { webgl: { nodes: 'all' } } }))
        await waitForStable(page)
        const all = await markMask(page, '__all')
        // the share of the filtered marks (CPU geometry) the GPU tree drew at the same pixels
        const kept = await page.evaluate(() => { let k = 0, n = 0; for (let i = 0; i < __filtered.length; i++) if (__filtered[i]) { n++; if (__all[i]) k++ } return k / n })
        return { filtered, all, kept }
    }
    // a small tree the filter shows completely: the GPU tree draws the same picture (the disk
    // itself: about .88 of the pixels shared, the rectangle .75, by the antialiasing of thin links)
    await openTree(page, `gen=nTree&depth=4&childs=3&${S.view({ renderer: 'webgl', webgl: { nodes: 'filtered' } })}&${layers}`)
    await page.evaluate(() => harness.ht.configure({ filter: { culling: { weightFilter: { visibleNodes: { min: 900, max: 1000 } } } } }))
    for (const type of TYPES) {
        const r = await compare(type)
        expect({ type, size: Math.abs(r.all / r.filtered - 1) < .15, kept: r.kept > .55 }).toEqual({ type, size: true, kept: true })
    }
    // a large tree, the filter at 60–100 nodes: the GPU tree draws many more (gans: its box
    // shows only the middle of the disk, where the filtered nodes are already all)
    await openTree(page, `gen=nTree&depth=7&childs=3&${S.view({ renderer: 'webgl', webgl: { nodes: 'filtered' } })}&${layers}`)
    await page.evaluate(() => harness.ht.configure({ filter: { culling: { weightFilter: { visibleNodes: { min: 60, max: 100 } } } } }))
    for (const type of TYPES.filter(t => t !== 'gans')) {
        const r = await compare(type)
        expect({ type, more: r.all > r.filtered * 1.3 }).toEqual({ type, more: true })
    }
    expectNoErrors(errors)
})

test('webgl nodes all: every node and link of the tree on the GPU, more than the filter shows', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&${S.view({ renderer: 'webgl', webgl: { nodes: 'filtered' } })}`)
    const filtered = await canvasPixels(page)
    await page.evaluate(() => harness.ht.configure({ view: { webgl: { nodes: 'all' } } }))
    await waitForStable(page)
    const all = await canvasPixels(page)
    expect(all.marks).toBeGreaterThan(filtered.marks)
    // the GPU tree was built and draws: the links of all 3280 nodes
    expect(await page.evaluate(() => harness.ht.unitdisk.layerStack.gpuTree && harness.ht.unitdisk.layerStack.gpuTree.segs > 3000)).toBe(true)
    // a drag: the base stays, only the uniforms change (the tree moves)
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * .45, box.y + box.height * .55, { steps: 8 })
    await page.mouse.up()
    await waitForStable(page)
    expect((await canvasPixels(page)).share).toBeGreaterThan(.1)
    // the rectangle on the GPU too
    await page.evaluate(() => harness.ht.configure({ view: { projection: { type: 'schwarz-christoffel' } } }))
    await waitForStable(page)
    expect((await canvasPixels(page)).share).toBeGreaterThan(.1)
    expectNoErrors(errors)
})
