import { N }                  from '../../data/n'
import { C, maxR, compose, shift } from '../../geometry/hyperbolic-math'
import { diskPos }            from '../../geometry/cayley'
import { Pinch, PinchContext, PinchFactory, dist, midpoint, nearestUnculled } from './pinch'

// Mode ratio: λ × f^γ, f the finger distance over its start, γ by the fingers' start
// distance in the disk (docs/dev/PINCH.md section 2). With γ = 1 (until 2026-12-02) the
// nodes under the fingers ran ahead of them when the fingers started close together and
// lagged when they started far apart (the Tree of Life's Mammalia page on a phone: the
// exponent the exact solution of mode nodes implies was .44 at a start distance of .36
// of the radius, .84 at .54, 1.12 at .72, 1.51 at .89, 1.64 at 1.16); a line through
// those points, clamped. An approximation: it ignores where the fingers are.
const PINCH_GAMMA = { perDisk: 1.5, min: .5, max: 1.6 }

// One anchor: the node under the fingers' midpoint at the start. After the relayout at the
// new λ it is put back where it was, and the picture follows the fingers' midpoint.
class RatioPinch implements Pinch {
    center:C
    private initDist:number
    private initλ:number
    private γ:number

    get anchor() { return this.preserving }

    constructor(private ctx:PinchContext, private preserving:N, m1:C, m2:C) {
        this.center = midpoint(m1, m2)
        this.initDist = dist(m1, m2)
        this.initλ = ctx.transformation.state.λ
        this.γ = Math.min(PINCH_GAMMA.max, Math.max(PINCH_GAMMA.min, PINCH_GAMMA.perDisk * this.initDist))
    }

    move(m1:C, m2:C) {
        const { hypertree:ht, transformation:t } = this.ctx
        const f = dist(m1, m2) / this.initDist
        // the pan part of the pinch continues at zoom.min / max, only the zoom stops
        const λ = ht.clampλ(this.initλ * Math.pow(f, this.γ))
        const center2 = maxR(midpoint(m1, m2), this.ctx.pointerRadius)

        t.onDragλ(λ)
        ht.updateLayoutPath_(this.preserving)                 // only the path to the center
        t.state.P = compose(t.state, shift(t.state, { re:0, im:0 }, diskPos(this.preserving))).P
        t.state.P = compose(t.state, shift(t.state, this.center, center2)).P

        this.center = midpoint(this.center, center2)
    }
}

export const ratioPinch:PinchFactory = (ctx, m1, m2)=> {
    const preserving = nearestUnculled(ctx.unculledNodes, midpoint(m1, m2), 1)[0]
    return preserving ? new RatioPinch(ctx, preserving, m1, m2) : null
}
