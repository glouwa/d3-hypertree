import { C, h2e, e2h, one, Cneg, maxR } from '../../geometry/hyperbolic-math'
import { toHyperboloid, hyperboloidWeights, hyperboloidMix } from '../../geometry/hyperbolic-math'
import { PinchContext, PinchFactory, dist, nearestUnculled } from './pinch'
import { AnchorPinch, PinchAnchor, turnOf } from './anchor-pinch'

// Mode points: the anchor under each finger is the touched point itself, as a mix of its
// three nearest nodes in layout coordinates (the hyperboloid barycenter with weights fixed
// at the touch; docs/dev/interaction/PINCH.md sections 2 and 3). Degenerate (three nodes near one
// line, the point far outside their triangle): the point as a rigid offset from its
// nearest node. Fewer than three visible nodes: the nearest node, as mode nodes.

function pointAnchor(ctx:PinchContext, m:C) : PinchAnchor | null {
    const near = nearestUnculled(ctx.unculledNodes, m, 3)
    if (!near.length) return null
    if (near.length < 3) return { nodes: [near[0]], w: [1], offset: null }
    const p = e2h(ctx.transformation.state, m)                    // the touched point, untransformed
    // (their positions in the layout's coordinates as they are now)
    for (const n of near) ctx.hypertree.layoutChain(n, ctx.transformation.state.λ)
    const X = near.map(n=> toHyperboloid(n.layout.z))
    // the mix only for a point inside the triangle (all weights positive and bounded):
    // three nodes near one geodesic give huge weights of both signs, exact at this λ and
    // far off at the next one
    const w = hyperboloidWeights(X, toHyperboloid(p))
    if (w && w.every(x=> x > -1e-3 && x < 1.5)) {
        const back = hyperboloidMix(X, w)
        if (back && dist(back, p) < 1e-6) return { nodes: near, w, offset: null }
    }
    // the offset in the node's own coordinates: the point moved to the node at the center,
    // turned back by the node's turn (anchorLayout's inverse)
    const θ = turnOf(near[0]), q = h2e({ P: Cneg(near[0].layout.z), θ: one, λ: null }, p)
    return { nodes: [near[0]], w: null, offset: { re: q.re * θ.re + q.im * θ.im, im: q.im * θ.re - q.re * θ.im } }
}

// (the fingers clamped to the pointer circle as in the move, anchor-pinch.ts: a pinch may
// begin beyond the disk since 2026-12-04, where e2h has no point of the tree)
export const pointsPinch:PinchFactory = (ctx, m1raw, m2raw)=> {
    const m1 = maxR(m1raw, ctx.pointerRadius), m2 = maxR(m2raw, ctx.pointerRadius)
    const a1 = pointAnchor(ctx, m1), a2 = pointAnchor(ctx, m2)
    return a1 && a2 ? new AnchorPinch(ctx, [a1, a2], m1, m2) : null
}
