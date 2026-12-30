import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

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

test('emoji-backgrounds: a disk made before its image icon was drawn gets the size of one whose image was prepared', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false } })
    await openTree(page, `gen=nTree&depth=3&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    const svg = c => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="60" fill="${c}"/></svg>`)
    const r = await page.evaluate(async ([a, b]) => {
        const ht = harness.ht, frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const disk = n => [...document.querySelectorAll('[id="emoji-backgrounds"] > circle')].find(e => e.__data__ === n)
        const shown = ht.data.descendants().filter(n => n.precalc.icon && disk(n))
        const radius = n => +disk(n).getAttribute('r')
        // prepared: the disk is made over with the image's bitmap there
        shown[0].precalc.icon = { href: a }
        await ht.api.prepareImages()
        ht.update.data(); await frames()
        const prepared = radius(shown[0])
        // not prepared: the disk is made over in a frame that has no bitmap yet; the image is
        // drawn later, and a frame then shows it
        shown[1].precalc.icon = { href: b }
        ht.update.data(); await frames()
        await new Promise(r => setTimeout(r, 500)); await frames()
        return { prepared, later: radius(shown[1]), emoji: radius(shown[2]) }
    }, [svg('#e00'), svg('#00e')])
    expect(r.prepared).toBeGreaterThan(0)
    expect(r.later).toBeCloseTo(r.prepared, 6)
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
        // (the emojis of depth 1 half as large: their disks keep the radius r, 18 px in the middle)
        ht.configure({ layers: { options: { 'emojis': { size: n => n.depth === 1 ? '12px' : '24px' },
            'emoji-backgrounds': { r: n => n.depth ? '18px' : undefined, strokeDasharray: n => n.depth ? 3 : undefined } } } })
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return [...document.querySelectorAll('[id="emoji-backgrounds"] > circle')].map(e => ({ depth: e.__data__.depth, dash: e.style.strokeDasharray,
            px: e.getBoundingClientRect().width / 2 / (e.__data__.dampedDiskDistScale ?? e.__data__.dampedDistScale) }))
    })
    const own = r.filter(d => d.depth), pxs = own.map(d => d.px)
    expect(own.length).toBeGreaterThan(20)
    expect(own.some(d => d.depth === 1)).toBe(true)
    expect(Math.max(...pxs) / Math.min(...pxs)).toBeLessThan(1.03)
    // (the box on the screen may count the border in)
    expect(Math.min(...pxs)).toBeGreaterThan(18 * .97)
    expect(Math.max(...pxs)).toBeLessThan(18 * 1.1)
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

test('filter.icons.keepPriority: a shown icon takes its place before a new one, the set stays when the priorities turn', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false } })
    await openTree(page, `gen=nTree&depth=5&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, cache = () => ht.unitdisk.cache, frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const ids = l => l.map(n => n.mergeId).sort((a, b) => a - b)
        const choose = async icons => { ht.configure({ filter: { icons } }); await frame(); return ids(cache().emojis) }
        // (the icons that cover each other here are siblings: of them the first one by id, or the last)
        const firstBorn = n => -n.mergeId, lastBorn = n => n.mergeId, all = cache().emojis.length
        const first = await choose({ priority: firstBorn, overlap: .1, keep: 0 })
        // the priorities turn, but the shown ones come before all (more than the priorities'
        // whole range): no icon left out has room beside them (each one covers a shown one),
        // so the set stays, pass after pass
        const held = await choose({ priority: lastBorn, overlap: .1, keep: 0, keepPriority: 1000 })
        const heldAgain = await choose({ priority: lastBorn, overlap: .1, keep: 0, keepPriority: 1000 })
        // by the priority alone (0, as without the member): the other siblings
        const turned = await choose({ priority: lastBorn, overlap: .1, keep: 0, keepPriority: 0 })
        const fresh = await choose(null).then(() => choose({ priority: lastBorn, overlap: .1, keep: 0 }))
        return { all, first, held, heldAgain, turned, fresh }
    })
    expect(r.first.length).toBeGreaterThan(5)
    expect(r.first.length).toBeLessThan(r.all)
    expect(r.held).toEqual(r.first)
    expect(r.heldAgain).toEqual(r.first)
    expect(r.turned).not.toEqual(r.first)
    expect(r.turned.length).toBe(r.first.length)
    expect(r.fresh).toEqual(r.turned)
    expectNoErrors(errors)
})

// The emojis layer's option transition: an icon that appears fades in, one that disappears
// fades out and is drawn until it is gone, the disk of emoji-backgrounds with it.

// a change of the icon choice ('choose': only the icons with room, 'all': every one), then per
// animation frame the opacity of every drawn icon and disk by node id, and the chosen icons
const fadeFrames = (page, ms, change) => page.evaluate(([ms, change]) => new Promise(done => {
    const ht = harness.ht, frames = [], t0 = performance.now()
    const opacity = e => e.style.opacity === '' ? 1 : +e.style.opacity
    const read = sel => Object.fromEntries([...document.querySelectorAll(sel)].map(e => [e.__data__.mergeId, opacity(e)]))
    ht.configure({ filter: { icons: change === 'choose' ? { priority: n => -n.depth, overlap: .1, keep: 0 } : null } })
    const tick = () => {
        frames.push({ icons: read('[id="emojis"] > image'), disks: read('[id="emoji-backgrounds"] > circle'), chosen: ht.unitdisk.cache.emojis.map(n => n.mergeId) })
        if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(frames)
    }
    requestAnimationFrame(tick)
}), [ms, change])

test('emojis transition: an icon that loses its room fades out with its disk and is removed; one that gets room fades in', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false }, 'emojis': { transition: 300 } })
    await openTree(page, `gen=nTree&depth=5&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    await page.waitForTimeout(700)                       // the tree's first icons have faded in
    const styled = () => page.evaluate(() => [...document.querySelectorAll('[id="emojis"] > image, [id="emoji-backgrounds"] > circle')].filter(e => e.style.opacity !== '').length)
    expect(await styled()).toBe(0)                       // at rest every icon and disk is opaque: no style

    // some icons lose their room
    const out = await fadeFrames(page, 1200, 'choose')
    const all = Object.keys(out[0].icons).map(Number), end = out[out.length - 1], chosen = new Set(end.chosen)
    const gone = all.filter(id => !chosen.has(id))
    expect(chosen.size).toBeGreaterThan(5)
    expect(gone.length).toBeGreaterThan(5)
    const falls = s => s.every((v, i) => i === 0 || v <= s[i - 1] + 1e-9), rises = s => s.every((v, i) => i === 0 || v >= s[i - 1] - 1e-9)
    // each one is drawn while it is no longer chosen, ever fainter, then removed with its disk
    const leaving = gone.map(id => out.filter(f => !f.chosen.includes(id) && id in f.icons).map(f => f.icons[id]))
    expect(leaving.filter(s => s.length > 2 && falls(s) && s[0] < 1 && s[s.length - 1] < .5).length).toBe(gone.length)
    expect(gone.filter(id => id in end.icons || id in end.disks)).toEqual([])
    // the disks fade with their icons, frame by frame; the icons that stay are opaque throughout
    expect(out.filter(f => JSON.stringify(f.disks) !== JSON.stringify(f.icons)).length).toBe(0)
    expect(out.filter(f => [...chosen].some(id => f.icons[id] !== 1)).length).toBe(0)
    expect(Object.keys(end.icons).length).toBe(chosen.size)
    expect(await styled()).toBe(0)

    // they get their room back: they fade in, their disks with them
    const back = await fadeFrames(page, 1200, 'all'), last = back[back.length - 1]
    const coming = gone.map(id => back.filter(f => id in f.icons).map(f => f.icons[id]))
    expect(coming.filter(s => s.length > 2 && rises(s) && s[0] < .5 && s[s.length - 1] === 1).length).toBe(gone.length)
    expect(back.filter(f => JSON.stringify(f.disks) !== JSON.stringify(f.icons)).length).toBe(0)
    expect(Object.keys(last.icons).length).toBe(all.length)
    expect(await styled()).toBe(0)
    expectNoErrors(errors)
})

// a tree with the weight filter, its threshold set by hand (a count filter that never moves it;
// the weights the branch weights alone): the leaves are hidden, their parents stay
const BY_HAND = S.filter({ nodes: { count: { visibleNodes: { min: 1, max: 1e9 } }, filters: { centerDistance: null } } })

test('emojis transition: the icon of a node that is no longer drawn fades out beside its parent and moves with it; gone with the parent', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false }, 'emojis': { transition: 4000 } })
    await openTree(page, `gen=nTree&depth=4&childs=3&icons=1&${BY_HAND}&${layers}`)
    const drawAt = threshold => page.evaluate(t => { harness.ht.state.magic = 1 / t; harness.ht.drawDetailFrame() }, threshold).then(() => page.waitForTimeout(150))
    // where a node's icon and disk are drawn (null: not drawn), and where the node and its parent are
    const at = id => page.evaluate(id => {
        const of = sel => [...document.querySelectorAll(sel)].find(e => e.__data__.mergeId === id)
        const place = e => { const t = e && /translate\(([^ ]+) ([^)]+)\)/.exec(e.getAttribute('transform')); return t ? { x: +t[1], y: +t[2], opacity: e.style.opacity === '' ? 1 : +e.style.opacity } : null }
        const n = harness.ht.data.descendants().find(n => n.mergeId === id), frameNo = harness.ht.unitdisk.cache.frameNo
        return { icon: place(of('[id="emojis"] > image')), disk: place(of('[id="emoji-backgrounds"] > circle')),
                 drawn: n.shownAt === frameNo, parentDrawn: n.parent.shownAt === frameNo,
                 node: { x: n.cache.re, y: n.cache.im }, parent: { x: n.parent.cache.re, y: n.parent.cache.im } }
    }, id)
    // every node drawn: one of the deepest away from the rim (a leaf where one is), with its parent
    await drawAt(.5); await drawAt(.5)
    await page.waitForTimeout(4300)                      // the tree's first icons have faded in (4 s)
    const leaf = await page.evaluate(() => {
        const c = harness.ht.unitdisk.cache, deep = c.unculledNodes.filter(n => n.depth >= 2 && n.cachep.r < .85)
        const n = deep.sort((a, b) => b.depth - a.depth || a.cachep.r - b.cachep.r)[0]
        return { id: n.mergeId, w: n.precalc.cullingWeight, parentW: n.parent.precalc.cullingWeight }
    })
    const shown = await at(leaf.id)
    expect(shown.drawn).toBe(true)
    expect(Math.hypot(shown.icon.x - shown.node.x, shown.icon.y - shown.node.y)).toBeLessThan(1e-9)
    const offset = { x: shown.node.x - shown.parent.x, y: shown.node.y - shown.parent.y }

    // the threshold over the leaves' weight, under their parents': the leaf is no longer drawn,
    // its icon and disk still are, fading, where they were
    await drawAt(Math.sqrt(leaf.w * leaf.parentW))
    const fading = await at(leaf.id)
    expect(fading.drawn).toBe(false)
    expect(fading.parentDrawn).toBe(true)
    expect(fading.icon).not.toBeNull()
    expect(fading.icon.opacity).toBeLessThan(1)
    expect(fading.icon.opacity).toBeGreaterThan(.5)             // (4 s: hardly begun)
    expect(Math.hypot(fading.icon.x - shown.icon.x, fading.icon.y - shown.icon.y)).toBeLessThan(1e-9)
    expect(fading.disk.opacity).toBe(fading.icon.opacity)

    // the view moves: the icon and its disk keep their offset from the parent
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * .42, box.y + box.height * .56, { steps: 8 })
    await page.mouse.up()
    await waitForStable(page)
    const moved = await at(leaf.id)
    expect(moved.drawn).toBe(false)
    expect(moved.icon).not.toBeNull()
    expect(Math.hypot(moved.parent.x - shown.parent.x, moved.parent.y - shown.parent.y)).toBeGreaterThan(.02)
    expect(Math.hypot(moved.icon.x - (moved.parent.x + offset.x), moved.icon.y - (moved.parent.y + offset.y))).toBeLessThan(1e-9)
    expect(Math.hypot(moved.disk.x - moved.icon.x, moved.disk.y - moved.icon.y)).toBeLessThan(1e-9)
    expect(moved.icon.opacity).toBeLessThan(fading.icon.opacity)

    // the parent goes too: the leaf's icon is gone at once, long before its 4 s are over
    await drawAt(leaf.parentW * 1.5)
    const gone = await at(leaf.id)
    expect(gone.parentDrawn).toBe(false)
    expect(gone.icon).toBeNull()
    expect(gone.disk).toBeNull()
    expectNoErrors(errors)
})

// While a tree is held back (api.startAfter: an application's loading screen) its layers are
// drawn unseen with every icon: filter.icons chooses only when the tree is shown.
test('emojis transition: a tree held back (api.startAfter) shows the chosen icons opaque in its first picture, none of the others fading out', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ 'emoji-backgrounds': { hidden: false }, 'emojis': { transition: 2000 } })
    await openTree(page, `gen=nTree&depth=5&childs=3&icons=1&${S.FILTER_OFF}&${layers}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, frame = () => new Promise(r => requestAnimationFrame(r))
        const drawn = sel => [...document.querySelectorAll(sel)].map(e => e.style.opacity === '' ? 1 : +e.style.opacity)
        // the tree again, held back, the icons with room only
        let release
        const init = ht.api.setModel(hypertreeConfig.buildStack(q, {}))
        ht.api.startAfter(new Promise(ok => { release = ok }))
        await init
        ht.configure({ filter: { icons: { priority: n => -n.depth, overlap: .1, keep: 0 } } })
        await new Promise(r => setTimeout(r, 500))
        const held = { hidden: ht.treeHidden, icons: ht.unitdisk.cache.emojis.length }
        release()
        await ht.startPromise
        // the shown tree's first frame of the filter (an application's start animation brings
        // it; this tree has none), and the pictures from then on
        ht.drawDetailFrame()
        const frames = []
        for (let i = 0; i < 10; i++) {
            await frame()
            frames.push({ hidden: ht.treeHidden, chosen: ht.unitdisk.cache.emojis.length, icons: drawn('[id="emojis"] > image'), disks: drawn('[id="emoji-backgrounds"] > circle') })
        }
        return { held, nodes: ht.data.descendants().length, frames }
    })
    expect(r.frames.filter(f => f.hidden).length).toBe(0)
    // held back: every node's icon, none chosen yet
    expect(r.held).toEqual({ hidden: true, icons: r.nodes })
    expect(r.frames.length).toBeGreaterThan(5)
    // shown: from the first picture only the chosen ones, opaque, and their disks
    const chosen = r.frames[0].chosen
    expect(chosen).toBeGreaterThan(5)
    expect(chosen).toBeLessThan(r.nodes - 5)
    expect(r.frames.filter(f => f.chosen !== chosen || f.icons.length !== chosen || f.disks.length !== chosen).length).toBe(0)
    expect(r.frames.filter(f => f.icons.some(o => o !== 1) || f.disks.some(o => o !== 1)).length).toBe(0)
    expectNoErrors(errors)
})
