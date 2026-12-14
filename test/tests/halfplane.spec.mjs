import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The rectangular view (geometry.halfPlane): the half-plane via the Cayley transform,
// drawn with the border at the top (view y = −1) and infinity (the root's stem) below.
// Layout, filter and transformation stay in the disk; the drawn positions are mapped
// at the end, pointer input is mapped back (cayley.ts).

test.use({ viewport: { width: 1300, height: 700 } })

const geometry = S.view({ projection: 'cayley' })
const open = (page, query = 'gen=nTree&depth=6&childs=3&labels=1') =>
    openTree(page, `${query}&size=1200x600&${geometry}`)

// a point of the view (the coordinates of the drawn tree) on the screen
const toScreen = (page, c) => page.evaluate(c => {
    const g = document.querySelector('.unitDisc'), m = g.getScreenCTM()
    return { x: m.a * c.re + m.c * c.im + m.e, y: m.b * c.re + m.d * c.im + m.f }
}, c)

// the viewBox for the drawn box of the svg (the hypertree's element fills the window
// in the harness: 1300 x 700, not the 1200 x 600 of #tree)
const viewBoxFor = page => page.evaluate(() => {
    const svg = document.querySelector('.unitdisk-nav > svg'), r = svg.getBoundingClientRect()
    return { viewBox: svg.getAttribute('viewBox'), expected: `0 0 ${Math.round(1000 * r.width / r.height)} 1000` }
})

test('the view is a rectangle with the aspect ratio of the drawn svg', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    const v = await viewBoxFor(page)
    expect(v.viewBox).toBe(v.expected)
    expect(v.viewBox).toBe('0 0 1857 1000')
    // a resize keeps it
    await page.setViewportSize({ width: 900, height: 700 })
    await expect.poll(async () => { const v = await viewBoxFor(page); return v.viewBox === v.expected && v.viewBox }).toBe('0 0 1286 1000')
    expectNoErrors(errors)
})

test('drawn positions: the Cayley image of the disk positions, below the border', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, cache = ht.unitdisk.cache, g = hytMath.infinityOf(ht.args.layout.rootWedge)
        let maxErr = 0, below = 0, outsideDisk = 0
        for (const n of cache.unculledNodes) {
            const v = hytMath.toView(n.cacheDisk, g)
            maxErr = Math.max(maxErr, Math.hypot(v.re - n.cache.re, v.im - n.cache.im))
            if (n.cache.im <= -1) below++          // beyond the border (counted as "below" the half-plane)
            if (Math.hypot(n.cacheDisk.re, n.cacheDisk.im) >= 1) outsideDisk++
        }
        return { n: cache.unculledNodes.length, maxErr, below, outsideDisk, root: cache.unculledNodes[0] === ht.data,
                 links: document.querySelectorAll('[id="link-arcs"] > *').length, cells: cache.cells.length }
    })
    expect(r.n).toBeGreaterThan(100)
    expect(r.maxErr).toBeLessThan(1e-12)
    expect(r.below).toBe(0)
    expect(r.outsideDisk).toBe(0)
    expect(r.root).toBe(true)
    expect(r.links).toBe(r.n - 1)
    expect(r.cells).toBe(r.n)
    expectNoErrors(errors)
})

test('links are geodesics of the half-plane: arcs centered on the border', async ({ page }) => {
    await open(page)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        let arcs = 0, worst = 0
        for (const el of document.querySelectorAll('[id="link-arcs"] > path')) {
            const m = /^M (\S+) (\S+) A (\S+) \S+, 0, 0, [01], (\S+) (\S+)$/.exec(el.getAttribute('d'))
            if (!m) continue
            const [x1, y1, r, x2, y2] = m.slice(1).map(Number)
            // the circle through both ends centered on the border y = −1 has radius r
            const c = (x1 * x1 + (y1 + 1) ** 2 - x2 * x2 - (y2 + 1) ** 2) / (2 * (x1 - x2))
            worst = Math.max(worst, Math.abs(Math.hypot(x1 - c, y1 + 1) - r) / r, Math.abs(Math.hypot(x2 - c, y2 + 1) - r) / r)
            arcs++
        }
        return { arcs, worst }
    })
    expect(r.arcs).toBeGreaterThan(50)
    expect(r.worst).toBeLessThan(1e-9)
})

test('hover: the node under the pointer is the nearest one in the view', async ({ page }) => {
    await open(page)
    await waitForStable(page)
    // a target between nodes, below the center
    const target = { re: .37, im: .55 }
    const s = await toScreen(page, target)
    await page.mouse.move(s.x - 20, s.y - 20)
    await page.mouse.move(s.x, s.y, { steps: 3 })
    await page.waitForTimeout(200)
    const r = await page.evaluate(t => {
        const u = harness.ht.unitdisk.cache.unculledNodes
        const nearest = u.reduce((a, b) => Math.hypot(b.cache.re - t.re, b.cache.im - t.im) < Math.hypot(a.cache.re - t.re, a.cache.im - t.im) ? b : a)
        const highlighted = u.find(n => n.highlighted)
        return { nearest: nearest.mergeId, highlighted: highlighted && highlighted.mergeId }
    }, target)
    expect(r.highlighted).toBe(r.nearest)
})

test('drag: the grabbed node follows the pointer', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await waitForStable(page)
    // grab a node off center
    const grab = await page.evaluate(() => {
        const n = harness.ht.unitdisk.cache.unculledNodes.find(n => n.depth === 2 && n.cache.im < .8 && Math.abs(n.cache.re) > .3)
        return { id: n.mergeId, re: n.cache.re, im: n.cache.im }
    })
    const from = await toScreen(page, grab)
    const to = await toScreen(page, { re: grab.re * .3, im: grab.im - .25 })
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await page.waitForTimeout(150)
    const now = await page.evaluate(id => { const n = harness.ht.data.descendants().find(n => n.mergeId === id); return { re: n.cache.re, im: n.cache.im } }, grab.id)
    await page.mouse.up()
    const at = await toScreen(page, now)
    expect(Math.hypot(at.x - to.x, at.y - to.y)).toBeLessThan(3)   // pixels
    expectNoErrors(errors)
})

// Zoom works as in the disk: it changes λ of the hyperbolic layout (the link length),
// not a euclidean scale of the view. layoutSpread: the hyperbolic distance from the
// root to a child in the layout, which only λ changes; exact: the view still shows
// the Cayley image of the disk positions.
const zoomState = page => page.evaluate(() => {
    const ht = harness.ht, g = hytMath.infinityOf(ht.args.layout.rootWedge)
    // (the link's radius: the child seen from the root, whatever node the layout's coordinates are centered on)
    const child = ht.data.children[0]
    ht.layoutChain(child, ht.unitdisk.args.transformation.state.λ)
    const r = child.layout.t
    const exact = ht.unitdisk.cache.unculledNodes.every(n => {
        const v = hytMath.toView(n.cacheDisk, g)
        return Math.hypot(v.re - n.cache.re, v.im - n.cache.im) < 1e-12
    })
    return { λ: ht.unitdisk.args.transformation.state.λ, layoutSpread: Math.log((1 + r) / (1 - r)), exact }
})

test('wheel: zooms by the layout (λ), keeps the node under the pointer in place', async ({ page }) => {
    await open(page)
    await waitForStable(page)
    const n0 = await page.evaluate(() => {
        const n = harness.ht.unitdisk.cache.unculledNodes.find(n => n.depth === 2 && n.cache.im < .85)
        return { id: n.mergeId, re: n.cache.re, im: n.cache.im }
    })
    const s = await toScreen(page, n0)
    await page.mouse.move(s.x, s.y)
    const z0 = await zoomState(page)
    await page.mouse.wheel(0, 200)          // out (the start zoom is at the upper λbound)
    await waitForStable(page)
    const z1 = await zoomState(page)
    expect(z1.λ).toBeLessThan(z0.λ)
    expect(z1.layoutSpread).toBeLessThan(z0.layoutSpread * .99)   // the layout got tighter
    expect(z1.exact).toBe(true)
    const r = await page.evaluate(id => {
        const n = harness.ht.data.descendants().find(n => n.mergeId === id)
        return { re: n.cache.re, im: n.cache.im }
    }, n0.id)
    const s2 = await toScreen(page, r)
    expect(Math.hypot(s2.x - s.x, s2.y - s.y)).toBeLessThan(3)
})

test.describe('touch', () => {
    test.use({ hasTouch: true })
    test('pinch: zooms by the layout (λ), fingers together out, apart in', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        await page.evaluate(() => harness.ht.api.gotoλ(0.3))
        await waitForStable(page)
        const c = await toScreen(page, { re: 0, im: .3 })
        const cdp = await page.context().newCDPSession(page)
        const t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : pts.map((p, id) => ({ x: p.x, y: p.y, id })) })
        const pinch = async (from, to) => {
            await t('touchStart', [{ x: c.x - from, y: c.y }, { x: c.x + from, y: c.y }])
            for (let i = 1; i <= 10; i++) {
                const d = from + (to - from) * i / 10
                await t('touchMove', [{ x: c.x - d, y: c.y }, { x: c.x + d, y: c.y }])
                await page.waitForTimeout(16)
            }
            await t('touchEnd', [])
            await waitForStable(page)
        }
        const z0 = await zoomState(page)
        await pinch(150, 100)
        const z1 = await zoomState(page)
        expect(z1.λ).toBeLessThan(z0.λ)
        expect(z1.layoutSpread).toBeLessThan(z0.layoutSpread * .99)
        expect(z1.exact).toBe(true)
        await pinch(100, 150)
        const z2 = await zoomState(page)
        expect(z2.λ).toBeGreaterThan(z1.λ)
        expect(z2.layoutSpread).toBeGreaterThan(z1.layoutSpread * 1.01)
        expect(z2.exact).toBe(true)
        expectNoErrors(errors)
    })
})

test('click with clickAction select selects the node under the pointer', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=5&childs=3&size=1200x600&${geometry}&${S.interaction({ click: { action: 'select' } })}`)
    await waitForStable(page)
    const n = await page.evaluate(() => {
        const n = harness.ht.unitdisk.cache.unculledNodes.find(n => n.depth === 1 && n.cache.im < .9)
        return { id: n.mergeId, re: n.cache.re, im: n.cache.im }
    })
    const s = await toScreen(page, n)
    await page.mouse.click(s.x, s.y)
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => harness.ht.state.selections.map(n => n.mergeId))).toEqual([n.id])
})

test('indicator circles: the image of |z| = r goes through the images of its points', async ({ page }) => {
    const layers = S.layers({ 'culling-r': { hidden: false } })
    await openTree(page, `gen=nTree&depth=5&childs=3&size=1200x600&${geometry}&${layers}`)
    await waitForStable(page)
    const worst = await page.evaluate(() => {
        const ht = harness.ht, r = ht.args.filter.nodes.radius, g = hytMath.infinityOf(ht.args.layout.rootWedge)
        const t = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(document.querySelector('[id="culling-r"] circle').getAttribute('transform'))
        const [cx, cy, rad] = t.slice(1).map(Number)
        let e = 0
        for (let a = 0; a < 2 * Math.PI; a += .3) {
            const v = hytMath.toView({ re: r * Math.cos(a), im: r * Math.sin(a) }, g)
            e = Math.max(e, Math.abs(Math.hypot(v.re - cx, v.im - cy) - rad) / rad)
        }
        return e
    })
    expect(worst).toBeLessThan(1e-9)
})

test('the infovis presets and the file system work in the rectangular view', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, `file=../examples/data/filesystem.d3.json&${S.stack(S.preset('infovis.files'))}`)
    await waitForStable(page)
    const r = await page.evaluate(() => ({
        visible: harness.ht.unitdisk.cache.unculledNodes.length,
        cells: document.querySelectorAll('[id="cells"] polygon').length,
        nan: document.querySelector('.unitDisc').innerHTML.includes('NaN'),
    }))
    expect(r.visible).toBeGreaterThan(50)
    expect(r.cells).toBeGreaterThan(50)
    expect(r.nan).toBe(false)
    expectNoErrors(errors)
})

// Regression: nodes far beyond the view (toward infinity) were left out of the map, so links of their
// visible children went to an unmapped (disk) position: arcs ending in the middle of
// the view after zooming in. Every link must start at its node and end at its parent.
test('every link connects its node and its parent, also after zooming in and dragging', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&size=1200x600&${geometry}&${S.navigation({ zoom: { min: .02, max: .9 } })}`)
    await waitForStable(page)
    // like a Tree of Life branch page: centered on a deep node, the ancestors below.
    // Centering moves the ancestors to the opposite side: a node opposite to the
    // direction that goes to infinity puts them down there, far below the view
    await page.evaluate(() => {
        const g = hytMath.infinityOf(harness.ht.args.layout.rootWedge)
        const away = n => -(n.layout.z.re * g.re + n.layout.z.im * g.im) / Math.hypot(n.layout.z.re, n.layout.z.im)
        const deep = harness.ht.data.descendants().filter(n => n.depth === 5 && n.layout)
        return harness.ht.api.gotoNode(deep.reduce((a, b) => away(b) > away(a) ? b : a))
    })
    await waitForStable(page)
    const check = () => page.evaluate(() => {
        let links = 0, bad = 0
        for (const el of document.querySelectorAll('[id="link-arcs"] > path')) {
            const d = el.__data__
            if (!d || !d.parent) continue
            const nums = el.getAttribute('d').match(/-?[\d.]+(e-?\d+)?/g).map(Number)
            const [x1, y1] = nums, [x2, y2] = nums.slice(-2)
            links++
            if (!(Math.hypot(x1 - d.cache.re, y1 - d.cache.im) + Math.hypot(x2 - d.parent.cache.re, y2 - d.parent.cache.im) < 1e-6)) bad++
        }
        const u = harness.ht.unitdisk.cache.unculledNodes
        return { links, bad, unmapped: u.filter(n => !n.cacheDisk).length, labelsAbove: (harness.ht.unitdisk.cache.labels || []).filter(n => n.outOfView).length }
    })
    const c = await toScreen(page, { re: 0, im: .5 })
    await page.mouse.move(c.x, c.y)
    for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(60) }
    await waitForStable(page)
    const zoomed = await check()
    expect(zoomed.links).toBeGreaterThan(5)
    expect(zoomed).toEqual({ links: zoomed.links, bad: 0, unmapped: 0, labelsAbove: 0 })
    const d = await toScreen(page, { re: .4, im: .3 })
    await page.mouse.move(c.x, c.y)
    await page.mouse.down()
    await page.mouse.move(d.x, d.y, { steps: 10 })
    await page.mouse.up()
    await waitForStable(page)
    const dragged = await check()
    expect(dragged).toEqual({ links: dragged.links, bad: 0, unmapped: 0, labelsAbove: 0 })
    expectNoErrors(errors)
})

test('like the disk: the root at the bottom with its stem going down, the tree up to the border', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, root = ht.data, u = ht.unitdisk.cache.unculledNodes
        const deepest = Math.max(...u.map(n => n.depth))
        const leaves = u.filter(n => n.depth === deepest)      // the outermost visible nodes
        const stem = [...document.querySelectorAll('.unitDisc path')].find(el => el.__data__ === root)
        return { rootY: root.cache.im, leavesY: leaves.reduce((a, n) => a + n.cache.im, 0) / leaves.length,
                 stemEnd: stem && Number(stem.getAttribute('d').match(/-?[\d.]+(e-?\d+)?/g).slice(-1)[0]) }
    })
    expect(r.leavesY).toBeLessThan(r.rootY)       // the leaves above the root (toward the border)
    expect(r.stemEnd).toBeGreaterThan(1)           // the stem goes down out of the view
    expectNoErrors(errors)
})

test('a grid in half-plane coordinates: (0,0) on the border, (0,−1) the disk center', async ({ page }) => {
    await open(page)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const label = t => [...document.querySelectorAll('.background-halfplane text')].find(e => e.textContent.startsWith(t))
        const at = e => e && [+e.getAttribute('x'), +e.getAttribute('y')]
        return { zero: at(label('(0,0)')), center: at(label('(0,−1)')), one: at(label('(1,0)')),
                 lines: document.querySelectorAll('.background-halfplane line').length }
    })
    expect(r.lines).toBeGreaterThan(50)
    // the labels next to their points: (0,0) and (1,0) at the border y = −1, (0,−1) at the view's (0,0)
    expect(Math.abs(r.zero[0])).toBeLessThan(.05); expect(Math.abs(r.zero[1] + 1)).toBeLessThan(.05)
    expect(Math.abs(r.one[0] - 1)).toBeLessThan(.05); expect(Math.abs(r.one[1] + 1)).toBeLessThan(.05)
    expect(Math.abs(r.center[0])).toBeLessThan(.05); expect(Math.abs(r.center[1])).toBeLessThan(.05)
})

test('indicator circles off the center (the λ circle at the pinch point) are mapped too', async ({ page }) => {
    await open(page)
    await waitForStable(page)
    const worst = await page.evaluate(() => {
        const ht = harness.ht, ud = ht.unitdisk, g = hytMath.infinityOf(ht.args.layout.rootWedge)
        ud.pinchcenter = { re: .3, im: -.2 }
        ud.layerStack.layers['λ'].update.transformation()
        const r = ud.args.transformation.state.λ
        const t = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(document.querySelector('[id="λ"] circle').getAttribute('transform'))
        const [cx, cy, rad] = t.slice(1).map(Number)
        let e = 0
        for (let a = 0; a < 2 * Math.PI; a += .3) {
            const v = hytMath.toView({ re: .3 + r * Math.cos(a), im: -.2 + r * Math.sin(a) }, g)
            e = Math.max(e, Math.abs(Math.hypot(v.re - cx, v.im - cy) - rad) / rad)
        }
        return e
    })
    expect(worst).toBeLessThan(1e-9)
})

test('the view follows the size of its element, also without a window resize (a splitter)', async ({ page }) => {
    await open(page)
    // the drawn box changes, the window not (no resize event)
    await page.evaluate(() => { document.querySelector('.unitdisk-nav > svg').style.width = '700px' })
    await expect.poll(() => page.evaluate(() => document.querySelector('.unitdisk-nav > svg').getAttribute('viewBox'))).toBe('0 0 1000 1000')
})

test('layout.rootLinkLength with rootLinkRamp (Bergé): short links at the root, whole ones at the leaves, growing between', async ({ page }) => {
    const layout = S.layout({ rootLinkLength: .1, rootLinkRamp: true })
    await openTree(page, `gen=nTree&depth=5&childs=2&size=1200x600&${geometry}&${layout}`)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, λ = ht.unitdisk.args.transformation.state.λ
        const byDepth = d => ht.data.descendants().filter(n => n.depth === d).map(n => n.precalc.linkFactor)
        const child = ht.data.children[0]
        return { f: [1, 2, 3, 4, 5].map(d => byDepth(d)[0]), childR: Math.hypot(child.layout.z.re, child.layout.z.im) / λ }
    })
    expect(r.f[0]).toBeCloseTo(.1, 9)               // the root's children
    expect(r.f[4]).toBeCloseTo(1, 9)                // the leaves
    for (let i = 1; i < 5; i++) expect(r.f[i]).toBeGreaterThan(r.f[i - 1])
    expect(r.childR).toBeCloseTo(.1, 6)             // the layout: a link of .1 λ (the root at 0)
})
