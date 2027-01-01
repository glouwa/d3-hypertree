import { N } from '../data/n'

// Appearing, disappearing and moving labels, for the label layers that place labels
// away from their node (the label layer's types labels-force and labels-placed; layer
// option transition):
//   - every label has an opacity, 0..1: a label that is shown fades in from 0, a label no
//     longer shown fades out and is drawn until it reaches 0; its size stays (until
//     2026-12-12 a label grew from size 0 and shrank to 0 instead)
//   - the drawn offset of a label from its node follows the computed one smoothly
//     (relative to the node: while dragging, labels still follow their node)
//   - while anything fades or moves, the layer is redrawn on every animation frame (also
//     without interaction)

// ms of fading in and out (the user's choice, 2026-12-12; until then 250)
export const DEFAULT_TRANSITION = 500
const FOLLOW = 70          // ms: time constant of the drawn offset following the computed one
const MAX_SPEED = .0435    // em of the labels' font per ms: a label that changes its place glides there
const MAX_DT = 50          // ms: a longer pause (no updates) ...
const IDLE_DT = 16         // ms: ... counts as one frame
// em of the labels' font: a drawn offset this near its target snaps to it (the exponential
// approach never ends by itself; about a third of a pixel at a 13 px font)
const SNAP = .022
// the labels' font in disk units when the layer gives none
const NO_FONT = .023

interface LabelState {
    a:    number,               // opacity 0..1, linear in time (opacity() eases it)
    show: boolean,              // shown (fades in) or not (fades out)
    instant?: boolean,          // shown as instant (see instant below): it also goes at once
    fresh?: boolean,            // came in this frame and fades in: its opacity is at its first step
    tx:   number, ty: number,   // offset from the node: computed by the layer
    dx:   number, dy: number,   // offset from the node: drawn
}

const ease = (a:number)=> a * a * (3 - 2 * a)

export class LabelTransitions
{
    private states = new Map<N, LabelState>()
    private last = 0            // time of the last advance
    private dt = 0
    private frame = 0           // pending animation frame
    private moving = false

    /**
     * duration: ms of fading in and out (0: none)
     * redraw:   draws the layer (called on animation frames while anything moves)
     * active:   false while the layer is hidden: no frames
     * busy:     true while the view moves (dragging, pinching, the wheel, an animation):
     *           the hypertree draws every frame anyway, no frames of our own (they ran
     *           the relaxation and the join a second time per frame, and after the
     *           interaction's end the hypertree draws a frame that continues here)
     * instant:  labels without animation (a function of the node; the label layers animate
     *           every label): opaque and in place at once, gone at once
     * font:     the labels' font in disk units (label-geometry.ts labelFont): the speed and
     *           the snap are relative to it, the same on every disk size
     */
    constructor(private duration:()=> number, private redraw:()=> void, private active:()=> boolean,
                private busy:()=> boolean = ()=> false, private instant:(n:N)=> boolean = ()=> false,
                private font:()=> number = ()=> NO_FONT) {}

    private get animated() { return this.duration() > 0 }

    /**
     * Starts a frame: the shown labels fade in, the others fade out. A label fading out is
     * dropped when it reaches 0 or its node is no longer visible (its position is no
     * longer updated). Returns the labels to draw: the shown ones (their order), then
     * the ones fading out.
     */
    advance(shown:N[], visible:(n:N)=> boolean) : N[] {
        const now = performance.now()
        const gap = this.last ? now - this.last : 0
        this.dt = gap > MAX_DT ? IDLE_DT : gap
        this.last = now
        this.moving = false
        const step = this.animated ? this.dt / this.duration() : 1
        const isShown = new Set(shown)
        for (const n of shown) {
            const instant = this.instant(n)
            const s = this.states.get(n)
            if (s) { s.show = true; s.instant = instant; s.fresh = false; if (instant) s.a = 1 }
            else this.states.set(n, { a: this.animated && !instant ? 0 : 1, show: true, instant, fresh: this.animated && !instant, tx: NaN, ty: NaN, dx: NaN, dy: NaN })
        }
        const leaving:N[] = []
        for (const [n, s] of this.states) {
            if (!isShown.has(n)) { s.show = false; if (s.instant) s.a = 0 }
            s.a = Math.max(0, Math.min(1, s.a + (s.show ? step : -step)))
            if (s.show ? s.a < 1 : s.a > 0) this.moving = true
            if (!s.show) {
                if (s.a <= 0 || !visible(n)) this.states.delete(n)
                else leaving.push(n)
            }
        }
        return leaving.length ? shown.concat(leaving) : shown
    }

    /** The opacity of a label, eased: 0 (not visible) .. 1 (opaque). */
    opacity(n:N) : number {
        const s = this.states.get(n)
        return s ? ease(s.a) : 1
    }

    /**
     * Whether a label came in this frame and fades in: its opacity is at its first step, a few
     * percent at most (a frame's time of the fade's duration, eased).
     */
    fresh(n:N) : boolean {
        const s = this.states.get(n)
        return !!s && !!s.fresh && s.show
    }

    /**
     * The opacity as the inline style of the label's text (its box and its background take it
     * from the text; its leader line does not fade): null for an opaque label, no style
     * written.
     */
    opacityStyle(n:N) : number | null {
        const o = this.opacity(n)
        return o < 1 ? o : null
    }

    /** Whether a label fades in ('in'), fades out ('out', no longer shown) or neither (null). */
    fading(n:N) : 'in' | 'out' | null {
        const s = this.states.get(n)
        return !s ? null : !s.show ? 'out' : s.a < 1 ? 'in' : null
    }

    /** The offset computed in the last frame (undefined for a new label). */
    target(n:N) : { dx:number, dy:number } | undefined {
        const s = this.states.get(n)
        return s && !isNaN(s.tx) ? { dx: s.tx, dy: s.ty } : undefined
    }

    /**
     * Sets the computed offset of a label from its node (undefined: keep the last one,
     * e.g. for a label fading out) and returns the offset to draw, which follows it
     * smoothly (a new label starts at its computed offset).
     */
    follow(n:N, tx?:number, ty?:number) : { dx:number, dy:number } {
        const s = this.states.get(n)
        if (!s) return { dx: tx || 0, dy: ty || 0 }
        if (tx !== undefined) { s.tx = tx; s.ty = ty }
        if (isNaN(s.dx) || !this.animated || s.instant) { s.dx = s.tx; s.dy = s.ty }
        else {
            // exponentially toward the target, but not faster than MAX_SPEED (a far jump,
            // e.g. to another place, would otherwise start with a big step)
            const f = 1 - Math.exp(-this.dt / FOLLOW)
            const em = this.font() || NO_FONT
            let mx = (s.tx - s.dx) * f, my = (s.ty - s.dy) * f
            const len = Math.hypot(mx, my), max = MAX_SPEED * em * this.dt
            if (len > max) { mx *= max / len; my *= max / len }
            s.dx += mx
            s.dy += my
            if (Math.abs(s.tx - s.dx) + Math.abs(s.ty - s.dy) > SNAP * em) this.moving = true
            else { s.dx = s.tx; s.dy = s.ty }
        }
        return { dx: s.dx, dy: s.dy }
    }

    /** Ends a frame: while anything moves, the layer is drawn again on the next frame. */
    finish() {
        if (!this.moving || this.frame || typeof requestAnimationFrame === 'undefined') return
        if (this.busy()) return         // the next frame comes anyway (see busy)
        this.frame = requestAnimationFrame(()=> {
            this.frame = 0
            if (!this.active()) return
            // the hypertree updated the layer in this frame anyway
            if (performance.now() - this.last < 8) { this.moving = true; this.finish(); return }
            this.redraw()
        })
    }
}
