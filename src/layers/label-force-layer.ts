import { N }               from '../data/n'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { LabelLayerBaseArgs, LeaderLines } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setStyle, setAttr, attrs, styles }  from '../view/dom-write'
import { setLabelText, captionHalo } from './label-layer'
import { labelCells }      from './label-measure'
import { TextPaint }       from '../webgl/styles'
import { LabelLook, labelLook, styleLabels, defaultLabelStyle } from './label-style'
import { Box, outward, labelSize, restCenter, stemEndCenter, overlap, distanceToBox, labelSizeAt, placeRootLabel, shownLabel, shownLabelLen, textScale } from './label-geometry'
import { paddingLeftRight, paddingTopBottom, paddingsFor, labelHeight, labelFont, labelGap, textMiddle } from './label-geometry'
import { iconBoxes }       from './emoji-layer'
import { stemRim }         from './stem-path'
import { C }               from '../geometry/hyperbolic-math'
import { LabelTransitions, DEFAULT_TRANSITION } from './label-transition'
import { chooseLabels, keptInView } from '../filter/labels'
import { captionBox }      from './label-measure'
import { captionFactor }   from './caption-px'
import { GLContext, widthOf } from '../webgl/draw'
import { textQuad }        from '../webgl/renderer'
import { fontKey }         from './text-image'

export interface LabelForceLayerArgs extends LabelLayerBaseArgs
{
    // (the size: draw.label.fontSize, a CSS size or a function of the node)
    // a line from a label to its node: 'auto' when the label was pushed away from its
    // node, 'always', 'never'; on or off with its label (no fading), not while the view moves
    leaderLines?: LeaderLines,
    // ms: a label that appears fades in, one that disappears fades out, and the labels it
    // pushes move smoothly (0: no animation); for every label
    transition?:  number,
    // where the root's label rests: 'node' beside the root, as every label beside its node;
    // 'stemEnd' at the other end of the root's stem (the stem layer's line into the root
    // wedge's gap), inside the rim (no leader line: the stem leads to the root); 'rim' its
    // middle where the ray from the view's middle through the stem's end meets the rim, moved
    // only as far as the window needs (it stays there: the other labels give way; no leader line)
    rootAt?:      RootLabelAt,
}
export type RootLabelAt = 'node' | 'stemEnd' | 'rim'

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
// Appearing and disappearing (option transition, label-transition.ts): a new label fades
// in, a label no longer in the data fades out, both at their full size. In the relaxation
// a label takes its full place from its first frame on: a new label appears where the
// relaxation puts it and stays there while it fades in, only its neighbours glide away; a
// label fading out keeps its place until it is gone, then its neighbours glide back (the
// user's choice, 2026-12-12; until then a label grew from size 0 and shrank to 0, and
// pushed by its grown size, so a new one moved while it grew). A label fading in and one
// fading out do not push each other: where one label takes the place of another, they
// cross-fade, each at its place (the same day: the leaving label pushed the new one, which
// glided to its place once the other was gone). The drawn offset follows the relaxed one
// smoothly.
const ITERATIONS_MOVING = 8
const ITERATIONS_SETTLED = 40
const PULL = .25           // share of the way to the rest position per iteration
const INWARD = .25         // weight of a push toward the center (outward pushes: 1)
const MARGIN = .174        // free space between labels, em of the labels' font
// (from the node to its label's box: LABEL_GAP em of the label's font, label-geometry.ts labelGap)

export class LabelForceLayer implements ILayer
{
    static type : LayerType<LabelForceLayerArgs> = {
        defaults: (ctx)=> ({
            type:        'labels-force',
            hidden:   false,
            hideOnDrag:  true,
            className:   'caption caption-label',
            data:        ()=> chooseLabels(ctx.unitdisk),
            background:  (n:N)=> !n.parent,
            style:       defaultLabelStyle(),
            shrinkAtRim: null,
            leaderLines: 'auto',
            transition:  DEFAULT_TRANSITION,
            rootAt:      'node',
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
    private drawn:N[] = []            // the labels drawn: the data and the ones fading out
    private transitions = new LabelTransitions(
        ()=> this.args.transition,
        // (drawn by WebGL: a frame of the tree, drawGL)
        ()=> this.view.layerstack && this.view.layerstack.glLayers.includes(this) ? this.view.hypertree.frames.request('style') : this.update.data(),
        ()=> !!this.d3updatePattern && !this.args.hidden,
        ()=> this.view.hypertree.isAnimationRunning(),
        ()=> false,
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
        // the highlight or a selection changed: the label choice (filter.labels.quotas)
        // and the looks (option style) follow them
        style:          ()=> this.update.data()
    }

    constructor(view:LayerContext, name:string, args:LabelForceLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
        this.lenKey = name + 'len'
    }

    // kept inside the view: the labels the choice says so for (their quota's show
    // 'evenIfNotVisible', filter/labels.ts)
    private keep(n:N) { return keptInView(this.view.cache, n) }
    // the looks (option style for the node), sizes and box dimensions of the labels of the
    // last relaxation (per frame: the relaxation sets them, the update and the leader
    // lines read them)
    private looks = new Map<N, LabelLook>()
    private sizes = new Map<N, number>()
    private dims = new Map<N, { w:number, h:number }>()
    private look(n:N) : LabelLook {
        return this.looks.get(n) || labelLook(this.args.style, n)
    }
    // the size of a label as drawn: its draw.label.fontSize times the rim factor (shrinkAtRim:
    // the layer's, else draw.label's)
    private size(n:N) : number {
        const s = this.sizes.get(n)
        return s !== undefined ? s : this.sizeOf(n)
    }
    private sizeOf(n:N) : number {
        return textScale(labelSizeAt(this.view, n, this.args.shrinkAtRim))
    }
    // the box's width (with the padding) and height at the label's size
    private dimsOf(n:N) : { w:number, h:number } {
        const k = this.size(n), ch = labelHeight(this.view)
        const { w, h } = labelSize(n, this.lenKey, ch, k)
        return { w: w + paddingsFor(ch).lr * k / 2, h }
    }
    private box(n:N) : Box {
        const d = this.dims.get(n) || this.dimsOf(n)
        const fp = n.forcepoints
        return { x: fp.x, y: fp.y, w: d.w, h: d.h }
    }
    private gap(n:N) {
        const k = this.size(n), icon = this.icons ? this.icons.get(n) : undefined
        return labelGap(this.view, k, icon, this.iconMargin, icon ? textMiddle(this.view, k) : 0)
    }
    // filter.labels.avoidIcons: the icons of the last relaxation (emoji-layer.ts iconBoxes) and
    // the free space kept from them; null: off
    private icons:Map<N, Box> | null = null
    private iconMargin = 0
    private data() : N[] { return layerData(this.view, this.args.data, this) }

    // the relaxation: labels in n.forcepoints = { x, y } (box center, view coordinates)
    private relax(iterations:number) {
        // drawn in this frame: stamped by the filter (culling.ts acceptInto; until 2026-12-05
        // a Set of all visible nodes built per frame to ask for some 30 labels)
        const frameNo = this.view.cache.frameNo
        const visible = { has: (n:N)=> n.shownAt === frameNo }
        const proj = this.view.projection
        // the layer's labels, asked once per relaxation (the label choice runs once per frame)
        const data = this.data()
        placeRootLabel(this.view, data)
        const labels = this.drawn = this.transitions.advance(data, n=> (visible.has(n) && !n.outOfView) || this.keep(n))
        // rootAt 'rim': the root label's middle, once a frame (stem-path.ts stemRim)
        const root = this.args.rootAt === 'rim' ? labels.find(n=> !n.parent) : undefined
        this.rim = root ? stemRim(this.view, root) : null
        // the icons the labels keep off (filter.labels.avoidIcons)
        const avoid = this.view.model.filter.labels.avoidIcons
        this.icons = avoid ? iconBoxes(this.view.layerstack.layers, this.view.cache) : null
        this.iconMargin = avoid ? (avoid.margin || 0) * labelFont(this.view) : 0
        const icons = this.icons && this.icons.size ? [...this.icons.values()] : null, iconMargin = this.iconMargin
        // the looks, sizes, boxes and outward directions of this frame, once per label
        this.looks.clear(); this.sizes.clear(); this.dims.clear()
        const rest:{ x:number, y:number }[] = [], ch = labelHeight(this.view)
        for (const n of labels) this.looks.set(n, labelLook(this.args.style, n))
        for (const n of labels) {
            const k = this.sizeOf(n)
            this.sizes.set(n, k)
            this.dims.set(n, this.dimsOf(n))
            const { w, h } = labelSize(n, this.lenKey, ch, k)
            // (at the rim: the drawn text's middle on the rim; the box stands on the first line's
            // baseline (textMiddle) and further lines go down from it, 1.2 em each
            // (label-layer.ts setLabelText); moved only as far as it takes to keep it inside the window)
            const m = this.atRim(n) && this.rim
            const lines = Math.round(h / (labelHeight(this.view) * k)) || 1
            // (the box with its padding: the frame a highlighted label draws stays in the window too)
            const pad = paddingsFor(ch)
            const r = m ? this.inWindow(m, w + pad.lr * k, h + 2 * pad.tb * k, textMiddle(this.view, k) + (lines - 1) * .6 * labelFont(this.view) * k)
                : this.atStemEnd(n) ? stemEndCenter(this.view, n, w, h, this.gap(n)) : restCenter(n, w, h, this.gap(n), proj)
            rest.push({ x: r.re, y: r.im })
            const t = this.transitions.target(n)
            n.forcepoints = t ? { x: n.cache.re + t.dx, y: n.cache.im + t.dy } : { x: r.re, y: r.im }
        }
        const fading = labels.map(n=> this.transitions.fading(n))
        // (the root's label at the rim keeps its place: rootAt 'rim')
        const pinned = labels.map(n=> this.atRim(n))
        // (filter.labels.quotas.pinned.avoidIcons false: these may lie over icons)
        const over = this.view.cache.labelsOverIcons
        const margin = MARGIN * labelFont(this.view)
        const boxes = labels.map(n=> this.box(n))
        const outs = labels.map(n=> outward(n, proj))
        const mids = icons ? labels.map(n=> textMiddle(this.view, this.size(n))) : null, text:Box = { x: 0, y: 0, w: 0, h: 0 }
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
                    // one fading in, the other fading out: they cross-fade (see above)
                    if (fading[i] && fading[j] && fading[i] !== fading[j]) continue
                    const a = boxes[i], b = boxes[j]
                    const o = overlap(a, b, margin)
                    if (o.x <= 0 || o.y <= 0) continue
                    // along the axis of the smaller overlap, away from each other (also a
                    // label fading in or out: at its full place, see above)
                    const alongX = o.x < o.y
                    const s = alongX ? o.x : o.y
                    const sign = alongX ? Math.sign(a.x - b.x || 1) : Math.sign(a.y - b.y || 1)
                    const da = alongX ? { re: sign, im: 0 } : { re: 0, im: sign }
                    // a push toward the center weighs little: labels give way outward
                    const ua = outs[i], ub = outs[j]
                    const wa = (da.re * ua.re + da.im * ua.im) < 0 ? INWARD : 1
                    const wb = (-da.re * ub.re - da.im * ub.im) < 0 ? INWARD : 1
                    if (pinned[i] && pinned[j]) continue
                    const sa = pinned[i] ? 0 : pinned[j] ? s : s * wa / (wa + wb), sb = s - sa
                    const fa = labels[i].forcepoints, fb = labels[j].forcepoints
                    fa.x += da.re * sa; fa.y += da.im * sa
                    fb.x -= da.re * sb; fb.y -= da.im * sb
                    a.x = fa.x; a.y = fa.y; b.x = fb.x; b.y = fb.y
                }
            // off the icons, last: an icon does not move, the label (its drawn text's box,
            // mids) goes along the axis of the smaller overlap, away from it
            if (icons)
                for (let i = 0; i < labels.length; i++) {
                    if (pinned[i] || (over && over.has(labels[i]))) continue
                    const a = boxes[i], fa = labels[i].forcepoints, t = text
                    t.x = a.x; t.y = a.y + mids[i]; t.w = a.w; t.h = a.h
                    for (let j = 0; j < icons.length; j++) {
                        const b = icons[j]
                        const ox = (t.w + b.w) / 2 + iconMargin - Math.abs(t.x - b.x)
                        if (ox <= 0) continue
                        const oy = (t.h + b.h) / 2 + iconMargin - Math.abs(t.y - b.y)
                        if (oy <= 0) continue
                        if (ox < oy) t.x += Math.sign(t.x - b.x || 1) * ox
                        else         t.y += Math.sign(t.y - b.y || -1) * oy
                    }
                    a.x = fa.x = t.x; a.y = fa.y = t.y - mids[i]
                }
        }

        // keep the relaxed offsets; the drawn offsets follow them
        labels.forEach((n, i)=> {
            if (pinned[i]) { n.forcepoints = { x: rest[i].x, y: rest[i].y }; return }
            const o = this.transitions.follow(n, n.forcepoints.x - n.cache.re, n.forcepoints.y - n.cache.im)
            // (a kept label, show 'evenIfNotVisible', stands like every other: the user,
            // 2026-12-19, "so wie die anderen labels"; until then moved until its middle was
            // inside the rim)
            n.forcepoints = { x: n.cache.re + o.dx, y: n.cache.im + o.dy }
        })
        this.transitions.finish()
    }

    // the root's label at the end of its stem (option rootAt)
    private atStemEnd(n:N) : boolean { return !n.parent && this.args.rootAt === 'stemEnd' }
    // the anchor of a label whose drawn text has its middle at c (mid: textMiddle), moved by the
    // shortest way until its box (w × h) lies inside the window (state.visibleBox; the rootAt
    // 'rim' label: the user, 2026-12-18, "nur so weit hochschieben"); a box larger than the
    // window: its middle in the window's middle along that axis. (2026-12-19 for a few hours a
    // middle outside the window went to the window's bottom, the user's "b) Immer am unteren
    // Rand"; removed the same day, the user: once the stem's end was right, it changed nothing in
    // the app, and 'rim' follows the line)
    private inWindow(c:C, w:number, h:number, mid:number) : C {
        const b = this.view.hypertree.state.visibleBox
        const into = (v:number, lo:number, hi:number, half:number)=> hi - lo < 2 * half ? (lo + hi) / 2 : Math.min(Math.max(v, lo + half), hi - half)
        const x = b ? into(c.re, b.x0, b.x1, w / 2) : c.re
        const y = b ? into(c.im, b.y0, b.y1, h / 2) : c.im
        return { re: x, im: y - mid }
    }
    // rootAt 'rim': the root label's middle on the rim this frame (relax); null: off, or the
    // stem's point on the rim lies beyond the view
    private rim:C | null = null
    // the root's label at the rim (option rootAt 'rim'; only where the stem reaches the rim)
    private atRim(n:N) : boolean { return !n.parent && !!this.rim }

    private labellen(d)
    {
        return shownLabelLen(d, this.lenKey)||0
    }

    // leaderLines 'auto': when the label is farther from its node than at its rest place.
    // No line while the view moves (as hideOnDrag hides the labels) or for a label fading
    // out (the user, 2026-12-12: no animation, on or off, not while dragging)
    private showsLine(d:N) : boolean {
        const mode = this.args.leaderLines
        if (mode === 'never' || !d.forcepoints || this.atStemEnd(d) || this.atRim(d)) return false
        if (this.view.hypertree.isAnimationRunning() || this.transitions.fading(d) === 'out') return false
        if (mode === 'always') return true
        return distanceToBox({ re: d.cache.re, im: d.cache.im }, this.box(d)) > this.gap(d) * 1.8
    }

    // a leader line's end at the label: the nearest point of its box to its node
    private lineEnd(d:N) : { x:number, y:number } {
        if (!d.forcepoints) return { x: d.cache.re, y: d.cache.im }
        const b = this.box(d)
        return { x: Math.max(b.x - b.w / 2, Math.min(b.x + b.w / 2, d.cache.re)),
                 y: Math.max(b.y - b.h / 2, Math.min(b.y + b.h / 2, d.cache.im)) }
    }

    // WebGL (view.renderer 'webgl'): every label as its text's bitmap (webgl/text-atlas.ts), its
    // background and box as rounded rectangles, the leader lines as dashes; the placement as
    // in the svg. The labels with a box over the others, the highlighted one last, the leader
    // lines on top (their group after the labels', as in the svg).
    public canDrawGL() : boolean { return true }
    private devPx = 0                   // drawGL: the plane's units per device pixel when the size was last free
    public drawGL(gl:GLContext) : boolean {
        const atlas = gl.batch.textAtlas, g = this.d3updatePattern && this.d3updatePattern.group
        if (!atlas || !g) return false
        this.update.force()
        const b = gl.batch, ht = this.view.hypertree, dpr = window.devicePixelRatio || 1
        // the size of a device pixel in the plane, for the bitmaps' sizes. While the application
        // holds the tree's size (api.suspendResize, a splitter dragged) the browser scales the
        // picture, every step to another size: the bitmaps of the size before the hold are kept
        // and scaled with it. At a size of their own every text asked for a new bitmap at every
        // step and was not drawn until it was made (the labels flickered, a cell all labels
        // share stood alone; 2026-12-29).
        if (!this.devPx || !ht.isResizeSuspended()) this.devPx = b.unitPerPx / dpr
        const atRest = !ht.isAnimationRunning(), devPx = this.devPx
        const ch = labelHeight(this.view), pad = paddingsFor(ch), m = captionBox(ht)
        const boxed:N[] = [], font = fontKey(g)
        const draw = (d:N, look:LabelLook)=> {
            const text = shownLabel(d)
            if (!text || !d.forcepoints) return
            // a label that came in this frame is drawn from the next one on (it fades in: a few
            // percent of opacity in its first frame): the frame that chose the labels does not
            // make the new ones' bitmaps too
            if (this.transitions.fresh(d)) return
            const k = this.size(d), a = this.transitions.opacity(d), len = this.labellen(d)
            const x = d.forcepoints.x - len / 2 * k, y = d.forcepoints.y
            const classes = this.args.className + (d.highlighted ? ' caption-highlighted' : '') + (look.box ? ' caption-boxed' : '') + (look.className ? ' ' + look.className : '')
            const halo = captionHalo(this.view, d), paint = gl.styles.text(g, font, classes, look.fill, halo)
            const lines = text.split('\n').length
            // the background (option background) and the box (style box): in the text's own
            // units, placed and scaled with it (d3-join.ts addTextBackgroundRects, label-style.ts boxFor)
            const bg = this.args.background ? (typeof this.args.background === 'function' ? (<any>this.args.background)(d) : this.args.background) : false
            const back = bg && len ? (()=> {
                const H = ch * lines + pad.tb, mid = (m ? m.center : -pad.tb / 2) + (lines - 1) * (m ? m.line : 0) / 2
                return { x: -pad.lr / 2, y: mid - H / 2, w: len + pad.lr, h: H, rx: .01 * ch / .05, ry: .03 * ch / .05 }
            })() : null
            if (back) {
                const p = gl.styles.paint(g, 'rect', 'caption-background', typeof bg === 'string' ? bg : undefined)
                b.roundRect(x + k * back.x, y + k * back.y, k * back.w, k * back.h, k * back.rx, k * back.ry, p.fill, null, 0, false, a)
            }
            if (look.box && m) {
                const p = gl.styles.paint(g, 'rect', 'caption-hover', typeof look.box === 'string' ? look.box : undefined, look.boxStroke)
                const height = m.height + (lines - 1) * m.line, q = height * .25
                const r = back || { x: -q, y: m.center - m.height / 2 - q * .5, w: len + 2 * q, h: height + q, rx: q, ry: q }
                b.roundRect(x + k * r.x, y + k * r.y, k * r.w, k * r.h, k * r.rx, k * r.ry, p.fill, p.stroke, widthOf(p.width, 1) * (p.px ? 1 : k), p.px, a)
            }
            // the bitmap on the device's pixels. While the view moves: at the label's full size (its
            // draw.label.fontSize factor) or a step of a quarter octave below it, the next at least
            // as large as drawn (made smaller by at most 16 %, a little soft at a dpr of 1; a label
            // moving to the rim takes a new one every few steps). At rest: at exactly its size, one
            // bitmap pixel on one device pixel (sharp as the svg); until it is made, the step's.
            const full = captionFactor(<any>ht, d) || k
            const step = Math.max(0, Math.floor(Math.log2(full / k) * 4))
            const put = (s:string, p:TextPaint, dx:number, dy:number)=> {
                const fontPx = Math.round(p.size * full * Math.pow(2, -step / 4) / devPx * 4) / 4
                const exactPx = atRest ? Math.round(p.size * k / devPx * 64) / 64 : 0
                const exact = exactPx ? atlas.get(s, p, exactPx) : null
                const t = exact || atlas.get(s, p, fontPx)
                if (t) textQuad(b, t, x + dx, y + dy, exact ? devPx : k * p.size / fontPx, a * p.opacity)
            }
            // a text with cells ('\t', label-cells.ts): a bitmap per cell at its column and line (the
            // lines 1.2 em apart, as the svg's tspans), each in its own color where the style gives one
            const cells = labelCells(ht, text)
            if (!cells) { put(text, paint, 0, 0); return }
            for (const c of cells) {
                const fill = (look.fillOf && look.fillOf(c)) || look.fill
                const p = fill === look.fill ? paint : gl.styles.text(g, font, classes, fill, halo)
                put(c.text, p, c.x * k, c.line * 1.2 * p.size * k)
            }
        }
        for (const d of this.drawn) {
            const look = this.look(d)
            if (look.box) boxed.push(d); else draw(d, look)
        }
        if (boxed.length) {
            gl.flush()
            boxed.sort((p, q)=> (p.highlighted ? 1 : 0) - (q.highlighted ? 1 : 0))
            for (const d of boxed) draw(d, this.look(d))
        }
        // the leader lines, dashed as the theme says (.label-link)
        const g2 = this.d3updatePattern2 && this.d3updatePattern2.group
        const lines = g2 ? this.drawn.filter(d=> this.showsLine(d)) : []
        if (lines.length) gl.group(g2, ()=> {
            const p = gl.styles.paint(g2, 'line', 'label-link')
            if (!p.stroke) return
            const w = widthOf(p.width, 1), unit = p.px ? b.unitPerPx : 1
            for (const d of lines) {
                const e = this.lineEnd(d), x2 = d.cache.re, y2 = d.cache.im
                const L = Math.hypot(x2 - e.x, y2 - e.y)
                if (!(L > 0)) continue
                const dash = p.dash ? p.dash.map(v=> v * unit) : null
                const period = dash ? dash.reduce((s, v)=> s + v, 0) : 0
                if (!dash || !(period > 0) || L / period > 500) { b.polyline([e.x, e.y, x2, y2], w, p.px, p.stroke); continue }
                const ux = (x2 - e.x) / L, uy = (y2 - e.y) / L
                for (let s = 0, i = 0; s < L; s += dash[i % dash.length], i++) {
                    if (i % 2) continue
                    const t = Math.min(L, s + dash[i % dash.length])
                    b.polyline([e.x + ux * s, e.y + uy * s, e.x + ux * t, e.y + uy * t], w, p.px, p.stroke)
                }
            }
        })
        return false
    }

    private attach() {
        const T = this
        const lookOf = (d:N)=> this.look(d)
        function calctransform(d, i, v) {
            if (!d.forcepoints)
                return ` translate(${d.cache.re} ${d.cache.im})`
            // size of the label (draw.label.fontSize times draw.label.shrinkAtRim), centered
            // on its force point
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
                                    .call(s=> setLabelText(s, shownLabel, t=> labelCells(this.view.hypertree, t))),
            // (on every frame while dragging: written only when changed, dom-write.ts)
            updateColor:       s=> s.each(function(d) { setStyle(this, 'stroke-width', captionHalo(T.view, d)) })
                                    .call(styleLabels, T, lookOf),
            // (the opacity before styleLabels: the label's box takes it from the text)
            updateTransform:   s=> attrs(s, "transform", calctransform)
                                    .call(s=> styles(s, 'opacity', (d:N)=> T.transitions.opacityStyle(d)))
                                    .call(s=> setLabelText(s, shownLabel, t=> labelCells(this.view.hypertree, t)))
                                    .call(styleLabels, T, lookOf)
        })

        // leader lines from the label (nearest point of its box) to its node: on or off,
        // without an opacity of their own (the theme's)
        this.d3updatePattern2 = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.drawn,
            name:              'label-link',
            className:         'label-link',
            elementType:       'line',
            create:            s=> {},
            updateColor:       s=> {},
            // (a hidden line keeps its old ends: they are written when it shows)
            updateTransform:   s=> s.each(function(d:N) {
                                    const shows = T.showsLine(d)
                                    setStyle(this, 'display', shows ? null : 'none')
                                    if (!shows) return
                                    const e = T.lineEnd(d)
                                    setAttr(this, 'x1', e.x)
                                    setAttr(this, 'y1', e.y)
                                    setAttr(this, 'x2', d.cache.re)
                                    setAttr(this, 'y2', d.cache.im)
                                })
        })
    }
}
