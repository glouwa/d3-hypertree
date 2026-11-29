// The curvature factor (draw.link.curvature, ArcCurvature) applied to a projection's
// geodesic: its bulge, how far it departs from the chord, scaled by k. 1 leaves the
// geodesic as it is, 0 gives the chord, negative values bend to the other side.
import { C } from '../geometry/hyperbolic-math'

export const line = (a:C, b:C) => `M ${a.re} ${a.im} L ${b.re} ${b.im}`

/**
 * A quadratic curve from a to b through the point m + k·(mid − m), m the chord's
 * midpoint, mid the geodesic's midpoint (k = 1: through mid).
 */
export function bentQuad(a:C, b:C, mid:C, k:number) : string {
    if (k === 0) return line(a, b)
    const mx = (a.re + b.re) / 2, my = (a.im + b.im) / 2
    const cx = mx + 2 * k * (mid.re - mx), cy = my + 2 * k * (mid.im - my)
    return `M ${a.re} ${a.im} Q ${cx} ${cy}, ${b.re} ${b.im}`
}

/**
 * A circular arc from a to b: the geodesic's minor arc (radius r, SVG sweep flag
 * sweep) with its sagitta scaled by k. Still a circle; beyond a semicircle (|k| large)
 * the large-arc flag is set; negative k bends to the other side.
 */
export function bentArc(a:C, b:C, r:number, sweep:0|1, k:number) : string {
    const h = Math.hypot(b.re - a.re, b.im - a.im)
    if (k === 0 || !(r > 0) || !isFinite(r) || h < 1e-12) return line(a, b)
    const half = Math.min(h / 2, r)
    const s = Math.abs(k) * (r - Math.sqrt(r * r - half * half))
    if (s < 1e-12) return line(a, b)
    const R = (half * half + s * s) / (2 * s)
    const large = s > half ? 1 : 0
    const f = k > 0 ? sweep : (1 - sweep)
    return `M ${a.re} ${a.im} A ${R} ${R}, 0, ${large}, ${f}, ${b.re} ${b.im}`
}
