import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// interaction.inertia (2026-12-05, an experiment): a fast drag or pinch goes on after the
// release and brakes evenly; null (the default) stops at once. The preset inertia switches it
// on with the default values (INERTIA_DEFAULTS: deceleration 1500 px/s²).

const TREE = 'gen=nTree&depth=6&childs=3'
const ON = S.stack(S.preset('inertia'), S.own('select on click', { interaction: { click: { action: 'select' } } }))

const state = page => page.evaluate(() => {
    const s = harness.ht.state.transformation.state
    return { P: { re: s.P.re, im: s.P.im }, λ: s.λ, dragging: harness.ht.unitdisk.isDraging, root: { ...harness.ht.data.cache } }
})
const frames = (page, n = 2) => page.evaluate(n => new Promise(ok => { const f = k => k ? requestAnimationFrame(()=> f(k - 1)) : ok(); f(n) }), n)
const center = page => page.evaluate(() => {
    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
    return { x: m.e, y: m.f, r: Math.hypot(m.a, m.b) }
})
// a drag to the right at about 20 px per 16 ms (1250 px/s); rest: ms the mouse rests before the release
async function fling(page, rest = 0) {
    const c = await center(page)
    await page.mouse.move(c.x - 100, c.y)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) { await page.mouse.move(c.x - 100 + 20 * i, c.y); await page.waitForTimeout(16) }
    if (rest) await page.waitForTimeout(rest)
    await page.mouse.up()
    await frames(page)
}
const moved = (a, b) => Math.hypot(a.P.re - b.P.re, a.P.im - b.P.im)

test('without inertia (the default) the view stops when the mouse is released', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await fling(page)
    const a = await state(page)
    await page.waitForTimeout(400)
    expect(moved(a, await state(page))).toBe(0)
    expectNoErrors(errors)
})

test('inertia: a fast drag goes on in its direction, brakes and stops within its time', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${ON}`)
    await fling(page)
    const a = await state(page)
    expect(a.dragging).toBe(true)                                  // gliding: the drag's low detail
    await page.waitForTimeout(150)
    const b = await state(page)
    expect(moved(a, b)).toBeGreaterThan(1e-3)
    expect(b.root.re).toBeGreaterThan(a.root.re)                   // on to the right, as the drag went
    // at most 1250 px/s at 1500 px/s², fading: 1.67 s
    await page.waitForTimeout(1800)
    const c = await state(page)
    await page.waitForTimeout(200)
    const d = await state(page)
    expect(moved(c, d)).toBe(0)
    expect(d.dragging).toBe(false)                                 // the end: the full detail frame
    // braking: the second half of the way is shorter than the first
    expect(moved(b, c)).toBeLessThan(moved(a, b) + moved(b, c))
    expectNoErrors(errors)
})

test('inertia: a drag that rests before the release stops at once', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${ON}`)
    await fling(page, 150)
    const a = await state(page)
    await page.waitForTimeout(300)
    expect(moved(a, await state(page))).toBe(0)
    expectNoErrors(errors)
})

// ht.isGliding(): from the release until the view rests or a pointer stops it, not while a
// pointer is down
test('inertia: isGliding is true from the release to the rest, false while the mouse is down and after a press', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${ON}`)
    const gliding = () => page.evaluate(() => harness.ht.isGliding())
    expect(await gliding()).toBe(false)
    // while the mouse is down: asked in the page at its moves (a question from here between the
    // last move and the release would let the mouse rest: no glide)
    await page.evaluate(() => window.addEventListener('pointermove', () => {
        window.whileDown = { gliding: harness.ht.isGliding(), dragging: !!harness.ht.unitdisk.isDraging }
    }, true))
    await fling(page)
    expect(await page.evaluate(() => window.whileDown)).toEqual({ gliding: false, dragging: true })
    expect(await gliding()).toBe(true)
    await page.waitForTimeout(2000)                                // (at most 1.67 s, as above)
    expect(await gliding()).toBe(false)                            // at rest
    await fling(page)
    expect(await gliding()).toBe(true)
    await page.mouse.down()                                        // a press stops the glide
    await frames(page)
    expect(await gliding()).toBe(false)
    await page.mouse.up()
    expectNoErrors(errors)
})

test('inertia: a press during the glide stops it and is no click', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${ON}`)
    await fling(page)
    const c = await center(page)
    await page.mouse.move(c.x, c.y)
    await page.mouse.down()
    await page.mouse.up()
    await frames(page)
    const a = await state(page)
    await page.waitForTimeout(300)
    expect(moved(a, await state(page))).toBe(0)
    expect(await page.evaluate(() => harness.ht.data.descendants().filter(n => n.selected).length)).toBe(0)
    expectNoErrors(errors)
})

test('inertia: a pinch whose fingers lift together goes on zooming for a moment', async ({ page }) => {
    const errors = collectErrors(page)
    // (a longer window: under load the touches of the CDP come slower than one per 16 ms, and
    // a finger that seems to rest for half the window before the release does not glide)
    await openTree(page, `${TREE}&${S.stack(S.preset('inertia', { window: 300 }))}`)
    await page.evaluate(() => harness.ht.api.gotoλ(0.15))
    await waitForStable(page)
    const c = await center(page)
    const cdp = await page.context().newCDPSession(page)
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
    await send('touchStart', [[0, c.x - 40, c.y]])
    await send('touchStart', [[0, c.x - 40, c.y], [1, c.x + 40, c.y]])
    for (let i = 1; i <= 8; i++) { await send('touchMove', [[0, c.x - 40 - 12 * i, c.y], [1, c.x + 40 + 12 * i, c.y]]); await page.waitForTimeout(16) }
    // (λ as the last move left it: the continuation is short, 750 px/s at 5000 px/s², fading: 0.3 s)
    const a = await state(page)
    await send('touchEnd', [])
    await page.waitForTimeout(400)
    const b = await state(page)
    expect(b.λ).toBeGreaterThan(a.λ)                               // the fingers went apart: on zooming in
    expect(b.dragging).toBe(false)
    expectNoErrors(errors)
})

// the user, 2026-12-05 (phone): a pinch went on as a pan. Only the spread goes on: the node under
// the fingers' middle stays there while the zoom goes on, though the fingers drifted sideways
test('inertia: a pinch drifting sideways goes on zooming, not panning', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${TREE}&${S.stack(S.preset('inertia', { window: 300 }))}`)
    await page.evaluate(() => harness.ht.api.gotoλ(0.15))
    await waitForStable(page)
    const c = await center(page)
    const cdp = await page.context().newCDPSession(page)
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
    // the left finger stays, the right one moves out: the middle drifts right at half its speed
    await send('touchStart', [[0, c.x - 60, c.y]])
    await send('touchStart', [[0, c.x - 60, c.y], [1, c.x + 20, c.y]])
    let right = c.x + 20
    for (let i = 1; i <= 8; i++) { right += 24; await send('touchMove', [[0, c.x - 60, c.y], [1, right, c.y]]); await page.waitForTimeout(16) }
    const mid = { x: (c.x - 60 + right) / 2, y: c.y }
    // the node nearest to the middle, its distance from it on the screen (px)
    const nodeAt = (m, id) => page.evaluate(([m, id]) => {
        const T = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
        const at = n => ({ x: T.a * n.cache.re + T.c * n.cache.im + T.e, y: T.b * n.cache.re + T.d * n.cache.im + T.f })
        const ns = harness.ht.unitdisk.cache.unculledNodes
        const n = id !== undefined ? harness.ht.data.descendants().find(d => d.mergeId === id) : ns.reduce((b, d) => { const p = at(d); const q = b && at(b); return !b || Math.hypot(p.x - m.x, p.y - m.y) < Math.hypot(q.x - m.x, q.y - m.y) ? d : b }, null)
        const p = at(n)
        return { id: n.mergeId, d: Math.hypot(p.x - m.x, p.y - m.y), λ: harness.ht.state.transformation.state.λ }
    }, [m, id])
    const before = await nodeAt(mid)
    await send('touchEnd', [])
    await page.waitForTimeout(400)
    const after = await nodeAt(mid, before.id)
    expect(after.λ).toBeGreaterThan(before.λ)
    // (without taking out the common motion: about 75 px further right, 750 px/s at 5000 px/s², fading)
    expect(after.d).toBeLessThan(before.d + 6)
    expectNoErrors(errors)
})
