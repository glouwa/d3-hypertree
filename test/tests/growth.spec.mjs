import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, expectPlausibleScene } from './helpers.mjs'

// geometry.growth (projection/oriented.ts): the screen direction the tree grows in.
// The view is turned, never mirrored; the pointer, the links, the circles, the box
// and the background turn with it; the layout stays as it is.

const KINDS = ['poincare', 'cayley', 'schwarz-christoffel', 'band']
const GROWTHS = ['up', 'down', 'left', 'right']
const OPPOSITE = { up: 'bottom', down: 'top', left: 'right', right: 'left' }
const side = v => Math.abs(v.im) >= Math.abs(v.re) ? (v.im > 0 ? 'bottom' : 'top') : (v.re > 0 ? 'right' : 'left')

for (const kind of KINDS) for (const growth of GROWTHS) {
    test(`${kind} growing ${growth}: the gap opposite, handedness kept, the pointer finds the nodes`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&size=1200x700&geometry=${encodeURIComponent(JSON.stringify({ projection: kind, growth }))}`)
        const r = await page.evaluate(() => {
            const ht = harness.ht, p = ht.projection, h = 1e-5
            const det = z => {
                const v0 = p.toView(z), vx = p.toView({ re: z.re + h, im: z.im }), vy = p.toView({ re: z.re, im: z.im + h })
                return ((vx.re - v0.re) * (vy.im - v0.im) - (vy.re - v0.re) * (vx.im - v0.im)) / (h * h)
            }
            const dets = []
            for (let r = .1; r < .95; r += .2) for (let a = 0; a < 2 * Math.PI; a += Math.PI / 6) dets.push(det({ re: r * Math.cos(a), im: r * Math.sin(a) }))
            const g = ht.args.layout.rootWedge.orientation + Math.PI
            const center = p.toView({ re: 0, im: 0 })
            const gap = p.toView({ re: .999 * Math.cos(g), im: .999 * Math.sin(g) })
            // the pointer: toDisk inverts toView
            let roundtrip = 0
            for (const z of [{ re: .3, im: .2 }, { re: -.4, im: .5 }, { re: .1, im: -.6 }]) { const b = p.toDisk(p.toView(z)); roundtrip = Math.max(roundtrip, Math.hypot(b.re - z.re, b.im - z.im)) }
            // a node and its screen position (the plane's transform)
            const n = ht.data.children[0]
            const m = document.querySelector('.unitDisc').getScreenCTM()
            const pt = new DOMPoint(n.cache.re, n.cache.im).matrixTransform(m)
            // the text stays upright: the plane's group is not rotated (the positions are),
            // a label's screen matrix has no rotation; the gap's screen side matches the view's
            const label = document.querySelector('[id="labels"] text, [id="labels-force"] text')
            const lm = label && label.getScreenCTM()
            const g0 = new DOMPoint(center.re, center.im).matrixTransform(m), g1 = new DOMPoint(gap.re, gap.im).matrixTransform(m)
            return { kind: p.kind, growth: ht.args.geometry.growth, minDet: Math.min(...dets.filter(isFinite)),
                     gap: { re: gap.re - center.re, im: gap.im - center.im }, roundtrip,
                     node: n.mergeId, screen: { x: pt.x, y: pt.y }, links: document.querySelectorAll('[id="link-arcs"] path').length,
                     planeTransform: document.querySelector('.unitDisc').getAttribute('transform'),
                     labelUpright: !lm || (Math.abs(lm.b) < 1e-9 && Math.abs(lm.c) < 1e-9 && lm.a > 0 && lm.d > 0),
                     gapOnScreen: { re: g1.x - g0.x, im: g1.y - g0.y } }
        })
        expect(r.planeTransform).not.toMatch(/rotate/)
        expect(r.labelUpright).toBe(true)
        expect(side(r.gapOnScreen)).toBe(OPPOSITE[growth])
        expect(r.kind).toBe(kind)
        expect(r.growth).toBe(growth)
        expect(r.minDet).toBeGreaterThan(0)
        expect(side(r.gap)).toBe(OPPOSITE[growth])
        expect(r.roundtrip).toBeLessThan(1e-6)
        expect(r.links).toBeGreaterThan(10)
        await page.mouse.move(r.screen.x, r.screen.y)
        await expect.poll(() => page.evaluate(() => { const n = harness.ht.data.descendants().find(n => n.hovered); return n && n.mergeId })).toBe(r.node)
        await expectPlausibleScene(page)
        expectNoErrors(errors)
    })
}

test('growth matching the projection\'s own direction changes nothing; configure turns the view live', async ({ page }) => {
    await openTree(page, 'gen=nTree&depth=4&childs=3')
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        const before = ht.data.children[0].cache
        const pos = () => ({ re: ht.data.children[0].cache.re, im: ht.data.children[0].cache.im })
        const a = pos()
        ht.configure({ geometry: { growth: 'up' } })
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const same = pos(), kindUp = ht.projection.kind, wrappedUp = !!ht.projection.inner
        ht.configure({ geometry: { growth: 'right' } })
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const turned = pos()
        return { a, same, turned, kindUp, wrappedUp, wrappedRight: !!ht.projection.inner }
    })
    expect(r.same).toEqual(r.a)
    expect(r.wrappedUp).toBe(false)
    expect(r.wrappedRight).toBe(true)
    // 'up' → 'right': a quarter turn clockwise on the screen: (x, y) → (−y, x)
    expect(r.turned.re).toBeCloseTo(-r.a.im, 9)
    expect(r.turned.im).toBeCloseTo(r.a.re, 9)
    await waitForStable(page)
})
