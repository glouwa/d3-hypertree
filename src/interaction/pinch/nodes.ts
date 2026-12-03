import { C }                  from '../../geometry/hyperbolic-math'
import { PinchContext, PinchFactory, nearestUnculled } from './pinch'
import { AnchorPinch, PinchAnchor } from './anchor-pinch'

// Mode nodes: the anchor under each finger is the node nearest to it at the touch (the
// visible node whose voronoi cell the finger is in). docs/dev/PINCH.md section 2.

/** The node anchor under the disk point m, or null without visible nodes. */
export function nodeAnchor(ctx:PinchContext, m:C) : PinchAnchor | null {
    const n = nearestUnculled(ctx.unculledNodes, m, 1)[0]
    return n ? { nodes: [n], w: [1], offset: null } : null
}

export const nodesPinch:PinchFactory = (ctx, m1, m2)=> {
    const a1 = nodeAnchor(ctx, m1), a2 = nodeAnchor(ctx, m2)
    return a1 && a2 ? new AnchorPinch(ctx, [a1, a2], m1, m2) : null
}
