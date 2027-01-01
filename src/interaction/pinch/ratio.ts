import { N }                  from '../../data/n'
import { C, maxR, h2e }       from '../../geometry/hyperbolic-math'
import { showNode }           from '../../navigation/origin'
import { Pinch, PinchContext, PinchFactory, dist, midpoint, nearestUnculled } from './pinch'

// Mode ratio: λ × f^γ, f the finger distance over its start, γ by the fingers' start
// distance in the disk (docs/dev/interaction/PINCH.md section 2). With γ = 1 (until 2026-12-02) the
// nodes under the fingers ran ahead of them when the fingers started close together and
// lagged when they started far apart (the Tree of Life's Mammalia page on a phone: the
// exponent the exact solution of mode nodes implies was .44 at a start distance of .36
// of the radius, .84 at .54, 1.12 at .72, 1.51 at .89, 1.64 at 1.16); a line through
// those points, clamped. An approximation: it ignores where the fingers are.
const PINCH_GAMMA = { perDisk: 1.5, min: .5, max: 1.6 }

// One anchor: the node whose cell the fingers' midpoint hits at the start. It stays the
// same for the whole pinch, and at every move, laid out at the new λ, it is put exactly
// where the fingers' midpoint is now plus an offset. The offset starts as the node's place
// in its cell relative to the midpoint (put on the midpoint at once it would jump) and
// fades to zero (OFFSET_FADE ms): the node glides between the fingers and stays there.
// Until 2026-12-03 it was put back where it had been drawn and the picture shifted from a
// midpoint that only went half way after the fingers on every move, with the rotation of
// the composed shift dropped: the node lagged behind the fingers and drifted.
const OFFSET_FADE = 100                 // ms: the offset's time constant (1/e after this long)
class RatioPinch implements Pinch {
    center:C
    private initDist:number
    private initλ:number
    private γ:number
    private offset:C                    // the node's disk position minus the fingers' midpoint (fades to zero)
    private lastMove:number = performance.now()

    get anchor() { return this.preserving }

    constructor(private ctx:PinchContext, private preserving:N, m1:C, m2:C) {
        this.center = midpoint(m1, m2)
        this.initDist = dist(m1, m2)
        this.initλ = ctx.transformation.state.λ
        this.γ = Math.min(PINCH_GAMMA.max, Math.max(PINCH_GAMMA.min, PINCH_GAMMA.perDisk * this.initDist))
        // (where the node is in the view as it is now, not where the last frame drew it: the
        // first finger may have moved the view since, in the same batch of pointer events)
        ctx.hypertree.layoutChain(preserving, this.initλ)
        const p = h2e(ctx.transformation.state, preserving.layout.z), c = this.between(m1, m2)
        this.offset = { re: p.re - c.re, im: p.im - c.im }
        this.center = c
    }

    move(m1:C, m2:C) {
        const { hypertree:ht, transformation:t } = this.ctx
        const s = t.state
        // Something else moved the view since the last move (navigation.bounds.keepTreeInView
        // held it back): the node is no longer at the midpoint plus the offset. The offset is
        // taken anew from where the node is drawn now (its layout still at the old λ), so the
        // pinch goes on from the view as it is, and fades back to zero from there. Without it
        // every move set the view back to the node under the fingers and the bound pulled it
        // away again, in jumps as λ trembled up and down (the bound lets a growing λ through:
        // view-bounds.ts)
        if (this.setP && (s.P.re !== this.setP.re || s.P.im !== this.setP.im)) {
            ht.layoutChain(this.preserving, s.λ)
            const p = h2e(s, this.preserving.layout.z)
            this.offset = { re: p.re - this.center.re, im: p.im - this.center.im }
        }
        const now = performance.now(), fade = Math.exp(-Math.min(now - this.lastMove, 100) / OFFSET_FADE)
        this.lastMove = now
        this.offset = { re: this.offset.re * fade, im: this.offset.im * fade }
        const f = dist(m1, m2) / this.initDist
        // the pan part of the pinch continues at zoom.min / max, only the zoom stops
        const λ = ht.clampλ(this.initλ * Math.pow(f, this.γ))
        this.center = this.between(m1, m2)

        t.onDragλ(λ)
        const to = maxR({ re: this.center.re + this.offset.re, im: this.center.im + this.offset.im }, this.ctx.pointerRadius)
        showNode(ht, this.preserving, to)                     // the node at the new λ, shown there
        this.setP = { re: s.P.re, im: s.P.im }
        // the next frame's walk starts from the node
        t.cache.centerNode = this.preserving
    }
    private setP:C = null                 // the view's P as the last move set it

    private between(m1:C, m2:C) : C { return pinchMidpoint(m1, m2, this.ctx.pointerRadius) }
}

/**
 * Where the anchor goes, and where it is chosen at the start: halfway between the two pinch
 * points. A finger beyond the pointer circle (navigation.bounds.pointerRadius) is clamped to
 * where the line from the other finger to it enters the circle (clampOnLine): the pinch
 * points stay on the line between the fingers (the user, 2026-12-04). Until that day the
 * fingers' own midpoint was clamped to the circle, which is another point when a finger lies
 * beyond it. The zoom still follows the fingers' own distance. Since 2026-12-04 also the
 * anchor is chosen at this point (before: at the fingers' own midpoint, so a pinch begun
 * near the rim or beyond it chose a node away from where it was then put).
 */
export function pinchMidpoint(m1:C, m2:C, r:number) : C {
    return midpoint(clampOnLine(m1, m2, r), clampOnLine(m2, m1, r))
}

/**
 * p clamped to the circle of radius r along the line toward q: p itself inside the circle,
 * else the first point of the segment p → q in the circle. When that segment misses the
 * circle (both fingers beyond it, on one side; a pinch may begin there since 2026-12-04),
 * the point of the circle nearest to the segment, for p and q alike. It is continuous: as
 * the segment comes to touch the circle, its nearest point becomes the point where it
 * enters. (Until 2026-12-04 the point of the circle nearest to p: the pinch point jumped
 * when the fingers' line came to cross the circle, and the tree with it.)
 */
export function clampOnLine(p:C, q:C, r:number) : C {
    const pp = p.re * p.re + p.im * p.im
    if (pp <= r * r) return p
    const dx = q.re - p.re, dy = q.im - p.im
    const a = dx * dx + dy * dy, b = 2 * (p.re * dx + p.im * dy), c = pp - r * r
    if (a <= 1e-18) return maxR(p, r)
    const disc = b * b - 4 * a * c
    if (disc >= 0) {
        const s = (-b - Math.sqrt(disc)) / (2 * a)          // the first crossing, from p on
        if (s >= 0 && s <= 1) return { re: p.re + s * dx, im: p.im + s * dy }
    }
    // the segment's point nearest to the center, onto the circle
    const t = Math.max(0, Math.min(1, -(p.re * dx + p.im * dy) / a))
    return maxR({ re: p.re + t * dx, im: p.im + t * dy }, r)
}

export const ratioPinch:PinchFactory = (ctx, m1, m2)=> {
    const preserving = nearestUnculled(ctx.unculledNodes, pinchMidpoint(m1, m2, ctx.pointerRadius), 1)[0]
    return preserving ? new RatioPinch(ctx, preserving, m1, m2) : null
}
