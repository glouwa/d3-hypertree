import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, expectScene, expectPlausibleScene, S } from './helpers.mjs'

// User interactions, each checked by state (level 1) and scene snapshot (level 2).
// The filter decides which nodes are visible, so every interaction runs once with
// the filter off (pure geometry: layout + transformation, all nodes visible) and
// once with the default filter.

const configs = [
    ['filter-off', `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`],
    ['filter-default', 'gen=nTree&depth=10&childs=2'],
]

const state = page => page.evaluate(() => {
    const s = harness.ht.unitdisk.args.transformation.state
    return { λ: s.λ, P: { re: s.P.re, im: s.P.im } }
})

// node closest to a page position (by rendered circle)
const nodeAt = (page, x, y) => page.evaluate(([x, y]) => {
    let best = null, bestD = Infinity
    for (const c of document.querySelectorAll('#nodes circle')) {
        if (!c.__data__) continue
        const r = c.getBoundingClientRect()
        const d = Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y)
        if (d < bestD) { bestD = d; best = c.__data__.mergeId }
    }
    return best
}, [x, y])

async function touch(page, points) {
    const cdp = await page.context().newCDPSession(page)
    return (type, pts) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : pts.map((p, id) => ({ x: p.x, y: p.y, id })),
    })
}

for (const [name, query] of configs) {
    test.describe(name, () => {
        test('initial view', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `${name}-initial`)
            expectNoErrors(errors)
        })

        test('drag: the grabbed node follows the pointer', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            const box = await diskBox(page)
            const from = { x: box.x + box.width * 0.62, y: box.y + box.height * 0.4 }
            const to = { x: box.x + box.width * 0.45, y: box.y + box.height * 0.55 }
            const grabbed = await nodeAt(page, from.x, from.y)
            const start = await page.evaluate(id => harness.nodePos(id), grabbed)

            await page.mouse.move(start.x, start.y)
            await page.mouse.down()
            await page.mouse.move(to.x, to.y, { steps: 12 })
            await page.mouse.up()
            await waitForStable(page)

            const end = await page.evaluate(id => harness.nodePos(id), grabbed)
            expect(end, 'grabbed node is still drawn').not.toBeNull()
            expect(Math.hypot(end.x - to.x, end.y - to.y)).toBeLessThan(8)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `${name}-drag`)
            expectNoErrors(errors)
        })

        test('wheel: zooming out and in again', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            const box = await diskBox(page)
            await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45)
            const s0 = await state(page)
            for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(60) }
            await waitForStable(page)
            const s1 = await state(page)
            expect(s1.λ).toBeLessThan(s0.λ)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `${name}-wheel-out`)

            for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(60) }
            await waitForStable(page)
            expect((await state(page)).λ).toBeGreaterThan(s1.λ)
            await expectScene(page, testInfo, `${name}-wheel-in`)
            expectNoErrors(errors)
        })

        test.describe('touch', () => {
            test.use({ hasTouch: true })

            test('one-finger pan moves the tree', async ({ page }, testInfo) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                const box = await diskBox(page)
                const t = await touch(page)
                const s0 = await state(page)
                const x0 = box.x + box.width * 0.6, y0 = box.y + box.height * 0.45
                await t('touchStart', [{ x: x0, y: y0 }])
                for (let i = 1; i <= 10; i++) { await t('touchMove', [{ x: x0 - i * 12, y: y0 + i * 8 }]); await page.waitForTimeout(16) }
                await t('touchEnd', [])
                await waitForStable(page)
                const s1 = await state(page)
                expect(s1.P).not.toEqual(s0.P)
                expect(s1.λ).toBeCloseTo(s0.λ, 6)
                await expectPlausibleScene(page)
                await expectScene(page, testInfo, `${name}-touch-pan`)
                expectNoErrors(errors)
            })

            // the pinch per interaction.pinch.mode (docs/dev/interaction/PINCH.md); ratio keeps the old scenes
            for (const mode of ['ratio', 'nodes', 'points']) test(`pinch (${mode}): fingers together zoom out, apart zoom in`, async ({ page }, testInfo) => {
                const errors = collectErrors(page)
                const suffix = mode === 'ratio' ? '' : '-' + mode
                await openTree(page, query + (mode === 'ratio' ? '' : '&' + S.interaction({ pinch: { mode } })))
                await page.evaluate(() => harness.ht.api.gotoλ(0.3))
                await waitForStable(page)
                const box = await diskBox(page)
                const cx = box.x + box.width / 2, cy = box.y + box.height / 2
                const t = await touch(page)
                const pinch = async (from, to) => {
                    await t('touchStart', [{ x: cx - from, y: cy }, { x: cx + from, y: cy }])
                    const steps = 10
                    for (let i = 1; i <= steps; i++) {
                        const d = from + (to - from) * i / steps
                        await t('touchMove', [{ x: cx - d, y: cy }, { x: cx + d, y: cy }])
                        await page.waitForTimeout(16)
                    }
                    await t('touchEnd', [])
                    await waitForStable(page)
                }
                const s0 = await state(page)
                await pinch(150, 110)
                const s1 = await state(page)
                expect(s1.λ).toBeLessThan(s0.λ)
                await expectScene(page, testInfo, `${name}-pinch-out${suffix}`)
                await pinch(110, 150)
                expect((await state(page)).λ).toBeGreaterThan(s1.λ)
                await expectPlausibleScene(page)
                await expectScene(page, testInfo, `${name}-pinch-in${suffix}`)
                expectNoErrors(errors)
            })

            // While pinching the highlighted node is the one whose cell the fingers' midpoint
            // hits at the start, whatever highlight.node says; after it the source decides again
            for (const node of ['center', 'mousehover']) test(`pinch: the node under the fingers' midpoint is highlighted (highlight.node ${node})`, async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query + '&' + S.interaction({ highlight: { node } }))
                await page.evaluate(() => harness.ht.api.gotoλ(0.2))
                await waitForStable(page)
                const disk = await page.evaluate(() => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b) }
                })
                // the midpoint a third of the radius to the upper right, away from the center node
                const mx = disk.cx + disk.r * .3, my = disk.cy - disk.r * .3
                const expected = await page.evaluate(([x, y]) => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    const d = { re: (x - m.e) / m.a, im: (y - m.f) / m.d }
                    let best = null, bd = Infinity
                    for (const n of harness.ht.unitdisk.cache.unculledNodes) {
                        const z = n.cacheDisk || n.cache, dd = Math.hypot(z.re - d.re, z.im - d.im)
                        if (dd < bd) { bd = dd; best = n }
                    }
                    return { id: best.mergeId, center: harness.ht.unitdisk.cache.centerNode.mergeId }
                }, [mx, my])
                expect(expected.id).not.toBe(expected.center)
                const cdp = await page.context().newCDPSession(page)
                const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
                const highlighted = () => page.evaluate(() => harness.ht.highlighted && harness.ht.highlighted.mergeId)
                await send('touchStart', [[0, mx - 30, my]])
                await send('touchStart', [[0, mx - 30, my], [1, mx + 30, my]])
                for (let i = 1; i <= 10; i++) { await send('touchMove', [[0, mx - 30 - 3 * i, my], [1, mx + 30 + 3 * i, my]]); await page.waitForTimeout(16) }
                expect(await highlighted()).toBe(expected.id)
                await send('touchEnd', [])
                await waitForStable(page)
                // 'center': the center node at once; 'mousehover': it stays until the mouse moves
                if (node === 'center')
                    expect(await highlighted()).toBe(await page.evaluate(() => harness.ht.unitdisk.cache.centerNode.mergeId))
                expectNoErrors(errors)
            })

            // mode ratio: the anchor (the highlighted node while pinching) stays the same; its
            // offset from the fingers' midpoint (its place in its cell at the start) fades,
            // without a jump, and then it follows the midpoint exactly while the midpoint
            // wanders and λ changes
            test('pinch (ratio): the node under the fingers\' midpoint glides to it and stays under it', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                await page.evaluate(() => harness.ht.api.gotoλ(0.15))
                await waitForStable(page)
                const disk = await page.evaluate(() => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b) }
                })
                const cdp = await page.context().newCDPSession(page)
                const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
                const anchor = () => page.evaluate(() => {
                    const ht = harness.ht, n = ht.highlighted, m = ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { id: n.mergeId, x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f, λ: ht.state.transformation.state.λ }
                })
                let mx = disk.cx + disk.r * .1, my = disk.cy - disk.r * .15, d = 40
                await send('touchStart', [[0, mx - d, my]])
                await send('touchStart', [[0, mx - d, my], [1, mx + d, my]])
                // (pointer events are handled in the next animation frame)
                await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
                const a0 = await anchor()
                const start = Math.hypot(a0.x - mx, a0.y - my)              // px: its place in its cell
                let rel = { x: a0.x - mx, y: a0.y - my }, biggestStep = 0, toMid = start
                for (let i = 1; i <= 25; i++) {
                    mx -= 2; my += 3; d += 2
                    await send('touchMove', [[0, mx - d, my], [1, mx + d, my]])
                    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
                    const a = await anchor()
                    expect(a.id).toBe(a0.id)
                    const r = { x: a.x - mx, y: a.y - my }
                    biggestStep = Math.max(biggestStep, Math.hypot(r.x - rel.x, r.y - rel.y))
                    rel = r; toMid = Math.hypot(r.x, r.y)
                }
                expect((await anchor()).λ).toBeGreaterThan(a0.λ * 1.1)      // it did zoom
                expect(toMid).toBeLessThan(.5)                              // px: between the fingers
                expect(biggestStep).toBeLessThanOrEqual(start * .5 + .5)    // px: no jump on the way there
                await send('touchEnd', [])
                expectNoErrors(errors)
            })

            // a move of both fingers arrives as one pointer event per finger: the pinch is
            // solved once for both, not once per finger
            test('pinch: a move of both fingers sets the zoom once', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                await page.evaluate(() => harness.ht.api.gotoλ(0.15))
                await waitForStable(page)
                const disk = await page.evaluate(() => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b) }
                })
                const cdp = await page.context().newCDPSession(page)
                const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
                const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
                const mx = disk.cx + disk.r * .1, my = disk.cy - disk.r * .15
                await send('touchStart', [[0, mx - 40, my]])
                await send('touchStart', [[0, mx - 40, my], [1, mx + 40, my]])
                await frames()
                const λ0 = await page.evaluate(() => {
                    const t = harness.ht.state.transformation, onDragλ = t.onDragλ
                    window.zoomsSet = 0
                    t.onDragλ = function (λ) { window.zoomsSet++; return onDragλ.call(this, λ) }
                    return t.state.λ
                })
                for (let i = 1; i <= 3; i++) {
                    await send('touchMove', [[0, mx - 40 - 6 * i, my + 2 * i], [1, mx + 40 + 6 * i, my + 2 * i]])
                    await frames()
                    expect(await page.evaluate(() => window.zoomsSet)).toBe(i)
                }
                expect(await page.evaluate(() => harness.ht.state.transformation.state.λ)).toBeGreaterThan(λ0 * 1.05)   // it did zoom
                await send('touchEnd', [])
                expectNoErrors(errors)
            })

            // mode ratio, a finger beyond the pointer circle: the node lies halfway between the
            // pinch points, the outer finger clamped to where the line from the other finger
            // enters the circle (not toward the disk's center)
            test('pinch (ratio): a finger beyond the pointer circle, the node between the pinch points on the fingers\' line', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                await page.evaluate(() => harness.ht.api.gotoλ(0.1))
                await waitForStable(page)
                const disk = await page.evaluate(() => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b), R: harness.ht.args.navigation.bounds.pointerRadius }
                })
                const cdp = await page.context().newCDPSession(page)
                const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
                const anchor = () => page.evaluate(() => {
                    const ht = harness.ht, n = ht.highlighted, m = ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
                })
                const lineClamp = (p, q) => {
                    const lim = disk.R * disk.r, px = p[0] - disk.cx, py = p[1] - disk.cy
                    if (Math.hypot(px, py) <= lim) return p
                    const dx = q[0] - p[0], dy = q[1] - p[1], a = dx * dx + dy * dy, b = 2 * (px * dx + py * dy), c = px * px + py * py - lim * lim
                    const s = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a)
                    return [p[0] + s * dx, p[1] + s * dy]
                }
                // the inner finger beside the center, the outer one goes up beyond the circle
                const a = [disk.cx - disk.r * .4, disk.cy - disk.r * .2]
                let b = [disk.cx - disk.r * .25, disk.cy - disk.r * .25]
                await send('touchStart', [[0, ...a]])
                await send('touchStart', [[0, ...a], [1, ...b]])
                const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
                await frame()
                const steps = 30
                for (let i = 1; i <= steps; i++) {
                    b = [b[0] + disk.r * .01, b[1] - disk.r * .035]
                    await send('touchMove', [[0, ...a], [1, ...b]])
                    await frame()
                }
                expect(Math.hypot(b[0] - disk.cx, b[1] - disk.cy) / disk.r).toBeGreaterThan(disk.R + .2)   // well beyond the circle
                const p = await anchor(), ca = lineClamp(a, b), cb = lineClamp(b, a)
                expect(Math.hypot(p.x - (ca[0] + cb[0]) / 2, p.y - (ca[1] + cb[1]) / 2)).toBeLessThan(1)   // px
                await send('touchEnd', [])
                expectNoErrors(errors)
            })

            // The user's long-sought bug (found 2026-12-03): a pinch takes one finger beyond the
            // disk, the other finger lifts, and the first move of the finger that stays threw
            // the tree out of the disk (a translation with |P| = 5.5; a drag from inside
            // brought it back). The finger's place beyond the disk was taken as the grabbed
            // point of the tree.
            test('pinch, one finger beyond the disk, the other lifts: the tree stays', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                await page.evaluate(() => harness.ht.api.gotoλ(0.1))       // (room to zoom: not at the zoom bound)
                await waitForStable(page)
                const disk = await page.evaluate(() => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b) }
                })
                const cdp = await page.context().newCDPSession(page)
                const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
                const view = () => page.evaluate(() => {
                    const ht = harness.ht, s = ht.state.transformation.state, c = ht.unitdisk.cache
                    return { absP: Math.hypot(s.P.re, s.P.im), rootR: Math.hypot(ht.data.cache.re, ht.data.cache.im),
                             inDisk: c.unculledNodes.filter(n => Math.hypot(n.cache.re, n.cache.im) < 1).length, traces: ht.state.traces.map(t => t.id) }
                })
                // two fingers close together in the center; one to the upper left corner, 1.13
                // of the radius from the center, the other half the radius down
                const a0 = [disk.cx, disk.cy - 25], b0 = [disk.cx, disk.cy + 25]
                const a1 = [disk.cx - disk.r * .8, disk.cy - disk.r * .8], b1 = [disk.cx, disk.cy + disk.r * .5]
                let a = a0, b = b0
                await send('touchStart', [[0, ...a]])
                await send('touchStart', [[0, ...a], [1, ...b]])
                for (let i = 1; i <= 20; i++) {
                    a = a0.map((v, k) => v + (a1[k] - v) * i / 20); b = b0.map((v, k) => v + (b1[k] - v) * i / 20)
                    await send('touchMove', [[0, ...a], [1, ...b]])
                    await page.waitForTimeout(16)
                }
                const pinched = await view()
                expect(pinched.traces).toEqual([0, 1])
                expect(pinched.inDisk).toBeGreaterThan(5)
                // the lower finger lifts, the one beyond the disk stays and moves a little, as a finger does
                await send('touchEnd', [[1, ...b]])
                await page.waitForTimeout(50)
                expect((await view()).traces).toEqual([0])
                for (let i = 1; i <= 4; i++) { await send('touchMove', [[0, a[0] + i, a[1] + i]]); await page.waitForTimeout(16) }
                await page.waitForTimeout(100)
                const moved = await view()
                expect(moved.absP).toBeLessThan(1)
                expect(moved.rootR).toBeLessThan(1)
                expect(moved.inDisk).toBeGreaterThan(5)
                // and the finger beyond the disk lifts
                await send('touchEnd', [[0, a[0] + 4, a[1] + 4]])
                await waitForStable(page)
                const end = await view()
                expect(end.traces).toEqual([])
                expect(end.absP).toBeLessThan(1)
                expect(end.inDisk).toBeGreaterThan(5)
                expectNoErrors(errors)
            })

            // Gestures begun beyond the disk (since 2026-12-04, the user: something always
            // happens; before, a finger pressed there was ignored, also as a pinch's second)
            const beyond = async page => {
                await page.evaluate(() => harness.ht.api.gotoλ(0.1))       // (room to zoom)
                await waitForStable(page)
                const disk = await page.evaluate(() => {
                    const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b), R: harness.ht.args.navigation.bounds.pointerRadius }
                })
                const cdp = await page.context().newCDPSession(page)
                const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
                const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
                const view = () => page.evaluate(() => {
                    const ht = harness.ht, s = ht.state.transformation.state, n = ht.highlighted, m = ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                    return { λ: s.λ, P: { re: s.P.re, im: s.P.im }, absP: Math.hypot(s.P.re, s.P.im), traces: ht.state.traces.length,
                             anchor: n && { id: n.mergeId, x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f } }
                })
                return { disk, send, frame, view }
            }

            test('a finger pressed beyond the disk drags; moving in, it comes in at its clamp point without a jump', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                const { disk, send, frame, view } = await beyond(page)
                const v0 = await view()
                // from the upper right corner (1.13 radii out) along the diagonal toward the center
                const at = k => [disk.cx + disk.r * k * Math.SQRT1_2, disk.cy - disk.r * k * Math.SQRT1_2]
                await send('touchStart', [[0, ...at(1.13)]])
                await frame()
                expect((await view()).traces).toBe(1)
                // beyond the pointer circle the clamped point stays where it is: the view stays
                for (let k = 1.1; k > disk.R + .02; k -= .03) { await send('touchMove', [[0, ...at(k)]]); await frame() }
                const atRim = await view()
                expect(Math.hypot(atRim.P.re - v0.P.re, atRim.P.im - v0.P.im)).toBeLessThan(1e-6)   // (rounding of e2h and translationTo: 4e-8 measured)
                // inside it drags the grabbed point along. No jump: the steps of P (equal steps
                // of the finger) only shrink as the point comes in (near the rim a step moves
                // the tree most: .13, .10, .08 … measured), until the tree's bound holds it
                let last = atRim
                const steps = []
                for (let k = disk.R - .01; k > .4; k -= .03) {
                    await send('touchMove', [[0, ...at(k)]]); await frame()
                    const v = await view()
                    steps.push(Math.hypot(v.P.re - last.P.re, v.P.im - last.P.im)); last = v
                }
                expect(Math.hypot(last.P.re - v0.P.re, last.P.im - v0.P.im)).toBeGreaterThan(.1)
                for (let i = 2; i < steps.length; i++) expect(steps[i]).toBeLessThanOrEqual(steps[i - 1] * 1.1 + 1e-4)
                expect(last.absP).toBeLessThan(1)
                await send('touchEnd', [])
                expectNoErrors(errors)
            })

            test('a pinch whose second finger lands beyond the disk zooms, the anchor between the clamped pinch points', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                const { disk, send, frame, view } = await beyond(page)
                const v0 = await view()
                const lineClamp = (p, q) => {
                    const lim = disk.R * disk.r, px = p[0] - disk.cx, py = p[1] - disk.cy
                    if (Math.hypot(px, py) <= lim) return p
                    const dx = q[0] - p[0], dy = q[1] - p[1], a = dx * dx + dy * dy, b = 2 * (px * dx + py * dy), c = px * px + py * py - lim * lim
                    const s = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a)
                    return [p[0] + s * dx, p[1] + s * dy]
                }
                const a = [disk.cx - disk.r * .3, disk.cy + disk.r * .1]
                let b = [disk.cx + disk.r * .85, disk.cy - disk.r * .85]          // 1.2 radii out
                await send('touchStart', [[0, ...a]])
                await send('touchStart', [[0, ...a], [1, ...b]])
                await frame()
                expect((await view()).traces).toBe(2)
                for (let i = 1; i <= 20; i++) {
                    b = [b[0] + disk.r * .01, b[1] - disk.r * .01]                // further out: apart
                    await send('touchMove', [[0, ...a], [1, ...b]]); await frame()
                }
                const v = await view(), ca = lineClamp(a, b), cb = lineClamp(b, a)
                expect(v.λ).toBeGreaterThan(v0.λ * 1.05)                          // it zoomed in
                expect(v.absP).toBeLessThan(1)
                expect(Math.hypot(v.anchor.x - (ca[0] + cb[0]) / 2, v.anchor.y - (ca[1] + cb[1]) / 2)).toBeLessThan(1)   // px
                await send('touchEnd', [])
                expectNoErrors(errors)
            })

            // Both fingers beyond the disk on one side: their line misses the pointer circle,
            // both pinch points are the circle's point nearest to it. As the fingers come down
            // and their line comes to cross the circle, the pinch points go over into where
            // it enters, without a jump (until 2026-12-04 each finger fell back to its own
            // nearest point of the circle: 40 px and more at the crossing)
            test('a pinch begun beyond the disk on one side: the anchor glides when the fingers\' line comes to cross the circle', async ({ page }) => {
                const errors = collectErrors(page)
                await openTree(page, query)
                const { disk, send, frame, view } = await beyond(page)
                const d = disk.r * .6
                let y = disk.cy - disk.r * .97                                    // (the page ends about 1 radius above the center)
                const fingers = () => [[0, disk.cx - d, y], [1, disk.cx + d, y]]
                await send('touchStart', [fingers()[0]])
                await send('touchStart', fingers())
                // the start offset fades on moves (a finger that stays sends none: a pixel to
                // and fro); the anchor goes toward the circle's top as far as the tree's bound lets it
                for (let i = 0; i < 16; i++) {
                    const j = i % 2 ? 1 : -1
                    await send('touchMove', [[0, disk.cx - d + j, y], [1, disk.cx + d + j, y]]); await frame()
                }
                const v0 = await view()
                expect(v0.traces).toBe(2)
                let last = v0, biggest = 0
                while (y < disk.cy - disk.r * .6) {
                    y += disk.r * .01
                    await send('touchMove', fingers()); await frame()
                    const v = await view()
                    expect(v.anchor.id).toBe(v0.anchor.id)
                    biggest = Math.max(biggest, Math.hypot(v.anchor.x - last.anchor.x, v.anchor.y - last.anchor.y)); last = v
                }
                expect(biggest).toBeLessThan(disk.r * .03)                        // px: about the fingers' step, no jump
                expect(last.absP).toBeLessThan(1)
                await send('touchEnd', [])
                expectNoErrors(errors)
            })
        })

        // the mouse beyond the disk: a drag moves the tree, a press without moving is no click
        test('mouse beyond the disk: a drag moves the tree, a press there is no click', async ({ page }) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            const disk = await page.evaluate(() => {
                const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
                return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b) }
            })
            await page.evaluate(() => harness.clearEvents())
            const corner = { x: disk.cx - disk.r * .8, y: disk.cy + disk.r * .8 }  // 1.13 radii out
            await page.mouse.click(corner.x, corner.y)
            await page.waitForTimeout(200)
            expect(await page.evaluate(() => harness.events.filter(e => e.type === 'click' || e.type === 'hold'))).toEqual([])
            const s0 = await state(page)
            await page.mouse.move(corner.x, corner.y)
            await page.mouse.down()
            await page.mouse.move(disk.cx - disk.r * .2, disk.cy + disk.r * .2, { steps: 20 })
            await page.mouse.up()
            await waitForStable(page)
            const s1 = await state(page)
            expect(Math.hypot(s1.P.re - s0.P.re, s1.P.im - s0.P.im)).toBeGreaterThan(.1)
            expect(Math.hypot(s1.P.re, s1.P.im)).toBeLessThan(1)
            expectNoErrors(errors)
        })
    })
}

test('hover: highlights the path from the root to the highlighted node', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=10&childs=2')
    const target = await page.evaluate(() => {
        const c = [...document.querySelectorAll('#nodes circle')]
            .filter(c => c.__data__ && c.__data__.depth >= 3)
            .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]
        const r = c.getBoundingClientRect()
        return { id: c.__data__.mergeId, depth: c.__data__.depth, x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    await page.mouse.move(target.x, target.y)
    await page.waitForTimeout(300)
    const r = await page.evaluate(id => {
        const n = harness.ht.data.descendants().find(n => n.mergeId === id)
        const onPath = harness.ht.data.descendants().filter(n => n.pathes && n.pathes.isPartOfAnyHighlightPath)
        return {
            pathArcs: document.querySelectorAll('#path-arcs path').length,
            onPath: onPath.map(n => n.mergeId).sort((a, b) => a - b),
            ancestors: n.ancestors().map(n => n.mergeId).sort((a, b) => a - b),
        }
    }, target.id)
    expect(r.onPath).toEqual(r.ancestors)       // exactly the path to the root
    expect(r.pathArcs).toBe(target.depth)       // one arc per edge on that path
    await expectScene(page, testInfo, 'hover-path')
    expectNoErrors(errors)
})

// The mouse's back and forward buttons (3, 4) belong to the browser: the tree neither
// cancels them (that kept the browser from going back) nor drags with them
test('a press outside the disk and its release (the first pointer of the page) change nothing and throw nothing', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=6&childs=2')
    const box = await diskBox(page)
    const P0 = await page.evaluate(() => ({ ...harness.ht.state.transformation.state.P }))
    // the corner of the disk's square: outside the disk, on the capture circle
    await page.mouse.move(box.x + 4, box.y + 4)
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(100)
    const P1 = await page.evaluate(() => harness.ht.state.transformation.state.P)
    expect(Math.hypot(P1.re - P0.re, P1.im - P0.im)).toBeLessThan(1e-12)
    expectNoErrors(errors)
})

test('the back and forward mouse buttons are left to the browser', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=6&childs=2')
    const r = await page.evaluate(async () => {
        const target = document.querySelector('circle.mouse-circle')         // the interaction layer's capture circle
        const box = document.querySelector('.unitDisc').getBoundingClientRect()
        const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true, cancelable: true }
        const P0 = { ...harness.ht.state.transformation.state.P }
        const out = {}
        for (const button of [3, 4]) {
            const down = new MouseEvent('mousedown', { ...at, button, buttons: button === 3 ? 8 : 16 })
            target.dispatchEvent(down)
            const move = new MouseEvent('mousemove', { ...at, clientX: at.clientX + 80, button, buttons: button === 3 ? 8 : 16 })
            target.dispatchEvent(move)
            const up = new MouseEvent('mouseup', { ...at, clientX: at.clientX + 80, button, buttons: 0 })
            target.dispatchEvent(up)
            out[button] = { down: down.defaultPrevented, up: up.defaultPrevented }
        }
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const P1 = harness.ht.state.transformation.state.P
        // the left button still drags (and is cancelled)
        const left = new MouseEvent('mousedown', { ...at, button: 0, buttons: 1 })
        target.dispatchEvent(left)
        target.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 0, buttons: 0 }))
        return { out, moved: Math.hypot(P1.re - P0.re, P1.im - P0.im), leftPrevented: left.defaultPrevented }
    })
    expect(r.out).toEqual({ 3: { down: false, up: false }, 4: { down: false, up: false } })
    expect(r.moved).toBeLessThan(1e-12)
    expect(r.leftPrevented).toBe(true)
    expectNoErrors(errors)
})

test('layers with hideOnDrag are hidden while dragging and come back afterwards', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=5&childs=4&labels=1&icons=1')
    const counts = () => page.evaluate(() => {
        const r = {}
        for (const name of harness.layerNames()) {
            const l = harness.layer(name), g = document.getElementById(name)
            r[name] = { hideOnDrag: !!l.args.hideOnDrag, hidden: !!l.args.hidden, n: g ? g.querySelectorAll('*').length : 0 }
        }
        return r
    })
    const before = await counts()
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 6 })
    await page.waitForTimeout(150)
    const during = await counts()
    await page.mouse.up()
    await waitForStable(page)
    const after = await counts()

    for (const [name, c] of Object.entries(during)) {
        if (name.startsWith('interaction')) continue
        // layers hidden on drag have no elements while dragging (d3 update pattern layers)
        if (c.hideOnDrag && before[name].n > 0 && !['background', 'λ', '(0,0)', 'center-node', 'stem-arc'].includes(name))
            expect(c.n, `${name} while dragging`).toBe(0)
    }
    for (const [name, c] of Object.entries(before)) {
        if (c.n > 0 && !c.hidden) expect(after[name].n, `${name} after dragging`).toBeGreaterThan(0)
    }
    expectNoErrors(errors)
})

// The voronoi diagram while dragging is for the cells layer only: a hidden one needs none
// (until 2026-12-23 only hideOnDrag was asked). At rest it is there for hover and click.
for (const [cells, moving] of [
    [{ hidden: false, hideOnDrag: false }, true],
    [{ hidden: true,  hideOnDrag: false }, false],
    [{ hidden: false, hideOnDrag: true  }, false],
])
    test(`cells ${JSON.stringify(cells)}: ${moving ? 'a' : 'no'} voronoi diagram while dragging, one at rest`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=5&childs=4&${S.layers({ cells })}`)
        const state = () => page.evaluate(() => {
            const ud = harness.ht.unitdisk, c = ud.cache, n = c.clickable[c.clickable.length >> 1]
            const hit = c.voronoiDiagram.find(n.cache.re, n.cache.im)
            return { dragging: !!ud.isDraging, computed: !!c.cellsOf, found: !!hit && hit.data === n }
        })
        expect(await state()).toEqual({ dragging: false, computed: true, found: true })
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 6 })
        await page.waitForTimeout(150)
        expect(await state()).toMatchObject({ dragging: true, computed: moving })
        await page.mouse.up()
        await waitForStable(page)
        expect(await state()).toEqual({ dragging: false, computed: true, found: true })
        expectNoErrors(errors)
    })

// Regression: while dragging, only hideOnDrag was checked, so a hidden layer
// with hideOnDrag false (the playground's emoji layer) appeared during a drag.
test('hidden layers stay hidden while dragging', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=5&childs=4&labels=1&icons=1&${S.layers({ emojis: { hidden: true, hideOnDrag: false }, 'link-arcs': { hidden: true } })}`)
    const n = name => page.evaluate(name => document.getElementById(name).querySelectorAll('*').length, name)
    expect(await n('emojis')).toBe(0)
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 6 })
    await page.waitForTimeout(150)
    expect(await n('emojis'), 'emojis while dragging').toBe(0)
    expect(await n('link-arcs'), 'link-arcs while dragging').toBe(0)
    expect(await n('nodes'), 'visible layers still render').toBeGreaterThan(0)
    await page.mouse.up()
    await waitForStable(page)
    expect(await n('emojis')).toBe(0)
    expectNoErrors(errors)
})
