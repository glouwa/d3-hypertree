import { C }                  from '../../geometry/hyperbolic-math'
import { PinchOptions }       from '../../config/schema'
import { Pinch, PinchContext, PinchFactory } from './pinch'
import { ratioPinch }         from './ratio'
import { nodesPinch }         from './nodes'
import { pointsPinch }        from './points'

export type { Pinch, PinchContext, PinchFactory } from './pinch'

// interaction.pinch.mode → its variant (one file each in this folder; docs/dev/interaction/PINCH.md)
const VARIANTS : Record<PinchOptions['mode'], PinchFactory> = {
    ratio:  ratioPinch,
    nodes:  nodesPinch,
    points: pointsPinch,
}

/**
 * The pinch of ctx.options.mode, started at the second finger's touch (m1 the first finger,
 * m2 the second). A variant that cannot start (no anchors) falls back to ratio; null
 * only without visible nodes.
 */
export function createPinch(ctx:PinchContext, m1:C, m2:C) : Pinch | null {
    return VARIANTS[ctx.options.mode](ctx, m1, m2) || ratioPinch(ctx, m1, m2)
}
