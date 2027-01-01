import * as d3                    from 'd3'
import { ILayer, ILayerArgs, LayerContext, LayerType } from '../view/layer'
import { N }                      from '../data/n'
import { C, maxR }                from '../geometry/hyperbolic-math'
import { CktoCp, ArrtoC }         from '../geometry/hyperbolic-math'
import { CsubC }                  from '../geometry/hyperbolic-math'
import { e2h }                    from '../geometry/hyperbolic-math'
import { diskPos }                from '../geometry/cayley'
import { emojiDiskAt }            from '../layers/emoji-background-layer'
import { showAt, showNode }       from '../navigation/origin'
import { Pinch, createPinch }     from './pinch'
import { INERTIA_DEFAULTS, InertiaOptions } from '../config/schema'

// a queued pointer event (enqueuePointerEvent): m in the disk, p in the view, t its time,
// v the pointer's speed at a release (view units per ms)
// (button: the mouse's, as in the DOM; 0 for a touch)
interface PointerEvent2 { name:string, pid, m:C, p:C, t:number, v?:C, button?:number }

// A glide after a release (interaction.inertia): from (x, y) in the direction (ux, uy), the
// speed v0 (view units per ms) falling to 0 in T ms from t0 as v0 · (1 − τ)^k, τ the share of
// T. k 2 (a drag and a pinch): the braking fades out, a soft end (the user, 2026-12-05: first
// the pinch's end "nicht so hart", then the drag's too); k 1: linearly, constant friction, a
// crisp stop (both until then)
interface Glide { x:number, y:number, ux:number, uy:number, v0:number, T:number, t0:number, k:number }
// the way it went until now: v0 · T · (1 − (1 − τ)^(k+1)) / (k + 1)
const glideDistance = (g:Glide, now:number) : number => {
    if (!(g.T > 0)) return 0
    const τ = Math.min(1, Math.max(0, (now - g.t0) / g.T)), r = 1 - τ
    return g.v0 * g.T * (1 - (g.k === 1 ? r * r : r * r * r)) / (g.k + 1)
}
const glideAt = (g:Glide, now:number) : C => { const d = glideDistance(g, now); return { re: g.x + g.ux * d, im: g.y + g.uy * d } }
const ZERO:C = { re: 0, im: 0 }
// A pointer's speed at the time t from its samples (view units per ms): over the last window
// ms before its last sample; zero when that sample is older than half the window (it rested)
// or the samples span less than 8 ms (too little to tell)
function speedOf(list:{ t:number, x:number, y:number }[], t:number, w:number) : C {
    const last = list[list.length - 1]
    if (!last || t - last.t > w / 2) return ZERO
    let first = last
    for (let i = list.length - 1; i >= 0 && list[i].t >= last.t - w; i--) first = list[i]
    const dt = last.t - first.t
    return dt >= 8 ? { re: (last.x - first.x) / dt, im: (last.y - first.y) / dt } : ZERO
}
// a finger that does not glide (a pinch's slow finger stays where it lifted)
const still = (p:C, t0:number) : Glide => ({ x: p.re, y: p.im, ux: 0, uy: 0, v0: 0, T: 0, t0, k: 1 })

// pointing within this many screen pixels of a node's position hits the node, even
// if a label of another node lies over it (nodeAt)
const NODE_HIT_PX = 8

// (no options of its own: where the pointer acts is navigation.bounds.pointerRadius; until
// 2026-11-29 also the layer option pointerRadius, which only took it as its default)
export interface InteractionLayer2Args extends ILayerArgs {}

// Mouse, touch and wheel: panning, pinching and zooming change the transformation
// (in the disk; pointer positions are mapped back from the view by the projection),
// hover and click set the node state and call the interaction callbacks.
export class InteractionLayer2 implements ILayer
{
    static type : LayerType<InteractionLayer2Args> = {
        defaults: ()=> ({}),
        create:   (ctx, name, args)=> new InteractionLayer2(ctx, name, args),
    }

    view:       LayerContext
    args:       InteractionLayer2Args
    name:       string
    needs = <const>[]
    // ms after the last wheel event until the full detail frame
    static wheelSettle = 150
    private wheelSettleTimer : any = undefined

    mousedown:  boolean

    constructor(view:LayerContext, name:string, args:InteractionLayer2Args) {
        this.view = view
        this.args = args
        this.name = name
        this.mousedown = false
    }

    update = {
        parent:         ()=> this.updateParent(),
        data:           ()=> {},
        transformation: ()=> {},
        style:          ()=> {}
    }

    private get interaction() { return this.view.model.interaction }
    // where the pointer acts: the capture circle, the clamp of a drag point and the pinch center
    private get pointerRadius() { return this.view.model.navigation.bounds.pointerRadius }
    private get traces() { return this.view.hypertree.state.traces }
    private set traces(t) { this.view.hypertree.state.traces = t }
    private get transformation() { return this.view.unitdisk.args.transformation }

    private updateParent() {
        const mousehandlers = de=> de
            .on('wheel',        e=> this.fireMouseWheelEvent(e))

            .on('mousedown',    e=> this.fireMouseDown(e))
            .on('mousemove',    e=> this.fireMouseMove(e))
            .on('mouseup',      e=> this.fireMouseUp(e))
            .on('mouseout',     e=> { this.setUnderMouse(undefined); if (this.mousehover) this.view.hypertree.highlighting.clear() })

            .on('touchstart',   e=> this.fireTouchEvent(e, 'onPointerStart'))
            .on('touchmove',    e=> this.fireTouchEvent(e, 'onPointerMove'))
            .on('touchend',     e=> this.fireTouchEvent(e, 'onPointerEnd'))
            .on('touchcancel',  e=> this.fireTouchEvent(e, 'onPointerEnd'))

        // the capture circle: the component, in view coordinates (the disk's radius is 1); a
        // press anywhere on it starts a gesture (onPointerStart, since 2026-12-04). It is
        // part of the tree group's bounding box: r = 1000 for an hour on 2026-12-04 made
        // that box 200 times larger (an app test placed the mouse by it); 5 covers
        // components up to 5 times as wide as high
        this.view.parent
            .append('circle')
                .attr('class',      'mouse-circle')
                .attr('r',          5)
                .call(              mousehandlers)

        this.view.parent
            .append('circle')
                .attr('class',      'mouse-circle-cursor')
                .attr('r',          this.pointerRadius)
                .call(              mousehandlers)
    }

    // just to keep the list above clear

    // the mouse's back and forward buttons (3, 4) belong to the browser: untouched (their
    // preventDefault on mouseup kept the browser from going back)
    private static browserButton = (e:MouseEvent)=> e.button === 3 || e.button === 4

    private fireMouseDown(e:MouseEvent) {
        if (InteractionLayer2.browserButton(e)) return
        this.mousedown = true
        this.setUnderMouse(undefined)
        this.fireMouseEvent(e, 'onPointerStart')
    }

    private fireMouseMove(e:MouseEvent) {
        if (this.mousedown)
            this.fireMouseEvent(e, 'onPointerMove')
        else {
            if (!this.view.hypertree.isInitializing
             && !this.view.hypertree.isAnimationRunning()) {
                // The capture circle (r = 5) reaches far beyond the disk, and the voronoi
                // cells are unbounded: outside the disk no node is under the mouse. Labels do
                // not take part in hovering, only in clicks (nodeAt)
                const p = this.mousePosAsC(e), m = this.toDisk(p)
                const n = this.nodeAt(p, (m.re * m.re + m.im * m.im) <= 1, false)
                this.setUnderMouse(n)
                if (this.mousehover) this.view.hypertree.highlighting.offer(n)
            }
        }
    }

    // n.underMouse: the node under the mouse, whatever highlight.node says. Changed only when
    // the node changes; a style frame then draws what depends on it ('mousehover': the
    // highlight's change requests its own)
    private mouseNode : N | undefined = undefined
    private setUnderMouse(n:N | undefined) {
        if (n === this.mouseNode) return
        if (this.mouseNode) this.mouseNode.underMouse = false
        if (n) n.underMouse = true
        this.mouseNode = n
        if (!this.mousehover) this.view.hypertree.frames.request('style')
    }

    // highlight.node 'mousehover' (default): the mouse sets the highlighted node
    // (state/highlight.ts; 'center': the center node, 'none': nothing)
    private get mousehover() { return this.interaction.highlight.node === 'mousehover' }

    // hold.onHold: pointer pressed for hold.duration ms without moving
    private holdTimer : any = null
    private held = false
    private startHoldTimer(m:C) {
        this.cancelHoldTimer()
        this.held = false
        const hold = this.interaction.hold
        if (!hold.onHold) return
        this.holdTimer = setTimeout(()=> {
            this.holdTimer = null
            if (this.traces.length !== 1 || !this.nopinch) return
            const v = this.toViewPos(m)
            this.held = true
            hold.onHold(this.nodeAt(v), v, this)
        }, hold.duration)
    }
    private cancelHoldTimer() {
        if (this.holdTimer) clearTimeout(this.holdTimer)
        this.holdTimer = null
    }

    private fireMouseUp(e:MouseEvent) {
        if (InteractionLayer2.browserButton(e)) return
        this.mousedown = false
        this.fireMouseEvent(e, 'onPointerEnd')
        // the middle button: its click in the event itself, not in the next frame. A browser
        // opens a window (click.onClick, the action 'link') as a tab in the background, as for a
        // link, only while it handles that button's event
        if (e.button === 1) this.flushPointers()
    }

    //-----------------------------------------------------------------------------------------

    private fireMouseEvent(e:MouseEvent, eventName:string) {
        e.stopPropagation()
        e.preventDefault()
        const p = this.mousePosAsC(e)
        this.enqueuePointerEvent(eventName, 'mouse', this.toDisk(p), p, e.timeStamp, e.button)
    }

    // Pointer events are processed once per animation frame, in order; consecutive
    // moves of the same pointer collapse to the latest position. One update per
    // frame instead of one per event (several mouse or touch moves can arrive per frame);
    // the frame is the scheduler's (view/frame-scheduler.ts), shared with the other sources.
    // (p: the view position, t: when it happened, the event's time stamp; a release carries
    // the pointer's speed, v: view units per ms, interaction.inertia. The event's time, not
    // the handler's: on a busy phone a move and the release are handled one right after the
    // other, 30-50 ms after they happened, and the speed measured by the handler's clock
    // came out as nothing)
    private pointerQueue : PointerEvent2[] = []
    private enqueuePointerEvent(name:string, pid, m:C, p:C, time?:number, button = 0) {
        const t = time > 0 ? time : performance.now()
        const v = this.sampleAt(name, pid, p, t)
        const last = this.pointerQueue[this.pointerQueue.length - 1]
        if (name === 'onPointerMove' && last && last.name === name && last.pid === pid)
            { last.m = m; last.p = p; last.t = t }
        else
            this.pointerQueue.push({ name, pid, m, p, t, v, button })
        this.view.hypertree.frames.beforeFrame(this.flushPointers)
    }
    private flushPointers = ()=> {
        const queue = this.pointerQueue
        this.pointerQueue = []
        const before = this.viewNow()
        let update = false
        for (const e of queue) {
            // (the moves of a pinch so far, before a finger comes or goes)
            if (e.name !== 'onPointerMove') this.solvePinch()
            update = this[e.name](e.pid, e.m, e) || update
        }
        this.solvePinch()
        this.keepValidP(before)
        if (update)
            this.view.hypertree.frames.request('transform')
    }

    // the view as it is (its translation, its rotation, the origin they are relative to), to
    // go back to (keepValidP)
    private viewNow() {
        const s = this.transformation.state
        return { P: { re: s.P.re, im: s.P.im }, θ: { re: s.θ.re, im: s.θ.im }, origin: this.view.hypertree.layout ? this.view.hypertree.layout.origin : null }
    }

    // A translation is a point of the disk: |P| < 1. Whatever a gesture computed, another P
    // (or no number) is never left in the view: it maps the tree out of the disk. The view
    // then stays where it was before the gesture's step.
    private keepValidP(before:{ P:C, θ:C, origin:N | null }) {
        const s = this.transformation.state
        if (Math.hypot(s.P.re, s.P.im) < 1 && isFinite(s.θ.re) && isFinite(s.θ.im)) return   // (false for NaN too)
        const ht = this.view.hypertree, layout = ht.layout
        if (layout && layout.origin !== before.origin) { layout.setOrigin(before.origin); ht.originChanged(null) }
        s.P = before.P
        s.θ = before.θ
        this.panGrab = null                                  // (the drag grabs again from the view as it is)
    }

    private fireMouseWheelEvent(e:WheelEvent)
    {
        // The browser zoomed the whole page in (a pinch beside the tree, e.g. over a panel):
        // a pinch out (a trackpad's pinch is a wheel event with ctrlKey) goes to the browser,
        // so the page can always be zoomed back; the tree took it, and the page stayed zoomed
        // (2026-12-04, the user: a scrollbar, no way back)
        const vv = typeof window !== 'undefined' && window.visualViewport
        if (e.ctrlKey && e.deltaY > 0 && vv && vv.scale > 1.001) return
        e.stopPropagation()
        e.preventDefault()

        this.view.hypertree.stopAnimation()
        this.stopInertia()                        // (a glide after a drag ends where it is)
        const mΔ = e.deltaY
        const glide = this.interaction.wheelGlide
        // a notch during a glide goes on from its target: quick notches add up
        const fromλ = this.wheelTarget !== null ? this.wheelTarget : this.transformation.state.λ
        const Δsens = this.interaction.wheelFactor
        // zoom stops at navigation.zoom.min / max
        const newλp = this.view.hypertree.clampλ(mΔ>=0 ? fromλ/Δsens : fromλ*Δsens)
        if (newλp === fromλ) return

        const m = this.toDisk(this.mousePosAsC(e))
        // A wheel burst is an interaction like dragging: low detail (no voronoi,
        // no labels, hideOnDrag layers hidden) until no wheel event came and the glide
        // ended for wheelSettle ms, then one full detail frame.
        this.view.unitdisk.isWheeling = true
        this.wheelSettle()

        if (!(glide > 0)) {
            // (several wheel events in one browser frame: their steps in order, one frame)
            this.view.hypertree.frames.beforeFrame(()=> {
                this.wheelStepTo(newλp, this.findUnculledNodeByCell(m))
                this.view.hypertree.frames.request('transform')
            })
            return
        }
        // interaction.wheelGlide: λ glides to the target at a constant speed (on log λ) and
        // reaches it glide ms after the latest notch; the node under the pointer stays
        this.wheelTarget = newλp
        this.wheelGlideEnd = performance.now() + glide
        this.wheelAt = m
        if (this.wheelGliding) return
        this.wheelGliding = true
        let last = performance.now()
        const frame = ()=> {
            if (this.wheelTarget === null) { this.wheelGliding = false; return }     // a pointer took over
            const now = performance.now(), remaining = this.wheelGlideEnd - now
            const λ = this.transformation.state.λ, target = this.wheelTarget
            const k = remaining <= 0 ? 1 : Math.min(1, (now - last) / (remaining + now - last))
            last = now
            this.wheelStepTo(k >= 1 ? target : λ * Math.pow(target / λ, k), this.findUnculledNodeByCell(this.wheelAt))
            this.view.hypertree.frames.request('transform')
            if (k >= 1) { this.wheelTarget = null; this.wheelGliding = false; this.wheelSettle(); return }
            this.view.hypertree.frames.beforeFrame(frame)
        }
        this.view.hypertree.frames.beforeFrame(frame)
    }

    // the wheel's glide (interaction.wheelGlide): the target λ, when it is reached, where the pointer is
    private wheelTarget : number = null
    private wheelGlideEnd = 0
    private wheelAt : C = null
    private wheelGliding = false

    // one wheel step: λ, the node under the pointer kept where it is in the disk
    private wheelStepTo(λ:number, preservingNode:N) {
        const t = this.transformation, before = this.viewNow()
        const at = diskPos(preservingNode)
        t.onDragλ(λ)
        showNode(this.view.hypertree, preservingNode, { re: at.re, im: at.im })
        // (the next frame's path search starts at the node kept in place)
        t.cache.centerNode = preservingNode
        this.keepValidP(before)
    }

    // the full detail frame wheelSettle ms after the last wheel event or the glide's end
    private wheelSettle() {
        clearTimeout(this.wheelSettleTimer)
        this.wheelSettleTimer = setTimeout(()=> {
            if (this.wheelGliding) return                       // (the glide's end sets it again)
            this.view.unitdisk.isWheeling = false
            this.view.hypertree.frames.request('transform')
        }, InteractionLayer2.wheelSettle)
    }

    private fireTouchEvent(e:TouchEvent, eventName:string) {
        e.stopPropagation()
        e.preventDefault()

        const changedTouches = e.changedTouches
        for (let i=0; i < changedTouches.length; ++i) {
            const p = this.mousePosAsC(changedTouches[i])
            this.enqueuePointerEvent(eventName, changedTouches[i].identifier, this.toDisk(p), p, e.timeStamp)
        }
    }

    //-----------------------------------------------------------------------------------------

    private panStart:C           = null         // where the drag began (the click threshold)
    private panLast:C            = null         // where the last move put the grabbed point
    private panGrab:C            = null         // the grabbed point of the tree (layout coordinates)
    private panSetP:C            = null         // the view's P as the last move set it
    private nopinch:boolean      = null
    private pinch:Pinch          = null         // two fingers: the variant of interaction.pinch.mode (pinch/)
    // the pointer went beyond the click threshold since it was pressed: no click
    private moved:boolean        = false

    // A pointer counts wherever it is pressed on the component, also beyond the disk (since
    // 2026-12-04, the user: something always happens; until then a finger or the mouse
    // pressed beyond the disk was ignored, also as the second finger of a pinch, while the
    // wheel worked there). Beyond the disk there is no point of the tree to grab: a drag
    // grabs the point on the pointer circle in its direction (maxR, as every move clamps),
    // and moving in it comes in exactly there; a pinch chooses and puts its anchor between
    // the clamped pinch points (pinch/ratio.ts pinchMidpoint). It is never a click or a hold.
    private startedBeyond = false

    private onPointerStart(pid, m:C)
    {
        const beyond = CktoCp(m).r >= 1

        this.traces.push({
            id: pid,
            points: [m]
        })

        if (this.traces.length === 1) {
            // a glide stops where it is (interaction.inertia); the press that stopped it is no click
            this.stoppedGlide = this.gliding
            this.stopInertia()
            this.pinchLift = null
            this.view.hypertree.stopAnimation()   // the pointer takes over (see stopAnimation)
            this.wheelTarget = null               // and stops the wheel's glide where it is
            this.view.unitdisk.isDraging = true
            this.panStart = m
            // (inside the disk not clamped: the point that was grabbed; beyond it the point
            // on the pointer circle in its direction)
            this.panLast = beyond ? maxR(m, this.pointerRadius) : m
            this.panGrab = null
            this.moved = false
            this.nopinch = true
            this.startedBeyond = beyond
            if (!beyond) this.startHoldTimer(m)
        }
        else if (this.traces.length === 2) {
            this.cancelHoldTimer()
            const t0 = this.traces[0]
            const t0e = t0.points[t0.points.length-1]
            this.nopinch = false
            this.pinch = createPinch({
                hypertree:      this.view.hypertree,
                transformation: this.transformation,
                unculledNodes:  this.view.cache.unculledNodes,
                pointerRadius:  this.pointerRadius,
                options:        this.interaction.pinch,
            }, t0e, m)
            this.view.unitdisk.pinchcenter = this.pinch ? this.pinch.center : undefined
            // the node that keeps its place is the highlighted one while pinching, whether
            // the highlight follows the mouse or the center (not with highlight.node 'none';
            // 2026-12-03, the user): its highlight path, its label, its cell
            if (this.pinch && this.interaction.highlight.node !== 'none')
                this.view.hypertree.highlighting.hold(this.pinch.anchor)
        }
        return false
    }

    private onPointerMove(pid, m)
    {
        const trace = this.findTrace(pid)
        if (!trace)   // a pointer that didn't start on the component
            return false
        trace.points.push(m)

        // moving beyond the click threshold cancels a pending hold and the click
        if (!this.moved && this.dist(this.panStart, m) >= .006) {
            this.moved = true
            this.cancelHoldTimer()
        }

        if (this.traces.length === 1)
        {
            const t = this.transformation
            // the view moves by the pointer's step since the last move, from the view as it
            // is (after navigation.bounds.keepTreeInView held it). Until 2026-12-03 the view
            // was computed from the drag's start: pushed against the bound, the uncorrected
            // view lay far beyond it and each frame was corrected back from there; and the
            // tree only followed again once the pointer was back where it had hit the bound
            // The grabbed point of the tree goes to where the pointer is now, exactly
            // (translationTo: compose(shift).P drops the rotation of the composition). It
            // stays the same point for the whole drag, unless something else moved the
            // view since the last move (the bound's correction): then the point that is
            // now where the last move put it is grabbed
            // (the grabbed point is a point of the layout's coordinates: another origin
            // since the last move is such a change, P is then another)
            const s = t.state
            if (!this.panGrab || !this.panSetP || s.P.re !== this.panSetP.re || s.P.im !== this.panSetP.im)
                this.panGrab = e2h(s, this.panLast)
            const to = maxR(m, this.pointerRadius)
            showAt(this.view.hypertree, this.panGrab, to)
            this.panSetP = { re: s.P.re, im: s.P.im }
            this.panLast = to
        }
        else if (this.traces.length === 2)
        {
            if (!this.pinch) return false
            this.pinchMoved = true
        }
        return true
    }

    // The pinch for the two fingers' last points: once per batch of pointer events
    // (flushPointers), not per move. Each finger's move is an event of its own, so the pinch
    // was solved twice per frame, the second result replacing the first.
    private pinchMoved = false
    private solvePinch() {
        if (!this.pinchMoved) return
        this.pinchMoved = false
        if (!this.pinch || this.traces.length !== 2) return
        const [t0, t1] = this.traces
        this.pinch.move(t0.points[t0.points.length - 1], t1.points[t1.points.length - 1])
        this.view.unitdisk.pinchcenter = this.pinch.center
    }

    private onPointerEnd(pid, m, e?:PointerEvent2)
    {
        // a pointer that didn't start on the component (pressed on something above it):
        // nothing to end (until 2026-12-01 its release read panStart, null before the first
        // gesture)
        if (!this.findTrace(pid)) return false
        this.traces = this.traces.filter(e=> e.id !== pid)

        // interaction.inertia: the first finger of a pinch lifts. Both fingers' speeds are kept:
        // when the other one follows within twice inertia.window, the pinch goes on with both
        // (glideAfter); else the other one went on as a drag and glides alone at its release.
        // That drag's speed counts from now on only: until then it was the pinch's spread,
        // and a finger lifted a moment later glided off as a pan (the user, 2026-12-05, phone)
        const inertia = this.inertiaOptions
        if (inertia && e && this.traces.length === 1) {
            const other = this.samples.get(this.traces[0].id)
            // (no samples: the other finger lifted in the same event, its speed comes with its release)
            if (this.pinch) this.pinchLift = { t: e.t, p: e.p, vA: e.v, vB: other ? speedOf(other, e.t, inertia.window) : null }
            if (other) other.length = 0
        }

        this.view.unitdisk.pinchcenter = undefined
        // the pinch's highlight ends with it: 'center' takes the center node again at once
        // (it is offered only when it changes); 'mousehover' at the next mouse move
        if (this.pinch) this.view.hypertree.highlighting.release(
            this.interaction.highlight.node === 'center' ? this.view.cache.centerNode : undefined)
        this.pinch = null

        if (this.traces.length === 0)
        {
            this.view.unitdisk.isDraging = false

            this.cancelHoldTimer()
            if (this.held) {        // a hold doesn't end in a click
                this.held = false
                return false
            }

            if (!this.moved && this.dist(this.panStart, m) < .006 && this.nopinch && !this.startedBeyond && !this.stoppedGlide) {
                if (CktoCp(m).r < 1) {
                    this.click(m, e ? e.button : 0)
                    return false
                }
            }
            // interaction.inertia: a fast release goes on and brakes
            if (inertia && e && this.moved) this.glideAfter(e, inertia)
        }
        else if (this.traces.length === 1)
        {
            // The finger that stays goes on as a drag from where it is. It may be beyond the
            // disk (a pinch can take a finger anywhere, a drag only starts inside): there
            // is no point of the tree there to grab, so the point on the pointer circle in
            // its direction is grabbed. Until 2026-12-03 the finger's own position was the
            // grabbed point: the first move of that finger then set a translation with
            // |P| > 1 (5.5 measured), which maps the whole tree out of the disk. The tree
            // was gone until the next drag from inside.
            const otherPoints = this.traces[0].points
            this.panStart = otherPoints[otherPoints.length-1]
            this.panLast = maxR(this.panStart, this.pointerRadius)
            this.panGrab = null

            this.view.unitdisk.isDraging = true
        }
        return true
    }

    //-----------------------------------------------------------------------------------------
    // interaction.inertia (2026-12-05, an experiment): after a fast release the view goes on in
    // the last direction with the speed of the release, braking at deceleration at first, the
    // braking fading out (the speed falls as (1 − τ)², a soft end: in 2 · v / deceleration,
    // over 2 · v² / (3 · deceleration); Glide). A drag goes on as a pointer that keeps moving from where it was released: every
    // frame the picture point at the release point moves by the glide's step (grabbed anew,
    // so it never runs into the rim). A pinch whose fingers lift together goes on with both
    // fingers gliding (each at pinchDeceleration), through the pinch's own move. The wheel
    // has its own glide (wheelGlide) and is not affected. A new pointer, the wheel or an
    // animation stops a glide. While it runs the view is in drag mode (low detail); its end
    // draws the full detail frame, as the end of a drag did.

    // the options with their defaults (null: no glides)
    private get inertiaOptions() : Required<InertiaOptions> | null {
        const o = this.interaction.inertia
        return o ? { ...INERTIA_DEFAULTS, ...o } : null
    }

    // the recent positions of each pointer (view coordinates, ms) for the speed of a release
    private samples = new Map<any, { t:number, x:number, y:number }[]>()
    // a pointer's sample; at its release its speed (view units per ms; zero when it rested
    // for more than half of inertia.window before, or moved too little to tell)
    private sampleAt(name:string, pid, p:C, t:number) : C | undefined {
        if (name === 'onPointerStart') this.samples.set(pid, [])
        const list = this.samples.get(pid)
        if (!list) return undefined
        const o = this.interaction.inertia, w = o && o.window !== undefined ? o.window : INERTIA_DEFAULTS.window
        if (name !== 'onPointerEnd') {
            list.push({ t, x: p.re, y: p.im })
            while (list.length > 2 && list[0].t < t - w) list.shift()
            return undefined
        }
        this.samples.delete(pid)
        return speedOf(list, t, w)
    }

    // CSS pixels per view unit (the tree's screen transform)
    private pxPerUnit() : number {
        const node = this.view.parent && this.view.parent.node && <SVGGraphicsElement>this.view.parent.node()
        const m = node && node.getScreenCTM && node.getScreenCTM()
        const k = m ? Math.hypot(m.a, m.b) : 0
        return k > 0 ? k : 1
    }

    // the glide of a release at p with the speed v (view units per ms), braking at first at
    // deceleration (CSS px/s²), its speed falling as (1 − τ)^power (Glide); null: too slow
    private glideOf(p:C, v:C, deceleration:number, o:Required<InertiaOptions>, t0:number, power = 1) : Glide | null {
        const k = this.pxPerUnit(), speed = Math.hypot(v.re, v.im)
        const px = speed * k * 1000                                   // CSS px/s
        if (!(px >= o.minSpeed) || !(deceleration > 0)) return null
        const s = Math.min(px, o.maxSpeed)
        // (the first braking power · s / T is deceleration)
        return { x: p.re, y: p.im, ux: v.re / speed, uy: v.im / speed, v0: s / k / 1000, T: power * s / deceleration * 1000, t0, k: power }
    }

    // the release of the last pointer: the pinch goes on (both fingers lifted within
    // inertia.window) or the drag glides
    private glideAfter(e:PointerEvent2, o:Required<InertiaOptions>) {
        const lift = this.pinchLift
        this.pinchLift = null
        if (lift && e.t - lift.t <= 2 * o.window) {
            // Only the spread goes on: the fingers glide apart (or together) from their common
            // middle, their common motion is taken out (a pinch drifting sideways went on as a
            // pan: the user, 2026-12-05). Their speeds: at the first finger's lift (the second
            // one's at its release when both lifted in one event).
            const vA = lift.vA, vB = lift.vB || e.v
            const c = { re: (vA.re + vB.re) / 2, im: (vA.im + vB.im) / 2 }
            // (a soft end: the braking fades out, Glide k 2)
            const a = this.glideOf(lift.p, { re: vA.re - c.re, im: vA.im - c.im }, o.pinchDeceleration, o, lift.t, 2) || still(lift.p, lift.t)
            const b = this.glideOf(e.p, { re: vB.re - c.re, im: vB.im - c.im }, o.pinchDeceleration, o, e.t, 2) || still(e.p, e.t)
            if (!(a.T > 0) && !(b.T > 0)) return
            const now = performance.now()
            const pinch = createPinch({
                hypertree:      this.view.hypertree,
                transformation: this.transformation,
                unculledNodes:  this.view.cache.unculledNodes,
                pointerRadius:  this.pointerRadius,
                options:        this.interaction.pinch,
            }, this.toDisk(glideAt(a, now)), this.toDisk(glideAt(b, now)))
            if (!pinch) return
            this.startGlide(now=> {
                pinch.move(this.toDisk(glideAt(a, now)), this.toDisk(glideAt(b, now)))
                this.view.unitdisk.pinchcenter = pinch.center
                return now < a.t0 + a.T || now < b.t0 + b.T
            })
            return
        }
        // (a soft end: the braking fades out, Glide k 2)
        const g = this.glideOf(e.p, e.v, o.deceleration, o, e.t, 2)
        if (!g) return
        const q = { re: g.x, im: g.y }, r = this.pointerRadius
        let done = 0
        this.startGlide(now=> {
            const d = glideDistance(g, now), δ = d - done
            done = d
            if (δ > 0) {
                const s = this.transformation.state
                const from = maxR(this.toDisk(q), r), to = maxR(this.toDisk({ re: q.re + g.ux * δ, im: q.im + g.uy * δ }), r)
                showAt(this.view.hypertree, e2h(s, from), to)
            }
            return now < g.t0 + g.T
        })
    }

    // the running glide (its step: false when it ended) and the first finger of a pinch that lifted
    private glideRun : { step:(now:number)=> boolean } | null = null
    private pinchLift : { t:number, p:C, vA:C, vB:C | null } | null = null
    private stoppedGlide = false                // the press stopped a glide (no click)

    private startGlide(step:(now:number)=> boolean) {
        const run = this.glideRun = { step }
        this.view.unitdisk.isDraging = true
        this.view.unitdisk.isGliding = true
        const frame = ()=> {
            if (this.glideRun !== run) return
            // an animation (goto and its kin) took over (isAnimationRunning would count the glide itself: isDraging)
            if (this.view.hypertree.transition) { this.stopInertia(); return }
            const before = this.viewNow()
            const more = run.step(performance.now())
            this.keepValidP(before)
            if (!more) this.endGlide()
            this.view.hypertree.frames.request('transform')
            if (more) this.view.hypertree.frames.beforeFrame(frame)
        }
        this.view.hypertree.frames.beforeFrame(frame)
    }
    private endGlide() {
        this.glideRun = null
        this.view.unitdisk.isDraging = false
        this.view.unitdisk.isGliding = false
        this.view.unitdisk.pinchcenter = undefined
    }
    /** Stops a glide after a drag or pinch where it is (a new pointer, the wheel, an animation). */
    public stopInertia() {
        if (!this.glideRun) return
        this.endGlide()
        this.view.hypertree.frames.request('transform')
    }
    /** Whether the view glides after a drag or pinch (interaction.inertia). */
    public get gliding() : boolean { return !!this.glideRun }

    //-----------------------------------------------------------------------------------------

    public ripple(n:N, m:C, ok, useClip=true) {
        const cells = this.view.unitdisk.layerStack.layers['cells']
        if (useClip && cells && !cells.args.hidden) {
            const rippleClip = this.view.parent
                .append('clipPath')
                .attr('id', `cell-clip-${n.mergeId}`)
                .html(`<use xlink:href="#cell-${n.mergeId}"></use>`)

            const rippleCircle = this.view.parent
                .insert('g', ':first-child')
                .attr('class', 'ripple-world')
                .attr('clip-path', `url(#cell-clip-${n.mergeId})`)
                    .append('circle')
                        .attr('class', 'ripple-circle')
                        .attr('r', .1)
                        .attr('cx', m.re)
                        .attr('cy', m.im)
                        .attr('transform-origin', `${m.re}  ${m.im}`)
                        .on('animationend', ()=> {
                            rippleCircle.remove()
                            rippleClip.remove()
                            ok()
                        })
        }
        else {
            const rippleCircle = this.view.parent
                .insert('g', ':first-child')
                .attr('class', 'ripple-world')
                    .append('circle')
                        .attr('class', 'ripple-circle')
                        .attr('r', .1)
                        .attr('cx', m.re)
                        .attr('cy', m.im)
                        .attr('transform-origin', `${m.re}  ${m.im}`)
                        .on('animationend', ()=> {
                            rippleCircle.remove()
                            ok()
                        })
        }
    }

    private click(m:C, button = 0) {
        const v = this.toViewPos(m)              // the voronoi cells are in view coordinates
        const n = this.nodeAt(v)

        if (!this.view.hypertree.isAnimationRunning()) {
            const click = this.interaction.click, a = click.action
            if (n && a.type === 'select') this.view.hypertree.api.toggleSelection(n)
            if (n && a.type === 'goto')   this.view.hypertree.api.gotoNode(n)
            if (n && a.type === 'link' && n.data && typeof n.data[a.field] === 'string') {
                if (a.newWindow || button === 1) window.open(n.data[a.field], '_blank', 'noopener')
                else window.location.assign(n.data[a.field])     // like a link: in this window
            }
            click.onClick(n, v, this, button)   // v: where it is drawn (e.g. for ripple)
        }
    }

    private findTrace(pid) {
        return this.traces.find(e=> e.id === pid)
    }

    // pointer positions are view coordinates; the transformation works in the disk
    private toDisk = (p:C) : C => this.view.projection.toDisk(p)
    private toViewPos = (z:C) : C => this.view.projection.toView(z)

    // position of a mouse event or a touch in the view
    private mousePosAsC = (e:MouseEvent | Touch)=> ArrtoC(d3.pointer(e, this.view.parent.node()))

    // The node at a view position (hover, click, hold):
    //   0. the node of the emoji disk there (layer emoji-backgrounds): the whole disk is the
    //      node's, also where a neighbor on the branch lies nearer
    //   1. a node drawn right there (within NODE_HIT_PX of its position on the screen)
    //   2. else, for a click or hold only (labelsToo), the node of a label there (a label
    //      sits beside its node, often in another node's cell: clicking it acts on its
    //      own node; labels may lie over other nodes, which is why 1. comes first).
    //      Moving the mouse over a label does not change the highlighted node: the labels
    //      jumped the highlight between nodes while the mouse moved over the tree
    //   3. else the node of the voronoi cell (only inside the disk for hover)
    private nodeAt = (v:C, cellToo = true, labelsToo = true) : N | undefined=> {
        const onDisk = emojiDiskAt(this.view.layerstack.layers, v)
        if (onDisk) return onDisk
        const q = this.view.cache.voronoiDiagram && this.view.cache.voronoiDiagram.find(v.re, v.im)
        const cell:N = q ? q.data : undefined
        if (cell && cell.cache && this.screenDistance(v, cell.cache) <= NODE_HIT_PX) return cell
        return (labelsToo && this.labelNodeAt(v)) || (cellToo ? cell : undefined)
    }
    // distance of two view positions in screen pixels
    private screenDistance(a:C, b:C) : number {
        const plane = this.view.parent && this.view.parent.node && this.view.parent.node()
        const ctm = plane && plane.getScreenCTM && plane.getScreenCTM()
        const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 1
        return Math.hypot(a.re - b.re, a.im - b.im) * scale
    }

    // The node of the drawn label at a view position (the layer labels, whatever its
    // type; the text box on the screen, a few pixels larger). Labels have
    // pointer-events: none, this layer gets the events, so the hit is computed. The
    // label drawn last (on top) wins.
    private labelNodeAt(v:C) : N | undefined {
        const plane = this.view.parent && this.view.parent.node && this.view.parent.node()
        const stack = plane && plane.parentNode
        const ctm = plane && plane.getScreenCTM && plane.getScreenCTM()
        if (!stack || !ctm) return undefined
        const x = ctm.a * v.re + ctm.c * v.im + ctm.e
        const y = ctm.b * v.re + ctm.d * v.im + ctm.f
        const PAD = 2
        let hit:N = undefined
        const texts = stack.querySelectorAll('[id="labels"] text')
        for (let i = 0; i < texts.length; i++) {
            const t:any = texts[i]
            if (!t.__data__) continue
            const r = t.getBoundingClientRect()
            if (r.width < 2 || r.height < 2) continue          // not drawn, or still growing from 0
            if (x >= r.left - PAD && x <= r.right + PAD && y >= r.top - PAD && y <= r.bottom + PAD) hit = t.__data__
        }
        return hit
    }

    // The visible node nearest to m: what the voronoi cell under m would give (a
    // voronoi cell is the area nearest to its node), without building a diagram.
    // Used for the node that stays under the pointer while zooming (wheel, pinch).
    private findUnculledNodeByCell = (m:C)=> {
        let best:N = undefined, bestD = Infinity
        for (const n of this.view.cache.unculledNodes) {
            const z = diskPos(n)                     // m is a disk position
            const dx = z.re - m.re, dy = z.im - m.im
            const d = dx*dx + dy*dy
            if (d < bestD) { bestD = d; best = n }
        }
        return best
    }

    private dist(a:C, b:C) {
        const diff = CsubC(a, b)
        return Math.sqrt(diff.re*diff.re + diff.im*diff.im)
    }

}
