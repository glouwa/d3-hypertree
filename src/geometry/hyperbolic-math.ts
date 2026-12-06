export function dfs(n, fpre, idx?) {
    idx = idx || 0
    if (!n) return []
    if (fpre) fpre(n, idx)
    if (n.children)
        for (var i=0; i < n.children.length; i++)
            dfs(n.children[i], fpre, i)
}

/*
es git zwei arten von filter:
 - nur element reausnehmen (kinder trotzdem besuchen)
 - element und kinder rausnehmen (gar nicht erst besuchen)
*/

export function dfsFlat(n, f?) {
    if (!n) return []
    var r = []
    dfs(n, n=> { if(!f || f(n)) r.push(n) })
    return r
}

type VisitOrder = 'dfs' | 'bfs' | 'dfsReverse' | 'bfsReverse'
interface VisitArgs {
    tree: {}, // N eigentlich
    order: VisitOrder,
    abortFilter: (n)=> boolean,
    visitFilter: (n)=> boolean,
    preAction:  (n)=> void,
    postAction: (n)=> void
}

function visit(args:VisitArgs)
{
}

/**
 * A depth-first walk from node: abortFilter(n, idx, highway) decides whether n and its
 * subtree are visited (false: not), preAction sees every visited node. highway: a path
 * from node downward; a child on it gets the path from itself on. (The recursion with
 * plain arguments since 2026-12-02: the object per visited node, built only to be
 * destructured, was one allocation per node and frame in the filter's walk.)
 */
export function dfs2({ node, abortFilter, preAction, highway, idx=0 }) {
    const walk = (n, i, hw)=> {
        if (!n || !abortFilter(n, i, hw)) return
        if (preAction) preAction(n, i, hw)
        const cs = n.children
        if (!cs) return
        for (let k = 0; k < cs.length; k++)
            walk(cs[k], k, hw.length > 1 && cs[k] === hw[1] ? hw.slice(1) : hw)
    }
    walk(node, idx, highway)
}

export function dfsFlat2(n, f?) {    
    var r = []
    dfs2({
        node: n, 
        abortFilter: f,
        preAction: n=> r.push(n),
        highway: []
    })
    return r
}

export function clone(o) {
    return JSON.parse(JSON.stringify(o))
}

export function sigmoid(x) {
    return .5 + .5 * Math.tanh(x*6-3)
}

// sigmoid scaled to start exactly at 0 and end exactly at 1 (sigmoid(1) is only
// 0.9975, so animations used to stop ~0.3% short of their target)
const sigmoid0 = sigmoid(0), sigmoid1 = sigmoid(1)
export function sigmoid01(x) {
    return (sigmoid(x) - sigmoid0) / (sigmoid1 - sigmoid0)
}

/** c, or the point at radius v in its direction when it lies beyond (a new object; no trigonometry since 2026-12-02: the layout calls it for every placed node). */
export function maxR(c:C, v:number) {
    const r2 = c.re * c.re + c.im * c.im
    const f = r2 > v * v ? v / Math.sqrt(r2) : 1
    return { re: c.re * f, im: c.im * f }
}

export function setR(c:C, r) {
    var mp = CktoCp(c)
    mp.r = r
    return CptoCk(mp)
}

export function πify(α:number) : number {
    if (α < 0)           return α + 2 * Math.PI
    if (α > 2 * Math.PI) return α - 2 * Math.PI
    return α
}

//----------------------------------------------------------------------------------------

export interface T { P:C, θ:C, λ:number }
export function makeT(a, b) { return { P:a, θ:b,  λ:null }}
export var one = { re:1, im:0 }

//----------------------------------------------------------------------------------------

export function h2e(t:T, z:C) : C
{

    var oben = CaddC(CmulC(t.θ, z), t.P)
    var unten = CaddC(CmulC(CmulC(Ccon(t.P), t.θ), z), one)
    return CdivC(oben, unten)
}

/**
 * h2e written into `out` (no allocation), in rectangular form: (θz + P) / (P̄θz + 1).
 * The same map as h2e, which divides in polar form (two atan2, a cos, a sin and two
 * square roots per point); the results agree to about 1e-15. The filter transforms
 * every visited node with it on every frame (culling.ts, 2026-12-02).
 */
export function h2eInto(t:T, z:C, out:C) : C
{
    const a = t.θ.re, b = t.θ.im, p = t.P.re, q = t.P.im, x = z.re, y = z.im
    const or = a * x - b * y + p, oi = a * y + b * x + q        // θ z + P
    const c = p * a + q * b, d = p * b - q * a                  // P̄ θ
    const ur = c * x - d * y + 1, ui = c * y + d * x            // P̄ θ z + 1
    const den = ur * ur + ui * ui
    out.re = (or * ur + oi * ui) / den
    out.im = (oi * ur - or * ui) / den
    return out
}

/**
 * The hyperbolic distance of two points of the Poincaré disk, in the metric where a point
 * at radius r is 2·atanh(r) from the center: 2·atanh(|a − b| / |1 − āb|). A Möbius map
 * (h2e) keeps it, so a link's length in the layout is its length in the view (culling.ts:
 * the bound on a child's distance from the center, 2026-12-02).
 */
export function hyperbolicDistance(a:C, b:C) : number
{
    const dr = a.re - b.re, di = a.im - b.im
    const cr = 1 - (a.re * b.re + a.im * b.im), ci = -(a.re * b.im - a.im * b.re)
    const q = Math.sqrt(dr * dr + di * di) / Math.sqrt(cr * cr + ci * ci)
    return 2 * Math.atanh(Math.min(q, 1 - 1e-12))
}

/**
 * The inverse of h2e: the disk point z of the view back to the untransformed plane:
 * w = (θz + P) / (P̄θz + 1) ⇔ z = θ̄ (w − P) / (1 − P̄ w), i.e. h2e with P' = −θ̄P and θ' = θ̄.
 * (Until 2026-12-02 the two were swapped, unused then; the pinch's anchors use it.)
 */
/**
 * The translation P that, with the rotation θ, maps the layout point z to the disk point b:
 * h2e({ P, θ }, z) = b. From (θz + P) / (P̄θz + 1) = b with w = θz: P − (bw)P̄ = b − w, two
 * linear equations in P's parts (determinant 1 − |bw|² > 0 inside the disk). A drag keeps
 * the point under the pointer with it (interaction-layer.ts): exact for any step, where
 * compose(state, shift(state, a, b)).P drops the rotation of the composition.
 */
export function translationTo(θ:C, z:C, b:C) : C
{
    const wr = θ.re * z.re - θ.im * z.im, wi = θ.re * z.im + θ.im * z.re
    const cr = b.re * wr - b.im * wi, ci = b.re * wi + b.im * wr
    const dr = b.re - wr, di = b.im - wi
    const det = 1 - cr * cr - ci * ci
    return { re: ((1 + cr) * dr + ci * di) / det, im: (ci * dr + (1 - cr) * di) / det }
}

export function e2h(t:T, z:C) : C
{
    return h2e(makeT(Cneg(CmulC(Ccon(t.θ), t.P)), Ccon(t.θ)), z)
}

// --- the hyperboloid model (docs/dev/interaction/PINCH.md section 3): a disk point as a vector
// (x, y, t) with ⟨X, X⟩ = x² + y² − t² = −1. Isometries are linear there, so a normalized
// linear combination of points is a hyperbolic barycenter that moves with the points.
export type Hyperboloid = [number, number, number]
export function toHyperboloid(m:C) : Hyperboloid {
    const s = 1 - (m.re * m.re + m.im * m.im)
    return [2 * m.re / s, 2 * m.im / s, (1 + m.re * m.re + m.im * m.im) / s]
}
export function fromHyperboloid(X:Hyperboloid) : C {
    return { re: X[0] / (1 + X[2]), im: X[1] / (1 + X[2]) }
}
export const minkowski = (a:Hyperboloid, b:Hyperboloid)=> a[0] * b[0] + a[1] * b[1] - a[2] * b[2]
/**
 * The weights w with w₀X₀ + w₁X₁ + w₂X₂ = P (Cramer's rule), or null when the three
 * points are (nearly) dependent.
 */
export function hyperboloidWeights(X:Hyperboloid[], P:Hyperboloid) : number[] | null {
    const [a, b, c] = X
    const det = (m:number[][])=> m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    const M = [[a[0], b[0], c[0]], [a[1], b[1], c[1]], [a[2], b[2], c[2]]]
    const D = det(M)
    if (Math.abs(D) < 1e-9) return null
    const col = (i:number)=> M.map((row, r)=> row.map((v, j)=> j === i ? P[r] : v))
    return [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D]
}
/** The normalized combination Σ wᵢXᵢ as a disk point, or null when it is not a point of the hyperboloid (not timelike). */
export function hyperboloidMix(X:Hyperboloid[], w:number[]) : C | null {
    const V:Hyperboloid = [0, 0, 0]
    for (let i = 0; i < X.length; i++) { V[0] += w[i] * X[i][0]; V[1] += w[i] * X[i][1]; V[2] += w[i] * X[i][2] }
    const q = -minkowski(V, V)
    if (!(q > 1e-12) || V[2] <= 0) return null
    const s = 1 / Math.sqrt(q)
    return fromHyperboloid([V[0] * s, V[1] * s, V[2] * s])
}

export function compose(t1:T, t2:T) : T
{
    var divisor = CaddC(CmulC(t2.θ, CmulC(t1.P, Ccon(t2.P))), one)
    var θ = CdivC(CaddC(CmulC(t1.θ, t2.θ), CmulC(t1.θ, CmulC(Ccon(t1.P), t2.P))), divisor)
    return ({
        P: CdivC(CaddC(CmulC(t2.θ, t1.P), t2.P), divisor),
        θ: setR(θ, 1),
        λ:null
    })
}

export function shift(h:T, s:C, e:C) : T
{
    var p = h2e(h, { re:0, im:0 })
    var a = h2e(makeT(Cneg(p), one), s)
    var esuba = CsubC(e, a)
    var aec = Ccon(CmulC(a, e))
    var divisor = 1 - Math.pow(CktoCp(CmulC(a, e)).r, 2)
    var b = {
        re: CmulC(esuba, CaddC(one, aec)).re / divisor,
        im: CmulC(esuba, CsubC(one, aec)).im / divisor
    }
    return compose(makeT(Cneg(p), one), makeT(b, one))
}

/**
 * The center of the circle through a and b on which the origin has the power p
 * (|c|² − r² = p): p = 1 (the default) the circle orthogonal to the unit circle, the
 * hyperbolic geodesic; p = −1 the circle through two opposite points of it (a great
 * circle of the sphere, stereographically; projection/bend.ts).
 */
export function arcCenter(a:C, b:C, p = 1)
{
    var d = a.re * b.im - b.re * a.im
    var br = CktoCp(b).r
    var ar = CktoCp(a).r
    var numerator = CsubC(CmulR(a, p + br*br), CmulR(b, p + ar*ar))
    return { c:CmulC({ re:0, im:1 }, CdivR(numerator, 2*d)), d:d }
}

export function lengthDilledation(p:C) : number
{
    // √(1 − r²) (until 2026-12-05 as sin(acos(r)): two transcendental calls per
    // transformed node and frame for the same value)
    const r2 = p.re * p.re + p.im * p.im
    return r2 >= 1 ? 0 : Math.sqrt(1 - r2)
}

//----------------------------------------------------------------------------------------

export type R2 = { x:number, y:number }
export type Ck = { re:number, im:number }
export type Cp = { θ:number, r:number }
export type C  = Ck

       var R2toArr =     (p:R2)=>           ([ p.x,                            p.y ])
       var R2assignR2 =  (a, b)=>           {  a.x=b.x;                        a.y=b.y; return a; }
       var R2toC =       (p:R2)=>           ({ re:p.x,                         im:p.y })
       var R2neg =       (p:R2)=>           ({ x:-p.x,                         y:-p.y })
       var R2addR2 =     (a:R2, b:R2)=>     ({ x:a.x + b.x,                    y:a.y + b.y })
       var R2subR2 =     (a:R2, b:R2)=>     ({ x:a.x - b.x,                    y:a.y - b.y })
       var R2mulR =      (p:R2, s:number)=> ({ x:p.x * s,                      y:p.y * s })
       var R2divR =      (p:R2, s:number)=> ({ x:p.x / s,                      y:p.y / s })

export var CktoCp =      (k:Ck)=>           ({ θ:Math.atan2(k.im, k.re),       r:Math.sqrt(k.re*k.re + k.im*k.im) })
export var CptoCk =      (p:Cp)=>           ({ re:p.r*Math.cos(p.θ),           im:p.r*Math.sin(p.θ) })

       var CktoArr =     (p:Ck)=>           ([ p.re,                           p.im ])
       var CkassignCk =  (a:Ck, b:Ck)=>     {  a.re=b.re;                      a.im=b.im; return a; }
       var CktoR2 =      (p:Ck)=>           ({ x:p.re,                         y:p.im })
       var Ckneg =       (p:Ck)=>           ({ re:-p.re,                       im:-p.im })
       var Ckcon =       (p:Ck)=>           ({ re:p.re,                        im:-p.im })
       var CkaddC =      (a:Ck, b:Ck)=>     ({ re:a.re + b.re,                 im:a.im + b.im })
       var CksubCk =     (a:Ck, b:Ck)=>     ({ re:a.re - b.re,                 im:a.im - b.im })
       var CkmulR =      (p:Ck, s:number)=> ({ re:p.re * s,                    im:p.im * s })
       var CkmulCk =     (a:Ck, b:Ck)=>     ({ re:a.re * b.re - a.im * b.im,   im:a.im * b.re + a.re * b.im })
       var Ckpow =       (a:number)=>       ({ re:Math.cos(a),                 im:Math.sin(a) })
       var CkdivR =      (p:Ck, s:number)=> ({ re:p.re / s,                    im:p.im / s })
       var CkdivCk =     (a:Ck, b:Ck)=>     CkdivCkImpl2(a, b)
       var Cklog =       (a:Ck)=>           CptoCk(Cplog(CktoCp(a)))


       var CpmulCp =     (a:Cp, b:Cp)=>     CktoCp({ re:a.r*b.r * Math.cos(a.θ+b.θ), im:a.r*b.r * Math.sin(a.θ+b.θ) })
       var CpdivCp =     (a:Cp, b:Cp)=>     CktoCp({ re:a.r/b.r * Math.cos(a.θ-b.θ), im:a.r/b.r * Math.sin(a.θ-b.θ) })
       var Cplog =       (a:Cp)=>           CplogImpl(a)
       var CtoArr =      CktoArr
export var CassignC =    CkassignCk
       var CtoR2 =       CktoR2
export var Cneg =        Ckneg
       var Ccon =        Ckcon
export var CaddC =       CkaddC
export var CsubC =       CksubCk
export var CmulR =       CkmulR
       var CmulC =       CkmulCk
export var Cpow =        Ckpow
export var Clog =        Cklog
       var CdivC =       CkdivCk
export var CdivR =       CkdivR

export var ArrtoC =      (p:number[])=>     ({ re:p[0],                        im:p[1] })
       var ArrtoR2 =     (p:number[])=>     ({ x:p[0],                         y:p[1]  })
export function ArrAddR(p:[number, number], s:number) : [number,number] { return [ p[0] + s, p[1] + s ] }
       function ArrDivR(p:[number, number], s:number) : [number,number] { return [ p[0] / s, p[1] / s ] }

        function CkdivCkImpl(a:Ck, b:Ck)
        {
            var dn = b.re * b.re + b.im * b.im
            var r = {
                re:(a.re * b.re + a.im * b.im) / dn,
                im:(a.im * b.re - a.re * b.im) / dn
            }
            if (isNaN(r.re)) { r.re = 0 }
            if (isNaN(r.im)) { r.im = 0 }
            return r
        }

        function CkdivCkImpl2(a:Ck, b:Ck)
        {
            var ap = CktoCp(a)
            var bp = CktoCp(b)
            return {
                re:ap.r/bp.r * Math.cos(ap.θ-bp.θ),
                im:ap.r/bp.r * Math.sin(ap.θ-bp.θ)
            }
        }

        function CplogImpl(a:Cp)
        {
            if (isFinite(Math.log(a.r)))
                return { r:Math.log(a.r), θ:a.θ }
            else
                return { r:0, θ:0 }
        }


export var CtoStr = (c:C)=> `${c.re} ${c.im}`