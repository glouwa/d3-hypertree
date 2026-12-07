import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// Layer highlight-marker option update (2026-12-05): 'settled' hides the marker while the view
// moves; when the view rests it moves on from where it was, along the tree, to the
// highlighted node (transition), instead of following the view in every frame.

const marker = page => page.evaluate(() => {
    const c = document.querySelector('circle.highlight-marker'), n = harness.ht.highlighted
    return { shown: !!c && getComputedStyle(c).display !== 'none', x: c ? +c.getAttribute('cx') : NaN, y: c ? +c.getAttribute('cy') : NaN,
             to: n && n.cache ? { x: n.cache.re, y: n.cache.im } : null }
})

test('highlight-marker update settled: hidden while dragging, then on its way to the highlighted node', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false, update: 'settled', transition: 600 } } } }
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model(overlay)}`)
    await waitForStable(page)
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx - 18 * i, cy + 10 * i); await page.waitForTimeout(30) }
    expect((await marker(page)).shown).toBe(false)               // while the view moves
    await page.waitForTimeout(150)                               // (resting before the release: no glide)
    await page.mouse.up()
    // shown again, first away from the (new) highlighted node, then there
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const first = await marker(page)
    await page.waitForTimeout(900)
    const last = await marker(page)
    const d = m => Math.hypot(m.x - m.to.x, m.y - m.to.y)
    expect(d(last)).toBeLessThan(1e-6)
    expect(d(first)).toBeGreaterThan(d(last))
    expectNoErrors(errors)
})

// After an animation the node the marker comes from is mostly out of the picture: its n.cache
// is where a frame last showed it (before the animation). The marker must run the way as the
// resting picture shows it: from the source node's place now, along the tree path.
test('highlight-marker update settled after a goto far away: it runs the tree path from the source to the target as the resting picture shows it', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false, update: 'settled', transition: 700 } } } }
    // (two arms of a star: the way runs over the root, which is out of the resting picture)
    await openTree(page, `gen=deepStar&arms=4&depth=16&${S.model(overlay)}`)
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, t = ht.state.transformation
        const frames = n => new Promise(ok => { let k = 0; const f = () => (++k >= n ? ok() : requestAnimationFrame(f)); requestAnimationFrame(f) })
        const down = (arm, depth) => { let n = ht.data.children[arm]; while (n.depth < depth) n = n.children[0]; return n }
        await ht.api.gotoλ(.3)
        const source = down(0, 14)
        await ht.api.gotoNode(source)
        await frames(60)                                                  // the marker arrived at the source
        const target = down(2, 14)
        await ht.api.gotoNode(target)
        // (what n.cache holds for the way's nodes now, before the marker runs: the frame's
        // positions only for the nodes it showed)
        const cached = new Map()
        for (let a = source; a; a = a.parent) cached.set(a, { x: a.cache.re, y: a.cache.im })
        for (let a = target; a; a = a.parent) cached.set(a, { x: a.cache.re, y: a.cache.im })
        // the marker's places on its way, one per animation frame
        const c = document.querySelector('circle.highlight-marker'), seen = []
        await new Promise(ok => { const t0 = performance.now(); const f = () => {
            if (getComputedStyle(c).display !== 'none') seen.push({ x: +c.getAttribute('cx'), y: +c.getAttribute('cy') })
            if (performance.now() - t0 < 1000) requestAnimationFrame(f); else ok() }; requestAnimationFrame(f) })
        // the way as the resting picture shows it
        const place = n => { ht.layoutChain(n, t.state.λ); const p = t.transformPoint(n.layout.z); return { x: p.re, y: p.im } }
        const way = []
        for (let a = source; ; a = a.parent) { way.push(a); if (a.depth === 0) break }   // (the common ancestor here: the root)
        const below = []; for (let a = target; a.depth > 0; a = a.parent) below.push(a)
        const pts = [...way, ...below.reverse()].map(place)
        const toWay = p => { let best = Infinity
            for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y
                const q = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
                best = Math.min(best, Math.hypot(p.x - a.x - q * dx, p.y - a.y - q * dy)) }
            return best }
        const from = place(source)
        let stale = 0
        for (const [n, p] of cached) { const q = place(n); stale = Math.max(stale, Math.hypot(p.x - q.x, p.y - q.y)) }
        return { highlighted: ht.highlighted === target, samples: seen.length, first: seen[0], from, stale,
                 offWay: Math.max(...seen.map(toWay)), last: seen[seen.length - 1], to: place(target) }
    })
    console.log(`highlight-marker after a far goto: ${r.samples} places, n.cache of the way off by up to ${r.stale.toFixed(3)}, the marker off the way by at most ${r.offWay.toExponential(1)}`)
    expect(r.highlighted).toBe(true)
    expect(r.samples).toBeGreaterThan(10)
    expect(r.stale, JSON.stringify(r)).toBeGreaterThan(.05)                  // (n.cache of nodes of the way: from before the goto)
    // starts at the source's place now (the first sample a frame after the start: a little on its way)
    expect(Math.hypot(r.first.x - r.from.x, r.first.y - r.from.y), JSON.stringify(r)).toBeLessThan(.1 * Math.hypot(r.to.x - r.from.x, r.to.y - r.from.y))
    expect(r.offWay, JSON.stringify(r)).toBeLessThan(1e-6)                   // always on the way
    expect(Math.hypot(r.last.x - r.to.x, r.last.y - r.to.y)).toBeLessThan(1e-6)
    expectNoErrors(errors)
})

// option easing: the curve of the way; a step at the end keeps the marker where it was for
// the whole transition
test('highlight-marker easing: the curve of its way to the next node', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false, update: 'settled', transition: 800 } } } }
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model(overlay)}`)
    await waitForStable(page)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { 'highlight-marker': { easing: t => (t < 1 ? 0 : 1) } } } }))
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx - 18 * i, cy + 10 * i); await page.waitForTimeout(30) }
    await page.waitForTimeout(150)
    await page.mouse.up()
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const d = m => Math.hypot(m.x - m.to.x, m.y - m.to.y)
    const first = await marker(page)
    await page.waitForTimeout(300)
    const mid = await marker(page)
    expect(Math.hypot(mid.x - first.x, mid.y - first.y)).toBeLessThan(1e-6)       // not moved yet
    expect(d(mid)).toBeGreaterThan(1e-3)
    await page.waitForTimeout(800)
    expect(d(await marker(page))).toBeLessThan(1e-6)                              // there at the end
    expectNoErrors(errors)
})

test('highlight-marker update live (default): it follows the view while dragging', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false } } } }
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model(overlay)}`)
    await waitForStable(page)
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx - 18 * i, cy + 10 * i); await page.waitForTimeout(30) }
    expect((await marker(page)).shown).toBe(true)
    await page.mouse.up()
    expectNoErrors(errors)
})
