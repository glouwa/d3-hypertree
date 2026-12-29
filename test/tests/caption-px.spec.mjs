import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// draw.label.fontSize: the labels' font size as a CSS size or a function of the node, in
// screen pixels whatever the projection; kept on resize, lang change and configure.

// the size a caption at scale 1 has on the screen: the svg's font size times the
// caption's em (the theme: .002em) times the disk's scale on the screen (computed here,
// not read from the caption: Chromium clamps tiny computed font sizes to 6 px)
const probePx = page => page.evaluate(() => {
    const ud = document.querySelector('.unitDisc'), svg = ud.ownerSVGElement
    const m = ud.getScreenCTM()
    return parseFloat(svg.style.fontSize) * .002 * Math.hypot(m.a, m.b)
})

test('label.fontSize: a label has that size on the screen; kept when the element is resized; changed by configure', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.draw({ label: { fontSize: '14px' } })}`)
    await page.waitForTimeout(200)
    expect(await probePx(page)).toBeCloseTo(14, 1)
    const h = await page.evaluate(() => harness.ht.state.labelHeight)
    // the element half as wide (and the svg in it, as in a page with a fluid layout): the
    // disk smaller, the captions keep their size
    await page.evaluate(() => {
        const e = document.getElementById('tree'), svg = document.querySelector('.unitDisc').ownerSVGElement
        e.style.width = '450px'; e.style.height = '450px'
        svg.style.width = '450px'; svg.style.height = '450px'
    })
    await page.waitForTimeout(400)
    expect(await probePx(page)).toBeCloseTo(14, 1)
    expect(await page.evaluate(() => harness.ht.state.labelHeight)).toBeGreaterThan(h * 1.5)
    // configure: another size, in another CSS unit (rem: the root's font, 16 px)
    await page.evaluate(() => harness.ht.configure({ draw: { label: { fontSize: '1.25rem' } } }))
    expect(await probePx(page)).toBeCloseTo(20, 1)
    expectNoErrors(errors)
})

test('the labels\' halo is relative to their font: the same share on a smaller disk; draw.label.strokeWidth in em', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.draw({ label: { fontSize: '14px' } })}`)
    await page.waitForTimeout(200)
    // the halo's width on the screen over the font's (both in the caption's units)
    const share = () => page.evaluate(() => {
        const t = document.querySelector('text.caption'), cs = getComputedStyle(t)
        return { share: parseFloat(cs.strokeWidth) / parseFloat(cs.fontSize), inline: t.style.strokeWidth }
    })
    const a = await share()
    expect(a.share).toBeCloseTo(.2, 3)                          // the theme's .2em
    await page.evaluate(() => {
        const e = document.getElementById('tree'), svg = document.querySelector('.unitDisc').ownerSVGElement
        e.style.width = '450px'; e.style.height = '450px'
        svg.style.width = '450px'; svg.style.height = '450px'
    })
    await page.waitForTimeout(400)
    expect((await share()).share).toBeCloseTo(.2, 3)
    await page.evaluate(() => harness.ht.configure({ draw: { label: { strokeWidth: .3 } } }))
    const b = await share()
    expect(b.inline).toBe('0.3em')
    expect(b.share).toBeCloseTo(.3, 3)
    expectNoErrors(errors)
})

test('emojis keep their size on the screen when the element is resized (their bitmaps follow the font)', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=3&childs=3&labels=1&icons=1')
    await page.waitForTimeout(300)
    // the emoji nearest the center: its drawn height on the screen
    const emojiPx = () => page.evaluate(() => {
        const imgs = [...document.querySelectorAll('image')].filter(e => e.__data__ && e.__data__.precalc && e.__data__.precalc.icon)
        imgs.sort((a, b) => Math.hypot(a.__data__.cache.re, a.__data__.cache.im) - Math.hypot(b.__data__.cache.re, b.__data__.cache.im))
        return imgs[0] ? imgs[0].getBoundingClientRect().height : 0
    })
    const before = await emojiPx()
    expect(before).toBeGreaterThan(5)
    await page.evaluate(() => {
        const e = document.getElementById('tree'), svg = document.querySelector('.unitDisc').ownerSVGElement
        e.style.width = '450px'; e.style.height = '450px'
        svg.style.width = '450px'; svg.style.height = '450px'
    })
    await page.waitForTimeout(500)
    expect(Math.abs(await emojiPx() - before)).toBeLessThan(1)
    expectNoErrors(errors)
})

test('caption.size by default: 12 px on the screen', async ({ page }) => {
    await openTree(page, 'gen=nTree&depth=4&childs=3&labels=1')
    await page.waitForTimeout(200)
    expect(await probePx(page)).toBeCloseTo(12, 1)
})

test('label.fontSize as a function: per node a factor in the label\'s transform; css.var reads a CSS variable, again when the lang changes', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=3&childs=2&labels=1')
    await page.waitForTimeout(200)
    // the leaves 1.5 × the others, all times --script (set by a :lang rule, 1 without)
    const scales = await page.evaluate(async () => {
        const style = document.createElement('style')
        style.textContent = '#tree:lang(zh) { --script: 1.2 }'
        document.head.appendChild(style)
        harness.ht.configure({ draw: { label: { fontSize: (n, css) => `${10 * css.var('--script', 1) * (n.children ? 1 : 1.5)}px` } } })
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const k = n => { const t = [...document.querySelectorAll('text.caption')].find(e => e.__data__ === n); const m = t && /scale\(([\d.e-]+)\)/.exec(t.getAttribute('transform')); return m ? parseFloat(m[1]) / (n.dampedDiskDistScale || n.dampedDistScale) : null }
        const leaf = harness.ht.unitdisk.cache.unculledNodes.find(n => !n.children && [...document.querySelectorAll('text.caption')].some(e => e.__data__ === n))
        const inner = harness.ht.unitdisk.cache.unculledNodes.find(n => n.children && n.parent && [...document.querySelectorAll('text.caption')].some(e => e.__data__ === n))
        return { leaf: leaf && k(leaf), inner: inner && k(inner) }
    })
    expect(scales.leaf / scales.inner).toBeCloseTo(1.5, 2)
    expect(await probePx(page)).toBeCloseTo(10, 1)                         // the root's size: the base font
    // the tree's element in Chinese: the size function reads 1.2, the labels follow
    await page.evaluate(() => { document.getElementById('tree').lang = 'zh' })
    await page.waitForTimeout(300)
    expect(await probePx(page)).toBeCloseTo(12, 1)
    expectNoErrors(errors)
})

test('on Linux and Android a text label keeps its font when its node has an emoji (only the emoji gets the emoji font)', async ({ page }) => {
    const errors = collectErrors(page)
    // Android reports 'Linux …' as its platform
    await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Linux armv8l' }))
    await openTree(page, 'gen=nTree&depth=4&childs=3&labels=1&icons=1&' + S.layers({ 'labels': { type: 'labels-force', hidden: false } }))
    const r = await page.evaluate(() => {
        const texts = [...document.querySelectorAll('[id="labels"] text')].filter(t => t.__data__ && t.__data__.precalc.icon)
        return { withIcon: texts.length, emojiFont: texts.filter(t => t.classList.contains('caption-icon')).length }
    })
    // (until 2026-12-01 these labels had the class caption-icon: the emoji font first, its
    // space twice as wide, the text wider than its measured box)
    expect(r.withIcon).toBeGreaterThan(0)
    expect(r.emojiFont).toBe(0)
    expectNoErrors(errors)
})

// a resize (the rectangle follows its box: viewBox, label size): at most one tree frame per
// browser frame; api.suspendResize holds it all (no frame, the viewBox and the label size
// stay), api.resumeResize follows the size once
test('a resize draws at most one frame per browser frame; suspendResize holds it until resumeResize', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&size=1000x600&${S.view({ projection: 'schwarz-christoffel' })}&${S.draw({ label: { fontSize: '14px' } })}`)
    await page.waitForTimeout(300)
    // frames drawn per animation frame while the element changes its size over 20 frames
    const resize = (suspend, from) => page.evaluate(async ([suspend, from]) => {
        const ht = harness.ht, ud = ht.unitdisk, frame = ud.frame
        let frames = 0, most = 0, inThis = 0
        ud.frame = function (...a) { frames++; inThis++; return frame.apply(this, a) }
        const svg = document.querySelector('.unitDisc').ownerSVGElement, e = document.getElementById('tree')
        const viewBox = svg.getAttribute('viewBox'), labelHeight = ht.state.labelHeight
        if (suspend) ht.api.suspendResize()
        for (let i = 1; i <= 20; i++) {
            const w = from - i * 20
            e.style.width = svg.style.width = `${w}px`
            await new Promise(ok => requestAnimationFrame(ok))
            most = Math.max(most, inThis); inThis = 0
        }
        await new Promise(ok => setTimeout(ok, 100))
        most = Math.max(most, inThis)
        const held = { frames, viewBox: svg.getAttribute('viewBox') === viewBox, labelHeight: ht.state.labelHeight === labelHeight }
        if (suspend) ht.api.resumeResize()
        await new Promise(ok => setTimeout(ok, 200))
        ud.frame = frame
        return { held, most, after: frames - held.frames, viewBox: svg.getAttribute('viewBox') === viewBox, labelHeight: ht.state.labelHeight === labelHeight }
    }, [suspend, from])

    const free = await resize(false, 1000)          // 980 … 600 px
    expect(free.held.frames).toBeGreaterThan(5)                 // it follows while it changes
    expect(free.most).toBeLessThanOrEqual(1)                    // one frame per browser frame
    expect(free.held.viewBox).toBe(false)

    const held = await resize(true, 600)            // 580 … 200 px
    expect(held.held.frames).toBe(0)                            // nothing while suspended
    expect(held.held.viewBox).toBe(true)
    expect(held.held.labelHeight).toBe(true)
    expect(held.after).toBeGreaterThanOrEqual(1)                // resumeResize: once
    expect(held.after).toBeLessThanOrEqual(2)
    expect(held.viewBox).toBe(false)
    expect(held.labelHeight).toBe(false)
    expect(await probePx(page)).toBeCloseTo(14, 1)              // the labels' size followed
    expectNoErrors(errors)
})

test('a resize scales the labels\' measured widths, it does not measure every label again; the widths are those of a new measuring', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.draw({ label: { fontSize: '14px' } })}`)
    await page.waitForTimeout(200)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, widths = () => ht.data.descendants().map(n => n.precalc.labelslen)
        const before = widths()
        // texts measured on a canvas while the element gets half as wide
        let measured = 0
        const measureText = CanvasRenderingContext2D.prototype.measureText
        CanvasRenderingContext2D.prototype.measureText = function (t) { measured++; return measureText.call(this, t) }
        const e = document.getElementById('tree'), svg = document.querySelector('.unitDisc').ownerSVGElement
        e.style.width = '450px'; e.style.height = '450px'
        svg.style.width = '450px'; svg.style.height = '450px'
        await new Promise(ok => setTimeout(ok, 400))
        const resized = measured
        const scaled = widths()
        ht.updateLabelLen_()                                     // every label measured (and counted)
        CanvasRenderingContext2D.prototype.measureText = measureText
        return { before, scaled, full: widths(), resized, measured: measured - resized }
    })
    const labels = r.before.filter(w => w > 0).length
    expect(labels).toBeGreaterThan(100)
    expect(r.resized).toBeLessThan(labels / 4)                  // the probe of the font, not the labels
    expect(r.measured).toBeGreaterThanOrEqual(labels)           // (a measuring is counted)
    for (let i = 0; i < r.full.length; i++) {
        if (!(r.full[i] > 0)) { expect(r.scaled[i]).toBe(r.full[i]); continue }
        expect(Math.abs(r.scaled[i] - r.full[i]) / r.full[i]).toBeLessThan(1e-9)
        expect(r.scaled[i]).toBeGreaterThan(r.before[i] * 1.5)  // the disk half as large: the labels twice as wide in its units
    }
    expectNoErrors(errors)
})

// api.resize: the tree follows its element's size in the animation frame after the call; left to
// the browser's observers (which report after the next picture) it follows one frame later
test('api.resize: the label size follows in the next animation frame, without it a frame later; ht.state.pxPerUnit is the disk\'s radius in pixels', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.draw({ label: { fontSize: '14px' } })}`)
    await page.waitForTimeout(200)
    const radius = () => page.evaluate(() => { const m = document.querySelector('.unitDisc').getScreenCTM(); return Math.hypot(m.a, m.b) })
    expect(await radius()).toBeGreaterThan(100)
    expect(await page.evaluate(() => harness.ht.state.pxPerUnit)).toBeCloseTo(await radius(), 3)
    // the element smaller: the label height in the first animation frame after, and at rest
    const shrink = (size, call) => page.evaluate(async ([size, call]) => {
        const ht = harness.ht, e = document.getElementById('tree'), svg = document.querySelector('.unitDisc').ownerSVGElement
        const before = ht.state.labelHeight
        e.style.width = e.style.height = svg.style.width = svg.style.height = `${size}px`
        if (call) ht.api.resize()
        await new Promise(ok => requestAnimationFrame(ok))
        const first = ht.state.labelHeight
        await new Promise(ok => setTimeout(ok, 300))
        return { before, first, after: ht.state.labelHeight, pxPerUnit: ht.state.pxPerUnit }
    }, [size, call])
    const called = await shrink(450, true)
    expect(called.first).toBeGreaterThan(called.before * 1.5)   // followed in the first animation frame
    expect(called.after).toBe(called.first)
    expect(called.pxPerUnit).toBeCloseTo(await radius(), 3)
    const observed = await shrink(300, false)
    expect(observed.first).toBe(observed.before)                // the observers: not yet
    expect(observed.after).toBeGreaterThan(observed.before * 1.3)
    expect(observed.pxPerUnit).toBeCloseTo(await radius(), 3)
    // held: nothing until resumeResize
    const held = await page.evaluate(async () => {
        const ht = harness.ht, e = document.getElementById('tree'), svg = document.querySelector('.unitDisc').ownerSVGElement
        const before = ht.state.labelHeight
        ht.api.suspendResize()
        e.style.width = e.style.height = svg.style.width = svg.style.height = '200px'
        ht.api.resize()
        await new Promise(ok => setTimeout(ok, 300))
        const during = ht.state.labelHeight
        ht.api.resumeResize()
        await new Promise(ok => setTimeout(ok, 300))
        return { before, during, after: ht.state.labelHeight }
    })
    expect(held.during).toBe(held.before)
    expect(held.after).toBeGreaterThan(held.before * 1.3)
    expectNoErrors(errors)
})
