// Where a node is shown, also when it is far from the layout's origin.
//
// A node's position in the layout's coordinates (n.layout.z) holds only near the origin: the
// disk's float numbers end at about 19 hyperbolic units (layouts.ts MAX_R). The way from one
// node to another along the tree does not end: a child sits at s in its parent's own
// coordinates, and its own coordinates are not turned there (layouts.ts), so the map from a
// node's own coordinates to another node's is the product of one translation T(±s) per link
// of the tree path between them. As matrices of SU(1,1), w -> (a·w + b) / (b̄·w + ā) with
// |a|² − |b|² = 1, the product keeps every distance: |a| grows as e^(d/2), the distance of the
// image of 0 from 0 is d = 2·ln(|a| + |b|), its direction arg(a·b). A tree path stays near
// the geodesic between its ends, so the products do not cancel.
//
// The links (layout.sre, sim) are read as the layout's rule left them: the caller places the
// path's nodes for the zoom first (ht.layoutChain).
import { N }                    from '../data/n'
import { C }                    from '../geometry/hyperbolic-math'

/** A Möbius map of the disk as a matrix of SU(1,1): w -> (a·w + b) / (b̄·w + ā). */
export interface Mob { ar:number, ai:number, br:number, bi:number }

export const IDENTITY : Mob = { ar: 1, ai: 0, br: 0, bi: 0 }

/** X∘Y */
export function mobMul(X:Mob, Y:Mob) : Mob {
    // a = a1·a2 + b1·conj(b2), b = a1·b2 + b1·conj(a2)
    return {
        ar: X.ar * Y.ar - X.ai * Y.ai + X.br * Y.br + X.bi * Y.bi,
        ai: X.ar * Y.ai + X.ai * Y.ar + X.bi * Y.br - X.br * Y.bi,
        br: X.ar * Y.br - X.ai * Y.bi + X.br * Y.ar + X.bi * Y.ai,
        bi: X.ar * Y.bi + X.ai * Y.br + X.bi * Y.ar - X.br * Y.ai,
    }
}

/** The translation T(sign·s): the center to sign·s. */
export function translation(sre:number, sim:number, sign:number) : Mob {
    const k = 1 / Math.sqrt(1 - (sre * sre + sim * sim))
    return { ar: k, ai: 0, br: sign * sre * k, bi: sign * sim * k }
}

/** The view w -> T(P)(θ·w) (θ a unit number). */
export function viewMob(P:C, θ:C) : Mob {
    // T(P)·Rot(θ): a = k·h, b = k·P·h̄, h = √θ
    const k = 1 / Math.sqrt(1 - (P.re * P.re + P.im * P.im))
    const φ = Math.atan2(θ.im, θ.re) / 2, hr = Math.cos(φ), hi = Math.sin(φ)
    return { ar: k * hr, ai: k * hi, br: k * (P.re * hr + P.im * hi), bi: k * (P.im * hr - P.re * hi) }
}

/** The image of 0 (near the rim only as exact as the disk's numbers). */
export function mobAt0(M:Mob) : C {
    // b / ā
    const d = M.ar * M.ar + M.ai * M.ai
    return { re: (M.br * M.ar - M.bi * M.ai) / d, im: (M.bi * M.ar + M.br * M.ai) / d }
}

/** The hyperbolic distance of the image of 0 from 0, exact at any distance. */
export function mobDist(M:Mob) : number {
    return 2 * Math.log(Math.hypot(M.ar, M.ai) + Math.hypot(M.br, M.bi))
}

/** The direction of the image of 0 seen from 0 (an angle). */
export function mobDir(M:Mob) : number {
    // arg(b / ā) = arg(a·b)
    return Math.atan2(M.ar * M.bi + M.ai * M.br, M.ar * M.br - M.ai * M.bi)
}

/** The nodes of the tree path from a to b: a, its ancestors up to the common one, down to b. */
export function treePath(a:N, b:N) : N[] {
    const up:N[] = [], down:N[] = []
    while (a.depth > b.depth) { up.push(a); a = a.parent }
    while (b.depth > a.depth) { down.push(b); b = b.parent }
    while (a !== b) { up.push(a); down.push(b); a = a.parent; b = b.parent }
    up.push(a)
    for (let i = down.length - 1; i >= 0; i--) up.push(down[i])
    return up
}

/** The map from the own coordinates of path[j] to those of path[j − 1] (one link). */
export function stepMob(path:N[], j:number) : Mob {
    const p = path[j - 1], q = path[j]
    if (q === p.parent) { const L = <any>p.layout; return translation(L.sre, L.sim, -1) }
    const L = <any>q.layout
    return translation(L.sre, L.sim, 1)
}

/** seed ∘ (the map from the own coordinates of path[last] to those of path[0]). */
export function alongPath(seed:Mob, path:N[]) : Mob {
    let M = seed
    for (let j = 1; j < path.length; j++) M = mobMul(M, stepMob(path, j))
    return M
}
