import { N }               from '../data/n'
import { ILayer, ILayerArgs, LayerContext, LayerType } from '../view/layer'
import { rimScale }        from './label-geometry'
import { rimFactorOf }     from './shrink-at-rim'
import type { ShrinkAtRim } from '../config/schema'
import { setStyle, setAttr } from '../view/dom-write'
import { layoutNode }      from '../filter/culling'

export interface HighlightMarkerLayerArgs extends ILayerArgs
{
    className?: string,
    // radius at the center of the disk (a number or a function of the layer context, e.g.
    // of ht.state.labelHeight), times the rim factor (shrinkAtRim) where it is
    r?:         number | ((ctx:LayerContext)=> number),
    // the marker toward the rim (shrink-at-rim.ts); null: draw.label.shrinkAtRim
    shrinkAtRim?: ShrinkAtRim | null,
    transition?:  number,       // ms of the way from the old to the new highlighted node (0: it jumps)
    // the curve of that way: the share of the way at the share t of the time (0 at 0, 1 at 1);
    // default easeOutCubic (fast at first, stopping softly)
    easing?:     (t:number)=> number,
    // 'live': it moves with the view in every frame; 'settled': hidden while the view moves (a
    // drag, a pinch, the wheel, a glide, an animation); when the view rests it appears at the
    // node it was at and moves along the tree path to the highlighted node (transition), the
    // way as the resting picture shows it (also the parts of the way the frame did not show)
    update?:     'live' | 'settled',
    // the colors, lambdas of the highlighted node (undefined: the theme's, class
    // highlight-marker)
    fill?:      (n:N)=> any,
    stroke?:    (n:N)=> any,
}

// A point on the tree: on the link between the nodes a and b, at the share f from a
// (f 0: at a). The marker is always on the tree, so it can go on from where it is.
interface At { a:N, b:N, f:number }
// a node's place in the view: its position and its rim factor (rimScale)
interface Spot { x:number, y:number, k:number }

// The highlight marker: a disk on the highlighted node (state/highlight.ts, both
// sources: the mouse and the center node). When the highlight moves on, the disk moves
// along the tree to the new node: up the links to the nearest common ancestor and down
// to the new node, on straight lines between the nodes, in duration ms; a new target on
// the way: it goes on from where it is. Its place is taken from the nodes' current
// positions in every frame, so it stays on the tree while the view moves.
//
// Its own animation draws only itself (no frame of the other layers): it writes the
// disk's position on every animation frame until it arrives. Off by default.
export class HighlightMarkerLayer implements ILayer
{
    static type : LayerType<HighlightMarkerLayerArgs> = {
        defaults: ()=> ({
            hidden:  true,
            hideOnDrag: false,
            className:  'highlight-marker',
            r:          .012,
            shrinkAtRim: null,
            transition:   250,
            easing:     easeOutCubic,
            update:     'live',
            fill:       n=> undefined,
            stroke:     n=> undefined,
        }),
        create: (ctx, name, args)=> new HighlightMarkerLayer(ctx, name, args),
    }

    view:  LayerContext
    args:  HighlightMarkerLayerArgs
    name:  string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.draw(),
        transformation: ()=> this.draw(),
        style:          ()=> this.draw(),
    }

    private circle : SVGCircleElement | null = null
    private target : N | undefined = undefined
    // the way: from a point on the tree along the nodes, the last one the target
    private from : At | null = null
    private way  : N[] = []
    private start = 0
    private animating = false
    // update 'settled': the places of the way's nodes in the resting view, for one filter pass
    // (cache.frameNo). n.cache is a node's view position only for a pass that showed the node;
    // the rest of the way (the node the marker comes from, after an animation far out of the
    // picture) is placed here (placeWay)
    private spots = new Map<N, Spot | null>()
    private spotsFor = -1

    constructor(view:LayerContext, name:string, args:HighlightMarkerLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    private attach() {
        const g = this.view.parent.append('g').attr('class', this.name).node() as SVGGElement
        this.circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle') as SVGCircleElement
        this.circle.setAttribute('class', this.args.className)
        setStyle(this.circle, 'display', 'none')
        g.appendChild(this.circle)
    }

    private hidden() : boolean {
        return this.args.hidden || (this.args.hideOnDrag && this.view.hypertree.isAnimationRunning())
    }

    // the share of the way at time t (0..1): starts fast, stops softly
    private ease(t:number) : number { return this.args.easing ? this.args.easing(t) : t }

    private progress() : number {
        const d = this.args.transition || 0
        return d <= 0 ? 1 : Math.min(1, (performance.now() - this.start) / d)
    }

    /** The highlight changed: the way from where the marker is to the new target. */
    private retarget(n:N | undefined) {
        const at = this.target && n && this.from ? this.at(this.ease(this.progress())) : null
        this.target = n
        if (!n) { this.from = null; this.way = []; return }
        if (!at) { this.from = { a: n, b: n, f: 0 }; this.way = [n]; this.start = 0; return }
        // go on toward the end of the current link that is nearer to the target (in links)
        const viaA = at.f + treePath(at.a, n).length, viaB = (1 - at.f) + treePath(at.b, n).length
        const first = viaA <= viaB ? at.a : at.b
        this.from = at
        this.way = treePath(first, n)
        this.start = performance.now()
        this.spotsFor = -1
    }

    // a node's place in the view as it is. 'live': the frame's (n.cache: the nodes of the way
    // that the frame did not show are where they were last shown). 'settled': every node of
    // the way placed for the resting view (placeWay), once per filter pass
    private spot(n:N) : Spot | null {
        if (this.args.update !== 'settled') {
            const c = n.cache
            return c && isFinite(c.re) ? { x: c.re, y: c.im, k: rimScale(this.view, n, this.args.shrinkAtRim) } : null
        }
        const pass = this.view.cache.frameNo
        if (this.spotsFor !== pass) this.placeWay(pass)
        let s = this.spots.get(n)
        if (s === undefined) {
            // (not on the way: its own chain)
            this.view.hypertree.layoutChain(n, this.view.hypertree.state.transformation.state.λ)
            this.spots.set(n, s = this.placeNode(n))
        }
        return s
    }

    // update 'settled': the way's nodes (the start's link, then the way) placed for the view:
    // the first node's chain from the root, then each node of the way from the one before it
    // (a tree path: up through ancestors already placed, down from the parent just placed)
    private placeWay(pass:number) {
        this.spots.clear()
        this.spotsFor = pass
        if (!this.from || !this.way.length) return
        const ht = this.view.hypertree, λ = ht.state.transformation.state.λ
        ht.layoutChain(this.way[0], λ)
        for (const n of [this.from.a, this.from.b, ...this.way]) {
            if (this.spots.has(n)) continue
            if (n.shownAt !== pass) layoutNode(ht, n, λ)
            this.spots.set(n, this.placeNode(n))
        }
    }

    // a placed node's view position and rim factor: the frame's when the frame showed it, else
    // transformed and projected as the filter does it (into a scratch record: the node's own
    // fields belong to the frame)
    private placeNode(n:N) : Spot | null {
        if (n.shownAt === this.view.cache.frameNo) {
            const c = n.cache
            return c && isFinite(c.re) ? { x: c.re, y: c.im, k: rimScale(this.view, n, this.args.shrinkAtRim) } : null
        }
        const z = n.layout && n.layout.z
        if (!z) return null
        const t = this.view.hypertree.state.transformation, disk = t.transformPoint(z)
        if (!isFinite(disk.re) || !isFinite(disk.im)) return null
        const ds = t.transformDist(disk), damped = ds * (.5 / ds + .5)
        const scratch = <any>{ cache: { re: disk.re, im: disk.im }, cachep: { θ: NaN, r: 0 }, distScale: ds, dampedDistScale: damped }
        this.view.projection.project([scratch])
        // (the rim factor for the node at the place computed here: its own fields are the frame's)
        const growth = this.view.hypertree ? this.view.hypertree.growth : 1
        const k = rimFactorOf(this.view, n, this.args.shrinkAtRim, ds) * growth
        return isFinite(scratch.cache.re) ? { x: scratch.cache.re, y: scratch.cache.im, k } : null
    }

    // the points of the way: the start (on a link) and the nodes, at their current place
    private points() : { at:At, x:number, y:number }[] | null {
        const pos = (n:N)=> this.spot(n)
        const a = pos(this.from.a), b = pos(this.from.b)
        if (!a || !b) return null
        const pts = [{ at: this.from, x: a.x + (b.x - a.x) * this.from.f, y: a.y + (b.y - a.y) * this.from.f }]
        for (const n of this.way) {
            const p = pos(n)
            if (!p) return null
            pts.push({ at: { a: n, b: n, f: 0 }, x: p.x, y: p.y })
        }
        return pts
    }

    // where the marker is at the share s of the way: the link it is on and its share
    private at(s:number) : At {
        const pts = this.points()
        if (!pts) return { a: this.target, b: this.target, f: 0 }
        const len = pts.slice(1).map((p, i)=> Math.hypot(p.x - pts[i].x, p.y - pts[i].y))
        let rest = s * len.reduce((x, y)=> x + y, 0)
        for (let i = 0; i < len.length; i++) {
            if (rest <= len[i] && len[i] > 0) {
                const q = rest / len[i]
                if (i === 0) {
                    // the first piece lies on the start's link: from its share toward one end
                    const to = this.way[0] === this.from.a ? 0 : 1
                    return { a: this.from.a, b: this.from.b, f: this.from.f + (to - this.from.f) * q }
                }
                return { a: this.way[i - 1], b: this.way[i], f: q }
            }
            rest -= len[i]
        }
        const last = this.way[this.way.length - 1]
        return { a: last, b: last, f: 0 }
    }

    private draw() {
        const c = this.circle
        if (!c) return
        const n = this.view.hypertree.highlighted
        // update 'settled': hidden while the view moves (once: no more writes); its target stays
        // the node it was at, so when the view rests it goes on from there to the highlighted
        // node, along the tree (retarget below; the user, 2026-12-05)
        if (this.args.update === 'settled' && this.view.hypertree.isAnimationRunning()) {
            setStyle(c, 'display', 'none')
            return
        }
        if (n !== this.target) this.retarget(n)
        if (!this.target || this.hidden()) { setStyle(c, 'display', 'none'); return }
        const at = this.at(this.ease(this.progress()))
        const sa = this.spot(at.a), sb = this.spot(at.b)
        if (!sa || !sb) { setStyle(c, 'display', 'none'); return }
        const x = sa.x + (sb.x - sa.x) * at.f, y = sa.y + (sb.y - sa.y) * at.f
        const k = sa.k + (sb.k - sa.k) * at.f
        setAttr(c, 'cx', x)
        setAttr(c, 'cy', y)
        const r = typeof this.args.r === 'function' ? this.args.r(this.view) : this.args.r
        setAttr(c, 'r', r * k)
        setStyle(c, 'fill', this.args.fill(this.target))
        setStyle(c, 'stroke', this.args.stroke(this.target))
        setStyle(c, 'display', null)
        if (this.progress() < 1) this.animate()
    }

    // its own animation frames until it arrives (only this disk is drawn)
    private animate() {
        if (this.animating) return
        this.animating = true
        requestAnimationFrame(()=> {
            this.animating = false
            this.draw()
        })
    }
}

/** The marker's default curve (option easing): fast at first, stopping softly. */
export const easeOutCubic = (t:number) : number => 1 - Math.pow(1 - t, 3)

/** The nodes from u to v along the tree (u first, v last): up to the nearest common ancestor, down to v. */
export function treePath(u:N, v:N) : N[] {
    const vUp = v.ancestors()
    const inV = new Set(vUp)
    const up:N[] = []
    let a = u
    while (a && !inV.has(a)) { up.push(a); a = a.parent }
    if (!a) return [u, v]
    up.push(a)
    const down = vUp.slice(0, vUp.indexOf(a)).reverse()
    return up.concat(down)
}
