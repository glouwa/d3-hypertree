// The curves of an SVG path as the projections and layers write them (projection
// geodesics, the stem): absolute M, L, A (circular: rx = ry), Q, C and Z. For the WebGL
// renderer (webgl/renderer.ts), which draws each curve as one instance, the curve computed
// in the vertex shader (gpu-tree.ts CURVE_VS): the same geometry as the SVG layers, for
// every projection. Pure.

/**
 * One curve: from (ax, ay) to (bx, by); sweep 0: the quadratic curve with the control
 * point (cx, cy) (a line: the control point in the middle); else the circular arc around
 * the center (cx, cy), from a by the angle sweep (radians, signed; it ends at b).
 */
export type Curve = [ax:number, ay:number, bx:number, by:number, cx:number, cy:number, sweep:number]

import { diskArc } from '../projection/bend'

/** A line as a curve. */
export const lineCurve = (ax:number, ay:number, bx:number, by:number) : Curve => [ax, ay, bx, by, (ax + bx) / 2, (ay + by) / 2, 0]

/** The curves of a path (a cubic: as a few lines, the library writes none for links). */
export function pathCurves(d:string) : Curve[] {
    const out:Curve[] = []
    const t = d.match(/[MLAQCZmlaqcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g)
    if (!t) return out
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0
    const num = ()=> +t[i++]
    const to = (c:Curve)=> { out.push(c); x = c[2]; y = c[3] }
    while (i < t.length) {
        if (/[A-Za-z]/.test(t[i])) cmd = t[i++]
        else if (!cmd) { i++; continue }               // (a number without a command)
        switch (cmd) {
            case 'M': x = sx = num(); y = sy = num(); cmd = 'L'; break
            case 'L': { const bx = num(), by = num(); to(lineCurve(x, y, bx, by)); break }
            case 'Z': case 'z': if (x !== sx || y !== sy) to(lineCurve(x, y, sx, sy)); cmd = ''; break
            case 'A': {
                const r = num(); num(); num(); const large = num(), sweep = num(), bx = num(), by = num()
                to(arcCurve(x, y, bx, by, r, !!large, !!sweep))
                break
            }
            case 'Q': { const cx = num(), cy = num(), bx = num(), by = num(); to([x, y, bx, by, cx, cy, 0]); break }
            case 'C': {
                const c1x = num(), c1y = num(), c2x = num(), c2y = num(), bx = num(), by = num(), ax = x, ay = y
                for (let k = 1; k <= 8; k++) {
                    const s = k / 8, u = 1 - s
                    to(lineCurve(x, y, u*u*u*ax + 3*u*u*s*c1x + 3*u*s*s*c2x + s*s*s*bx, u*u*u*ay + 3*u*u*s*c1y + 3*u*s*s*c2y + s*s*s*by))
                }
                break
            }
            default: cmd = ''                     // (relative commands are not written by the library)
        }
    }
    return out
}

/**
 * The circular arc from a to b with radius r and the SVG flags (the endpoint
 * parametrization, rx = ry, no rotation) as a curve: its center and signed angle.
 */
export function arcCurve(ax:number, ay:number, bx:number, by:number, r:number, large:boolean, sweep:boolean) : Curve {
    const dx = (ax - bx) / 2, dy = (ay - by) / 2
    const d2 = dx * dx + dy * dy
    if (d2 < 1e-24 || !(r > 0)) return lineCurve(ax, ay, bx, by)
    r = Math.max(r, Math.sqrt(d2))
    const f = Math.sqrt(Math.max(0, (r * r - d2) / d2)) * (large === sweep ? -1 : 1)
    // (SVG implementation notes F.6.5: center' = ±f (y1', -x1'), + when large != sweep)
    const cx = (ax + bx) / 2 + f * dy, cy = (ay + by) / 2 - f * dx
    let da = Math.atan2(by - cy, bx - cx) - Math.atan2(ay - cy, ax - cx)
    if (sweep && da < 0) da += 2 * Math.PI
    if (!sweep && da > 0) da -= 2 * Math.PI
    return da === 0 ? lineCurve(ax, ay, bx, by) : [ax, ay, bx, by, cx, cy, da]
}

/**
 * The disk geodesic from a to b (positions of the Poincaré disk, maybe turned: a rotation
 * keeps the arcs) as a curve, as the svg's arc (bend.ts diskArc, arcPath): the minor arc
 * on the side away from its circle's center; straight for curvature 0.
 */
export function geodesicCurve(a:{ re:number, im:number }, z:{ re:number, im:number }, curvature:number) : Curve {
    const arc = diskArc(a, z, curvature)
    if (!arc) return lineCurve(a.re, a.im, z.re, z.im)
    const ux = a.re - arc.c.re, uy = a.im - arc.c.im, vx = z.re - arc.c.re, vy = z.im - arc.c.im
    return [a.re, a.im, z.re, z.im, arc.c.re, arc.c.im, Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)]
}

/** A curve's length (view units; a quadratic: its control polygon, an upper bound). */
export function curveLength(c:Curve) : number {
    if (c[6] !== 0) return Math.hypot(c[0] - c[4], c[1] - c[5]) * Math.abs(c[6])
    return Math.hypot(c[4] - c[0], c[5] - c[1]) + Math.hypot(c[2] - c[4], c[3] - c[5])
}

/** A transform attribute's translate and scale (other functions ignored): { tx, ty, s }. */
export function translateScale(transform:string) : { tx:number, ty:number, s:number } {
    let tx = 0, ty = 0, s = 1
    const re = /(translate|scale)\(\s*(-?[\d.e+-]+)(?:[\s,]+(-?[\d.e+-]+))?\s*\)/g
    let m:RegExpExecArray | null
    while ((m = re.exec(transform))) {
        if (m[1] === 'translate') { tx += s * +m[2]; ty += s * +(m[3] || 0) }
        else s *= +m[2]
    }
    return { tx, ty, s }
}
