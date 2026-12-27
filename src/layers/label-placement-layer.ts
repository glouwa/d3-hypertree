import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { LabelLayerBaseArgs, LeaderLines } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setStyle, attrs, styles }           from '../view/dom-write'
import { setLabelText, captionHalo } from './label-layer'
import { labelCells }      from './label-measure'
import { LabelLook, labelLook, styleLabels, defaultLabelStyle } from './label-style'
import { Box, outward, labelSize, restCenter, besideNode, overlapping, distanceToBox, labelSizeAt, labelFullSize, placeRootLabel, shownLabel, shownLabelLen, textScale } from './label-geometry'
import { paddingLeftRight, paddingTopBottom, paddingsFor, labelHeight as captionHeightOf, labelFont } from './label-geometry'
import { LabelTransitions, DEFAULT_TRANSITION } from './label-transition'
import { chooseLabels, labelScorer, keptInView } from '../filter/labels'

export interface LabelPlacementLayerArgs extends LabelLayerBaseArgs
{
    // (the size: draw.label.fontSize, a CSS size or a function of the node)
    // a line from a label to its node: 'auto' for labels placed away from their node,
    // 'always', 'never'; on or off with its label (no fading), not while the view moves
    leaderLines?: LeaderLines,
    // ms: a label that appears fades in, one that disappears fades out, a label that
    // changes its place glides there (0: no animation); for every label
    transition?:  number,
}

const MARGIN = .174        // free space between labels, em of the labels' font
const GAP = .52            // from the node to its label's box, em of the label's font

// Labels placed like on a map (no simulation): every label has a list of candidate
// positions around its node, ordered by the distance to its rest position
// (label-geometry.ts: above the node in the center, outward toward the rim). The
// labels are placed in the order of their importance (the highlighted node, its path to
// the root, then the label selection's score: weight × distScale²); each takes the
// first candidate that overlaps no label placed before. A label without a free
// candidate is not drawn: the drawn labels never overlap. The candidate of the last
// frame comes first while it is free, so labels don't jump between candidates.
//
// Option transition (label-transition.ts): a placed label fades in, a label that is no
// longer placed fades out, both at their full size (until 2026-12-12 they grew from size 0
// and shrank to 0), a label that changes its candidate glides there. A label fading out
// no longer takes a place, so it may cross one fading in.
export class LabelPlacementLayer implements ILayer
{
    static type : LayerType<LabelPlacementLayerArgs> = {
        defaults: (ctx)=> ({
            type:        'labels-placed',
            hidden:   false,
            hideOnDrag:  false,
            className:   'caption caption-label',
            data:        ()=> chooseLabels(ctx.unitdisk),
            background:  false,
            style:       defaultLabelStyle(),
            leaderLines: 'auto',
            transition:  DEFAULT_TRANSITION,
        }),
        create: (ctx, name, args)=> new LabelPlacementLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            LabelPlacementLayerArgs
    d3updatePattern: D3UpdatePattern
    d3updatePattern2: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']
    placed:          N[] = []
    private drawn:   N[] = []                // the placed labels and the ones fading out
    private boxes = new Map<N, Box>()        // drawn box of each drawn label (center, full size)
    private last = new Map<N, string>()      // candidate id of the last frame
    private transitions = new LabelTransitions(
        ()=> this.args.transition,
        ()=> this.update.data(),
        ()=> !!this.d3updatePattern && !this.args.hidden,
        ()=> this.view.hypertree.isAnimationRunning(),
        ()=> false,
        ()=> labelFont(this.view))

    // hidden: nothing is drawn (d3-join.ts), so nothing is placed either (the
    // placement ran on every frame for the hidden layer: 2-3 ms per frame on a phone);
    // the layer comes back with a data frame (configure: effect 'layers')
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> { if (!this.args.hidden) this.place(); this.redraw(true) },
        transformation: ()=> { if (this.args.hidden) return; if (this.place()) this.redraw(true); else this.redraw(false) },
        // the highlight or a selection changed: the label choice and the looks follow them
        style:          ()=> this.update.data()
    }

    constructor(view:LayerContext, name:string, args:LabelPlacementLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    // the looks of the labels of the last placement (option style for the node)
    private looks = new Map<N, LabelLook>()
    private look(n:N) : LabelLook {
        let l = this.looks.get(n)
        if (!l) this.looks.set(n, l = labelLook(this.args.style, n))
        return l
    }
    private size(n:N) { return this.look(n).fullSize ? labelFullSize(this.view, n) : labelSizeAt(this.view, n) }
    private gap(n:N) { return GAP * labelFont(this.view) * this.size(n) }
    private data() : N[] { return layerData(this.view, this.args.data, this) }

    private priority(n:N, score:(n:N)=> number) : number {
        if (n.highlighted) return 3e15
        if (n.pathes && n.pathes.isPartOfAnyHighlightPath) return 2e15 + (1e3 - n.depth)
        if (!n.parent) return 1e15
        return score(n)                                 // the choice's score (filter.labels.filters)
    }

    // candidate box centers with ids: the rest position, 8 directions next to the
    // node, outward at growing distances (straight and turned); nearest to rest first
    private candidates(n:N, w:number, h:number) : { id:string, c:C }[] {
        const gap = this.gap(n), proj = this.view.projection
        const rest = restCenter(n, w, h, gap, proj)
        const list:{ id:string, c:C }[] = [{ id: 'rest', c: rest }]
        for (let i = 0; i < 8; i++) {
            const a = -Math.PI / 2 + i * Math.PI / 4
            list.push({ id: 'd' + i, c: besideNode(n, { re: Math.cos(a), im: Math.sin(a) }, w, h, gap) })
        }
        const u = outward(n, proj)
        for (const turn of [0, .45, -.45])
            for (const far of [1, 1.8, 2.6]) {
                const v = { re: u.re * Math.cos(turn) - u.im * Math.sin(turn), im: u.re * Math.sin(turn) + u.im * Math.cos(turn) }
                list.push({ id: `o${turn}:${far}`, c: besideNode(n, v, w, h, gap + (far - 1) * (h + w * .3)) })
            }
        const d = (c:C)=> Math.hypot(c.re - rest.re, c.im - rest.im)
        return list.sort((a, b)=> d(a.c) - d(b.c))
    }

    /** Places the labels; returns true if the set of drawn labels changed. */
    private place() : boolean {
        const score = labelScorer(this.view.unitdisk)
        const data = this.data()
        placeRootLabel(this.view, data)
        const prio = new Map<N, number>()
        for (const n of data) prio.set(n, this.priority(n, score))
        const labels = data.slice().sort((a, b)=> prio.get(b) - prio.get(a))
        this.looks.clear()
        const labelHeight = captionHeightOf(this.view)
        const margin = MARGIN * labelFont(this.view)
        const boxes:Box[] = []
        const placed:N[] = []
        const last = new Map<N, string>()
        for (const n of labels) {
            const k = this.size(n)
            const { w, h } = labelSize(n, this.name + 'len', labelHeight, k)
            if (!w) continue
            const W = w + paddingsFor(labelHeight).lr * k / 2
            const cands = this.candidates(n, W, h)
            const prev = this.last.get(n)
            if (prev) { const i = cands.findIndex(c=> c.id === prev); if (i > 0) cands.unshift(cands.splice(i, 1)[0]) }
            // (a kept label, show 'evenIfNotVisible': its candidates like every other label's,
            // the user, 2026-12-19; until then each moved until its middle was inside the rim)
            for (const cand of cands) {
                const b = { x: cand.c.re, y: cand.c.im, w: W, h }
                if (boxes.some(o=> overlapping(o, b, margin))) continue
                boxes.push(b)
                placed.push(n)
                n.placedLabel = b
                last.set(n, cand.id)
                break
            }
        }
        this.last = last
        this.placed = placed

        // drawn: the placed labels (fading in, gliding to their place) and the ones fading out
        const visible = new Set<N>(this.view.cache.unculledNodes || [])
        const drawn = this.transitions.advance(placed, n=> (visible.has(n) && !n.outOfView) || keptInView(this.view.cache, n))
        const isPlaced = new Set(placed)
        const drawnBoxes = new Map<N, Box>()
        for (const n of drawn) {
            const b = isPlaced.has(n) ? n.placedLabel : this.boxes.get(n)
            if (!b) continue
            const o = isPlaced.has(n)
                ? this.transitions.follow(n, b.x - n.cache.re, b.y - n.cache.im)
                : this.transitions.follow(n)
            drawnBoxes.set(n, { x: n.cache.re + o.dx, y: n.cache.im + o.dy, w: b.w, h: b.h })
        }
        const prev = this.drawn
        this.drawn = drawn.filter(n=> drawnBoxes.has(n))
        this.boxes = drawnBoxes
        this.transitions.finish()
        return prev.length !== this.drawn.length || prev.some((n, i)=> n !== this.drawn[i])
    }

    private redraw(dataChanged:boolean) {
        if (dataChanged) {
            this.d3updatePattern.update.data()
            this.d3updatePattern2.update.data()
            if (this.args.background)
                this.d3updatePattern.addTextBackgroundRects(paddingLeftRight, paddingTopBottom, .05, this.name, this.args.background)
        }
        else {
            this.d3updatePattern.update.transformation()
            this.d3updatePattern2.update.transformation()
        }
    }

    // leaderLines 'auto': for a label placed away from its node. No line while the view
    // moves or for a label fading out (the user, 2026-12-12: no animation, on or off, not
    // while dragging)
    private showsLine(d:N) : boolean {
        const mode = this.args.leaderLines
        const b = this.boxes.get(d)
        if (mode === 'never' || !b) return false
        if (this.view.hypertree.isAnimationRunning() || this.transitions.fading(d) === 'out') return false
        if (mode === 'always') return true
        return distanceToBox({ re: d.cache.re, im: d.cache.im }, b) > this.gap(d) * 1.8
    }

    private attach() {
        const lookOf = (d:N)=> this.look(d)
        const transform = (d:N)=> {
            const b = this.boxes.get(d), k = textScale(this.size(d))
            const w = (shownLabelLen(d, this.name + 'len') || 0) * k
            return b ? ` translate(${b.x - w / 2} ${b.y}) scale(${k})` : ` translate(${d.cache.re} ${d.cache.im})`
        }
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.drawn,
            name:              this.name,
            className:         this.args.className,
            elementType:       'text',
            create:            s=> s.call(s=> setLabelText(s, shownLabel, t=> labelCells(this.view.hypertree, t))),
            // (written only when changed, dom-write.ts)
            updateColor:       s=> {
                                    const view = this.view
                                    return s.each(function(d) { setStyle(this, 'stroke-width', captionHalo(view, d)) })
                                    .call(styleLabels, this, lookOf)
                                },
            // (the opacity before styleLabels: the label's box takes it from the text)
            updateTransform:   s=> attrs(s, "transform", transform)
                                    .call(s=> styles(s, 'opacity', (d:N)=> this.transitions.opacityStyle(d)))
                                    .call(s=> setLabelText(s, shownLabel, t=> labelCells(this.view.hypertree, t)))
                                    .call(styleLabels, this, lookOf)
        })
        const lineEnd = (d:N)=> {
            const b = this.boxes.get(d)
            return { x: Math.max(b.x - b.w / 2, Math.min(b.x + b.w / 2, d.cache.re)),
                     y: Math.max(b.y - b.h / 2, Math.min(b.y + b.h / 2, d.cache.im)) }
        }
        this.d3updatePattern2 = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.drawn,
            name:              this.name + '-link',
            className:         'label-link',
            elementType:       'line',
            create:            s=> {},
            updateColor:       s=> {},
            // (on or off, without an opacity of its own: the theme's)
            updateTransform:   s=> {
                                    styles(s, 'display', d=> this.showsLine(d) ? null : 'none')
                                    attrs(s, 'x1', d=> lineEnd(d).x); attrs(s, 'y1', d=> lineEnd(d).y)
                                    attrs(s, 'x2', d=> d.cache.re)
                                    return attrs(s, 'y2', d=> d.cache.im)
                                }
        })
    }
}
