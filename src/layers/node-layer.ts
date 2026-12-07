import { N, F_EXIT }       from '../data/n'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { StateLayerArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs, setAttr } from '../view/dom-write'
import { showsState }               from './state-display'
import { GLContext, widthOf, translateScale } from '../webgl/draw'
import type { GPUNodeStyle } from '../webgl/gpu-tree'

export interface NodeLayerArgs extends StateLayerArgs
{
    className?:  string,
    r?:          (d:N)=> number,       // the radius; default draw.node.r
    transform?:  (d:N)=> string,       // default: the node's position, scaled by draw.node.scale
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
}

/**
 * Which nodes get a disk (layer nodes, option show) among the visible ones:
 * 'all' every node; 'leaves' the leaves of the data; 'innerleaves' (default) the ends of
 * the tree as drawn: the leaves, the root and the inner nodes whose children the filter
 * hid (n.hasOutChildren beyond the zoom: they end the drawn tree, their disk says there
 * is more); or a function of the node.
 */
export type NodeShow = 'all' | 'leaves' | 'innerleaves' | ((n:N)=> boolean)

// the default of option transform: the node's position, scaled by draw.node.scale. The
// WebGL path recognizes it and takes the numbers directly (place): building the string
// and parsing it back (translateScale) cost 4 ms of a phone's frame on the Tree of Life
// (2026-12-02). An own transform function is parsed as before.
const DEFAULT_TRANSFORMS = new WeakSet<Function>()
function defaultTransform(ctx:LayerContext) : (d:N)=> string {
    const f = (d:N)=> ` translate(${d.cache.re} ${d.cache.im}) scale(${ctx.model.draw.node.scale(d)})`
    DEFAULT_TRANSFORMS.add(f)
    return f
}

const isLeaf = (n:N)=> !n.children || !n.children.length
const showTests : { [name:string]: (n:N)=> boolean } = {
    all:         ()=> true,
    leaves:      isLeaf,
    innerleaves: n=> isLeaf(n) || !n.parent || (n.hasOutChildren && n.isOutλ),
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
            transform:   defaultTransform(ctx),
            fill:        n=> undefined,
            stroke:      n=> undefined,
            strokeWidth: n=> undefined,
            highlight:       'path',
            selection:   'path',
            lazyScale:   1.2,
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
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:NodeLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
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
        if (gl.gpu && !this.args.data) {
            this.drawGPU(gl)
            const test = this.showTest()
            for (const d of this.view.cache.unculledNodes) if (d.highlighted && test(d)) this.drawDisk(gl, d)
            return false
        }
        // the highlighted node last: above the others (as the svg's, moved to the end of its group)
        const data = this.data(), highlighted = data.filter(d=> d.highlighted)
        for (const d of highlighted.length ? data.filter(d=> !d.highlighted).concat(highlighted) : data) this.drawDisk(gl, d)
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
    // the scale alone (the GPU tree: the nodes have no view position, the shader places them)
    private scaleOf(d:N) : number {
        if (this.defaultTransform()) return this.view.model.draw.node.scale(d)
        return translateScale(this.args.transform(d)).s
    }

    // the class string of a node by its state bits (root, exit, lazy, highlighted, selected),
    // built once per combination (until 2026-12-02 five concatenations per node and frame)
    private classStrings:string[] = []
    private classesOf(d:N, lazy:boolean) : string {
        const bits = (d.parent ? 0 : 1)
                   + (d.flags & F_EXIT ? 2 : 0)                    // (a leaf of the data with numLeafs: data/n.ts nodeFlags)
                   + (lazy && d.hasOutChildren ? 4 : 0)
                   + (showsState(this.args.highlight, d, 'highlight') ? 8 : 0)
                   + (showsState(this.args.selection, d, 'selection') ? 16 : 0)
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

    // a node's disk into the batch, at its transform's position and scale
    private drawDisk(gl:GLContext, d:N) {
        const b = gl.batch, g = this.d3updatePattern.group
        {
            const classes = this.classesOf(d, true)
            const lc = d.pathes && d.pathes.labelcolor
            const paint = gl.styles.paint(g, 'circle', classes, lc || this.args.fill(d), lc || this.args.stroke(d), lc || this.args.strokeWidth(d))
            const sw = widthOf(paint.width, 1)
            // (the default transform: the numbers directly, no object per node and frame)
            if (this.defaultTransform()) {
                const s = this.view.model.draw.node.scale(d)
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
            const s = this.scaleOf(n), r = this.args.r(n) * s
            n.distScale = ds
            const sw = widthOf(paint.width, 1)
            return { r0: r, fill: paint.fill, stroke: paint.stroke, sw0: paint.px ? sw * gl.batch.unitPerPx : sw * s }
        }
        f.tree.drawNodes(f.root, style, gl.reason !== 'transform', f.P, f.θ, f.proj)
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
                                    setClass(this, 'highlighted',  showsState($this.args.highlight, d, 'highlight'))
                                    setClass(this, 'selected', showsState($this.args.selection, d, 'selection'))
                                    setStyle(this, 'fill', (d.pathes && d.pathes.labelcolor) || $this.args.fill(d))
                                    // the radius may follow the hover (draw.node.r with
                                    // n.highlighted), and the highlighted node lies above the others
                                    setAttr(this, 'r', $this.radius(d))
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
