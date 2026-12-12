// The navigation state: the Möbius transformation {P, θ, λ} of the disk onto itself
// that dragging, pinching, the wheel and goto change (an isometry, the same for every
// projection). The layout, the filter and the projection read it; the projection
// (projection/) then maps the transformed disk onto the screen. The gestures are the
// interaction layer's (interaction-layer.ts: it changes state.P and calls onDragλ);
// where the pointer may act is navigation.bounds.pointerRadius
// (docs/dev/config/CONFIG-TYPES.md).
import { N }                                     from '../data/n'
import { T, C }                                  from '../geometry/hyperbolic-math'
import { h2e, h2eInto, lengthDilledation }       from '../geometry/hyperbolic-math'
import { TransformationCache }                   from '../filter/frame-cache'
export { TransformationCache }                   from '../filter/frame-cache'
import { registerTypedFamily }                   from '../config/typed'

export interface Transformation<OT>
{
    state:          T,                      // { P, θ, λ }: the view
    cache:          TransformationCache,    // the frame's center node and paths (filter/frame-cache.ts)

    transformPoint: (n:C)=> C,              // a disk position after the navigation
    // the same written into out, without allocating (the filter, for every visited node
    // and frame; optional: without it the filter copies transformPoint's result)
    transformPointInto?: (n:C, out:C)=> C,
    transformDist:  (p:C)=> number,         // the display scale at a transformed position (distScale)

    onDragλ:        (l:number)=> void,      // a new zoom (the wheel, pinch, gotoλ)
}

export class HyperbolicTransformation implements Transformation<N>
{
    cache: TransformationCache = new TransformationCache()
    state: T

    constructor(tp:T)  { this.state = tp }

    transformPoint = (p:C)=> h2e(this.state, p)
    transformPointInto = (p:C, out:C)=> h2eInto(this.state, p, out)
    transformDist =  (p:C)=> lengthDilledation(p)
    onDragλ =        (l:number)=> this.state.λ = l
}

// navigation.transformation, a typed option (config/typed.ts): { type: 'hyperbolic' }
// (the Möbius transformation, default), a registered name, or an own factory
// (start)=> Transformation as the type. (Until 2026-11-29 also 'pan', an euclidean
// panning and zooming of the plane: it fitted only the disk projections and none of the
// rim's scaling; removed.)
export type TransformationFactory = (start:T)=> Transformation<N>
export const transformationTypes : { [name:string]: { new(start:T): Transformation<N> } } = {
    hyperbolic: HyperbolicTransformation,
}
export function registerTransformation(name:string, cls:{ new(start:T): Transformation<N> }) {
    transformationTypes[name] = cls
}
/** The transformation of navigation.transformation's type, starting at start. */
export function createTransformation(type:string | TransformationFactory, start:T) : Transformation<N> {
    if (typeof type === 'function') return type(start)
    return new (transformationTypes[type] || HyperbolicTransformation)(start)
}
registerTypedFamily('navigation.transformation', {
    base:        [],
    types:       ()=> Object.fromEntries(Object.keys(transformationTypes).map(k=> [k, {}])),
    isTypeValue: v=> typeof v === 'string' || typeof v === 'function',
})
