import { test, expect } from '@playwright/test'
import { openTree, waitForStable, S } from './helpers.mjs'

// The root's stem (layers/stem-path.ts): the geodesic from the root into the gap of
// the root wedge, in every projection and under any transformation. Checked
// independently of the drawing: every point of the drawn stem, mapped back into the
// disk, lies on the circle orthogonal to the rim through the transformed root and the
// transformed gap point (the geodesic); until 2026-11-28 the stem ended at a point
// below the root and was drawn mirrored (docs/dev/projection/VIEW-ORIENTATION.md).
// Since 2026-12-19 the stem is drawn in pieces along its geodesic, each the projection's arc:
// exact where that arc is (the disk's circle, the half-plane's semicircle, Klein's line), in the
// mapped projections quadratic curves through the image of the geodesic's middle, checked
// against the true curve in the view with the bound the user chose (2026-12-19, pieces of .2
// view units, the rectangle within .0065 of the true curve: "ja, 0,2 und die Testgrenzen wie
// vorgeschlagen"; before 3e-3 for every projection, with the stem as a polyline of samples).
// (The points along the drawn path come from the browser's path length in single precision:
// within 1e-5 of the geodesic in the disk; the polyline's vertices before were the exact
// numbers, within 1e-6.)
const VIEW_ERR = { poincare: 3e-3, cayley: 3e-3, klein: 3e-3, 'schwarz-christoffel': .01, band: .01, glatzhofer: .03 }
const EXACT = ['poincare', 'cayley', 'klein']

// The tests set the view by hand, as where the root is shown and how the picture is turned
// there (state.P, state.θ), and take the layout's center for the root: so with the root as
// the layout's origin (navigation.origin; by default it follows the middle of the view).
const ROOT_ORIGIN = S.navigation({ origin: 'root' })

const KINDS = ['poincare', 'cayley', 'schwarz-christoffel', 'glatzhofer', 'band', 'klein']
const STATES = [[{ re: .3, im: .3 }, 0], [{ re: -.5, im: .2 }, 0], [{ re: .2, im: .5 }, 30], [{ re: 0, im: .6 }, 90]]

for (const kind of KINDS) {
    test(`${kind}: the stem is the geodesic from the root into the gap, dragged and rotated`, async ({ page }) => {
        await openTree(page, `gen=nTree&depth=4&childs=3&size=1200x600&${S.view({ projection: kind })}&${ROOT_ORIGIN}`)
        const r = await page.evaluate(async states => {
            const ht = harness.ht, p = ht.projection, t = ht.unitdisk.args.transformation
            const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path')
            svg.appendChild(path); document.body.appendChild(svg)
            // the circle orthogonal to the unit circle through a and b (c·a = (|a|²+1)/2, c·b = (|b|²+1)/2); null: a diameter
            const orthoCircle = (a, b) => {
                const det = a.re * b.im - a.im * b.re
                if (Math.abs(det) < 1e-9) return null
                const ka = (a.re * a.re + a.im * a.im + 1) / 2, kb = (b.re * b.re + b.im * b.im + 1) / 2
                const c = { re: (ka * b.im - kb * a.im) / det, im: (kb * a.re - ka * b.re) / det }
                return { c, R: Math.hypot(a.re - c.re, a.im - c.im) }
            }
            const o = ht.args.layout.rootWedge.orientation + Math.PI
            const out = []
            for (const [P, deg] of states) {
                const θ = deg * Math.PI / 180
                t.state.P = P; t.state.θ = { re: Math.cos(θ), im: Math.sin(θ) }
                ht.update.transformation()
                await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
                const d = document.querySelector('[id="stem-link"] path').getAttribute('d')
                path.setAttribute('d', d)
                const L = path.getTotalLength()
                const root = t.transformPoint({ re: 0, im: 0 }), gap = t.transformPoint({ re: .999999 * Math.cos(o), im: .999999 * Math.sin(o) })
                const circle = orthoCircle(root, gap)
                const onGeodesic = z => circle ? Math.abs(Math.hypot(z.re - circle.c.re, z.im - circle.c.im) - circle.R)
                    : Math.abs(z.re * gap.im - z.im * gap.re) / Math.hypot(gap.re, gap.im)   // a diameter: on the line through 0 and the gap
                // (a) points along the drawn path, back in the disk, lie on the geodesic (where the inverse is exact)
                let vertexErr = 0, n = 0
                for (let k = 0; k <= 1; k += 1 / 48) {
                    const pt = path.getPointAtLength(L * k), q = { re: pt.x, im: pt.y }, z = p.toDisk(q)
                    // not at the rim: there the curve projections saturate (many disk points, one view point)
                    if (!isFinite(z.re) || !isFinite(z.im) || Math.hypot(z.re, z.im) > .99) continue
                    const back = p.toView(z)
                    if (Math.hypot(back.re - q.re, back.im - q.im) > 1e-6) continue
                    vertexErr = Math.max(vertexErr, onGeodesic(z)); n++
                }
                // (b) between the vertices: close to the true curve in the view (a dense sampling of
                // the transformed ray), in view units (the drawn box is 2 units high)
                const dense = []
                for (let k = 0; k < 6000; k++) {
                    const rr = Math.tanh(k * .0025), v = p.toView(t.transformPoint({ re: rr * Math.cos(o), im: rr * Math.sin(o) }))
                    if (!isFinite(v.re) || !isFinite(v.im) || Math.abs(v.re) > 60 || Math.abs(v.im) > 60) break
                    dense.push(v)
                }
                const toSegment = (q, a, b) => {
                    const dx = b.re - a.re, dy = b.im - a.im, l2 = dx * dx + dy * dy
                    const u = l2 ? Math.max(0, Math.min(1, ((q.x - a.re) * dx + (q.y - a.im) * dy) / l2)) : 0
                    return Math.hypot(q.x - a.re - u * dx, q.y - a.im - u * dy)
                }
                let viewErr = 0
                for (let k = .02; k < 1; k += .02) {
                    const q = path.getPointAtLength(L * k)
                    if (Math.abs(q.x) > 3 || Math.abs(q.y) > 3) continue      // beyond the drawn box (the half-plane's way to infinity)
                    let best = Infinity
                    for (let j = 1; j < dense.length; j++) best = Math.min(best, toSegment(q, dense[j - 1], dense[j]))
                    viewErr = Math.max(viewErr, best)
                }
                // the end of the stem: at the rim (the disk radius of the last point; Klein
                // compresses the rim: its polyline stops 1e-4 view units before it, r ≈ .975)
                const e = path.getPointAtLength(L), ze = p.toDisk({ re: e.x, im: e.y })
                out.push({ P, deg, n, vertexErr, viewErr, endR: Math.hypot(ze.re, ze.im), length: L })
            }
            svg.remove()
            return out
        }, STATES)
        for (const s of r) {
            expect(s.n, JSON.stringify(s)).toBeGreaterThan(5)
            if (EXACT.includes(kind)) expect(s.vertexErr, JSON.stringify(s)).toBeLessThan(1e-5)
            expect(s.viewErr, JSON.stringify(s)).toBeLessThan(VIEW_ERR[kind])
            expect(s.endR, JSON.stringify(s)).toBeGreaterThan(.97)                           // the stem reaches the rim
        }
        await waitForStable(page)
    })
}

// draw.stem.range: the stem's end across the growth direction (x here) at most
// stemRange × the rim's half width from the middle; beyond, it stays at that point of
// the rim, the stem still a geodesic (to that point); within, unchanged
for (const kind of ['schwarz-christoffel', 'poincare']) {
    test(`${kind}: stemRange bounds the stem's end across the growth direction, and it stays there`, async ({ page }) => {
        await openTree(page, `gen=nTree&depth=4&childs=3&size=1200x600&${S.view({ projection: kind })}&${ROOT_ORIGIN}`)
        const r = await page.evaluate(async () => {
            const ht = harness.ht, p = ht.projection, t = ht.unitdisk.args.transformation
            const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path')
            svg.appendChild(path); document.body.appendChild(svg)
            // the rim's extent in x
            let lo = Infinity, hi = -Infinity
            for (let i = 0; i < 360; i++) {
                const v = p.toView({ re: .9999999 * Math.cos(i * Math.PI / 180), im: .9999999 * Math.sin(i * Math.PI / 180) })
                if (isFinite(v.re) && Math.abs(v.re) < 50) { lo = Math.min(lo, v.re); hi = Math.max(hi, v.re) }
            }
            const center = (lo + hi) / 2, half = (hi - lo) / 2
            const draw = async (P, range) => {
                ht.configure({ draw: { stem: { range: range } } })
                t.state.P = P; t.state.θ = { re: 1, im: 0 }
                ht.update.transformation()
                await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
                const d = document.querySelector('[id="stem-link"] path').getAttribute('d')
                path.setAttribute('d', d)
                const e = path.getPointAtLength(path.getTotalLength())
                // the stem's vertices on the geodesic from the root to its end (circle orthogonal to the rim)
                const root = t.transformPoint({ re: 0, im: 0 }), end = p.toDisk({ re: e.x, im: e.y })
                const det = root.re * end.im - root.im * end.re
                const ka = (root.re ** 2 + root.im ** 2 + 1) / 2, kb = (end.re ** 2 + end.im ** 2 + 1) / 2
                const c = { re: (ka * end.im - kb * root.im) / det, im: (kb * root.re - ka * end.re) / det }, R = Math.hypot(root.re - c.re, root.im - c.im)
                // (points along the drawn path)
                const L = path.getTotalLength()
                let err = 0
                for (let k = 0; k <= 1; k += 1 / 48) {
                    const pt = path.getPointAtLength(L * k), z = p.toDisk({ re: pt.x, im: pt.y })
                    if (!isFinite(z.re) || Math.hypot(z.re, z.im) > .99) continue
                    err = Math.max(err, Math.abs(Math.abs(det) < 1e-9 ? 0 : Math.hypot(z.re - c.re, z.im - c.im) - R))
                }
                return { d, offset: (e.x - center) / half, endR: Math.hypot(end.re, end.im), err }
            }
            // far to the side: the free stem's end goes beyond .8 of the half width
            const far = { re: -.85, im: .2 }, farther = { re: -.95, im: .15 }, near = { re: -.15, im: .05 }
            const out = {
                free:       await draw(far, null),
                bounded:    await draw(far, .8),
                farther:    await draw(farther, .8),
                middle:     await draw(far, 0),
                nearFree:   await draw(near, null),
                nearBound:  await draw(near, .8),
            }
            svg.remove()
            return out
        })
        expect(Math.abs(r.free.offset), JSON.stringify(r.free)).toBeGreaterThan(.8)
        for (const s of [r.bounded, r.farther]) {
            expect(Math.abs(s.offset), JSON.stringify(s)).toBeCloseTo(.8, 2)
            expect(s.endR).toBeGreaterThan(.97)
            if (EXACT.includes(kind)) expect(s.err).toBeLessThan(1e-5)
        }
        // it stays at the bound while one navigates further
        expect(r.farther.offset).toBeCloseTo(r.bounded.offset, 2)
        expect(Math.abs(r.middle.offset)).toBeLessThan(.01)
        // within the bound nothing changes
        expect(r.nearBound.d).toBe(r.nearFree.d)
        await waitForStable(page)
    })
}

// the stem's course is shared by the stem and the root's label within a frame (stem-path.ts
// courses, 2026-12-19): a new window size at the same view gives a new end, bounded in the new
// rectangle
test(`schwarz-christoffel: the stem's end follows a new window size at the same view`, async ({ page }) => {
    await openTree(page, `gen=nTree&depth=4&childs=3&size=1200x600&${S.view({ projection: 'schwarz-christoffel' })}&${S.draw({ stem: { range: .8 } })}&${ROOT_ORIGIN}`)
    const end = () => page.evaluate(async () => {
        const ht = harness.ht, p = ht.projection, t = ht.unitdisk.args.transformation
        t.state.P = { re: -.85, im: .2 }; t.state.θ = { re: 1, im: 0 }
        ht.update.transformation()
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        let lo = Infinity, hi = -Infinity
        for (let i = 0; i < 360; i++) {
            const v = p.toView({ re: .9999999 * Math.cos(i * Math.PI / 180), im: .9999999 * Math.sin(i * Math.PI / 180) })
            if (isFinite(v.re) && Math.abs(v.re) < 50) { lo = Math.min(lo, v.re); hi = Math.max(hi, v.re) }
        }
        const path = document.querySelector('[id="stem-link"] path'), e = path.getPointAtLength(path.getTotalLength())
        // (the rectangle is 2 view units wide, its height follows the window: the bottom edge at height / 2)
        return { y: e.y, bottom: p.height / 2, offset: (e.x - (lo + hi) / 2) / ((hi - lo) / 2) }
    })
    const wide = await end()
    const viewBox = () => page.evaluate(() => document.querySelector('.unitDisc').ownerSVGElement.getAttribute('viewBox'))
    const before = await viewBox()
    await page.setViewportSize({ width: 800, height: 700 })
    await expect.poll(viewBox).not.toBe(before)
    await waitForStable(page)
    const narrow = await end()
    expect(Math.abs(wide.offset)).toBeCloseTo(.8, 2)
    expect(Math.abs(narrow.offset)).toBeCloseTo(.8, 2)
    expect(Math.abs(narrow.bottom - wide.bottom)).toBeGreaterThan(.1)
    expect(Math.abs(wide.y - wide.bottom)).toBeLessThan(1e-3)
    expect(Math.abs(narrow.y - narrow.bottom)).toBeLessThan(1e-3)
})

test(`poincare: the stem layer's curvature −1 draws the arc to the same end, bent to the other side`, async ({ page }) => {
    await openTree(page, `gen=nTree&depth=4&childs=3&${S.draw({ stem: { range: Math.sin(10 * Math.PI / 180) } })}&${ROOT_ORIGIN}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, t = ht.unitdisk.args.transformation
        const draw = async curvature => {
            ht.configure({ layers: { options: { 'stem-arc': { curvature } } } })
            t.state.P = { re: -.5, im: .2 }
            ht.update.transformation()
            await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
            const p = document.querySelector('[id="stem-link"] path'), L = p.getTotalLength()
            const a = p.getPointAtLength(0), m = p.getPointAtLength(L / 2), e = p.getPointAtLength(L)
            // which side of the chord root → end the middle lies on
            const side = Math.sign((e.x - a.x) * (m.y - a.y) - (e.y - a.y) * (m.x - a.x))
            return { d: p.getAttribute('d'), a: { x: a.x, y: a.y }, e: { x: e.x, y: e.y }, side }
        }
        return { minus: await draw(1), plus: await draw(-1) }
    })
    expect(r.plus.d).toMatch(/^M [^A]+ A /)
    expect(r.plus.a.x).toBeCloseTo(r.minus.a.x, 4)
    expect(r.plus.e.x).toBeCloseTo(r.minus.e.x, 3)
    expect(r.plus.e.y).toBeCloseTo(r.minus.e.y, 3)
    expect(r.plus.side).toBe(-r.minus.side)
})

// deep in a tree the root lies at the rim to the last digit (radius 1): the rectangle's map took the
// other branch there on one side and the stem went to the top edge, the root's label with it (the
// user, 2026-12-18 and 2026-12-26: "ich hab den bug mit den root label oben wieder gefunden")
test('schwarz-christoffel: the stem stays at the bottom edge with the root at the rim to the last digit', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=4&childs=3&size=1200x600&${S.view({ projection: 'schwarz-christoffel' })}&${S.draw({ stem: { range: .8 } })}&${ROOT_ORIGIN}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, p = ht.projection, t = ht.unitdisk.args.transformation, o = ht.args.layout.rootWedge.orientation + Math.PI
        const bottom = p.height / 2, ends = [], rim = []
        for (const d of [1e-3, 1e-7, 1e-9, 1e-12, 1e-15]) for (const a of [-1.2, -.6, -.2, 0, .2, .6, 1.2]) {
            t.state.P = { re: (1 - d) * Math.cos(o + a), im: (1 - d) * Math.sin(o + a) }; t.state.θ = { re: 1, im: 0 }
            ht.update.transformation()
            await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
            const path = document.querySelector('[id="stem-link"] path')
            ends.push({ d, a, y: path.getPointAtLength(path.getTotalLength()).y - bottom })
        }
        // a point on the rim (and beyond it by rounding) as one just inside it
        for (let i = 0; i < 360; i++) for (const r of [1, 1 + 2e-16, 1 + 1e-12]) {
            const φ = (i + .5) * Math.PI / 180, at = r => p.toView({ re: r * Math.cos(φ), im: r * Math.sin(φ) }), a = at(r), b = at(1 - 1e-12)
            rim.push(Math.hypot(a.re - b.re, a.im - b.im))
        }
        return { ends, rim: Math.max(...rim) }
    })
    for (const e of r.ends) expect(Math.abs(e.y), JSON.stringify(e)).toBeLessThan(1e-3)
    expect(r.rim).toBeLessThan(1e-5)
    await waitForStable(page)
})
