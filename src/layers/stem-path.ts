import { N }            from '../data/n'
import { C }            from '../geometry/hyperbolic-math'
import { LayerContext } from '../view/layer'
import { ArcCurvature } from '../projection/projection'

// The root's stem: the geodesic from the root into the gap of the root wedge, where no
// children are (layout.rootWedge). In the layout it is the ray from the origin in the
// gap's direction g (the opposite of the wedge's orientation); drawn, it is that ray
// transformed like every node (the current translation and rotation, transformPoint)
// and projected, as a polyline of samples at equal hyperbolic steps. So it is exact in
// every projection, and no projection needs to know where the gap is on the screen.
//
// Until 2026-11-28 each projection approximated the stem (the point straight below
// the root, the fixed gap point of the view, the half-plane's vertical ray), right
// only when the transformation fixed g; the stem layer drew it with the mirrored
// curvature (then '+', now −1), which hid the error (docs/dev/projection/VIEW-ORIENTATION.md).

const STEP = .12            // hyperbolic distance between samples (artanh units × 2)
const MAX_STEPS = 160       // artanh(1 − 1e-9) / STEP ≈ 90: the rim is reached well before
const MAX_CHORD = .03       // view units: a longer segment is halved (where the projection stretches), up to
const MAX_SPLIT = 4         // this many times
const FAR = 50              // view units: beyond this the stem has left every view (the half-plane's infinity)
const CONVERGED = 1e-4      // view units: the samples pile up at the rim

// draw.stem.range (2026-11-28): the end of the stem stays the gap's point on the rim
// while its offset across the growth direction (x when the tree grows up) is within
// stemRange × the rim's largest offset on that axis (the rectangle's half width, the
// disk's radius); beyond, the stem ends at the rim point at that bound and stays
// there. It is still a geodesic (from the root to that rim point), so it bends
// smoothly. Until 577c059 (2026-11-28) the stem ended at the middle of the bottom edge
// whatever the view (stemRange 0, but not a geodesic into the gap).

const IDEAL = 1 - 1e-7      // a disk radius that stands for the rim
const RIM_SAMPLES = 96      // rim points sampled for its extent across the growth axis
const SEARCH = 32           // bisection steps for the bound's rim point

const cmul = (a:C, b:C) : C => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re })
const cdiv = (a:C, b:C) : C => { const n = b.re * b.re + b.im * b.im; return { re: (a.re * b.re + a.im * b.im) / n, im: (a.im * b.re - a.re * b.im) / n } }
const conj = (a:C) : C => ({ re: a.re, im: -a.im })
const add1 = (a:C) : C => ({ re: 1 + a.re, im: a.im })
const polar = (φ:number, r = IDEAL) : C => ({ re: r * Math.cos(φ), im: r * Math.sin(φ) })

// the rim's extent across the growth axis (center and largest offset), per projection:
// the rim's image does not depend on the navigation; a size change (a new aspect of
// the rectangle) is noticed by a probe point
const rimExtents = new WeakMap<object, { probe:C, center:number, half:number }>()
function rimExtent(p:any, across:(v:C)=> number, ok:(v:C)=> boolean) : { center:number, half:number } {
    const probe = p.toView(polar(.7))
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
 * The svg path of the root's stem (root: its view position). Curvature 1: the geodesic
 * into the gap; 0: a straight line; any other: the projection's arc for that curvature
 * from the root to the stem's end (projection/bend.ts).
 */
export function stemPath(ctx:LayerContext, root:N, curvature:ArcCurvature) : string {
    const { d, end } = stemSamples(ctx, root)
    const v0 = root.cache
    if (curvature === 1) return d
    if (curvature === 0) return `M ${v0.re} ${v0.im} L ${end.re} ${end.im}`
    return ctx.projection.geodesic(v0, end, curvature)
}

/** The view position where the root's stem ends (at the rim, or where it leaves the view). */
export function stemEnd(ctx:LayerContext, root:N) : C {
    return stemSamples(ctx, root).end
}

// the stem as an svg polyline from the root (d) and its end
function stemSamples(ctx:LayerContext, root:N) : { d:string, end:C } {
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
    let at = (k:number)=> { const r = Math.tanh(k * STEP / 2); return p.toView(transform({ re: r * g.re, im: r * g.im })) }

    const range = ctx.model.draw.stem.range
    if (range !== null && range !== undefined) {
        // across the growth axis: x when the tree grows up or down, y when left or right
        const across = (p.growth === 'left' || p.growth === 'right') ? (v:C)=> v.im : (v:C)=> v.re
        const { center, half } = rimExtent(p, across, ok)
        const bound = range * half
        // the offset of a rim point (at disk angle φ) from the middle; a rim point beyond
        // the view (the half-plane's infinity) counts as the middle
        const offset = (φ:number)=> { const v = p.toView(polar(φ)); return ok(v) ? across(v) - center : 0 }
        // the gap's rim point now, and where it is without navigation (the projection
        // puts it in the middle of the edge)
        const q = transform(polar(o)), φq = Math.atan2(q.im, q.re)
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
            const z0 = transform({ re: 0, im: 0 }), e = polar(φ0 + s0 * δ, 1)
            // M(z) = (z − z0) / (1 − z̄0·z),  M⁻¹(w) = (w + z0) / (1 + z̄0·w)
            const ze = cmul(conj(z0), e)
            const m = cdiv({ re: e.re - z0.re, im: e.im - z0.im }, { re: 1 - ze.re, im: -ze.im })
            const len = Math.hypot(m.re, m.im), u = { re: m.re / len, im: m.im / len }
            at = (k:number)=> {
                const r = Math.tanh(k * STEP / 2), w = { re: r * u.re, im: r * u.im }
                const zw = cmul(conj(z0), w)
                return p.toView(cdiv({ re: w.re + z0.re, im: w.im + z0.im }, { re: 1 + zw.re, im: zw.im }))
            }
        }
    }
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
    for (let k = 1; k < MAX_STEPS; k++) {
        const v = at(k)
        if (!ok(v)) break
        end = v
        if (Math.hypot(v.re - last.re, v.im - last.im) < CONVERGED) break
        segment(lastK, last, k, v, 0)
        last = v; lastK = k
    }
    return { d, end }
}
