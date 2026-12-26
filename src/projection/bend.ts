// The curvature (draw.link.curvature, ArcCurvature) in the formula of the disk's arcs:
// the circle through a and b on which the origin has the power 1/curvature (|c|² − r²).
// 1: the circle orthogonal to the rim, the hyperbolic geodesic; −1: the circle through
// two opposite points of the rim, a great circle of a sphere seen stereographically (the
// links arch outward, like flight routes over a planet); 0: straight; other values
// between and beyond. The projections other than the disk draw a quadratic curve
// through the image of that arc's midpoint.
import { C, arcCenter } from '../geometry/hyperbolic-math'

export const line = (a:C, b:C) => `M ${a.re} ${a.im} L ${b.re} ${b.im}`

/** The power of the origin for a curvature (the arcs' circles: |c|² − r² = this). */
export const powerOf = (curvature:number) => 1 / curvature

/**
 * The disk arc from a to b for a curvature: its circle (center c, radius r) and its
 * midpoint (the point of the minor arc nearest the chord's middle); null: straight.
 */
export function diskArc(a:C, b:C, curvature:number) : { c:C, r:number, mid:C } | null {
    if (curvature === 0) return null
    const c = arcCenter(a, b, powerOf(curvature)).c
    const r = Math.hypot(a.re - c.re, a.im - c.im)
    const m = { re: (a.re + b.re) / 2, im: (a.im + b.im) / 2 }
    const d = Math.hypot(m.re - c.re, m.im - c.im)
    if (!isFinite(r) || r > 1000 || d < 1e-12) return null          // (nearly) straight
    return { c, r, mid: { re: c.re + (m.re - c.re) * r / d, im: c.im + (m.im - c.im) * r / d } }
}

/** The disk arc's midpoint (the chord's middle when straight). */
export function diskArcMiddle(a:C, b:C, curvature:number) : C {
    const arc = diskArc(a, b, curvature)
    return arc ? arc.mid : { re: (a.re + b.re) / 2, im: (a.im + b.im) / 2 }
}

/** The SVG arc from a to b on the circle (c, r): the minor arc, on the side away from c. */
export function arcPath(a:C, b:C, c:C, r:number) : string {
    // the sweep: the center to the right of a → b (screen coordinates) is sweep 1
    const cross = (b.re - a.re) * (c.im - a.im) - (b.im - a.im) * (c.re - a.re)
    return `M ${a.re} ${a.im} A ${r} ${r}, 0, 0, ${cross < 0 ? 0 : 1}, ${b.re} ${b.im}`
}

/** A quadratic curve from a to b through mid (its control point 2·mid − the chord's middle). */
export function quadThrough(a:C, b:C, mid:C) : string {
    const cx = 2 * mid.re - (a.re + b.re) / 2, cy = 2 * mid.im - (a.im + b.im) / 2
    return `M ${a.re} ${a.im} Q ${cx} ${cy}, ${b.re} ${b.im}`
}
