// The points of an SVG path as the projections and layers write them (projection
// geodesics, the stem): absolute M, L, A (circular: rx = ry), Q, C and Z, the curves
// sampled. For the WebGL renderer (webgl/renderer.ts), which draws polylines: the same
// geometry as the SVG layers, for every projection. Pure.

/** A polyline as x0, y0, x1, y1, …; a path with several M gives several polylines. */
export type Polyline = number[]

/** The polylines of a path; segments: the samples per curve (at least 2). */
export function pathPolylines(d:string, segments = 12) : Polyline[] {
    const out:Polyline[] = []
    const t = d.match(/[MLAQCZmlaqcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g)
    if (!t) return out
    let i = 0, cmd = '', cur:Polyline | null = null, x = 0, y = 0, sx = 0, sy = 0
    const num = ()=> +t[i++]
    const lineTo = (nx:number, ny:number)=> { if (!cur) { cur = [x, y]; out.push(cur) } cur.push(nx, ny); x = nx; y = ny }
    while (i < t.length) {
        if (/[A-Za-z]/.test(t[i])) cmd = t[i++]
        else if (!cmd) { i++; continue }               // (a number without a command)
        switch (cmd) {
            case 'M': x = sx = num(); y = sy = num(); cur = [x, y]; out.push(cur); cmd = 'L'; break
            case 'L': lineTo(num(), num()); break
            case 'Z': case 'z': lineTo(sx, sy); cmd = ''; break
            case 'A': {
                const rx = num(); num(); num(); const large = num(), sweep = num(), bx = num(), by = num()
                arcPoints(x, y, bx, by, rx, !!large, !!sweep, segments).forEach((v, k, a)=> { if (k % 2 === 0) lineTo(v, a[k + 1]) })
                break
            }
            case 'Q': {
                const cx = num(), cy = num(), bx = num(), by = num(), ax = x, ay = y
                for (let k = 1; k <= segments; k++) {
                    const s = k / segments, u = 1 - s
                    lineTo(u * u * ax + 2 * u * s * cx + s * s * bx, u * u * ay + 2 * u * s * cy + s * s * by)
                }
                break
            }
            case 'C': {
                const c1x = num(), c1y = num(), c2x = num(), c2y = num(), bx = num(), by = num(), ax = x, ay = y
                for (let k = 1; k <= segments; k++) {
                    const s = k / segments, u = 1 - s
                    lineTo(u*u*u*ax + 3*u*u*s*c1x + 3*u*s*s*c2x + s*s*s*bx, u*u*u*ay + 3*u*u*s*c1y + 3*u*s*s*c2y + s*s*s*by)
                }
                break
            }
            default: cmd = ''                     // (relative commands are not written by the library)
        }
    }
    return out.filter(p=> p.length >= 4)
}

/**
 * The points after (ax, ay) on the circular arc to (bx, by) with radius r and the SVG
 * flags (the endpoint parametrization, rx = ry, no rotation): x1, y1, …, bx, by.
 */
export function arcPoints(ax:number, ay:number, bx:number, by:number, r:number, large:boolean, sweep:boolean, segments:number) : number[] {
    const dx = (ax - bx) / 2, dy = (ay - by) / 2
    const d2 = dx * dx + dy * dy
    if (d2 < 1e-24 || !(r > 0)) return [bx, by]
    r = Math.max(r, Math.sqrt(d2))
    const f = Math.sqrt(Math.max(0, (r * r - d2) / d2)) * (large === sweep ? -1 : 1)
    // (SVG implementation notes F.6.5: center' = ±f (y1', -x1'), + when large != sweep)
    const cx = (ax + bx) / 2 + f * dy, cy = (ay + by) / 2 - f * dx
    let a0 = Math.atan2(ay - cy, ax - cx), a1 = Math.atan2(by - cy, bx - cx)
    let da = a1 - a0
    if (sweep && da < 0) da += 2 * Math.PI
    if (!sweep && da > 0) da -= 2 * Math.PI
    const n = Math.max(2, Math.ceil(segments * Math.min(1, Math.abs(da) / (Math.PI / 2)) ))
    const out:number[] = []
    for (let k = 1; k <= n; k++) { const a = a0 + da * k / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)) }
    out[out.length - 2] = bx; out[out.length - 1] = by
    return out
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
