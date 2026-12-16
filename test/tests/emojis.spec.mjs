import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// The emojis (always bitmaps) sit with their middle exactly on their node, and
// the layer emoji-backgrounds puts a disk with a border under each, centered the same
// way and as large as the emoji.

// the screen position of each element's center and of its node
const measure = (page, selector) => page.evaluate(sel => [...document.querySelectorAll(sel)].map(e => {
    const d = e.__data__
    const p = e.ownerSVGElement.createSVGPoint()
    p.x = d.cache.re; p.y = d.cache.im
    const node = p.matrixTransform(e.parentNode.getScreenCTM())
    const r = e.getBoundingClientRect()
    return { dx: r.x + r.width / 2 - node.x, dy: r.y + r.height / 2 - node.y, w: r.width, h: r.height, id: d.mergeId }
}), selector)

test('emojis: bitmaps, the middle of each emoji on its node', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&icons=1&${S.FILTER_OFF}`)
    const e = await measure(page, '[id="emojis"] > image')
    expect(e.length).toBeGreaterThan(20)
    expect(await page.locator('[id="emojis"] > text').count()).toBe(0)
    const worst = e.reduce((a, b) => Math.hypot(b.dx, b.dy) > Math.hypot(a.dx, a.dy) ? b : a)
    expect(Math.hypot(worst.dx, worst.dy), JSON.stringify(worst)).toBeLessThan(1)
    expectNoErrors(errors)
})

test('emoji-backgrounds: a disk under each emoji, centered, a little larger than the emoji', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false } })
    await openTree(page, `gen=nTree&depth=4&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    const emojis = await measure(page, '[id="emojis"] > image')
    const disks = await measure(page, '[id="emoji-backgrounds"] > circle')
    expect(disks.length).toBe(emojis.length)
    const byId = Object.fromEntries(emojis.map(e => [e.id, e]))
    for (const d of disks) {
        expect(Math.hypot(d.dx, d.dy)).toBeLessThan(1)
        const e = byId[d.id]
        expect(d.w).toBeGreaterThanOrEqual(Math.max(e.w, e.h) - 1)
        expect(d.w).toBeLessThan(Math.max(e.w, e.h) * 1.6)
    }
    // drawn under the emojis, with the theme's border
    const r = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id="emoji-backgrounds"], [id="emojis"]')].map(g => g.id)
        const s = getComputedStyle(document.querySelector('[id="emoji-backgrounds"] > circle'))
        return { ids, stroke: s.stroke, fill: s.fill }
    })
    expect(r.ids).toEqual(['emoji-backgrounds', 'emojis'])
    expect(r.stroke).not.toBe('none')
    expect(r.fill).toBe('rgba(255, 255, 255, 0.76)')      // transparent like the label backgrounds
    expectNoErrors(errors)
})

test('emojis fontFallback: the page\'s emoji font always, never, by a function, or only when the system\'s cannot draw one of the tree\'s emojis', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=3&childs=3&icons=1&${S.FILTER_OFF}`)
    const step = (fontFallback, icon) => page.evaluate(async ([fontFallback, icon]) => {
        const ht = harness.ht
        if (icon) ht.data.descendants().find(n => n.precalc.icon).precalc.icon = icon
        const f = fontFallback === 'fn' ? (e => (window.__seen = e, true)) : fontFallback
        ht.configure({ layers: { options: { emojis: { fontFallback: f } } } })
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const layer = ht.unitdisk.layerStack.layers.emojis
        return { className: layer.classOf(), drawnIn: [...new Set([...document.querySelectorAll('[id="emojis"] > image')].map(e => e.__font.split('\u0000')[1]))], seen: window.__seen }
    }, [fontFallback, icon])
    const off = await step(null)
    expect(off.className).toBe('caption')
    const always = await step('always')
    expect(always.className).toBe('caption caption-icon')
    expect(always.drawnIn).toEqual(['caption caption-icon'])         // the bitmaps drawn again in the class's font
    expect(off.drawnIn).toEqual(['caption'])
    const fn = await step('fn')
    expect(fn.className).toBe('caption caption-icon')
    expect(fn.seen.length).toBeGreaterThan(0)                         // the tree's distinct emojis
    expect(new Set(fn.seen).size).toBe(fn.seen.length)
    // the generated trees' emojis are common ones: the system's font draws them
    const missing = await step('missing')
    expect(missing.className).toBe('caption')
    expect(missing.drawnIn).toEqual(['caption'])
    // a character no font has (private use): the page's font
    await step('fn')
    const lacking = await step('missing', '\u{F0000}')
    expect(lacking.className).toBe('caption caption-icon')
    expect(lacking.drawnIn).toEqual(['caption caption-icon'])
    expectNoErrors(errors)
})

test('an icon may be an image { href }: drawn once as a bitmap at an emoji\'s size, prepared by api.prepareImages or a frame later', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=3&childs=3&icons=1&${S.FILTER_OFF}`)
    const svg = c => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="60" fill="${c}"/></svg>`)
    const r = await page.evaluate(async ([a, b]) => {
        const ht = harness.ht, frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const shown = ht.data.descendants().filter(n => n.precalc.icon && [...document.querySelectorAll('[id="emojis"] > image')].some(e => e.__data__ === n))
        const el = n => [...document.querySelectorAll('[id="emojis"] > image')].find(e => e.__data__ === n)
        const size = n => { const e = el(n); return e && { href: e.getAttribute('href'), w: +e.getAttribute('width'), h: +e.getAttribute('height') } }
        const emoji = size(shown[2])
        // prepared: there in the first frame after
        shown[0].precalc.icon = { href: a }
        await ht.api.prepareImages()
        ht.frames.request('style'); await frames()
        const prepared = size(shown[0])
        // not prepared: a frame asks, the drawn image comes a frame later by itself
        shown[1].precalc.icon = { href: b }
        ht.frames.request('style'); await frames()
        const first = size(shown[1])
        await new Promise(r => setTimeout(r, 500)); await frames()
        return { emoji, prepared, first, later: size(shown[1]) }
    }, [svg('#e00'), svg('#00e')])
    expect(r.prepared.href).toMatch(/^blob:/)                          // drawn on a canvas, not the svg itself
    expect(r.prepared.w).toBeCloseTo(r.prepared.h, 3)
    expect(r.prepared.h).toBeGreaterThan(r.emoji.h * .7)                // as large as an emoji
    expect(r.prepared.h).toBeLessThan(r.emoji.h * 1.5)
    expect(r.later.href).toMatch(/^blob:/)
    expect(r.later.href).not.toBe(r.prepared.href)
    expectNoErrors(errors)
})
