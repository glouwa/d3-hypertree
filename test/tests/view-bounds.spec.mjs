import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// navigation.bounds.keepTreeInView (interaction/view-bounds.ts): the center of the view stays
// in the hyperbolic convex hull of the visible nodes. A narrow tree (a 90° wedge) zoomed
// out, so that dragging the root against the tree's growth pulls the tips short of the
// center.

const wedge = S.layout({ rootWedge: { orientation: 3 * Math.PI / 2, angle: Math.PI / 2 } })
const λ = .06
async function open(page, navigation) {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${wedge}` + (navigation ? `&${S.navigation(navigation)}` : ''))
    await page.evaluate(λ => harness.ht.api.gotoλ(λ), λ)
    await page.waitForTimeout(100)
}

// How far the center of the view lies outside the hull of the visible nodes (0: inside),
// computed independently of the library: the nodes in the Klein model (k = 2z / (1 + |z|²),
// geodesics are straight there), their convex hull by the monotone chain, the distance of
// the origin to it (Klein units, about twice the distance in the Poincaré disk near the center).
const outside = page => page.evaluate(() => {
    const ht = harness.ht, root = ht.data
    const vis = new Set(ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut)); vis.add(root)
    const klein = n => { const z = n.cacheDisk || n.cache, f = 2 / (1 + z.re * z.re + z.im * z.im); return [z.re * f, z.im * f] }
    const pts = [...vis].map(klein)
    // a node whose children the filter hides stands for the tree behind it: a point on the
    // line from its parent through it, as far beyond it as its subtree is high (n.height
    // links as long as the one to its parent, hyperbolic: by the artanh of the distances
    // along the chord between its ends on the rim)
    for (const n of vis) {
        if (!n.hasOutChildren || !n.parent || n === root) continue
        const b = klein(n), a = klein(n.parent), dx = b[0] - a[0], dy = b[1] - a[1], dd = dx * dx + dy * dy
        if (dd < 1e-18) continue
        const bd = b[0] * dx + b[1] * dy, s = Math.sqrt(Math.max(0, bd * bd - dd * (b[0] * b[0] + b[1] * b[1] - 1)))
        const tv = (-bd + s) / dd, tu = (-bd - s) / dd
        const pos = t => .5 * Math.log((t - tu) / (tv - t))          // the hyperbolic position on the chord
        const target = pos(0) + (n.height || 1) * (pos(0) - pos(-1)), e = Math.exp(2 * target)
        const t = isFinite(e) ? (e * tv + tu) / (1 + e) : tv
        pts.push([b[0] + t * dx, b[1] + t * dy])
    }
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    const half = list => { const h = []; for (const p of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p) } h.pop(); return h }
    const hull = [...half(pts), ...half([...pts].reverse())]
    if (hull.length < 2) return Math.hypot(pts[0][0], pts[0][1])
    let inside = hull.length >= 3, d = Infinity
    for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length]
        if (cross(a, b, [0, 0]) < 0) inside = false
        const ex = b[0] - a[0], ey = b[1] - a[1], t = Math.min(1, Math.max(0, -(a[0] * ex + a[1] * ey) / (ex * ex + ey * ey)))
        d = Math.min(d, Math.hypot(a[0] + ex * t, a[1] + ey * t))
    }
    return inside ? 0 : d
})
// The center may lie outside the hull by the library's slack: the hull's nearest point
// within .4 of the disk radius (Poincaré), in the Klein model 2 · .4 / (1 + .4²) = .69;
// and a view within 1e-3 of that is left as it is.
const SLACK = .4
const TOL = 2 * SLACK / (1 + SLACK * SLACK) + 4e-3

// the old root rule's margin (radians), for the view without the bound: the angle between
// the direction root -> center and the stem's direction (the layout's wedge orientation +
// π, transformed), minus half the stem gap
const rootMargin = page => page.evaluate(() => {
    const ht = harness.ht, root = ht.data.cache, w = ht.args.layout.rootWedge
    const r = Math.hypot(root.re, root.im)
    if (r < 1e-4) return 1
    const o = w.orientation + Math.PI
    const p = ht.state.transformation.transformPoint({ re: .02 * Math.cos(o), im: .02 * Math.sin(o) })
    const dx = p.re - root.re, dy = p.im - root.im, d = Math.hypot(dx, dy)
    const cos = (-root.re * dx - root.im * dy) / r / d
    return Math.acos(Math.max(-1, Math.min(1, cos))) - (2 * Math.PI - w.angle) / 2
})
const rootPos = page => page.evaluate(() => ({ re: harness.ht.data.cache.re, im: harness.ht.data.cache.im }))
// the direction the tree grows in (disk units, unit length): from the root to the leaves
const treeDir = page => page.evaluate(() => {
    const ht = harness.ht, leaves = ht.data.leaves()
    const m = { re: 0, im: 0 }
    for (const l of leaves) { m.re += l.cache.re - ht.data.cache.re; m.im += l.cache.im - ht.data.cache.im }
    const d = Math.hypot(m.re, m.im)
    return { re: m.re / d, im: m.im / d }
})
// a disk point on the screen (the unit disk group's screen matrix)
const toScreen = (page, p) => page.evaluate(p => {
    const m = document.querySelector('.unitDisc').getScreenCTM()
    return { x: m.a * p.re + m.c * p.im + m.e, y: m.b * p.re + m.d * p.im + m.f }
}, p)
// drags the root (the point under the pointer) to the disk point `to`, keeps pressing
async function dragRoot(page, to) {
    const from = await toScreen(page, await rootPos(page))
    const end = await toScreen(page, to)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 10 })
    await page.waitForTimeout(100)
}

test('dragging the tree away stops with its outline near the center; off, the tree is left behind', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    expect(await outside(page)).toBe(0)
    const dir = await treeDir(page)
    const back = { re: -dir.re * .9, im: -dir.im * .9 }      // the root against the growth: the tips come far short of the center
    await dragRoot(page, back)
    // still pressed: the view is corrected in every frame
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
    const r = await rootPos(page)
    expect(Math.hypot(r.re - back.re, r.im - back.im)).toBeGreaterThan(.1)   // held back
    await page.mouse.up()
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
    expectNoErrors(errors)

    await open(page, { bounds: { keepTreeInView: false } })
    await dragRoot(page, back)
    await page.mouse.up()
    expect(await outside(page)).toBeGreaterThan(.9)
    const r2 = await rootPos(page)
    expect(Math.hypot(r2.re - back.re, r2.im - back.im)).toBeLessThan(.05)
})

test('a diagonal drag at the boundary slides along it: the movement across the axis stays', async ({ page }) => {
    await open(page)
    const dir = await treeDir(page)
    // first to the boundary (the tips as far from the center as the slack allows), straight against the growth
    await dragRoot(page, { re: -dir.re * .9, im: -dir.im * .9 })
    await page.mouse.up()
    await page.waitForTimeout(100)
    const r0 = await rootPos(page)
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
    // then diagonally: further against the growth (corrected) and across (kept)
    const side = { re: -dir.im, im: dir.re }
    const to = { re: r0.re - dir.re * .3 + side.re * .3, im: r0.im - dir.im * .3 + side.im * .3 }
    await dragRoot(page, to)
    await page.mouse.up()
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
    const r = await rootPos(page)
    const across = (r.re - r0.re) * side.re + (r.im - r0.im) * side.im
    const back = -((r.re - r0.re) * dir.re + (r.im - r0.im) * dir.im)
    expect(across).toBeGreaterThan(.12)                     // a good part of the .3 across, not sticking
    expect(back).toBeLessThan(.25)                          // the push against the growth held back
})

test('the wheel zooms out as far as λbounds allow, the tree stays in the view', async ({ page }) => {
    await open(page)
    const dir = await treeDir(page)
    // the mouse behind the root: zooming out there pulls the tree away from the center
    const m = await toScreen(page, { re: -dir.re * .8, im: -dir.im * .8 })
    await page.mouse.move(m.x, m.y)
    const λ0 = await page.evaluate(() => harness.ht.state.transformation.state.λ)
    const want = await page.evaluate(λ => harness.ht.clampλ(λ / Math.pow(harness.ht.args.interaction.wheelFactor, 4)), λ0)
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(60) }
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => harness.ht.state.transformation.state.λ)).toBeCloseTo(want, 6)
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
})

test('the root of a tree in a wedge passes the center only by the slack; sideways it goes within it', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    const dir = await treeDir(page)
    // in the growth direction: the center would lie on the stem behind the root, outside
    // the hull (the root is its corner): held where the root is SLACK from the center
    await dragRoot(page, { re: dir.re * .8, im: dir.im * .8 })
    await page.mouse.up()
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
    const r = await rootPos(page), along = r.re * dir.re + r.im * dir.im
    expect(along).toBeGreaterThan(SLACK - .05)
    expect(along).toBeLessThan(SLACK + .02)
    // sideways by .3: the center leaves the 90° wedge at the root, but stays within the
    // slack of the hull: the root goes where the pointer takes it
    await open(page)
    const side = { re: -dir.im, im: dir.re }
    await dragRoot(page, { re: side.re * .3, im: side.im * .3 })
    await page.mouse.up()
    expect(await outside(page)).toBeLessThanOrEqual(TOL)
    const r2 = await rootPos(page)
    expect(r2.re * side.re + r2.im * side.im).toBeGreaterThan(.25)
    expectNoErrors(errors)

    await open(page, { bounds: { keepTreeInView: false } })
    await dragRoot(page, { re: dir.re * .8, im: dir.im * .8 })
    await page.mouse.up()
    expect(await rootMargin(page)).toBeLessThan(-.5)
    expect(await outside(page)).toBeGreaterThan(TOL + .1)
})

// The correction of every drag frame: how far keepTreeInView moved the view the pointer set
// (a hook around the unit disk's frame). Slow drags in pseudo-random directions, each from
// where the last one ended (home: from the root in the center), `reach` of the disk radius long.
async function recordedDrags(page, drags, steps, reach, home = false, angles = null) {
    await page.evaluate(() => {
        const ud = harness.ht.unitdisk, st = harness.ht.state.transformation.state
        window.rec = []
        const orig = ud.frame.bind(ud)
        ud.frame = (reason, keep) => {
            const before = { re: st.P.re, im: st.P.im }
            orig(reason, keep)
            if (ud.isDraging) window.rec.push({ corr: Math.hypot(st.P.re - before.re, st.P.im - before.im), raw: before, P: { re: st.P.re, im: st.P.im }, drag: window.dragNo })
        }
    })
    const disk = await page.evaluate(() => {
        const m = harness.ht.unitdisk.layerStack.mainSvgGroup.node().getScreenCTM()
        return { cx: m.e, cy: m.f, r: Math.hypot(m.a, m.b) }
    })
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let k = 0; k < drags; k++) {
        const a = angles ? angles[k] : rnd() * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a)
        // (home: the pointer starts in the center, the root goes `reach` away from it)
        const x0 = disk.cx - (home ? 0 : dx * disk.r * reach / 2), y0 = disk.cy - (home ? 0 : dy * disk.r * reach / 2)
        if (home) { await page.evaluate(() => harness.ht.api.gotoHome()); await page.waitForTimeout(1000) }
        await page.evaluate(k => { window.dragNo = k }, k)
        await page.mouse.move(x0, y0)
        await page.mouse.down()
        for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + dx * disk.r * reach * i / steps, y0 + dy * disk.r * reach * i / steps); await frame() }
        await page.mouse.up()
    }
    return page.evaluate(() => window.rec)
}

test('the correction is steady: the view never moves farther in a frame than the pointer asked for', async ({ page }) => {
    test.setTimeout(120000)
    const errors = collectErrors(page)
    // (the filter on: the app's case; a full wedge, leaves all around)
    await openTree(page, 'gen=nTree&depth=7&childs=3')
    await page.evaluate(() => harness.ht.api.gotoλ(.12))
    await page.waitForTimeout(1000)
    const rec = await recordedDrags(page, 16, 80, .8)
    let corrected = 0, largest = 0
    for (let i = 1; i < rec.length; i++) {
        const a = rec[i - 1], b = rec[i]
        if (b.corr > 1e-6) corrected++
        if (a.drag !== b.drag) continue
        // the view after the last frame -> the view the pointer set -> the view after this frame
        const asked = Math.hypot(b.raw.re - a.P.re, b.raw.im - a.P.im), went = Math.hypot(b.P.re - a.P.re, b.P.im - a.P.im)
        largest = Math.max(largest, went - asked)
    }
    console.log(`view-bounds: ${rec.length} drag frames, ${corrected} corrected, the view beyond the pointer's step by at most ${largest.toFixed(4)}`)
    expect(corrected).toBeGreaterThan(20)             // the drags do reach the outline
    expect(largest).toBeLessThan(.004)
    expectNoErrors(errors)
})

test('inside the tree nothing bounds the view, also where the filter hides the tree\'s outline', async ({ page }) => {
    test.setTimeout(120000)
    // the filter on: at this zoom it shows a ninth of the nodes and no leaf, the visible
    // part ends well inside the tree (at .5 of the disk radius around the root, the leaves
    // at .67). Drags from the root in the center that take it .55 away, against the tree's
    // growth and up to 50° beside it: the center goes into the crown, beyond the visible
    // part as it was at the start, but not beyond the leaves; nothing may hold the view.
    // (Not toward the stem gap, whose far end is outline too. rootWedge.angle 2π would have
    // no gap, but the layout puts all children of the root on one point with it.)
    await openTree(page, 'gen=nTree&depth=7&childs=3')
    await page.evaluate(() => harness.ht.api.gotoλ(.12))
    await page.waitForTimeout(1000)
    // (the growth's direction from the visible nodes: the leaves have no position here)
    const dir = await page.evaluate(() => {
        const m = { re: 0, im: 0 }
        for (const n of harness.ht.unitdisk.cache.unculledNodes) if (!n.isOut) { m.re += n.cache.re; m.im += n.cache.im }
        const d = Math.hypot(m.re, m.im)
        return { re: m.re / d, im: m.im / d }
    })
    const c0 = await toScreen(page, { re: 0, im: 0 }), c1 = await toScreen(page, { re: -dir.re, im: -dir.im })
    const base = Math.atan2(c1.y - c0.y, c1.x - c0.x)
    const angles = [-.9, -.5, -.2, .2, .5, .9].map(a => base + a)
    const start = await page.evaluate(() => {
        const ht = harness.ht, vis = ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut)
        return { nodes: ht.data.descendants().length, visible: vis.length, leaves: vis.filter(n => !(n.children && n.children.length)).length }
    })
    expect(start.visible).toBeLessThan(start.nodes / 4)
    expect(start.leaves).toBe(0)
    const rec = await recordedDrags(page, 6, 40, .55, true, angles)
    const corrected = rec.filter(r => r.corr > 1e-6).length
    console.log(`view-bounds: ${rec.length} drag frames inside the tree (${start.visible} of ${start.nodes} nodes visible at the start), ${corrected} corrected`)
    expect(rec.length).toBeGreaterThan(200)
    expect(corrected).toBe(0)
})

test('animations are not limited: api.goto may leave the tree behind', async ({ page }) => {
    await open(page)
    const dir = await treeDir(page)
    await page.evaluate(p => harness.ht.api.goto(p, null), { re: -dir.re * .9, im: -dir.im * .9 })
    await page.waitForTimeout(200)
    expect(await outside(page)).toBeGreaterThan(.9)
})
