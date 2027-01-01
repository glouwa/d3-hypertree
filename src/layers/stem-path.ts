import { N }            from '../data/n'
import { C }            from '../geometry/hyperbolic-math'
import { LayerContext } from '../view/layer'
import { ArcCurvature } from '../projection/projection'
import { diskArcMiddle } from '../projection/bend'

// The root's stem: the geodesic from the root into the gap of the root wedge, where no
// children are (layout.rootWedge). In the layout it is the ray from the origin in the
// gap's direction g (the opposite of the wedge's orientation); drawn, it is that ray
// transformed like every node (the current translation and rotation, transformPoint)
// and projected. So no projection needs to know where the gap is on the screen. Drawn
// in pieces along the geodesic from the root to the stem's point on the rim, each the
// projection's arc as for a link (exact in the disk, a quadratic curve through the image of
// the piece's middle in the mapped projections), halved while longer than PIECE in the view;
// where that point lies beyond the view (the half-plane's infinity), as a polyline of
// samples along the ray. (Until 2026-12-19 always the samples: with the root deep at the rim
// some 150 of the rectangle's costly map per frame, 2.4 ms of a phone's frame on Eukaryota;
// the user: "vll sieht ja eine einfache Bézier-Kurve auch gut aus, es muss nicht unbedingt
// eine korrekte Kurve nach der Projektion sein"; one curve over the whole stem was up to .5
// view units off in glatzhofer, so pieces.)
//
// Until 2026-11-28 each projection approximated the stem (the point straight below
// the root, the fixed gap point of the view, the half-plane's vertical ray), right
// only when the transformation fixed g; the stem layer drew it with the mirrored
// curvature (then '+', now −1), which hid the error (docs/dev/projection/VIEW-ORIENTATION.md).

const STEP = .12            // hyperbolic distance between samples (artanh units × 2)
const MAX_STEPS = 400       // (until 2026-12-19 160)
const MAX_CHORD = .03       // view units: a longer segment is halved (where the projection stretches), up to
const MAX_SPLIT = 4         // this many times
const MIN_CHORD = .004      // view units: after a shorter step the next is twice as long (2026-12-19)
const FAR = 50              // view units: beyond this the stem has left every view (the half-plane's infinity)
const CONVERGED = 1e-4      // view units: the samples pile up
const PIECE = .2            // view units: a longer piece of the stem's arcs is halved (2026-12-19; .1: 0.4 ms more of a
                            // phone's frame in the rectangle, within .0028 of the true curve instead of .0065)
const SPLITS = 5            // at most this many times
const START = /^M\s*-?[\d.]+(?:e[-+]?\d+)?[\s,]+-?[\d.]+(?:e[-+]?\d+)?/   // a piece's "M x y": the stem's path goes on

// draw.stem.range (2026-11-28): the end of the stem stays the gap's point on the rim
// while its offset across the growth direction (x when the tree grows up) is within
// stemRange × the rim's largest offset on that axis (the rectangle's half width, the
// disk's radius); beyond, the stem ends at the rim point at that bound and stays
// there. It is still a geodesic (from the root to that rim point), so it bends
// smoothly. Until 577c059 (2026-11-28) the stem ended at the middle of the bottom edge
// whatever the view (stemRange 0, but not a geodesic into the gap).

const IDEAL = 1 - 1e-7      // a disk radius that stands for the rim
const RIM_SAMPLES = 96      // rim points sampled for its extent across the growth axis
const SEARCH = 16           // bisection steps for the bound's rim point: within 2⁻¹⁶ of the arc between the gap's
                            // rim point and the middle, below a pixel (until 2026-12-19 32)

const cmul = (a:C, b:C) : C => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re })
const cdiv = (a:C, b:C) : C => { const n = b.re * b.re + b.im * b.im; return { re: (a.re * b.re + a.im * b.im) / n, im: (a.im * b.re - a.re * b.im) / n } }
const conj = (a:C) : C => ({ re: a.re, im: -a.im })
const add1 = (a:C) : C => ({ re: 1 + a.re, im: a.im })
const polar = (φ:number, r = IDEAL) : C => ({ re: r * Math.cos(φ), im: r * Math.sin(φ) })

// the rim's extent across the growth axis (center and largest offset), per projection:
// the rim's image does not depend on the navigation; a size change (a new aspect of
// the rectangle) is noticed by a probe point
const rimExtents = new WeakMap<object, { probe:C, center:number, half:number }>()
function rimExtent(p:any, probe:C, across:(v:C)=> number, ok:(v:C)=> boolean) : { center:number, half:number } {
    const cached = rimExtents.get(p)
    if (cached && cached.probe.re === probe.re && cached.probe.im === probe.im) return cached
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < RIM_SAMPLES; i++) {
        const v = p.toView(polar(2 * Math.PI * i / RIM_SAMPLES))
        const a = ok(v) ? across(v) : NaN
        if (isFinite(a)) { lo = Math.min(lo, a); hi = Math.max(hi, a) }
    }
    const e = { probe, center: (lo + hi) / 2, half: (hi - lo) / 2 }
    rimExtents.set(p, e)
    return e
}

/**
 * The svg path of the root's stem (root: its view position): the projection's arc for the
 * curvature (1: the geodesic, in pieces; 0: a straight line; projection/bend.ts) from the root
 * to the stem's end; where its point on the rim lies beyond the view, with curvature 1 the samples.
 */
export function stemPath(ctx:LayerContext, root:N, curvature:ArcCurvature) : string {
    const v0 = root.cache
    // (the end: its point on the rim, as the label's; until 2026-12-19 the last sample, which with
    // the root deep at the rim fell short of the rim, the user: "wenn ich zu den Champignons gehe
    // und ganz rein zoome, hebt das Stammende vom Einheitskreis ab")
    const course = stemCourse(ctx, root), p = ctx.projection
    let end = course.rim
    if (!end) {
        const s = stemSamples(ctx, root)
        if (curvature === 1) return s.d
        end = s.end
    }
    if (curvature === 0) return `M ${v0.re} ${v0.im} L ${end.re} ${end.im}`
    if (curvature !== 1 || !course.rim) return p.geodesic(v0, end, curvature)
    // the geodesic in pieces, each the projection's arc: one quadratic curve of a mapped
    // projection is too far off over the whole stem (in the test's views up to .03 view units in
    // the rectangle, .16 in the band, .5 in glatzhofer); a piece longer than PIECE in the view is
    // halved along the geodesic, up to SPLITS times
    let d = `M ${v0.re} ${v0.im}`
    const piece = (za:C, a:C, zb:C, b:C, split:number)=> {
        if (split < SPLITS && Math.hypot(b.re - a.re, b.im - a.im) > PIECE) {
            const zm = diskArcMiddle(za, zb, 1), m = p.toView(zm)
            piece(za, a, zm, m, split + 1); piece(zm, m, zb, b, split + 1)
            return
        }
        d += p.geodesic(a, b, 1).replace(START, '')
    }
    piece(course.from, v0, course.rimDisk, end, 0)
    return d
}

/**
 * The view position where the root's stem ends: its point on the rim (the gap's, or the one
 * draw.stem.range bounds it to); where that lies beyond the view (the half-plane's infinity),
 * the last drawn sample. (Until 2026-12-19 always the last drawn sample: with the root near the
 * rim the samples pile up after a step and stop, so the end was about the root's own position,
 * anywhere on the rim, not within the range; the user: "ich glaube das stammende ist schon
 * falsch. es sollte ja immer unten in dem durch die konfig eingeschränkten bereich liegen".)
 */
export function stemEnd(ctx:LayerContext, root:N) : C {
    return stemRim(ctx, root) || stemSamples(ctx, root).end
}

/**
 * The stem's point on the rim (view position; null where it lies beyond the view, the
 * half-plane's infinity), without the samples: from a root near the rim they cross the disk.
 * The root's label of labels-force rootAt 'rim' has its middle there.
 */
export function stemRim(ctx:LayerContext, root:N) : C | null {
    return stemCourse(ctx, root).rim
}

// the stem's course: the view position at hyperbolic distance k·STEP from the root along it
// (at), its point on the rim (rim; null where that lies beyond the view), the root's and that
// point's disk positions (from, rimDisk)
type Course = { at:(k:number)=> C, rim:C | null, from:C, rimDisk:C }

// the last course per projection, shared by the stem layer and the root's label in a frame
// (2026-12-19, the user: "mach teil 2"; before each computed it, with the range's search 17 of
// the rectangle's costly maps): its key is all it depends on, the root and the gap's rim point
// after the root's layout and the navigation (they fix the geodesic), the gap's direction, the
// range, and a probe point of the projection (its size and orientation)
const courses = new WeakMap<object, { key:number[], course:Course }>()

function stemCourse(ctx:LayerContext, root:N) : Course {
    const o = ctx.model.layout.rootWedge.orientation + Math.PI
    const g = { re: Math.cos(o), im: Math.sin(o) }
    // a point of the root's own coordinates into the view: first into the layout's (the root
    // is at rz there, turned by rθ: it need not be their center; layout/layouts.ts), then the
    // navigation
    const R = <any>root.layout, rz:C = (R && R.z) || { re: 0, im: 0 }
    const rθ:C = R && R.θre !== undefined ? { re: R.θre, im: R.θim } : { re: 1, im: 0 }
    const navigate = ctx.unitdisk.args.transformation.transformPoint
    const transform = (w:C) : C => {
        const v = cmul(rθ, w)
        return navigate(cdiv({ re: v.re + rz.re, im: v.im + rz.im }, add1(cmul(conj(rz), v))))
    }
    const p = ctx.projection
    const ok = (v:C)=> isFinite(v.re) && isFinite(v.im) && Math.abs(v.re) <= FAR && Math.abs(v.im) <= FAR
    // the view position at hyperbolic distance k·STEP from the origin along the ray (k real)
    // (radius at most IDEAL: beyond 300 steps tanh is 1, where the maps of the rectangle and
    // the band are wrong)
    let at = (k:number)=> { const r = Math.min(Math.tanh(k * STEP / 2), IDEAL); return p.toView(transform({ re: r * g.re, im: r * g.im })) }
    // the stem's point on the rim: the gap's (the ray's end), or the bound's below
    let rimEnd:C = transform(polar(o))
    const from = transform({ re: 0, im: 0 })

    const range = ctx.model.draw.stem.range
    const probe = p.toView(polar(.7))
    const key = [from.re, from.im, rimEnd.re, rimEnd.im, o, range === null || range === undefined ? -1 : range, probe.re, probe.im]
    const cached = courses.get(p)
    if (cached && cached.key.every((x, i)=> x === key[i])) return cached.course

    if (range !== null && range !== undefined) {
        // across the growth axis: x when the tree grows up or down, y when left or right
        const across = (p.growth === 'left' || p.growth === 'right') ? (v:C)=> v.im : (v:C)=> v.re
        const { center, half } = rimExtent(p, probe, across, ok)
        const bound = range * half
        // the offset of a rim point (at disk angle φ) from the middle; a rim point beyond
        // the view (the half-plane's infinity) counts as the middle; one on the far side of the
        // middle along the growth axis is out of range (until 2026-12-19 only the offset
        // counted: a gap turned to the top edge near its middle was in range, and the stem went
        // up; the user: the stem's end "sollte ja immer unten in dem durch die konfig
        // eingeschränkten bereich liegen")
        const along = (p.growth === 'left' || p.growth === 'right') ? (v:C)=> v.re : (v:C)=> v.im
        const mid = along(p.toView({ re: 0, im: 0 })), side = Math.sign(along(p.toView(polar(o))) - mid)
        const offset = (φ:number)=> {
            const v = p.toView(polar(φ))
            if (!ok(v)) return 0
            return Math.sign(along(v) - mid) === -side ? Infinity : across(v) - center
        }
        // the gap's rim point now, and where it is without navigation (the projection
        // puts it in the middle of the edge)
        const q = rimEnd, φq = Math.atan2(q.im, q.re)
        if (Math.abs(offset(φq)) > bound) {
            // the rim point between the two (the shorter arc) whose offset is the bound
            const φ0 = o, δ = Math.atan2(Math.sin(φq - φ0), Math.cos(φq - φ0))
            let s0 = 0, s1 = 1
            for (let i = 0; i < SEARCH; i++) {
                const s = (s0 + s1) / 2
                if (Math.abs(offset(φ0 + s * δ)) > bound) s1 = s; else s0 = s
            }
            // the geodesic from the root to that rim point e: in the frame M that moves
            // the root to 0 it is the ray toward M(e); its points are M⁻¹(t · M(e))
            const z0 = from, e = polar(φ0 + s0 * δ, 1)
            // (just inside the rim: the rectangle's map is wrong at radius 1 itself, y −3 for a
            // point of the bottom edge)
            rimEnd = polar(φ0 + s0 * δ)
            // M(z) = (z − z0) / (1 − z̄0·z),  M⁻¹(w) = (w + z0) / (1 + z̄0·w)
            const ze = cmul(conj(z0), e)
            const m = cdiv({ re: e.re - z0.re, im: e.im - z0.im }, { re: 1 - ze.re, im: -ze.im })
            const len = Math.hypot(m.re, m.im), u = { re: m.re / len, im: m.im / len }
            at = (k:number)=> {
                const r = Math.min(Math.tanh(k * STEP / 2), IDEAL), w = { re: r * u.re, im: r * u.im }
                const zw = cmul(conj(z0), w)
                return p.toView(cdiv({ re: w.re + z0.re, im: w.im + z0.im }, { re: 1 + zw.re, im: zw.im }))
            }
        }
    }
    const rimView = p.toView(rimEnd)
    const course = { at, rim: ok(rimView) ? rimView : null, from, rimDisk: rimEnd }
    courses.set(p, { key, course })
    return course
}


// the stem as an svg polyline from the root (d) and its last sample (end), where its point on
// the rim lies beyond the view (the half-plane's infinity)
function stemSamples(ctx:LayerContext, root:N) : { d:string, end:C } {
    const { at } = stemCourse(ctx, root)
    const p = ctx.projection
    const ok = (v:C)=> isFinite(v.re) && isFinite(v.im) && Math.abs(v.re) <= FAR && Math.abs(v.im) <= FAR
    const v0 = root.cache
    let d = `M ${v0.re} ${v0.im}`, last:C = v0, end:C = v0, lastK = 0
    // the segment from (k0, a) to (k1, b): halved while it is long in the view
    const segment = (k0:number, a:C, k1:number, b:C, split:number)=> {
        if (split < MAX_SPLIT && Math.hypot(b.re - a.re, b.im - a.im) > MAX_CHORD) {
            const km = (k0 + k1) / 2, m = at(km)
            if (ok(m)) { segment(k0, a, km, m, split + 1); segment(km, m, k1, b, split + 1); return }
        }
        d += ` L ${b.re} ${b.im}`
    }
    // steps of dk·STEP: doubled after a step shorter than MIN_CHORD in the view, halved (and
    // taken again) when one is longer than MAX_CHORD
    let dk = 1
    for (let i = 1; i < MAX_STEPS; i++) {
        const k = lastK + dk, v = at(k)
        if (!ok(v)) break
        const moved = Math.hypot(v.re - last.re, v.im - last.im)
        if (dk > 1 && moved > MAX_CHORD) { dk /= 2; continue }
        end = v
        // done where the samples pile up
        if (moved < CONVERGED) break
        segment(lastK, last, k, v, 0)
        last = v; lastK = k
        if (moved < MIN_CHORD) dk *= 2
    }
    return { d, end }
}
