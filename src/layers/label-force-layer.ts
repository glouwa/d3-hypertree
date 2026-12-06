import { N }               from '../data/n'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { LabelChoiceLayerArgs, LeaderLines } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs, styles } from '../view/dom-write'
import { setLabelText, markHoveredLabel, captionHalo } from './label-layer'
import { Box, outward, labelSize, restCenter, overlap, distanceToBox, labelSizeAt } from './label-geometry'
import { captionFactor } from './caption-px'
import { paddingLeftRight, paddingTopBottom, paddingsFor, labelHeight, labelFont } from './label-geometry'
import { LabelTransitions, DEFAULT_TRANSITION } from './label-transition'
import { labelsWithHover, DEFAULT_MAX_LABELS } from '../filter/labels'

export interface LabelForceLayerArgs extends LabelChoiceLayerArgs
{
    className?:  string,
    text?:       (d:N)=> string,
    fill?:      (d:N)=> string | undefined,   // the text color (undefined: the theme's), as the labels layer
    // (the size: draw.label.fontSize, a CSS size or a function of the node; until 2026-11-29
    // also an option scale here)
    // with rootLabel: the root's label drawn like the highlighted label (box, border), at
    // full size also at the rim, kept inside the view (also when the root is filtered out
    // or out of view): it says where one is
    rootLabelHighlight?: boolean,
    // the labels of the selected nodes (n.selected) first in maxLabels (the filter keeps the
    // selected nodes visible), drawn like the highlighted label (its box) with the text and
    // the box's border in the selection's color (n.pathes.labelcolor), at full size also at
    // the rim and kept inside the view (2026-12-05)
    selectionLabels?: boolean,
    // a line from a label to its node: 'auto' when the label was pushed away from its
    // node, 'always', 'never'
    leaderLines?: LeaderLines,
    // ms: a label that appears grows from size 0, one that disappears shrinks to 0, and
    // the labels it pushes move smoothly (0: no animation)
    transition?:  number,
    // false: the label of the node under the mouse without that animation (it is there
    // at once and goes at once); the other labels keep it
    highlightTransition?: boolean,
}

// Labels placed by a relaxation (force) layout:
//   - each label is pulled toward its rest position (label-geometry.ts: above its node
//     in the center, outward beyond its node toward the rim)
//   - overlapping labels push each other apart along the axis of the smaller overlap,
//     as rectangles of their real size; a push toward the center counts little, so
//     labels give way outward
//   - positions are kept between frames as an offset from the node (warm start): a few
//     iterations per update during interaction, more when the view settles
// Until v1 every update restarted from the node and ran 175 steps of a d3 force
// simulation with circles of a fixed radius (jumping labels, overlaps of long ones).
//
// Appearing and disappearing (option transition, label-transition.ts): a new label
// grows from size 0, a label no longer in the data shrinks to 0. The relaxation uses
// the grown size, so a growing label pushes its neighbours away gradually; the drawn
// offset follows the relaxed one smoothly.
const ITERATIONS_MOVING = 8
const ITERATIONS_SETTLED = 40
const PULL = .25           // share of the way to the rest position per iteration
const INWARD = .25         // weight of a push toward the center (outward pushes: 1)
const MARGIN = .174        // free space between labels, em of the labels' font
const GAP = .52            // from the node to its label's box, em of the label's font

export class LabelForceLayer implements ILayer
{
    static type : LayerType<LabelForceLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:   true,
            hideOnDrag:  true,
            className:   'caption caption-label',
            data:        (layer:LabelForceLayer)=> labelsWithHover(ctx.unitdisk, layer.args),
            text:        (d:N)=> d.precalc.label,
            fill:       (d:N)=> undefined,
            background:  (n:N)=> !n.parent,
            maxLabels:   DEFAULT_MAX_LABELS,
            highlightLabel:  false,
            highlightPathLabels: false,
            highlightPathMax: null,
            rootLabel:   false,
            rootLabelHighlight: false,
            selectionLabels: false,
            leaderLines: 'auto',
            transition:  DEFAULT_TRANSITION,
            highlightTransition: true,
        }),
        create: (ctx, name, args)=> new LabelForceLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            LabelForceLayerArgs
    d3updatePattern: D3UpdatePattern
    d3updatePattern2: D3UpdatePattern
    name:            string
    private lenKey:  string           // the precalc key of this layer's label widths (name + 'len', built once)
    needs = <const>['data', 'transform', 'style']
    private drawn:N[] = []            // the labels drawn: the data and the shrinking ones
    private transitions = new LabelTransitions(
        ()=> this.args.transition,
        ()=> this.update.data(),
        ()=> !!this.d3updatePattern && !this.args.hidden,
        ()=> this.view.hypertree.isAnimationRunning(),
        (n:N)=> this.args.highlightTransition === false && !!n.highlighted,
        ()=> labelFont(this.view))

    update = {
        parent:         ()=> this.attach(),
        force:          ()=> {
            if (this.args.hidden)
                return
            if (this.view.hypertree.isAnimationRunning() && this.args.hideOnDrag)
                return
            this.relax(this.view.hypertree.isAnimationRunning() ? ITERATIONS_MOVING : ITERATIONS_SETTLED)
        },
        data:           ()=> {
            this.update.force()
            this.d3updatePattern.update.data()
            this.d3updatePattern2.update.data()

            if (this.args.background)
                this.d3updatePattern.addTextBackgroundRects(
                    paddingLeftRight,
                    paddingTopBottom,
                    .05,
                    this.name)
        },
        transformation: ()=> {
            this.update.force()
            this.d3updatePattern.update.transformation()
            this.d3updatePattern2.update.transformation()
        },
        // the hover state: the labels change when the layer shows the highlighted node or
        // its path, else only the highlighted label (markHoveredLabel)
        style:          ()=> {
            // (a selection changed: a style frame too, d3-hypertree update.pathes)
            if (this.args.highlightLabel || this.args.highlightPathLabels || this.args.selectionLabels) { this.update.data(); return }
            this.d3updatePattern.update.style()
            this.d3updatePattern2.update.style()
        }
    }

    constructor(view:LayerContext, name:string, args:LabelForceLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
        this.lenKey = name + 'len'
    }

    private growth(n:N) { return this.transitions.growth(n) }
    // the root's label as the highlighted label (rootLabelHighlight)
    private pinned(n:N) { return !!(this.args.rootLabel && this.args.rootLabelHighlight && n && !n.parent) }
    // at full size and kept inside the view: the pinned root's label, and with selectionLabels
    // the selected nodes' (always to be seen, however far one zooms out: the user, 2026-12-05;
    // the filter keeps the selected nodes anyway, culling.ts addPathToUnculled)
    private fullSize(n:N) { return this.pinned(n) || !!(this.args.selectionLabels && n && n.selected) }
    // the sizes and box dimensions of the labels of the last relaxation (per frame: the
    // relaxation sets them, the update and the leader lines read them; until 2026-12-02
    // computed on every call, 2 000 times a frame in the relaxation's iterations alone)
    private sizes = new Map<N, number>()
    private dims = new Map<N, { w:number, h:number }>()
    // the size of a label as drawn: its draw.label.fontSize times draw.label.shrinkAtRim,
    // times its growth; the pinned root's and the selected nodes' at full size (no shrinking toward the rim: fullSize)
    private size(n:N) : number {
        const s = this.sizes.get(n)
        return s !== undefined ? s : this.sizeOf(n)
    }
    private sizeOf(n:N) : number {
        if (this.fullSize(n))
            return captionFactor(<any>this.view.hypertree, n) * (this.view.hypertree ? this.view.hypertree.growth : 1) * this.growth(n)
        return labelSizeAt(this.view, n) * this.growth(n)
    }
    // the box's width (with the padding) and height at the label's size
    private dimsOf(n:N) : { w:number, h:number } {
        const k = this.size(n), ch = labelHeight(this.view)
        const { w, h } = labelSize(n, this.lenKey, ch, k)
        return { w: w + paddingsFor(ch).lr * k / 2, h }
    }
    // the pinned root's label and the selected nodes' (fullSize) inside the view: moved toward the middle while a corner of
    // its box is beyond the rim (projection.rim)
    private keepInView(n:N) {
        const proj = this.view.projection, fp = n.forcepoints
        const { w, h } = this.box(n), mid = proj.toView({ re: 0, im: 0 })
        const inside = ()=> [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sy])=> proj.rim({ re: fp.x + sx * w / 2, im: fp.y + sy * h / 2 }) < .97)
        for (let i = 0; i < 40 && !inside(); i++) {
            fp.x += (mid.re - fp.x) * .08
            fp.y += (mid.im - fp.y) * .08
        }
    }
    private box(n:N) : Box {
        const d = this.dims.get(n) || this.dimsOf(n)
        const fp = n.forcepoints
        return { x: fp.x, y: fp.y, w: d.w, h: d.h }
    }
    private gap(n:N) { return GAP * labelFont(this.view) * this.size(n) }
    private data() : N[] { return layerData(this.view, this.args.data, this) }

    // the relaxation: labels in n.forcepoints = { x, y } (box center, view coordinates)
    private relax(iterations:number) {
        // drawn in this frame: stamped by the filter (culling.ts acceptInto; until 2026-12-05
        // a Set of all visible nodes built per frame to ask for some 30 labels)
        const frameNo = this.view.cache.frameNo
        const visible = { has: (n:N)=> n.shownAt === frameNo }
        const proj = this.view.projection
        // the layer's labels, once per relaxation (until 2026-12-02 asked twice: the whole
        // selection with filter.labels.pinned ran twice per frame)
        const data = this.data()
        // the pinned root also when the filter left it out: its position this frame
        for (const n of data) if (this.pinned(n) && !visible.has(n)) {
            const t = this.view.unitdisk.args.transformation
            n.cache = proj.toView(t.transformPoint(n.layout.z)) as any
        }
        const labels = this.drawn = this.transitions.advance(data, n=> (visible.has(n) && !n.outOfView) || this.pinned(n))
        // the sizes, boxes and outward directions of this frame, once per label
        this.sizes.clear(); this.dims.clear()
        const rest:{ x:number, y:number }[] = [], ch = labelHeight(this.view)
        for (const n of labels) {
            const k = this.sizeOf(n)
            this.sizes.set(n, k)
            this.dims.set(n, this.dimsOf(n))
            const { w, h } = labelSize(n, this.lenKey, ch, k)
            const r = restCenter(n, w, h, this.gap(n), proj)
            rest.push({ x: r.re, y: r.im })
            const t = this.transitions.target(n)
            n.forcepoints = t ? { x: n.cache.re + t.dx, y: n.cache.im + t.dy } : { x: r.re, y: r.im }
        }
        const grown = labels.map(n=> this.growth(n))
        const margin = MARGIN * labelFont(this.view)
        const boxes = labels.map(n=> this.box(n))
        const outs = labels.map(n=> outward(n, proj))
        for (let it = 0; it < iterations; it++) {
            // pull toward the rest position
            for (let i = 0; i < labels.length; i++) {
                const r = rest[i], fp = labels[i].forcepoints, b = boxes[i]
                fp.x += (r.x - fp.x) * PULL
                fp.y += (r.y - fp.y) * PULL
                b.x = fp.x; b.y = fp.y
            }
            // separate overlapping labels (n is small: all pairs)
            for (let i = 0; i < labels.length; i++)
                for (let j = i + 1; j < labels.length; j++) {
                    const a = boxes[i], b = boxes[j]
                    const o = overlap(a, b, margin * Math.min(grown[i], grown[j]))
                    if (o.x <= 0 || o.y <= 0) continue
                    // along the axis of the smaller overlap, away from each other
                    const alongX = o.x < o.y
                    const s = alongX ? o.x : o.y
                    const sign = alongX ? Math.sign(a.x - b.x || 1) : Math.sign(a.y - b.y || 1)
                    const da = alongX ? { re: sign, im: 0 } : { re: 0, im: sign }
                    // a push toward the center weighs little: labels give way outward
                    const ua = outs[i], ub = outs[j]
                    const wa = (da.re * ua.re + da.im * ua.im) < 0 ? INWARD : 1
                    const wb = (-da.re * ub.re - da.im * ub.im) < 0 ? INWARD : 1
                    const sa = s * wa / (wa + wb), sb = s * wb / (wa + wb)
                    const fa = labels[i].forcepoints, fb = labels[j].forcepoints
                    fa.x += da.re * sa; fa.y += da.im * sa
                    fb.x -= da.re * sb; fb.y -= da.im * sb
                    a.x = fa.x; a.y = fa.y; b.x = fb.x; b.y = fb.y
                }
        }

        // keep the relaxed offsets; the drawn offsets follow them
        for (const n of labels) {
            const o = this.transitions.follow(n, n.forcepoints.x - n.cache.re, n.forcepoints.y - n.cache.im)
            n.forcepoints = { x: n.cache.re + o.dx, y: n.cache.im + o.dy }
            if (this.fullSize(n)) this.keepInView(n)
        }
        this.transitions.finish()
    }

    private labellen(d)
    {
        return d.precalc[this.lenKey]||0
    }

    // leaderLines 'auto': when the label is farther from its node than at its rest place
    private showsLine(d:N) : boolean {
        const mode = this.args.leaderLines
        if (mode === 'never' || !d.forcepoints) return false
        if (mode === 'always') return true
        return distanceToBox({ re: d.cache.re, im: d.cache.im }, this.box(d)) > this.gap(d) * 1.8
    }

    private attach() {
        const T = this
        // drawn like the highlighted label: the highlighted node's, the pinned root's, and with
        // selectionLabels the selected nodes' (their box's border in the selection's color)
        const selection = (d:N)=> !!(this.args.selectionLabels && d && d.selected)
        const marked = (d:N)=> !!(d && d.highlighted) || this.pinned(d) || selection(d)
        const boxStroke = (d:N)=> selection(d) && d.pathes ? d.pathes.labelcolor : undefined
        function calctransform(d, i, v) {
            if (!d.forcepoints)
                return ` translate(${d.cache.re} ${d.cache.im})`
            // size of the label (draw.label.fontSize times draw.label.shrinkAtRim, times its
            // growth), centered on its force point
            const k = T.size(d)
            return ` translate(${(d.forcepoints.x||0)-T.labellen(d)/2*k} ${d.forcepoints.y||0}) scale(${k})`
        }

        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.drawn,
            name:              this.name,
            className:         this.args.className,
            elementType:       'text',
            create:            s=> s.classed("P",            d=> d.name == 'P')
                                    .style("fill",         d=> (d.pathes && d.pathes.labelcolor) || this.args.fill(d))
                                    .style("stroke-width", d=> captionHalo(this.view, d))
                                    .call(s=> setLabelText(s, this.args.text)),
            // (on every frame while dragging: written only when changed, dom-write.ts)
            updateColor:       s=> s.each(function(d) {
                                        setStyle(this, 'fill', (d.pathes && d.pathes.labelcolor) || T.args.fill(d))
                                        setStyle(this, 'stroke-width', captionHalo(T.view, d))
                                    })
                                    .call(markHoveredLabel, T, marked, boxStroke),
            updateTransform:   s=> attrs(s, "transform", calctransform)
                                    .call(s=> setLabelText(s, this.args.text))
                                    .call(markHoveredLabel, T, marked, boxStroke)
        })

        // leader lines from the label (nearest point of its box) to its node; they fade
        // in and out with their label
        const lineEnd = (d:N)=> {
            const b = this.box(d)
            return { x: Math.max(b.x - b.w / 2, Math.min(b.x + b.w / 2, d.cache.re)),
                     y: Math.max(b.y - b.h / 2, Math.min(b.y + b.h / 2, d.cache.im)) }
        }
        this.d3updatePattern2 = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.drawn,
            name:              'label-link',
            className:         'label-link',
            elementType:       'line',
            create:            s=> {},
            updateColor:       s=> {},
            updateTransform:   s=> {
                                    styles(s, 'display',  d=> this.showsLine(d) ? null : 'none')
                                    styles(s, 'opacity',  d=> { const g = this.growth(d); return g < 1 ? g : null })
                                    attrs(s,  'x1',       d=> d.forcepoints ? lineEnd(d).x : d.cache.re)
                                    attrs(s,  'y1',       d=> d.forcepoints ? lineEnd(d).y : d.cache.im)
                                    attrs(s,  'x2',       d=> d.cache.re)
                                    return attrs(s, 'y2', d=> d.cache.im)
                                }
        })
    }
}
