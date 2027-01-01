import { N }                  from '../../data/n'
import { C, maxR, h2e, e2h, one } from '../../geometry/hyperbolic-math'
import { hyperboloidMix, toHyperboloid } from '../../geometry/hyperbolic-math'
import { viewAt }             from '../../navigation/origin'
import { Pinch, PinchContext, dist, midpoint, nearestUnculled } from './pinch'

// The solver of the two exact variants, nodes (nodes.ts) and points (points.ts): they differ
// only in their anchors.

/**
 * An anchor: the nodes the touched point is a mix of (one for nodes, three for points) with
 * the weights on their hyperboloid vectors, or, when the mix is degenerate, a rigid
 * hyperbolic offset from the first node.
 */
export interface PinchAnchor { nodes:N[], w:number[] | null, offset:C | null }

/** The anchor's point in layout coordinates, from its nodes' current layout positions. */
export function anchorLayout(a:PinchAnchor) : C {
    if (a.w) { const p = hyperboloidMix(a.nodes.map(n=> toHyperboloid(n.layout.z)), a.w); if (p) return p }
    const z = a.nodes[0].layout.z
    return a.offset ? h2e({ P: z, θ: turnOf(a.nodes[0]), λ: null }, a.offset) : z
}

/**
 * How a node's own coordinates are turned in the layout's (1 for a layout that keeps none,
 * layout/layouts.ts): an offset from a node is kept in the node's own coordinates, so it
 * stays the same point of the tree when the layout's origin moves.
 */
export function turnOf(n:N) : C {
    const L = <any>n.layout
    return L.θre === undefined ? one : { re: L.θre, im: L.θim }
}

// Two fingers at the disk points m1, m2: λ so that the anchors are as far apart on the
// screen as the fingers (a secant search on log λ, the chains of the anchors' nodes laid out
// for every candidate), P so that the anchors' midpoint lies under the fingers' midpoint
// (anchor 'midpoint') or the first anchor under the first finger ('first'). The rotation
// stays. The change of λ per move is bounded (× 1.3) and clamped to the zoom bounds; there
// the picture slides under the fingers.
export class AnchorPinch implements Pinch {
    center:C
    private lastDist:number
    // the highlighted node while pinching: the one whose cell the fingers' midpoint hits at
    // the start, as in mode ratio (the user, 2026-12-03; for an hour the first anchor's node)
    readonly anchor:N

    constructor(private ctx:PinchContext, private anchors:[PinchAnchor, PinchAnchor], m1:C, m2:C) {
        this.center = midpoint(m1, m2)
        this.lastDist = dist(m1, m2)
        this.anchor = nearestUnculled(ctx.unculledNodes, this.center, 1)[0] || anchors[0].nodes[0]
    }

    move(m1raw:C, m2raw:C) {
        const { hypertree:ht, transformation:T, pointerRadius } = this.ctx
        const [A1, A2] = this.anchors
        const m1 = maxR(m1raw, pointerRadius), m2 = maxR(m2raw, pointerRadius)
        const dF = dist(m1, m2)
        const first = this.ctx.options.anchor === 'first'
        const chains = [...new Set([...A1.nodes, ...A2.nodes])]
        const evaluate = (λ:number)=> {
            for (const n of chains) ht.layoutChain(n, λ)
            const a1 = anchorLayout(A1), a2 = anchorLayout(A2)
            const S = { P: T.state.P, θ: T.state.θ, λ }
            const v1 = h2e(S, a1), v2 = h2e(S, a2)
            const from = first ? v1 : midpoint(v1, v2), to = first ? m1 : midpoint(m1, m2)
            // the view that shows the layout point now at `from` at `to` (the picture not
            // turned at the root: navigation/origin.ts)
            const V = viewAt(ht, e2h(S, from), to, λ)
            const S2 = { P: V.P, θ: V.θ, λ }
            return { P: V.P, θ: V.θ, f: dist(h2e(S2, a1), h2e(S2, a2)) - dF }
        }
        const λ0 = T.state.λ
        const clampλ = (λ:number)=> ht.clampλ(Math.min(λ0 * 1.3, Math.max(λ0 / 1.3, λ)))
        let λa = λ0, fa = evaluate(λa).f
        let λb = clampλ(λ0 * dF / this.lastDist)
        if (λb === λa) λb = clampλ(λ0 * (fa < 0 ? 1.05 : 1 / 1.05))
        let fb = evaluate(λb).f
        let best = Math.abs(fa) < Math.abs(fb) ? { λ: λa, f: fa } : { λ: λb, f: fb }
        for (let i = 0; i < 3 && Math.abs(best.f) > 1e-4 && Math.abs(fb - fa) > 1e-9 && λb !== λa; i++) {
            const xa = Math.log(λa), xb = Math.log(λb)
            const λn = clampλ(Math.exp(xb - fb * (xb - xa) / (fb - fa)))
            if (λn === λb) break
            const fn = evaluate(λn).f
            λa = λb; fa = fb; λb = λn; fb = fn
            if (Math.abs(fn) < Math.abs(best.f)) best = { λ: λn, f: fn }
        }
        const fin = evaluate(best.λ)                     // the chains and P at the chosen λ
        if (!isFinite(best.λ) || !isFinite(fin.P.re) || !isFinite(fin.P.im)) { evaluate(λ0); return }   // (no solution: the view stays)
        T.onDragλ(best.λ)
        T.state.P = fin.P
        T.state.θ = fin.θ
        // the next frame's walk starts from the first anchor's node, whose chain has the new λ
        T.cache.centerNode = A1.nodes[0]
        this.lastDist = dF
        this.center = midpoint(m1, m2)
    }
}
