import { test, expect } from '@playwright/test'
import { openTree } from './helpers.mjs'

// Every projection keeps the handedness of the disk (no mirror image): the Jacobian
// determinant of toView is positive everywhere. A map that negated one view coordinate
// would pass the roundtrip and curvature tests (both are invariant under a mirror of
// the whole map) and show the tree mirrored, the children in the reverse order.
// And where the root wedge's gap (the stem, the direction g of the disk) and the rim
// point opposite land: docs/dev/VIEW-ORIENTATION.md.

const KINDS = ['poincare', 'cayley', 'schwarz-christoffel', 'glatzhofer', 'band', 'half-band',
               'klein', 'equal-area', 'equidistant', 'gans', 'stretch', 'squircle', 'sector']

// the view place of the gap and of the opposite rim point (the default orientation:
// the tree grows up, the gap is at the bottom of the disk)
const PLACE = {
    'poincare':            { gap: 'bottom', opposite: 'top' },
    'cayley':              { gap: 'bottom', opposite: 'top' },       // the gap at infinity below
    'schwarz-christoffel': { gap: 'bottom', opposite: 'top' },
    'glatzhofer':          { gap: 'bottom', opposite: 'top' },
    'band':                { gap: 'left',   opposite: 'right' },     // the half-plane turned clockwise
    'half-band':           { gap: 'left',   opposite: 'right' },
    'klein':               { gap: 'bottom', opposite: 'top' },
    'equal-area':          { gap: 'bottom', opposite: 'top' },
    'equidistant':         { gap: 'bottom', opposite: 'top' },
    'gans':                { gap: 'bottom', opposite: 'top' },
    'stretch':             { gap: 'bottom', opposite: 'top' },
    'squircle':            { gap: 'bottom', opposite: 'top' },
    'sector':              { gap: 'bottom', opposite: 'top' },       // the apex below, the rays open upward
}
const side = v => Math.abs(v.im) >= Math.abs(v.re) ? (v.im > 0 ? 'bottom' : 'top') : (v.re > 0 ? 'right' : 'left')

for (const kind of KINDS) {
    test(`${kind}: orientation-preserving (det J > 0); the gap and the opposite rim point in their places`, async ({ page }) => {
        await openTree(page, `gen=nTree&depth=4&childs=3&size=1200x600&geometry=${encodeURIComponent(JSON.stringify({ projection: kind }))}`)
        const r = await page.evaluate(() => {
            const p = harness.ht.projection, h = 1e-5
            const det = z => {
                const v0 = p.toView(z), vx = p.toView({ re: z.re + h, im: z.im }), vy = p.toView({ re: z.re, im: z.im + h })
                return ((vx.re - v0.re) * (vy.im - v0.im) - (vy.re - v0.re) * (vx.im - v0.im)) / (h * h)
            }
            const dets = []
            for (let r = .1; r < .95; r += .2) for (let a = 0; a < 2 * Math.PI; a += Math.PI / 6) dets.push(det({ re: r * Math.cos(a), im: r * Math.sin(a) }))
            const g = harness.ht.args.layout.rootWedge.orientation + Math.PI
            const gap = { re: .999 * Math.cos(g), im: .999 * Math.sin(g) }
            const center = p.toView({ re: 0, im: 0 })
            const rel = z => { const v = p.toView(z); return { re: v.re - center.re, im: v.im - center.im } }
            return { kind: p.kind, n: dets.length, min: Math.min(...dets.filter(isFinite)), gap: rel(gap), opposite: rel({ re: -gap.re, im: -gap.im }) }
        })
        expect(r.kind).toBe(kind)
        expect(r.n).toBe(60)
        expect(r.min).toBeGreaterThan(0)
        expect(side(r.gap)).toBe(PLACE[kind].gap)
        expect(side(r.opposite)).toBe(PLACE[kind].opposite)
    })
}
