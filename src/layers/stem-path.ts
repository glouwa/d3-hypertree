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
// curvature '+', which hid the error (docs/dev/VIEW-ORIENTATION.md).

const STEP = .12            // hyperbolic distance between samples (artanh units × 2)
const MAX_STEPS = 160       // artanh(1 − 1e-9) / STEP ≈ 90: the rim is reached well before
const MAX_CHORD = .03       // view units: a longer segment is halved (where the projection stretches), up to
const MAX_SPLIT = 4         // this many times
const FAR = 50              // view units: beyond this the stem has left every view (the half-plane's infinity)
const CONVERGED = 1e-4      // view units: the samples pile up at the rim

/** The svg path of the root's stem (root: its view position). '0' and 'l': a straight line. */
export function stemPath(ctx:LayerContext, root:N, curvature:ArcCurvature) : string {
    const o = ctx.model.layout.rootWedge.orientation + Math.PI
    const g = { re: Math.cos(o), im: Math.sin(o) }
    const transform = ctx.unitdisk.args.transformation.transformPoint
    const p = ctx.projection
    // the view position at hyperbolic distance k·STEP from the origin along the ray (k real)
    const at = (k:number)=> { const r = Math.tanh(k * STEP / 2); return p.toView(transform({ re: r * g.re, im: r * g.im })) }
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
    for (let k = 1; k < MAX_STEPS; k++) {
        const v = at(k)
        if (!ok(v)) break
        end = v
        if (Math.hypot(v.re - last.re, v.im - last.im) < CONVERGED) break
        segment(lastK, last, k, v, 0)
        last = v; lastK = k
    }
    return curvature === '0' || curvature === 'l' ? `M ${v0.re} ${v0.im} L ${end.re} ${end.im}` : d
}
