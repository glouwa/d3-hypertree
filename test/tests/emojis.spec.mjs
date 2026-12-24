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

test('emoji-backgrounds: the whole disk is its node\'s for the pointer, also where another node lies nearer', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false, padding: 3 } })
    await openTree(page, `gen=nTree&depth=4&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    // a point on a disk whose nearest node is another one (overlapping disks: the one whose
    // middle is nearest relative to its size)
    const at = await page.evaluate(() => {
        const ht = harness.ht, cache = ht.unitdisk.cache
        const disks = [...document.querySelectorAll('[id="emoji-backgrounds"] > circle')].map(e => {
            const r = e.getBoundingClientRect(), p = e.ownerSVGElement.createSVGPoint()
            return { n: e.__data__, x: r.x + r.width / 2, y: r.y + r.height / 2, r: r.width / 2, m: e.parentNode.getScreenCTM().inverse(), p }
        })
        for (const d of disks.filter(d => d.n.parent)) for (let a = 0; a < 32; a++) {
            const x = d.x + .9 * d.r * Math.cos(a * Math.PI / 16), y = d.y + .9 * d.r * Math.sin(a * Math.PI / 16)
            const q = o => Math.hypot(o.x - x, o.y - y) / o.r
            if (disks.some(o => o !== d && q(o) < q(d) + .05)) continue
            d.p.x = x; d.p.y = y
            const v = d.p.matrixTransform(d.m)
            if (Math.hypot(v.x, v.y) > .95) continue
            const near = cache.voronoiDiagram.find(v.x, v.y).data
            if (near !== d.n) return { x, y, id: d.n.mergeId, near: near.mergeId }
        }
    })
    expect(at, 'a disk reaching into another node\'s cell').toBeTruthy()
    const highlighted = () => page.evaluate(() => harness.ht.highlighted && harness.ht.highlighted.mergeId)
    await page.mouse.move(at.x - 3, at.y)
    await page.mouse.move(at.x, at.y, { steps: 3 })
    await expect.poll(highlighted).toBe(at.id)
    // without the layer the nearest node, as before
    await page.evaluate(() => harness.ht.configure({ layers: { options: { 'emoji-backgrounds': { hidden: true } } } }))
    await page.mouse.move(at.x - 3, at.y)
    await page.mouse.move(at.x, at.y, { steps: 3 })
    await expect.poll(highlighted).toBe(at.near)
    expectNoErrors(errors)
})

test('emoji-backgrounds: r, the same radius whatever the emoji; strokeDasharray, the border in dashes', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false } })
    await openTree(page, `gen=nTree&depth=4&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        ht.configure({ layers: { options: { emojis: { scale: n => n.depth === 1 ? .5 : 1 },
            'emoji-backgrounds': { r: n => n.depth ? 1.5 : undefined, strokeDasharray: n => n.depth ? 3 : undefined } } } })
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return [...document.querySelectorAll('[id="emoji-backgrounds"] > circle')].map(e => ({ depth: e.__data__.depth, dash: e.style.strokeDasharray,
            em: e.getBoundingClientRect().width / 2 / (e.__data__.dampedDiskDistScale ?? e.__data__.dampedDistScale) }))
    })
    const own = r.filter(d => d.depth), ems = own.map(d => d.em)
    expect(own.length).toBeGreaterThan(20)
    expect(Math.max(...ems) / Math.min(...ems)).toBeLessThan(1.03)
    expect(own.every(d => d.dash.startsWith('3'))).toBe(true)
    expect(r.filter(d => !d.depth).every(d => d.dash === '')).toBe(true)
    expectNoErrors(errors)
})

test('filter.icons: only the icons with room, the highest priority first; a shown one holds on longer', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false } })
    await openTree(page, `gen=nTree&depth=5&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, cache = () => ht.unitdisk.cache, frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const all = cache().emojis.slice(), radius = ht.unitdisk.layerStack.layers['emoji-backgrounds'].radiusOf()
        const share = (a, b) => 1 - Math.hypot(a.cache.re - b.cache.re, a.cache.im - b.cache.im) / (radius(a) + radius(b))
        const priority = n => -n.depth
        const choose = async icons => { ht.configure({ filter: { icons } }); await frame(); return cache().emojis.slice() }
        const some = await choose({ priority, overlap: .1, keep: 0 })
        const worst = Math.max(...some.flatMap((a, i) => some.slice(i + 1).map(b => share(a, b))))
        // each one left out covers a kept one of at least its priority
        const unfounded = all.filter(n => !some.includes(n) && !some.some(k => priority(k) >= priority(n) && share(n, k) > .1)).length
        const drawn = document.querySelectorAll('[id="emojis"] > image').length
        const stamped = all.filter(n => (n.iconAt === n.shownAt) !== some.includes(n)).length
        // shown with a loose bound, then a strict one: with keep they stay, without they go
        const loose = (await choose({ priority, overlap: .5, keep: 0 })).length
        const kept = (await choose({ priority, overlap: .1, keep: .4 })).length
        const strict = (await choose({ priority, overlap: .1, keep: 0 })).length
        return { all: all.length, some: some.length, worst, unfounded, drawn, stamped, loose, kept, strict, off: (await choose(null)).length }
    })
    expect(r.some).toBeLessThan(r.all)
    expect(r.some).toBeGreaterThan(5)
    expect(r.worst).toBeLessThanOrEqual(.1 + 1e-9)
    expect(r.unfounded).toBe(0)
    expect(r.drawn).toBe(r.some)
    expect(r.stamped).toBe(0)
    expect(r.loose).toBeGreaterThan(r.some)
    expect(r.kept).toBe(r.loose)
    expect(r.strict).toBe(r.some)
    expect(r.off).toBe(r.all)
    expectNoErrors(errors)
})
