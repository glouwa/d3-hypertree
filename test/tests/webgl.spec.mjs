import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// view.renderer 'webgl' (webgl/renderer.ts): one canvas under the svg for the geometric
// layers and the labels of labels-force, the other label layers in the svg above; view.webgl.nodes 'all': the whole tree on the GPU.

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
    labels: document.querySelectorAll('[id="labels"] text').length,
    canvases: document.querySelectorAll('canvas.hypertree-webgl').length,
}))

test('webgl: the geometric layers on one canvas, nothing of them in the svg; the labels stay svg', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}&${S.layers({ 'labels': { hidden: false } })}`)
    const n = await svgCounts(page)
    expect(n).toEqual({ links: 0, nodes: 0, cells: 0, emojis: 0, background: 0, labels: n.labels, canvases: 1 })
    expect(n.labels).toBeGreaterThan(0)
    const p = await canvasPixels(page)
    expect(p.share).toBeGreaterThan(.2)                  // the disk's background, links, nodes
    expect(await page.evaluate(() => harness.layerNames().filter(l => harness.ht.unitdisk.layerStack.glLayers.some(g => g.name === l))))
        .toEqual(expect.arrayContaining(['background', 'link-arcs', 'nodes', 'emojis']))
    expectNoErrors(errors)
})

test('webgl: the labels of labels-force on the canvas (bitmaps of an atlas), none in the svg; hidden, fewer marks', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}&${S.layers({ 'labels': { type: 'labels-force', hidden: false } })}`)
    const n = await svgCounts(page)
    expect(n.labels).toBe(0)
    expect(await page.evaluate(() => harness.ht.unitdisk.layerStack.glLayers.some(l => l.name === 'labels'))).toBe(true)
    // (every drawn label's bitmap made: the budget per frame leaves none for later at rest)
    const drawn = await page.evaluate(() => harness.ht.unitdisk.layerStack.layers.labels.drawn.length)
    expect(drawn).toBeGreaterThan(3)
    expect(await page.evaluate(() => harness.ht.unitdisk.layerStack.gl.batch.textAtlas.bitmaps.size)).toBeGreaterThanOrEqual(drawn)
    const withLabels = await canvasPixels(page)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { labels: { hidden: true } } } }))
    await waitForStable(page)
    const without = await canvasPixels(page)
    expect(withLabels.marks).toBeGreaterThan(without.marks + 200)
    expectNoErrors(errors)
})

// A label that comes fades in: in its first frame it is not drawn yet, so the frame that chose
// the labels does not make the new ones' bitmaps too. Without a fade it is drawn at once.
test('webgl: a label that comes gets its bitmap in the frame after the one that chose it; without a fade in the same frame', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}&${S.layers({ 'labels': { type: 'labels-force', hidden: false } })}`)
    const comes = transition => page.evaluate(transition => {
        const ht = harness.ht
        // (a layer option: the layers are built again, so before they are taken)
        if (transition !== undefined) ht.configure({ layers: { options: { labels: { transition } } } })
        const stack = ht.unitdisk.layerStack, L = stack.layers.labels, atlas = stack.gl.batch.textAtlas
        ht.update.data()
        const drawn = new Set(L.drawn)
        const n = ht.unitdisk.cache.unculledNodes.find(n => n.parent && !n.outOfView && n.precalc.label && !drawn.has(n))
        const text = 'Fresh ' + n.mergeId + ' ' + transition
        n.precalc.label = text
        ht.api.refreshNodeFlags(n)
        // the frame the label is first among the shown ones, and the frame its bitmap is first asked for
        let chosenAt = null, askedAt = null
        const advance = L.transitions.advance, get = atlas.get
        L.transitions.advance = function (shown, visible) { if (chosenAt === null && shown.includes(n)) chosenAt = stack.frameCount; return advance.call(this, shown, visible) }
        atlas.get = function (t, paint, px) { if (askedAt === null && t === text) askedAt = stack.frameCount; return get.call(this, t, paint, px) }
        ht.configure({ filter: { labels: { quotas: { pinned: { max: 1, avoidIcons: false, nodes: () => [n] } } } } })
        for (let i = 0; i < 6 && askedAt === null; i++) ht.update.data()
        L.transitions.advance = advance
        atlas.get = get
        return { chosenAt, askedAt, made: [...atlas.bitmaps.keys()].some(k => k.endsWith('\0' + text)) }
    }, transition)
    const fading = await comes()
    expect(fading.chosenAt).not.toBeNull()
    expect(fading.askedAt).toBe(fading.chosenAt + 1)
    expect(fading.made).toBe(true)
    const atOnce = await comes(0)
    expect(atOnce.chosenAt).not.toBeNull()
    expect(atOnce.askedAt).toBe(atOnce.chosenAt)
    expect(atOnce.made).toBe(true)
    expectNoErrors(errors)
})

test('webgl: a label with cells (\'\\t\') is drawn as a bitmap per cell, a cell with its own fill in its own paint', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}&${S.layers({ 'labels': { type: 'labels-force', hidden: false } })}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, L = ht.unitdisk.layerStack.layers.labels
        ht.configure({ layers: { options: { labels: { style: { fill: (n, cell) => cell && cell.column === 0 ? 'rgb(255, 0, 0)' : undefined } } } } })
        const n = L.drawn[0]
        n.precalc.label = 'Mark \t' + n.precalc.label + '\n\tsecond line'
        ht.api.refreshNodeFlags(n)
        for (let i = 0; i < 20 && ![...ht.unitdisk.layerStack.gl.batch.textAtlas.bitmaps.keys()].some(k => k.endsWith('\0second line')); i++)
            await new Promise(r => requestAnimationFrame(r))
        const keys = [...ht.unitdisk.layerStack.gl.batch.textAtlas.bitmaps.keys()]
        const paintOf = text => new Set(keys.filter(k => k.endsWith('\0' + text)).map(k => k.split('\0')[0]))
        return { mark: [...paintOf('Mark ')], second: [...paintOf('second line')], whole: keys.some(k => k.includes('\t')) }
    })
    expect(r.whole).toBe(false)                      // no bitmap of the text with its tab
    expect(r.mark.length).toBeGreaterThan(0)
    expect(r.second.length).toBeGreaterThan(0)
    expect(r.mark.some(p => r.second.includes(p))).toBe(false)   // the mark red: a paint of its own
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

test('webgl: an image icon ({ href }) is a sprite like an emoji: its bitmap a texture after api.prepareImages', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="60" fill="#e00"/></svg>')
    const r = await page.evaluate(async svg => {
        const ht = harness.ht, stack = ht.unitdisk.layerStack, gl = stack.gl
        const n = ht.unitdisk.cache.emojis[0]
        n.precalc.icon = { href: svg }
        await ht.api.prepareImages()
        const hrefs = await stack.layers['emojis'].prepareImages([n])
        ht.frames.request('style')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const t = gl.textures.get(hrefs[0])
        return { href: hrefs[0], ready: !!(t && t.ready && t.tex), svgElements: document.querySelectorAll('[id="emojis"] image').length }
    }, svg)
    expect(r.href).toMatch(/^blob:/)
    expect(r).toEqual({ href: r.href, ready: true, svgElements: 0 })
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

// the canvas drawn again and its most frequent color (the background disk's, where its fill is
// one color), as 'r,g,b'
const mainColor = page => page.evaluate(() => {
    const c = document.querySelector('canvas.hypertree-webgl')
    harness.ht.update.data()
    const gl = c.getContext('webgl2'), w = c.width, h = c.height, px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const counts = new Map()
    for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] <= 8) continue
        const k = `${px[i]},${px[i + 1]},${px[i + 2]}`
        counts.set(k, (counts.get(k) || 0) + 1)
    }
    let best = 'none', n = 0
    for (const [k, v] of counts) if (v > n) { best = k; n = v }
    return best
})

// The canvas keeps what the CSS gives a layer (webgl/styles.ts) until the styles change. A
// stylesheet may select by any attribute of <html> (an application's view or mode), not only
// by its class: until 2026-12-29 the canvas kept the first colors then
test('webgl: CSS that follows an attribute of <html> (a data attribute, lang) reaches the canvas', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=2&childs=2&${S.view({ renderer: 'webgl' })}`)
    await page.addStyleTag({ content: `
        html[data-probe='a'] .background-circle { fill: rgb(200, 0, 0); fill-opacity: 1 }
        html[lang='zz'] .background-circle      { fill: rgb(0, 0, 200); fill-opacity: 1 }` })
    await waitForStable(page)
    const theme = await mainColor(page)
    expect(['200,0,0', '0,0,200']).not.toContain(theme)
    await page.evaluate(() => { document.documentElement.dataset.probe = 'a' })
    expect(await mainColor(page)).toBe('200,0,0')
    await page.evaluate(() => { delete document.documentElement.dataset.probe; document.documentElement.lang = 'zz' })
    expect(await mainColor(page)).toBe('0,0,200')
    await page.evaluate(() => document.documentElement.removeAttribute('lang'))
    expect(await mainColor(page)).toBe(theme)
    expectNoErrors(errors)
})

// The svg lies above the canvas: one that no stylesheet positions is positioned by the renderer
// (inline). A stylesheet that positions the svg and is there only after the renderer was made (a
// page's CSS still loading) wins: until 2026-12-29 the inline position stayed over it, and the svg
// lay in its parent's content box for good instead of where the stylesheet puts it.
test('webgl: the svg the renderer positioned itself follows a stylesheet that positions it later', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const look = () => page.evaluate(() => {
        const svg = document.querySelector('.unitdisk-nav > svg'), b = svg.getBoundingClientRect()
        return { inline: svg.style.position, computed: getComputedStyle(svg).position, box: [b.left, b.top, b.width, b.height].map(Math.round).join(' ') }
    })
    const styled = await look()
    expect(styled).toMatchObject({ inline: '', computed: 'absolute' })
    // the renderer made while the stylesheet is not there
    await page.evaluate(() => { document.getElementById('theme').disabled = true })
    await page.evaluate(() => harness.ht.configure({ view: { renderer: 'webgl' } }))
    expect(await look()).toMatchObject({ inline: 'relative', computed: 'relative' })
    // the stylesheet arrives: the svg where it was with it, and the canvas maps the plane as the svg does
    await page.evaluate(() => { document.getElementById('theme').disabled = false })
    await expect.poll(look).toEqual(styled)
    await waitForStable(page)
    const worst = await page.evaluate(() => {
        const ht = harness.ht, gl = ht.unitdisk.layerStack.gl, group = ht.unitdisk.layerStack.mainSvgGroup.node()
        const c = gl.canvas.getBoundingClientRect(), m = gl.m, ctm = group.getScreenCTM()
        return Math.max(...[[0, 0], [.6, 0], [0, .6], [-.6, -.3]].map(([x, y]) => {
            const cx = m[0] * x + m[3] * y + m[6], cy = m[1] * x + m[4] * y + m[7]
            const p = new DOMPoint(x, y).matrixTransform(ctm)
            return Math.hypot((cx + 1) / 2 * c.width - (p.x - c.left), (1 - cy) / 2 * c.height - (p.y - c.top))
        }))
    })
    expect(worst).toBeLessThan(1)                       // css px
    // switched off: the position given back
    await page.evaluate(() => { document.getElementById('theme').disabled = true })
    await expect.poll(look).toMatchObject({ inline: 'relative' })
    await page.evaluate(() => harness.ht.configure({ view: { renderer: 'svg' } }))
    expect((await look()).inline).toBe('')
    await page.evaluate(() => { document.getElementById('theme').disabled = false })
    expectNoErrors(errors)
})

// The same when the stylesheet's link has a sheet object already while it is not applied yet
// (here: it imports a file that is still loading; an application that sets its theme's href at
// the start has such a link too): it looks loaded, no mutation follows, only its load event
// tells when it is there.
test('webgl: the svg the renderer positioned itself follows a stylesheet that looked loaded and was not yet', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const look = () => page.evaluate(() => {
        const svg = document.querySelector('.unitdisk-nav > svg'), b = svg.getBoundingClientRect()
        return { inline: svg.style.position, computed: getComputedStyle(svg).position, box: [b.left, b.top, b.width, b.height].map(Math.round).join(' ') }
    })
    const styled = await look()
    expect(styled).toMatchObject({ inline: '', computed: 'absolute' })
    // instead of the theme a stylesheet that imports it, the import half a second late
    const theme = await page.evaluate(() => document.getElementById('theme').href)
    await page.route('**/wrapper.css', route => route.fulfill({ contentType: 'text/css', body: `@import url("${theme}?late");` }))
    await page.route('**/*.css?late', async route => { await new Promise(ok => setTimeout(ok, 500)); await route.continue() })
    await page.evaluate(() => {
        document.getElementById('theme').disabled = true
        document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'stylesheet', id: 'late', href: 'wrapper.css' }))
    })
    await page.waitForFunction(() => !!document.getElementById('late').sheet)
    const during = await page.evaluate(() => {
        const svg = document.querySelector('.unitdisk-nav > svg'), before = getComputedStyle(svg).position
        harness.ht.configure({ view: { renderer: 'webgl' } })
        return { looksLoaded: !!document.getElementById('late').sheet, before, inline: svg.style.position }
    })
    expect(during).toEqual({ looksLoaded: true, before: 'static', inline: 'relative' })
    await expect.poll(look, { timeout: 8000 }).toEqual(styled)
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

// the context lost as a phone takes it from a page in the background: whether the page
// prevented the loss's default (else the browser never gives it back)
const loseContext = page => page.evaluate(() => new Promise(ok => {
    const c = document.querySelector('canvas.hypertree-webgl')
    window.__lose = c.getContext('webgl2').getExtension('WEBGL_lose_context')
    c.addEventListener('webglcontextlost', e => ok(e.defaultPrevented), { once: true })
    window.__lose.loseContext()
}))
const currentCanvas = page => page.evaluateHandle(() => document.querySelector('canvas.hypertree-webgl'))
const isCurrent = (page, canvas) => page.evaluate(c => document.querySelector('canvas.hypertree-webgl') === c, canvas)
// a new renderer: one canvas, its context there and the renderer's, the same pixels as before
// (once its textures are loaded), and built once (the canvas stays)
async function expectBuiltAgain(page, old, before) {
    await waitForStable(page)
    const canvas = await currentCanvas(page)
    expect(await isCurrent(page, old)).toBe(false)
    expect((await svgCounts(page)).canvases).toBe(1)
    expect(await page.evaluate(c => !c.getContext('webgl2').isContextLost() && harness.ht.unitdisk.layerStack.gl.canvas === c, canvas)).toBe(true)
    await expect.poll(async () => (await canvasPixels(page)).drawn).toBe(before.drawn)
    await page.waitForTimeout(300)
    expect(await isCurrent(page, canvas)).toBe(true)
}

for (const nodes of ['filtered', 'all']) {
test(`webgl nodes ${nodes}: a lost context the browser gives back, the same picture again on a new canvas, built once`, async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl', webgl: { nodes } })}`)
    const before = await canvasPixels(page), old = await currentCanvas(page)
    expect(before.share).toBeGreaterThan(.2)
    expect(await loseContext(page)).toBe(true)
    await page.evaluate(() => new Promise(ok => {
        document.querySelector('canvas.hypertree-webgl').addEventListener('webglcontextrestored', () => ok(), { once: true })
        window.__lose.restoreContext()
    }))
    // (destroy() loses the old renderer's context itself: not given back)
    await expectBuiltAgain(page, old, before)
    expectNoErrors(errors)
})

test(`webgl nodes ${nodes}: a lost context the browser never gives back, built again when the page is visible again`, async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl', webgl: { nodes } })}`)
    const before = await canvasPixels(page), old = await currentCanvas(page)
    // visible again without a loss: nothing built again
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitForStable(page)
    expect(await isCurrent(page, old)).toBe(true)
    // lost, never given back: the canvas stays empty while the page stays as it is
    expect(await loseContext(page)).toBe(true)
    await page.waitForTimeout(300)
    expect(await page.evaluate(c => c.getContext('webgl2').isContextLost(), old)).toBe(true)
    expect(await isCurrent(page, old)).toBe(true)
    // the page visible again (a phone unlocked: visibilitychange with the page visible)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expectBuiltAgain(page, old, before)
    expectNoErrors(errors)
})
}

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

// A link outside the disk comes to the canvas as numbers from its projection
// (Projection.geodesicCurve), not through the path the svg writes; a projection without that
// method is read from its path. Both ways give the same curves, in every projection, turned
// and with another curvature too.
test('webgl: a link\'s curve as numbers from its projection is the curve of the path the svg draws (every projection, turned, other curvatures)', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=5&childs=3&${S.view({ renderer: 'webgl' })}`)
    const TYPES = ['schwarz-christoffel', 'equal-area', 'klein', 'equidistant', 'gans', 'stretch', 'squircle', 'sector', 'glatzhofer', 'band', 'half-band', 'cayley']
    const CASES = [...TYPES.map(type => [type, 'auto', 1]), ['schwarz-christoffel', 'right', 1], ['equal-area', 'down', -1],
                   ['cayley', 'left', 1], ['cayley', 'auto', .5], ['band', 'auto', 0], ['glatzhofer', 'up', -1]]
    for (const [type, growth, curvature] of CASES) {
        await page.evaluate(([type, growth, curvature]) => harness.ht.configure({ view: { projection: { type }, growth }, draw: { link: { curvature } } }), [type, growth, curvature])
        await waitForStable(page)
        const r = await page.evaluate(() => {
            const ht = harness.ht, st = ht.unitdisk.layerStack, b = st.gl.batch
            const links = st.glLayers.find(l => l.name === 'link-arcs'), proj = links.view.projection
            // the curves the link layer puts into the batch in one frame
            const curves = () => {
                const out = []
                b.curve = k => { out.push(Array.from(k)) }           // (over the batch's own method)
                try { links.drawGL({ batch: b, styles: st.gl.styles, svg: document.querySelector('.unitdisk-nav > svg'), reason: 'transform', gpu: null, group: (g, draw) => draw(), flush: () => {} }) }
                finally { delete b.curve }
                return out
            }
            const numbers = curves()
            proj.geodesicCurve = undefined                       // (as a projection without the method)
            const paths = curves()
            delete proj.geodesicCurve
            // a curve's middle point (a quadratic's, or an arc's at half its angle): an arc's
            // center is far away where the arc is nearly straight, its middle is not
            const mid = k => {
                if (k[6] === 0) return [(k[0] + 2 * k[4] + k[2]) / 4, (k[1] + 2 * k[5] + k[3]) / 4]
                const c = Math.cos(k[6] / 2), s = Math.sin(k[6] / 2), x = k[0] - k[4], y = k[1] - k[5]
                return [k[4] + x * c - y * s, k[5] + x * s + y * c]
            }
            let ends = 0, middles = 0, kinds = 0
            for (let i = 0; i < Math.min(numbers.length, paths.length); i++) {
                const a = numbers[i], p = paths[i], ma = mid(a), mp = mid(p)
                for (let j = 0; j < 4; j++) ends = Math.max(ends, Math.abs(a[j] - p[j]))
                middles = Math.max(middles, Math.hypot(ma[0] - mp[0], ma[1] - mp[1]))
                if ((a[6] === 0) !== (p[6] === 0)) kinds++
            }
            const bent = k => k[6] !== 0 || Math.hypot(k[4] - (k[0] + k[2]) / 2, k[5] - (k[1] + k[3]) / 2) > 1e-6
            return { own: typeof proj.geodesicCurve, numbers: numbers.length, paths: paths.length, ends, middles, kinds,
                     bent: numbers.filter(bent).length, arcs: numbers.filter(k => k[6] !== 0).length }
        })
        const what = `${type} ${growth} ${curvature}`
        expect(r.own, what).toBe('function')
        expect(r.numbers, what).toBeGreaterThan(50)
        expect(r.numbers, what).toBe(r.paths)
        expect(r.ends, what).toBeLessThan(1e-12)
        expect(r.middles, what).toBeLessThan(1e-7)           // view units: far below a pixel
        expect(r.kinds, what).toBe(0)
        // (the half-plane's geodesics are circular arcs; the other projections draw quadratic curves)
        if (type === 'cayley' && curvature === 1) expect(r.arcs, what).toBeGreaterThan(r.numbers / 2)
        else expect(r.arcs, what).toBe(0)
        // (curved where the projection bends a link: not Klein's straight geodesics, not curvature 0)
        if (type !== 'klein' && curvature !== 0) expect(r.bent, what).toBeGreaterThan(r.numbers / 2)
        else expect(r.bent, what).toBe(0)
    }
    expectNoErrors(errors)
})

// api.suspendResize while the element grows: the canvas changes its size meanwhile, the
// viewBox only at resumeResize; the canvas's matrix then follows the viewBox too
test('webgl: after a held resize (suspendResize, larger) the canvas maps the plane as the svg does', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&size=500x600&${S.view({ renderer: 'webgl', projection: { type: 'schwarz-christoffel' } })}`)
    await page.waitForTimeout(300)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, gl = ht.unitdisk.layerStack.gl, group = ht.unitdisk.layerStack.mainSvgGroup.node()
        const svg = group.ownerSVGElement, e = document.getElementById('tree')
        const frame = () => new Promise(ok => requestAnimationFrame(ok))
        ht.api.suspendResize()
        for (let w = 520; w <= 800; w += 40) { e.style.width = svg.style.width = `${w}px`; await frame() }
        await new Promise(ok => setTimeout(ok, 100))
        ht.api.resumeResize()
        await new Promise(ok => setTimeout(ok, 300))
        // a plane point in css px of the canvas: by the canvas's matrix, and by the svg
        const c = gl.canvas.getBoundingClientRect(), m = gl.m, ctm = group.getScreenCTM()
        const worst = Math.max(...[[0, 0], [.6, 0], [0, .6], [-.6, -.3]].map(([x, y]) => {
            const cx = m[0] * x + m[3] * y + m[6], cy = m[1] * x + m[4] * y + m[7]
            const p = new DOMPoint(x, y).matrixTransform(ctm)
            return Math.hypot((cx + 1) / 2 * c.width - (p.x - c.left), (1 - cy) / 2 * c.height - (p.y - c.top))
        }))
        return { worst, width: c.width }
    })
    expect(r.width).toBeGreaterThan(750)
    expect(r.worst).toBeLessThan(1)                     // css px
    expectNoErrors(errors)
})

// api.suspendResize while the element changes its size (an application drags a splitter): the
// browser scales the picture, every step to another size. The labels keep the bitmaps they
// have, scaled with the picture. Until 2026-12-29 every text asked for a new bitmap at every
// step and was not drawn until it was made: the labels flickered, and a cell every label
// shares (a mark before the names) stood alone.
test('webgl: while the size is held the labels of labels-force keep their bitmaps: none made, no text missing', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&size=600x600&${S.view({ renderer: 'webgl' })}&${S.layers({ 'labels': { type: 'labels-force', hidden: false } })}`)
    // (the tree's view fills its nearest positioned ancestor: the element itself here, as in a page with panels)
    await page.evaluate(() => { document.getElementById('tree').style.position = 'relative' })
    await page.waitForTimeout(500)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, atlas = ht.unitdisk.layerStack.gl.batch.textAtlas, L = ht.unitdisk.layerStack.layers.labels
        const e = document.getElementById('tree')
        const frame = () => new Promise(ok => requestAnimationFrame(ok))
        const before = atlas.bitmaps.size, width = () => ht.unitdisk.layerStack.gl.canvas.getBoundingClientRect().width
        let missed = 0, frames = 0
        const begin = atlas.begin.bind(atlas)
        atlas.begin = () => { if (atlas.missed) missed++; frames++; return begin() }
        const from = width()
        ht.api.suspendResize()
        for (let w = 590; w >= 300; w -= 10) { e.style.width = `${w}px`; await frame(); await frame() }
        if (atlas.missed) missed++
        const held = atlas.bitmaps.size, to = width()
        ht.api.resumeResize()
        await new Promise(ok => setTimeout(ok, 400))
        return { drawn: L.drawn.length, before, held, missed, frames, from, to }
    })
    expect(r.drawn).toBeGreaterThan(3)
    expect(r.to).toBeLessThan(r.from * .6)              // the canvas followed its element
    expect(r.frames).toBeGreaterThan(10)                // and drew meanwhile
    expect(r.held).toBe(r.before)
    expect(r.missed).toBe(0)
    expectNoErrors(errors)
})

test('webgl: a half-transparent curve is drawn once along its length, its ends round (no overlapping joins: no beads)', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    const r = await page.evaluate(() => {
        const gl = harness.ht.unitdisk.layerStack.gl, b = gl.batch
        gl.begin(harness.ht.unitdisk.layerStack.mainSvgGroup.node())
        // an arc around (0, 0) of radius .5 from angle 0 to 2 (radians), 6 px wide, blue at alpha .5
        const arc = [.5, 0, .5 * Math.cos(2), .5 * Math.sin(2), 0, 0, 2]
        b.curve(arc, 6, true, [0, 0, 1, .5])
        gl.flush(null)
        // the canvas pixel of a view position: the matrix view units -> clip space (renderer.m)
        const m = gl.m, c = gl.canvas, ctx = gl.gl
        const pixel = (x, y) => {
            const cx = m[0] * x + m[3] * y + m[6], cy = m[1] * x + m[4] * y + m[7]
            const px = Math.round((cx + 1) / 2 * c.width), py = Math.round((cy + 1) / 2 * c.height)
            const out = new Uint8Array(4)
            ctx.readPixels(px, py, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, out)
            return out[3]
        }
        const along = []
        for (let i = 2; i <= 98; i++) { const a = 2 * i / 100; along.push(pixel(.5 * Math.cos(a), .5 * Math.sin(a))) }
        // beyond the start by a third of the half width (inside the round end) and by two half widths (outside)
        const hw = 3 * b.unitPerPx
        return { min: Math.min(...along), max: Math.max(...along), capIn: pixel(.5, -hw / 3), capOut: pixel(.5, -hw * 2) }
    })
    // alpha .5 everywhere along it (a join drawn twice: .75)
    expect(r.min).toBeGreaterThan(110)
    expect(r.max).toBeLessThan(145)
    expect(r.capIn).toBeGreaterThan(100)
    expect(r.capOut).toBe(0)
    expectNoErrors(errors)
})

test('webgl: a dashed circle is drawn in whole pairs of a dash and a gap of the same length, nothing inside it', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    const r = await page.evaluate(() => {
        const gl = harness.ht.unitdisk.layerStack.gl, b = gl.batch
        gl.begin(harness.ht.unitdisk.layerStack.mainSvgGroup.node())
        // a circle of radius .5 around the middle, its line 4 px wide, in dashes of about 12 px
        b.dashedCircle(0, 0, .5, 12, 4, true, [0, 0, 1, 1])
        gl.flush(null)
        const m = gl.m, c = gl.canvas, ctx = gl.gl, px = new Uint8Array(c.width * c.height * 4)
        ctx.readPixels(0, 0, c.width, c.height, ctx.RGBA, ctx.UNSIGNED_BYTE, px)
        const alpha = (x, y) => {
            const cx = m[0] * x + m[3] * y + m[6], cy = m[1] * x + m[4] * y + m[7]
            return px[(Math.round((cy + 1) / 2 * c.height) * c.width + Math.round((cx + 1) / 2 * c.width)) * 4 + 3]
        }
        const pairs = Math.max(3, Math.round(Math.PI * .5 / (12 * b.unitPerPx))), on = []
        for (let i = 0; i < pairs * 24; i++) { const a = 2 * Math.PI * i / (pairs * 24); on.push(alpha(.5 * Math.cos(a), .5 * Math.sin(a)) > 127) }
        return { pairs, changes: on.filter((v, i) => v !== on[(i + 1) % on.length]).length, share: on.filter(Boolean).length / on.length,
                 inside: alpha(0, 0) + alpha(.4, 0), outside: alpha(.5 + 8 * b.unitPerPx, 0) }
    })
    expect(r.pairs).toBeGreaterThan(10)
    expect(r.changes).toBe(2 * r.pairs)
    expect(r.share).toBeGreaterThan(.44)
    expect(r.share).toBeLessThan(.56)
    expect(r.inside).toBe(0)
    expect(r.outside).toBe(0)
    expectNoErrors(errors)
})

test('webgl: a layer group\'s CSS opacity composites the group once, as svg (#path-arcs: overlaps add nothing)', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.view({ renderer: 'webgl' })}`)
    const r = await page.evaluate(() => {
        const st = harness.ht.unitdisk.layerStack, gl = st.gl, b = gl.batch
        const groupOpacity = gl.styles.groupOpacity(st.layers['path-arcs'].d3updatePattern.group)
        gl.begin(st.mainSvgGroup.node())
        // two curves at alpha .9 crossing at (0, 0), in one group with the theme's opacity
        gl.beginGroup(groupOpacity)
        b.curve([-.4, 0, .4, 0, 0, 0, 0], 8, true, [1, .6, 0, .9])
        b.curve([0, -.4, 0, .4, 0, 0, 0], 8, true, [1, .6, 0, .9])
        gl.flush(null)
        gl.endGroup()
        const m = gl.m, c = gl.canvas, ctx = gl.gl
        const alpha = (x, y) => { const cx = m[0] * x + m[3] * y + m[6], cy = m[1] * x + m[4] * y + m[7]; const out = new Uint8Array(4); ctx.readPixels(Math.round((cx + 1) / 2 * c.width), Math.round((cy + 1) / 2 * c.height), 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, out); return out[3] }
        return { groupOpacity, single: alpha(.2, 0), crossing: alpha(0, 0) }
    })
    expect(r.groupOpacity).toBeCloseTo(.3, 3)                 // the theme's #path-arcs
    // a single curve: .9 × .3 (= 69 of 255)
    expect(Math.abs(r.single - .27 * 255)).toBeLessThan(4)
    // where they cross: .99 × .3 (= 76), not .27 + .27 · .73 (= 119) as drawn one by one
    expect(r.crossing).toBeLessThan(r.single + 10)
    expectNoErrors(errors)
})

test('webgl nodes all: the highlight path\'s links and the highlighted node are drawn over the GPU tree', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&${S.view({ renderer: 'webgl', webgl: { nodes: 'all' } })}`)
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * .62, box.y + box.height * .4, { steps: 4 })
    await expect.poll(() => page.evaluate(() => !!harness.ht.unitdisk.cache.unculledNodes.find(n => n.highlighted))).toBe(true)
    const r = await page.evaluate(async () => {
        const st = harness.ht.unitdisk.layerStack, b = st.gl.batch
        // what the batch gets per layer in one frame (the GPU tree draws its own buffers)
        const counts = {}
        // (a link in the disk is an arc from its two positions, GLBatch.arc; other curves through curve)
        const curve = b.curve.bind(b), arc = b.arc.bind(b), disk = b.disk.bind(b)
        let layer = ''
        b.curve = (...a) => { counts[layer + ' curves'] = (counts[layer + ' curves'] || 0) + 1; return curve(...a) }
        b.arc = (...a) => { counts[layer + ' curves'] = (counts[layer + ' curves'] || 0) + 1; return arc(...a) }
        b.disk = (...a) => { counts[layer + ' disks'] = (counts[layer + ' disks'] || 0) + 1; return disk(...a) }
        for (const l of st.glLayers) { const f = l.drawGL.bind(l); l.drawGL = ctx => { layer = l.name; return f(ctx) } }
        harness.ht.update.transformation()
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const ns = harness.ht.unitdisk.cache.unculledNodes
        return { counts, onPath: ns.filter(n => n.pathes && n.pathes.isPartOfAnyHighlightPath && n.parent).length, gpu: !!st.gpuTree }
    })
    expect(r.gpu).toBe(true)
    expect(r.onPath).toBeGreaterThan(0)
    expect(r.counts['link-arcs curves']).toBe(r.onPath)          // only the path's links, over the GPU's
    expect(r.counts['nodes disks'] || 0).toBeLessThanOrEqual(1)    // the highlighted node (when it has a disk)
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
    const layers = S.layers({ 'labels': { hidden: true }, 'emojis': { hidden: true }, 'cells': { hidden: true }, 'background': { hidden: true } })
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
    await page.evaluate(() => harness.ht.configure({ filter: { nodes: { count: { visibleNodes: { min: 900, max: 1000 } } } } }))
    for (const type of TYPES) {
        const r = await compare(type)
        expect({ type, size: Math.abs(r.all / r.filtered - 1) < .15, kept: r.kept > .55 }).toEqual({ type, size: true, kept: true })
    }
    // a large tree, the filter at 60–100 nodes: the GPU tree draws many more (gans: its box
    // shows only the middle of the disk, where the filtered nodes are already all)
    await openTree(page, `gen=nTree&depth=7&childs=3&${S.view({ renderer: 'webgl', webgl: { nodes: 'filtered' } })}&${layers}`)
    await page.evaluate(() => harness.ht.configure({ filter: { nodes: { count: { visibleNodes: { min: 60, max: 100 } } } } }))
    for (const type of TYPES.filter(t => t !== 'gans')) {
        const r = await compare(type)
        expect({ type, more: r.all > r.filtered * 1.3 }).toEqual({ type, more: true })
    }
    expectNoErrors(errors)
})

// The tree on the GPU keeps positions of its own (its base). When the layout's origin moves
// (navigation.origin) the picture must stay: its base follows the map between the old and
// the new coordinates, nothing is built or uploaded again; and a base built after another
// origin places the whole tree in the new coordinates first.
test('webgl nodes all: another origin of the layout, the same picture on the GPU', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'labels': { hidden: true }, 'emojis': { hidden: true }, 'cells': { hidden: true }, 'background': { hidden: true } })
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.view({ renderer: 'webgl', webgl: { nodes: 'all' } })}&${layers}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, c = document.querySelector('canvas.hypertree-webgl'), gl = c.getContext('webgl2')
        const w = c.width, h = c.height
        // the origin by hand: a rule that takes the node set here (null: the root)
        let want = null
        ht.configure({ navigation: { origin: () => want } })
        await ht.api.goto({ re: .2, im: -.15 }, .25)
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        // transform frames and the pixels in the same task (a data frame would build the base again;
        // two frames: at rest the origin changes after a frame is drawn, the next one draws with it)
        const grab = () => { ht.update.transformation(); ht.update.transformation(); const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px }
        const differ = (a, b) => { let n = 0, marks = 0; for (let i = 0; i < a.length; i += 4) { if (a[i + 3] > 8) marks++; if (Math.abs(a[i + 3] - b[i + 3]) > 24 || Math.abs(a[i] - b[i]) > 24) n++ } return { n, marks } }
        const tree = ht.unitdisk.layerStack.gpuTree
        const before = grab(), built = tree.builtFor
        // another origin, the view as it is: the base follows
        want = ht.data.children[1].children[0].children[2]
        const moved = grab()
        const followed = { isOrigin: ht.origin === want, sameBase: tree.builtFor === built, ...differ(before, moved) }
        // the base built again with that origin (a data frame): the whole tree placed in its coordinates
        ht.update.data()
        const rebuilt = { ...differ(before, grab()), newBase: tree.builtFor !== built, origin: tree.builtFor.origin === want }
        // back at the root
        want = null
        const again = grab()
        const back = { atRoot: ht.origin === ht.data, ...differ(before, again) }
        return { followed, rebuilt, back }
    })
    expect(r.followed.isOrigin).toBe(true)
    expect(r.followed.sameBase).toBe(true)                       // nothing built again
    expect(r.followed.marks).toBeGreaterThan(2000)
    // (the same picture: the GPU's 32 bit and the antialiasing of thin links leave single pixels)
    for (const s of [r.followed, r.rebuilt, r.back]) expect(s.n, JSON.stringify(r)).toBeLessThan(s.marks * .02)
    expect(r.rebuilt.newBase && r.rebuilt.origin).toBe(true)
    expect(r.back.atRoot).toBe(true)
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
    // the GPU tree was built and draws: the links of all 3280 nodes (one curve each)
    expect(await page.evaluate(() => harness.ht.unitdisk.layerStack.gpuTree && harness.ht.unitdisk.layerStack.gpuTree.links > 3000)).toBe(true)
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

// The emojis layer's option transition on the canvas: a sprite and the disk of
// emoji-backgrounds carry the icon's opacity.

test('webgl: emojis transition: an icon that loses its room is a fainter sprite frame by frame, its disk with it, then gone', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false }, 'emojis': { transition: 300 } })
    await openTree(page, `gen=nTree&depth=5&childs=3&icons=1&${S.FILTER_OFF}&${layers}&${S.view({ renderer: 'webgl' })}`)
    await page.waitForTimeout(500)                       // the tree's first icons have faded in
    const r = await page.evaluate(() => new Promise(done => {
        const ht = harness.ht, stack = ht.unitdisk.layerStack, b = stack.gl.batch, bg = stack.layers['emoji-backgrounds']
        // what the two layers hand to the batch, per frame: the sprites' opacities, the disks' fill alphas
        let sprites = [], disks = [], inDisks = false
        const sprite = b.sprite, disk = b.disk, drawGL = bg.drawGL
        b.sprite = function (href, x, y, w, h, opacity = 1) { if (opacity > 0) sprites.push(opacity); return sprite.apply(this, arguments) }
        b.disk = function (x, y, r, fill) { if (inDisks && fill && fill[3] > 0) disks.push(fill[3]); return disk.apply(this, arguments) }
        bg.drawGL = function () { inDisks = true; try { return drawGL.apply(this, arguments) } finally { inDisks = false } }
        // one entry per frame of the layer stack (a change may draw more than one in a task)
        const frames = [], frame = stack.frame
        stack.frame = function () {
            sprites = []; disks = []
            const r = frame.apply(this, arguments)
            frames.push({ sprites, disks })
            return r
        }
        // a frame drawn here and now, and the change in the same task (the transition takes its
        // step per frame of the stack, not per task)
        ht.update.data()
        const rest = frames.pop(), all = ht.unitdisk.cache.emojis.length, base = Math.min(...rest.disks)
        // (a disk's opacity: its fill's alpha by the alpha at rest)
        const sum = f => ({ n: f.sprites.length, faint: f.sprites.filter(o => o < 1).length, min: Math.min(...f.sprites),
                            disks: f.disks.length, faintDisks: f.disks.filter(a => a < base * (1 - 1e-6)).length, minDisk: Math.min(...f.disks) / base })
        ht.configure({ filter: { icons: { priority: n => -n.depth, overlap: .1, keep: 0 } } })
        setTimeout(() => {
            const fading = frames.splice(0)
            ht.update.data()
            done({ all, chosen: ht.unitdisk.cache.emojis.length, rest: sum(rest), fading: fading.map(sum), end: sum(frames.pop()) })
        }, 1000)
    }))
    expect(r.rest).toEqual({ n: r.all, faint: 0, min: 1, disks: r.all, faintDisks: 0, minDisk: 1 })
    expect(r.chosen).toBeGreaterThan(5)
    expect(r.chosen).toBeLessThan(r.all - 5)
    // while they fade: the chosen ones opaque, the others fainter with every frame (the same
    // opacity in two frames of one moment), their disks alike
    const fading = r.fading.filter(f => f.faint > 0)
    expect(fading.length).toBeGreaterThan(3)
    expect(fading.filter(f => f.n - f.faint !== r.chosen).length).toBe(0)
    expect(fading[0].faint).toBe(r.all - r.chosen)
    expect(fading.every((f, i) => i === 0 || f.min <= fading[i - 1].min + 1e-9)).toBe(true)
    expect(fading[fading.length - 1].min).toBeLessThan(.5)
    expect(fading.filter(f => f.faintDisks !== f.faint || f.disks !== f.n).length).toBe(0)
    expect(fading.filter(f => Math.abs(f.minDisk - f.min) > 1e-6).length).toBe(0)
    // every frame before the first fainter one drew all of them (none dropped at once)
    expect(r.fading.slice(0, r.fading.indexOf(fading[0])).filter(f => f.n !== r.all || f.disks !== r.all).length).toBe(0)
    // gone: only the chosen ones, opaque
    expect(r.end).toEqual({ n: r.chosen, faint: 0, min: 1, disks: r.chosen, faintDisks: 0, minDisk: 1 })
    expectNoErrors(errors)
})

test('webgl: emojis transition: the sprites\' pixels carry the opacity (a tree whose icons have hardly begun to fade in draws almost none)', async ({ page }) => {
    const errors = collectErrors(page)
    // little but the emojis on the canvas
    const few = { 'labels': { hidden: true }, 'cells': { hidden: true }, 'background': { hidden: true }, 'link-arcs': { hidden: true }, 'nodes': { hidden: true } }
    const open = async emojis => {
        await openTree(page, `gen=nTree&depth=4&childs=3&icons=1&${S.FILTER_OFF}&${S.layers({ ...few, emojis })}&${S.view({ renderer: 'webgl' })}`)
        await page.evaluate(() => harness.ht.api.prepareImages())
        return (await canvasPixels(page)).drawn
    }
    const none = await open({ hidden: true }), opaque = await open({ transition: 0 })
    // ten minutes to fade in: a second after the start the icons are still almost transparent
    const faint = await open({ transition: 600_000 })
    expect(opaque - none).toBeGreaterThan(2000)
    expect(faint - none).toBeGreaterThanOrEqual(0)
    expect(faint - none).toBeLessThan((opaque - none) * .02)
    expectNoErrors(errors)
})
