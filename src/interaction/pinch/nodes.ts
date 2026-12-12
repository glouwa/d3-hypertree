import { C, maxR }            from '../../geometry/hyperbolic-math'
import { PinchContext, PinchFactory, nearestUnculled } from './pinch'
import { AnchorPinch, PinchAnchor } from './anchor-pinch'

// Mode nodes: the anchor under each finger is the node nearest to it at the touch (the
// visible node whose voronoi cell the finger is in). docs/dev/interaction/PINCH.md section 2.

/** The node anchor under the disk point m, or null without visible nodes. */
export function nodeAnchor(ctx:PinchContext, m:C) : PinchAnchor | null {
    const n = nearestUnculled(ctx.unculledNodes, m, 1)[0]
    return n ? { nodes: [n], w: [1], offset: null } : null
}

// (the fingers clamped to the pointer circle as in the move, anchor-pinch.ts: a pinch may
// begin beyond the disk since 2026-12-04)
export const nodesPinch:PinchFactory = (ctx, m1raw, m2raw)=> {
    const m1 = maxR(m1raw, ctx.pointerRadius), m2 = maxR(m2raw, ctx.pointerRadius)
    const a1 = nodeAnchor(ctx, m1), a2 = nodeAnchor(ctx, m2)
    return a1 && a2 ? new AnchorPinch(ctx, [a1, a2], m1, m2) : null
}
