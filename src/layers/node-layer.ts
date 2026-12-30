import { N, F_EXIT }       from '../data/n'
import type { C }          from '../geometry/hyperbolic-math'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { StateLayerArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs, setAttr } from '../view/dom-write'
import { stateBits, HIGHLIGHTED, SELECTED } from './state-display'
import { GLContext, widthOf, translateScale } from '../webgl/draw'
import type { GPUNodeStyle } from '../webgl/gpu-tree'
import { select as d3select } from 'd3'
import { NodeDrawing, NodeDrawingOption, nodeShapes, nodeSymbols, drawingOf, scaledPath } from './node-drawings'
import { sizeFactorOf, sizeFactorsIn } from './shrink-at-rim'
import type { ShrinkAtRim } from '../config/schema'

// the class of a symbol's path (its fill the symbol's color, the theme's), on the root with
// on-root (the themes: the root's color, the root's disk is light)
const SYMBOL_CLASS = 'node-symbol', ROOT_SYMBOL_CLASS = 'node-symbol on-root'
const symbolClass = (d:N)=> d.parent ? SYMBOL_CLASS : ROOT_SYMBOL_CLASS
// a group of the layer's drawings (svg), attached by updateMarks while it has some
const markGroup = (c:string)=> { const e = <SVGGElement>document.createElementNS('http://www.w3.org/2000/svg', 'g'); e.setAttribute('class', c); return e }

export interface NodeLayerArgs extends StateLayerArgs
{
    className?:  string,
    r?:          (d:N)=> number,       // the radius in the middle of the disk; default draw.node.r
    // this layer's disks toward the rim (shrink-at-rim.ts); null: draw.node.shrinkAtRim
    shrinkAtRim?: ShrinkAtRim | null,
    transform?:  (d:N)=> string,       // default: the node's position, scaled by the rim factor (shrinkAtRim)
    fill?:       (d)=> any,
    stroke?:     (d)=> any,
    strokeWidth?:(d)=> any,
    // which nodes get a disk: the common choices by name, a function for anything else
    // (NodeShow; until 2026-11-29 'leaves' meant innerleaves and its test was the core
    // option draw.node.filter)
    show?:       NodeShow,
    // nodes with hidden children (the filter hid some of them: n.hasOutChildren, class
    // lazy, red in the themes) are drawn this much larger (the only factor for them: until
    // 2026-11-29 1.5 here and × .8 in draw.node.scale's default)
    lazyScale?:  number,
    // the outline of a node: 'disk' or null (default), 'square', 'diamond', 'triangle', a
    // name of nodeShapes, a drawing { d }, or a function of the node giving one of them
    shape?:      NodeDrawingOption,
    // a mark painted into the shape (class node-symbol, its fill the color): null (none),
    // 'arrow', 'plus', 'minus', 'cross', 'star', a name of nodeSymbols, a drawing { d }, or a
    // function of the node. Default: a star on the root and on the filter's start node.
    symbol?:     NodeDrawingOption,
}

/**
 * Which nodes get a disk (layer nodes, option show) among the visible ones:
 * 'all' every node; 'leaves' the leaves of the data; 'innerleaves' (default) the ends of
 * the tree as drawn: the leaves, the root and the inner nodes whose children the filter
 * hid (n.hasOutChildren beyond the zoom: they end the drawn tree, their disk says there
 * is more); or a function of the node.
 */
export type NodeShow = 'all' | 'leaves' | 'innerleaves' | ((n:N)=> boolean)

// the default of option transform: the node's position, scaled by the rim factor (what
// shrinkAtRim leaves of a disk at its place: shrink-at-rim.ts sizeFactor; scale: the layer's
// own, the type's default without a layer asks draw.node). The
// WebGL path recognizes it and takes the numbers directly (place): building the string
// and parsing it back (translateScale) cost 4 ms of a phone's frame on the Tree of Life
// (2026-12-02). An own transform function is parsed as before.
const DEFAULT_TRANSFORMS = new WeakSet<Function>()
function defaultTransform(scale:(d:N)=> number) : (d:N)=> string {
    const f = (d:N)=> ` translate(${d.cache.re} ${d.cache.im}) scale(${scale(d)})`
    DEFAULT_TRANSFORMS.add(f)
    return f
}

const isLeaf = (n:N)=> !n.children || !n.children.length
const showTests : { [name:string]: (n:N)=> boolean } = {
    all:         ()=> true,
    leaves:      isLeaf,
    innerleaves: n=> isLeaf(n) || !n.parent || n.hasOutChildren,
}

// The node disks.
export class NodeLayer implements ILayer
{
    static type : LayerType<NodeLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:   false,
            hideOnDrag:  false,
            className:   'node',
            show:        'innerleaves',
            r:           (d:N)=> ctx.model.draw.node.r(ctx.unitdisk, d),
            shrinkAtRim: null,
            transform:   defaultTransform((d:N)=> sizeFactorOf(ctx, 'node', d)),
            fill:        n=> undefined,
            stroke:      n=> undefined,
            strokeWidth: n=> undefined,
            highlight:       'path',
            selection:   'path',
            lazyScale:   1.2,
            shape:       null,
            // (the root and the filter's start node: cache.spezialNodes, at most two)
            symbol:      (n:N)=> ctx.cache.spezialNodes.includes(n) ? 'star' : null,
        }),
        create: (ctx, name, args)=> new NodeLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            NodeLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> { this.d3updatePattern.update.data(); this.updateMarks() },
        transformation: ()=> { this.d3updatePattern.update.transformation(); this.updateMarks() },
        style:          ()=> { this.d3updatePattern.update.style(); this.updateMarks() },
    }

    constructor(view:LayerContext, name:string, args:NodeLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
        // (the type's default transform: this layer's, with its own shrinkAtRim)
        if (DEFAULT_TRANSFORMS.has(args.transform)) args.transform = defaultTransform((d:N)=> this.scale(d))
    }

    // a disk's scale: what shrinkAtRim leaves of its radius at its place (the layer's own,
    // else draw.node's, else draw's; read when used: draw changes with a frame)
    private scale(d:N) : number {
        return sizeFactorOf(this.view, 'node', d, this.args.shrinkAtRim)
    }

    // the nodes to draw: option data (a channel or a function), else by option show
    private data() : N[] {
        if (this.args.data) return layerData(this.view, this.args.data, this)
        const show = this.args.show, nodes = this.view.cache.unculledNodes
        if (show === 'all') return nodes
        const test = typeof show === 'function' ? show : showTests[show]
        if (!test) throw new Error(`layer ${this.name}: unknown show '${show}' (all, leaves, innerleaves or a function)`)
        return nodes.filter(test)
    }

    // the radius: the layer's r, larger for nodes with hidden children (lazyScale)
    // WebGL (view.renderer 'webgl'): disks at the transform's position and scale, the
    // classes and inline styles as in svg (the stroke scales with the disk, as in svg)
    public drawGL(gl:GLContext) : boolean {
        // the whole tree from the GPU (in the tree's order), then the highlighted node over it as
        // in the filtered mode (when the GPU tree gives it a disk; a visible node: its view
        // position is there)
        // (the disks' scales of this frame: shrinkAtRim's places read once, not per disk)
        const scale = sizeFactorsIn(this.view, 'node', this.args.shrinkAtRim)
        if (gl.gpu && !this.args.data) {
            this.drawGPU(gl)
            const test = this.showTest()
            for (const d of this.view.cache.unculledNodes) if (d.highlighted && test(d)) this.drawDisk(gl, d, scale)
            return false
        }
        // the highlighted node last: above the others (as the svg's, moved to the end of its group)
        const data = this.data(), highlighted = data.filter(d=> d.highlighted)
        for (const d of highlighted.length ? data.filter(d=> !d.highlighted).concat(highlighted) : data) this.drawDisk(gl, d, scale)
        return false
    }

    // the nodes that get a disk without the filter (view.webgl.nodes 'all'): option show,
    // innerleaves meaning the leaves and the root
    private showTest() : (n:N)=> boolean {
        const show = this.args.show
        return typeof show === 'function' ? show : show === 'all' ? ()=> true : show === 'leaves' ? isLeaf : (n:N)=> isLeaf(n) || !n.parent
    }

    // a node's position and scale for the WebGL path: the numbers of the default transform,
    // or an own transform function's string parsed
    private place(d:N) : { tx:number, ty:number, s:number } {
        return translateScale(this.args.transform(d))
    }
    // whether option transform is the default one (asked once per function, not per node
    // and frame: a WeakSet lookup each until 2026-12-05)
    private transformAsked:Function | undefined
    private transformIsDefault = false
    private defaultTransform() : boolean {
        const f = this.args.transform
        if (f !== this.transformAsked) { this.transformAsked = f; this.transformIsDefault = DEFAULT_TRANSFORMS.has(f) }
        return this.transformIsDefault
    }
    // the scale in the middle of the disk (the GPU tree: the nodes have no view position, the
    // shader places them and shrinks every disk down to nothing at the rim, whatever
    // shrinkAtRim says): 1, or what an own transform gives (asked at distScale 1)
    private scaleInMiddle(d:N) : number {
        return this.defaultTransform() ? 1 : translateScale(this.args.transform(d)).s
    }

    // the class string of a node by its state bits (root, exit, lazy, highlighted, selected),
    // built once per combination (until 2026-12-02 five concatenations per node and frame)
    private classStrings:string[] = []
    private classesOf(d:N, lazy:boolean) : string {
        const bits = (d.parent ? 0 : 1)
                   + (d.flags & F_EXIT ? 2 : 0)                    // (a leaf of the data with numLeafs: data/n.ts nodeFlags)
                   + (lazy && d.hasOutChildren ? 4 : 0)
                   + stateBits(this.args.highlight, this.args.selection, d) * 8       // (8 highlighted, 16 selected)
        let s = this.classStrings[bits]
        if (s === undefined) {
            s = this.args.className + (bits & 1 ? ' root' : ' leaf')
            if (bits & 2) s += ' exit'
            if (bits & 4) s += ' lazy'
            if (bits & 8) s += ' highlighted'
            if (bits & 16) s += ' selected'
            this.classStrings[bits] = s
        }
        return s
    }

    // a node's disk into the batch, at its transform's position and scale (scale: the default transform's)
    private drawDisk(gl:GLContext, d:N, scale:(d:N)=> number) {
        const b = gl.batch, g = this.d3updatePattern.group
        {
            const classes = this.classesOf(d, true)
            const lc = d.pathes && d.pathes.labelcolor
            const paint = gl.styles.paint(g, 'circle', classes, lc || this.args.fill(d), lc || this.args.stroke(d), lc || this.args.strokeWidth(d))
            const sw = widthOf(paint.width, 1)
            const shape = this.shapeOf(d), symbol = this.symbolOf(d)
            if (shape || symbol) {
                const t = this.defaultTransform() ? null : this.place(d)
                const s = t ? t.s : scale(d)
                const sym = symbol ? gl.styles.paint(g, 'path', symbolClass(d)).fill : null
                b.mark(t ? t.tx : d.cache.re, t ? t.ty : d.cache.im, this.radius(d) * s, paint.fill, paint.stroke, paint.px ? sw : sw * s, paint.px,
                       shape ? b.atlas.cell(shape) : -1, symbol ? b.atlas.cell(symbol) : -1, sym)
            }
            // (the default transform: the numbers directly, no object per node and frame)
            else if (this.defaultTransform()) {
                const s = scale(d)
                b.disk(d.cache.re, d.cache.im, this.radius(d) * s, paint.fill, paint.stroke, paint.px ? sw : sw * s, paint.px)
            }
            else {
                const t = this.place(d)
                b.disk(t.tx, t.ty, this.radius(d) * t.s, paint.fill, paint.stroke, paint.px ? sw : sw * t.s, paint.px)
            }
        }
    }

    // view.webgl.nodes 'all': every node of the tree that option show asks for (without the
    // filter: innerleaves are the leaves and the root), from the GPU tree, at distScale 1
    private drawGPU(gl:GLContext) {
        const g = this.d3updatePattern.group, f = gl.gpu!, test = this.showTest()
        const style:GPUNodeStyle = n=> {
            if (!test(n)) return null
            const classes = this.classesOf(n, false)
            const lc = n.pathes && n.pathes.labelcolor
            const paint = gl.styles.paint(g, 'circle', classes, lc || this.args.fill(n), lc || this.args.stroke(n), lc || this.args.strokeWidth(n))
            const ds = n.distScale
            n.distScale = 1
            const s = this.scaleInMiddle(n), r = this.args.r(n) * s
            n.distScale = ds
            const sw = widthOf(paint.width, 1)
            return { r0: r, fill: paint.fill, stroke: paint.stroke, sw0: paint.px ? sw * gl.batch.unitPerPx : sw * s }
        }
        f.tree.drawNodes(f.root, style, gl.reason !== 'transform', f.P, f.θ, f.proj)
    }

    /**
     * The node whose drawing lies at a view position (v: as interaction.click.onClick's
     * position), for the pointer: within its radius, at least minPx css pixels around its
     * middle (a finger); of several the nearest middle. Only the drawn nodes of this frame.
     */
    public nodeAt(v:C, minPx = 0) : N | undefined {
        const plane = this.view.parent && this.view.parent.node && <SVGGraphicsElement>this.view.parent.node()
        const m = plane && plane.getScreenCTM && plane.getScreenCTM()
        const unitPerPx = m ? 1 / (Math.hypot(m.a, m.b) || 1) : 0
        let best:N | undefined, nearest = Infinity
        if (this.args.hidden) return undefined
        // (the layer's nodes of the frame: also with WebGL, where the svg join is not updated)
        for (const d of this.data()) {
            const t = this.defaultTransform() ? null : this.place(d)
            const x = t ? t.tx : d.cache.re, y = t ? t.ty : d.cache.im
            const r = Math.max(this.radius(d) * (t ? t.s : this.scale(d)), minPx * unitPerPx)
            const q = Math.hypot(x - v.re, y - v.im)
            if (q <= r && q < nearest) { nearest = q; best = d }
        }
        return best
    }

    // a node's shape and symbol (null: the disk, none)
    private shapeOf(d:N) : NodeDrawing | null { return this.args.shape === null ? null : drawingOf(this.args.shape, nodeShapes, d, 'shape') }
    private symbolOf(d:N) : NodeDrawing | null { return this.args.symbol === null ? null : drawingOf(this.args.symbol, nodeSymbols, d, 'symbol') }

    /**
     * With the WebGL renderer: the distance cells of these nodes' drawings (options shape and
     * symbol) made before they are drawn (Hypertree api.prepareImages). Made in a frame instead,
     * when a drawing is first drawn, a cell holds that frame up. One task per drawing: the page
     * stays responsive. onProgress(0..1). Resolved with no bitmaps of its own. (A drawing an
     * option's function gives only by a node's state in a frame is made when it is first drawn.)
     */
    public async prepareImages(nodes:N[], onProgress?:(f:number)=> void) : Promise<string[]> {
        const gl = this.view.layerstack.gl
        if (!gl || this.args.hidden || (this.args.shape === null && this.args.symbol === null)) return []
        const drawings = new Set<NodeDrawing>()
        for (const n of nodes) {
            const shape = this.shapeOf(n), symbol = this.symbolOf(n)
            if (shape) drawings.add(shape)
            if (symbol) drawings.add(symbol)
        }
        let done = 0
        for (const dr of drawings) {
            gl.batch.atlas.cell(dr)
            if (onProgress) onProgress(++done / drawings.size)
            await new Promise(r=> setTimeout(r))
        }
        return []
    }

    // svg: the nodes with a shape as paths in a group of their own (their circle hidden), the
    // symbols in one above it; both groups after the circles (a highlighted circle moved to
    // the end of the layer's group goes below them again), each only while it has a path
    private shapesGroup = markGroup('node-shapes')
    private symbolsGroup = markGroup('node-symbols')
    private updateMarks() {
        const group = this.d3updatePattern.group, nodes:N[] = this.d3updatePattern.data || []
        const withShape:[N, NodeDrawing][] = [], withSymbol:[N, NodeDrawing][] = []
        if (this.args.shape !== null || this.args.symbol !== null)
            for (const d of nodes) {
                const sh = this.shapeOf(d), sy = this.symbolOf(d)
                if (sh) withShape.push([d, sh])
                if (sy) withSymbol.push([d, sy])
            }
        const shapes = this.shapesGroup, symbols = this.symbolsGroup
        for (const [g, items] of <[SVGGElement, any[]][]>[[shapes, withShape], [symbols, withSymbol]])
            if (!items.length && g.parentNode) g.remove()
        // (in this order at the end: the shapes, then the symbols)
        if (withShape.length && (shapes.parentNode !== group || (shapes.nextSibling !== null && shapes.nextSibling !== symbols))) group.appendChild(shapes)
        if (withSymbol.length && (symbols.parentNode !== group || symbols.nextSibling !== null)) group.appendChild(symbols)
        const $this = this
        const join = (parent:SVGGElement, items:[N, NodeDrawing][], each:(e:Element, d:N, dr:NodeDrawing, r:number)=> void)=>
            items.length && (<any>d3select(parent)).selectAll('path').data(items, (it:[N, NodeDrawing])=> it[0].mergeId)
                .join('path')
                .each(function(this:Element, it:[N, NodeDrawing]) {
                    const [d, dr] = it, r = $this.radius(d)
                    setAttr(this, 'transform', $this.args.transform(d))
                    setAttr(this, 'd', scaledPath(dr, r))
                    each(this, d, dr, r)
                })
        join(shapes, withShape, (e, d)=> {
            setAttr(e, 'class', this.classesOf(d, true))
            const lc = d.pathes && d.pathes.labelcolor
            setStyle(e, 'fill', lc || this.args.fill(d))
            setStyle(e, 'stroke', lc || this.args.stroke(d))
            setStyle(e, 'stroke-width', lc || this.args.strokeWidth(d))
        })
        // (a drawing of lines: no fill, its width scaled with the node, the class's stroke color)
        join(symbols, withSymbol, (e, d, dr, r)=> {
            setAttr(e, 'class', symbolClass(d))
            setStyle(e, 'fill', dr.strokeWidth ? 'none' : null)
            setStyle(e, 'stroke-width', dr.strokeWidth ? `${dr.strokeWidth * r}px` : null)     // (a css length needs its unit; px: the svg's units)
            setStyle(e, 'stroke-linecap', dr.strokeWidth ? 'round' : null)
            setStyle(e, 'stroke-linejoin', dr.strokeWidth ? 'round' : null)
        })
    }

    private radius(d:N) {
        const r = this.args.r(d)
        return d.hasOutChildren ? r * this.args.lazyScale : r
    }

    private attach() {
        const $this = this
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.data(),
            name:              this.name,
            className:         this.args.className,
            elementType:       'circle',
            // (r and lazy: in updateTransform, which follows create)
            create:            s=> s.classed("root",      d=> !d.parent)
                                    .classed("leaf",      d=> d.parent)
                                    .classed("exit",      d=> (!d.children || !d.children.length)
                                                              && d.data && d.data.numLeafs)
                                    .style("stroke",       d=> (d.pathes && d.pathes.labelcolor) || this.args.stroke(d))
                                    .style("stroke-width", d=> (d.pathes && d.pathes.labelcolor) || this.args.strokeWidth(d)),

            // (on every frame while dragging: written only when changed, dom-write.ts)
            updateColor:       s=> s.each(function(d) {
                                    const state = stateBits($this.args.highlight, $this.args.selection, d)
                                    setClass(this, 'highlighted', !!(state & HIGHLIGHTED))
                                    setClass(this, 'selected', !!(state & SELECTED))
                                    setStyle(this, 'fill', (d.pathes && d.pathes.labelcolor) || $this.args.fill(d))
                                    // the radius may follow the hover (draw.node.r with
                                    // n.highlighted), and the highlighted node lies above the others
                                    setAttr(this, 'r', $this.radius(d))
                                    // (a node with a shape: drawn as its path, updateMarks)
                                    setStyle(this, 'display', $this.args.shape !== null && $this.shapeOf(d) ? 'none' : null)
                                    if (d.highlighted && this.parentNode && this.parentNode.lastChild !== this) this.parentNode.appendChild(this)
                                }),

            // (lazy was set only when a disk was created: a node that got or lost
            // hidden children kept its color)
            updateTransform:   s=> attrs(s, "transform", d=> this.args.transform(d))
                                    .each(function(d) {
                                        setAttr(this, 'r', $this.radius(d))
                                        setClass(this, 'lazy', d.hasOutChildren)
                                    }),
        })
    }
}
