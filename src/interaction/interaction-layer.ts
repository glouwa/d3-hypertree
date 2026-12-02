import * as d3                    from 'd3'
import { ILayer, ILayerArgs, LayerContext, LayerType } from '../view/layer'
import { N }                      from '../data/n'
import { C, maxR }                from '../geometry/hyperbolic-math'
import { CktoCp, ArrtoC }         from '../geometry/hyperbolic-math'
import { CaddC, CsubC, CmulR }    from '../geometry/hyperbolic-math'
import { clone }                  from '../geometry/hyperbolic-math'
import { compose, shift }         from '../geometry/hyperbolic-math'
import { h2e, e2h, one, Cneg }    from '../geometry/hyperbolic-math'
import { toHyperboloid, hyperboloidWeights, hyperboloidMix } from '../geometry/hyperbolic-math'
import { diskPos }                from '../geometry/cayley'

// An anchor of the pinch (interaction.pinch.mode nodes / points, docs/dev/PINCH.md): the
// nodes the touched point is a mix of (one for nodes, three for points) with the weights
// on their hyperboloid vectors, or, when the mix is degenerate, a rigid hyperbolic offset
// from the first node
interface PinchAnchor { nodes:N[], w:number[] | null, offset:C | null }

// Mode ratio: λ × f^γ, f the finger distance over its start, γ by the fingers' start
// distance in the disk (docs/dev/PINCH.md section 2). With γ = 1 (until 2026-12-02) the
// nodes under the fingers ran ahead of them when the fingers started close together and
// lagged when they started far apart (the Tree of Life's Mammalia page on a phone: the
// exponent the exact solution of mode nodes implies was .44 at a start distance of .36
// of the radius, .84 at .54, 1.12 at .72, 1.51 at .89, 1.64 at 1.16); a line through
// those points, clamped. An approximation: it ignores where the fingers are.
const PINCH_GAMMA = { perDisk: 1.5, min: .5, max: 1.6 }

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
    dST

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
            .on('mouseout',     e=> { if (this.mousehover) this.view.hypertree.highlighting.clear() })

            .on('touchstart',   e=> this.fireTouchEvent(e, 'onPointerStart'))
            .on('touchmove',    e=> this.fireTouchEvent(e, 'onPointerMove'))
            .on('touchend',     e=> this.fireTouchEvent(e, 'onPointerEnd'))
            .on('touchcancel',  e=> this.fireTouchEvent(e, 'onPointerEnd'))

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
        this.fireMouseEvent(e, 'onPointerStart')
    }

    private fireMouseMove(e:MouseEvent) {
        if (this.mousedown)
            this.fireMouseEvent(e, 'onPointerMove')
        else {
            if (this.mousehover
             && !this.view.hypertree.isInitializing
             && !this.view.hypertree.isAnimationRunning()) {
                // The capture circle (r = 5) reaches far beyond the disk, and the voronoi
                // cells are unbounded: outside the disk no node is hovered. Labels do not
                // take part in hovering, only in clicks (nodeAt)
                const p = this.mousePosAsC(e), m = this.toDisk(p)
                this.view.hypertree.highlighting.offer(this.nodeAt(p, (m.re * m.re + m.im * m.im) <= 1, false))
            }
        }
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
    }

    //-----------------------------------------------------------------------------------------

    private fireMouseEvent(e:MouseEvent, eventName:string) {
        e.stopPropagation()
        e.preventDefault()
        this.enqueuePointerEvent(eventName, 'mouse', this.toDisk(this.mousePosAsC(e)))
    }

    // Pointer events are processed once per animation frame, in order; consecutive
    // moves of the same pointer collapse to the latest position. One update per
    // frame instead of one per event (several mouse or touch moves can arrive per frame);
    // the frame is the scheduler's (view/frame-scheduler.ts), shared with the other sources.
    private pointerQueue : { name:string, pid, m:C }[] = []
    private enqueuePointerEvent(name:string, pid, m:C) {
        const last = this.pointerQueue[this.pointerQueue.length - 1]
        if (name === 'onPointerMove' && last && last.name === name && last.pid === pid)
            last.m = m
        else
            this.pointerQueue.push({ name, pid, m })
        this.view.hypertree.frames.beforeFrame(this.flushPointers)
    }
    private flushPointers = ()=> {
        const queue = this.pointerQueue
        this.pointerQueue = []
        let update = false
        for (const e of queue)
            update = this[e.name](e.pid, e.m) || update
        if (update)
            this.view.hypertree.frames.request('transform')
    }

    private fireMouseWheelEvent(e:WheelEvent)
    {
        e.stopPropagation()
        e.preventDefault()

        this.view.hypertree.stopAnimation()
        const mΔ = e.deltaY
        const oldλp = this.transformation.state.λ
        const Δsens = this.interaction.wheelFactor
        // zoom stops at navigation.zoom.min / max
        const newλp = this.view.hypertree.clampλ(mΔ>=0 ? oldλp/Δsens : oldλp*Δsens)

        if (newλp !== oldλp)
        {
            const m = this.toDisk(this.mousePosAsC(e))

            // A wheel burst is an interaction like dragging: low detail (no voronoi,
            // no labels, hideOnDrag layers hidden) until no wheel event came for
            // wheelSettle ms, then one full detail frame.
            const ud = this.view.unitdisk
            ud.isWheeling = true
            clearTimeout(this.wheelSettleTimer)
            this.wheelSettleTimer = setTimeout(()=> {
                ud.isWheeling = false
                this.view.hypertree.frames.request('transform')
            }, InteractionLayer2.wheelSettle)

            // (several wheel events in one browser frame: their steps in order, one frame)
            this.view.hypertree.frames.beforeFrame(()=> {
                const t = this.transformation
                const preservingNode = this.findUnculledNodeByCell(m)
                t.onDragλ(newλp)
                this.view.hypertree.updateLayoutPath_(preservingNode) // only path to center
                t.state.P = compose(t.state, shift(t.state, { re:0, im:0 }, diskPos(preservingNode))).P

                this.view.hypertree.frames.request('transform')
            })
        }
    }

    private fireTouchEvent(e:TouchEvent, eventName:string) {
        e.stopPropagation()
        e.preventDefault()

        const changedTouches = e.changedTouches
        for (let i=0; i < changedTouches.length; ++i)
            this.enqueuePointerEvent(eventName, changedTouches[i].identifier, this.toDisk(this.mousePosAsC(changedTouches[i])))
    }

    //-----------------------------------------------------------------------------------------

    private panStart:C           = null
    private pinchInitDist:number = null
    private pinchInitλp:number   = null
    private nopinch:boolean      = null
    private pinchcenter:C        = null
    private pinchPreservingNode  = null
    private pinchAnchors:PinchAnchor[] = null   // modes nodes / points: one anchor per finger
    private pinchLastDist:number = null
    private pinchγ:number = 1                   // mode ratio: the exponent of the finger distance (PINCH_GAMMA)
    // the pointer went beyond the click threshold since it was pressed: no click
    private moved:boolean        = false

    private onPointerStart(pid, m:C)
    {
        if (CktoCp(m).r >= 1)
            return false

        this.traces.push({
            id: pid,
            points: [m]
        })

        if (this.traces.length === 1) {
            this.view.hypertree.stopAnimation()   // the pointer takes over (see stopAnimation)
            this.dST = clone(this.transformation.state)
            this.view.unitdisk.isDraging = true
            this.panStart = m
            this.moved = false
            this.nopinch = true
            this.startHoldTimer(m)
        }
        else if (this.traces.length === 2) {
            this.cancelHoldTimer()
            const t0 = this.traces[0]
            const t0e = t0.points[t0.points.length-1]
            this.pinchcenter = CmulR(CaddC(t0e, m), .5)
            this.view.unitdisk.pinchcenter = this.pinchcenter
            this.pinchPreservingNode = this.findUnculledNodeByCell(this.pinchcenter)
            this.pinchInitDist = this.dist(t0e, m)
            this.pinchInitλp = this.transformation.state.λ
            this.pinchγ = Math.min(PINCH_GAMMA.max, Math.max(PINCH_GAMMA.min, PINCH_GAMMA.perDisk * this.pinchInitDist))
            this.nopinch = false
            // modes nodes / points: an anchor under each finger (ratio: the midpoint's node above)
            const mode = this.interaction.pinch.mode
            const anchors = mode === 'ratio' ? null : [this.pinchAnchor(t0e, mode), this.pinchAnchor(m, mode)]
            this.pinchAnchors = anchors && anchors[0] && anchors[1] ? anchors : null
            this.pinchLastDist = this.pinchInitDist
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
            t.state.P = compose(this.dST, shift(this.dST, this.panStart, maxR(m, this.pointerRadius))).P
        }
        else if (this.traces.length === 2)
        {
            const t0 = this.traces[0]
            const t0e = t0.points[t0.points.length-1]
            const t1 = this.traces[1]
            const t1e = t1.points[t1.points.length-1]
            if (this.pinchAnchors) { this.pinchWithAnchors(t0e, t1e); return true }
            const dist = this.dist(t0e, t1e)
            const f = dist / this.pinchInitDist
            // the pan part of the pinch continues at zoom.min / max, only the zoom stops
            // (λ × f^γ: the exponent by the fingers' start distance, PINCH_GAMMA; × f until 2026-12-02)
            const newλp = this.view.hypertree.clampλ(this.pinchInitλp * Math.pow(f, this.pinchγ))

            const pinchcenter2 = maxR(CmulR(CaddC(t0e, t1e), .5), this.pointerRadius)

            const t = this.transformation
            t.onDragλ(newλp)
            this.view.hypertree.updateLayoutPath_(this.pinchPreservingNode) // only path to center
            t.state.P = compose(t.state, shift(t.state, { re:0, im:0 }, diskPos(this.pinchPreservingNode))).P
            t.state.P = compose(t.state, shift(t.state, this.pinchcenter, pinchcenter2)).P

            this.pinchcenter = CmulR(CaddC(this.pinchcenter, pinchcenter2), .5)
            this.view.unitdisk.pinchcenter = this.pinchcenter
        }
        return true
    }

    private onPointerEnd(pid, m)
    {
        // a pointer that didn't start on the component (pressed outside the disk): nothing
        // to end (until 2026-12-01 its release read panStart, null before the first gesture)
        if (!this.findTrace(pid)) return false
        this.traces = this.traces.filter(e=> e.id !== pid)

        this.pinchcenter = undefined
        this.view.unitdisk.pinchcenter = this.pinchcenter
        this.pinchPreservingNode = undefined
        this.pinchAnchors = null

        if (this.traces.length === 0)
        {
            this.dST = undefined
            this.view.unitdisk.isDraging = false

            this.cancelHoldTimer()
            if (this.held) {        // a hold doesn't end in a click
                this.held = false
                return false
            }

            if (!this.moved && this.dist(this.panStart, m) < .006 && this.nopinch) {
                if (CktoCp(m).r < 1) {
                    this.click(m)
                    return false
                }
            }
        }
        else if (this.traces.length === 1)
        {
            const otherPoints = this.traces[0].points
            this.panStart = otherPoints[otherPoints.length-1]

            this.dST = clone(this.transformation.state)
            this.view.unitdisk.isDraging = true
        }
        return true
    }

    //-----------------------------------------------------------------------------------------

    public ripple(n:N, m:C, ok, useClip=true) {
        const cells = this.view.unitdisk.layerStack.layers['cells']
        if (useClip && cells && !cells.args.invisible) {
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

    private click(m:C) {
        const v = this.toViewPos(m)              // the voronoi cells are in view coordinates
        const n = this.nodeAt(v)

        if (!this.view.hypertree.isAnimationRunning()) {
            const click = this.interaction.click, a = click.action
            if (n && a.type === 'select') this.view.hypertree.api.toggleSelection(n)
            if (n && a.type === 'goto')   this.view.hypertree.api.gotoNode(n)
            if (n && a.type === 'link' && n.data && typeof n.data[a.field] === 'string') {
                if (a.newWindow) window.open(n.data[a.field], '_blank', 'noopener')
                else window.location.assign(n.data[a.field])     // like a link: in this window
            }
            click.onClick(n, v, this)        // v: where it is drawn (e.g. for ripple)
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
    //   1. a node drawn right there (within NODE_HIT_PX of its position on the screen)
    //   2. else, for a click or hold only (labelsToo), the node of a label there (a label
    //      sits beside its node, often in another node's cell: clicking it acts on its
    //      own node; labels may lie over other nodes, which is why 1. comes first).
    //      Moving the mouse over a label does not change the hovered node: the labels
    //      jumped the highlight between nodes while the mouse moved over the tree
    //   3. else the node of the voronoi cell (only inside the disk for hover)
    private nodeAt = (v:C, cellToo = true, labelsToo = true) : N | undefined=> {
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

    // The node of the drawn label at a view position (labels, labels-force,
    // labels-placed; the text box on the screen, a few pixels larger). Labels have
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
        const texts = stack.querySelectorAll('[id="labels"] text, [id="labels-force"] text, [id="labels-placed"] text')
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

    // --- the pinch with two anchors (interaction.pinch.mode nodes / points; docs/dev/PINCH.md)

    // the k visible nodes nearest to the disk point m (as findUnculledNodeByCell, k of them)
    private nearestUnculled(m:C, k:number) : N[] {
        const best:{ n:N, d:number }[] = []
        for (const n of this.view.cache.unculledNodes) {
            const z = diskPos(n), dx = z.re - m.re, dy = z.im - m.im, d = dx * dx + dy * dy
            if (best.length < k || d < best[best.length - 1].d) {
                best.push({ n, d }); best.sort((a, b)=> a.d - b.d)
                if (best.length > k) best.pop()
            }
        }
        return best.map(b=> b.n)
    }

    // the anchor under a finger: its node (nodes), or the touched point as a mix of its three
    // nearest nodes in layout coordinates (points); degenerate (three nodes on a line, the
    // point far outside): the point as a rigid offset from its nearest node
    private pinchAnchor(m:C, mode:'nodes' | 'points') : PinchAnchor | null {
        const near = this.nearestUnculled(m, mode === 'points' ? 3 : 1)
        if (!near.length) return null
        if (mode === 'nodes' || near.length < 3) return { nodes: [near[0]], w: [1], offset: null }
        const p = e2h(this.transformation.state, m)                  // the touched point, untransformed
        const X = near.map(n=> toHyperboloid(n.layout.z))
        // the mix only for a point inside the triangle (all weights positive and bounded):
        // three nodes near one geodesic give huge weights of both signs, exact at this λ and
        // far off at the next one
        const w = hyperboloidWeights(X, toHyperboloid(p))
        if (w && w.every(x=> x > -1e-3 && x < 1.5)) {
            const back = hyperboloidMix(X, w)
            if (back && this.dist(back, p) < 1e-6) return { nodes: near, w, offset: null }
        }
        return { nodes: [near[0]], w: null, offset: h2e({ P: Cneg(near[0].layout.z), θ: one, λ: null }, p) }
    }

    // the anchor's point in layout coordinates, from its nodes' current layout positions
    private anchorLayout(a:PinchAnchor) : C {
        if (a.w) { const p = hyperboloidMix(a.nodes.map(n=> toHyperboloid(n.layout.z)), a.w); if (p) return p }
        const z = a.nodes[0].layout.z
        return a.offset ? h2e({ P: z, θ: one, λ: null }, a.offset) : z
    }

    // Two fingers at the disk points m1, m2: λ so that the anchors are as far apart on the
    // screen as the fingers (a secant search on log λ, the chains of the anchors' nodes
    // laid out for every candidate), P so that the anchors' midpoint lies under the fingers'
    // midpoint (anchor 'midpoint') or the first anchor under the first finger ('first').
    // The rotation stays. The change of λ per move is bounded (× 1.3) and clamped to the
    // zoom bounds; there the picture slides under the fingers.
    private pinchWithAnchors(m1raw:C, m2raw:C) {
        const T = this.transformation, ht = this.view.hypertree, [A1, A2] = this.pinchAnchors
        const m1 = maxR(m1raw, this.pointerRadius), m2 = maxR(m2raw, this.pointerRadius)
        const dF = this.dist(m1, m2)
        const first = this.interaction.pinch.anchor === 'first'
        const chains = [...new Set([...A1.nodes, ...A2.nodes])]
        const θ = T.state.θ
        const evaluate = (λ:number)=> {
            for (const n of chains) ht.layoutChain(n, λ)
            const a1 = this.anchorLayout(A1), a2 = this.anchorLayout(A2)
            const S = { P: T.state.P, θ, λ }
            const v1 = h2e(S, a1), v2 = h2e(S, a2)
            const from = first ? v1 : CmulR(CaddC(v1, v2), .5), to = first ? m1 : CmulR(CaddC(m1, m2), .5)
            const P = compose(S, shift(S, from, to)).P
            const S2 = { P, θ, λ }
            return { P, f: this.dist(h2e(S2, a1), h2e(S2, a2)) - dF }
        }
        const λ0 = T.state.λ
        const clampλ = (λ:number)=> ht.clampλ(Math.min(λ0 * 1.3, Math.max(λ0 / 1.3, λ)))
        let λa = λ0, fa = evaluate(λa).f
        let λb = clampλ(λ0 * dF / this.pinchLastDist)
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
        // the next frame's walk starts from the first anchor's node, whose chain has the new λ
        T.cache.centerNode = A1.nodes[0]
        this.pinchLastDist = dF
        this.pinchcenter = CmulR(CaddC(m1, m2), .5)
        this.view.unitdisk.pinchcenter = this.pinchcenter
    }
}
