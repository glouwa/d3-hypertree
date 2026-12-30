import { N }               from '../data/n'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { StateLayerArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs } from '../view/dom-write'
import { StateDisplay, showsState } from './state-display'
import { ArcCurvature }    from '../projection/projection'
import { stemPath }        from './stem-path'
import { GLContext, strokePath, widthOf } from '../webgl/draw'
import type { GPULinkStyle } from '../webgl/gpu-tree'
import { linkWidthAt, minLinkWidth } from './shrink-at-rim'
import type { ShrinkAtRim } from '../config/schema'

export type { ArcCurvature }

/**
 * What an arc layer draws: 'links' the links of the tree; 'paths' the hover and selection
 * paths (drawn over the links, thicker, in the path's color).
 */
export type ArcRole = 'links' | 'paths'

export interface ArcLayerArgs extends StateLayerArgs
{
    className?:  string,
    role?:       ArcRole,
    curvature?:  ArcCurvature,          // 1 the geodesic, −1 a sphere's great circle, 0 straight; default draw.link.curvature
    stroke?:     (d)=> any,
    strokeWidth?:(d)=> number,          // the width in the middle of the disk; default draw.link.strokeWidth (paths: wider by an edge)
    // this layer's arcs toward the rim (shrink-at-rim.ts); null: draw.link.shrinkAtRim
    shrinkAtRim?: ShrinkAtRim | null,
    highlight?:      StateDisplay,   // links: how hover is shown; paths: false / 'none' leaves out the highlight path
    selection?:  StateDisplay,   // same for the selection
}

// The links of the tree (or the hover and selection paths) as geodesics of the
// projection: arcs in the disk, semicircles in the half-plane view; another curvature
// than 1 changes the arcs' formula (projection/bend.ts; 0 straight).
export class ArcLayer implements ILayer
{
    static links : LayerType<ArcLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:   false,
            hideOnDrag:  false,
            data:        'links',
            className:   'arc',
            role:        'links',
            curvature:   ctx.model.draw.link.curvature,
            stroke:      n=> undefined,
            strokeWidth: (d:N)=> ctx.model.draw.link.strokeWidth(d),
            shrinkAtRim: null,
            highlight:       'path',
            selection:   'path',
        }),
        create: (ctx, name, args)=> new ArcLayer(ctx, name, args),
    }
    static paths : LayerType<ArcLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:   false,
            hideOnDrag:  false,
            data:        'paths',
            className:   'arc',
            role:        'paths',
            curvature:   ctx.model.draw.link.curvature,
            stroke:      n=> undefined,
            // (the link's width and a faint edge beside it; the edge shrinks toward the rim
            // with the link since 2026-12-30, until then only to half its width)
            strokeWidth: (d:N)=> ctx.model.draw.link.strokeWidth(d) + .013,
            shrinkAtRim: null,
            highlight:       'path',
            selection:   'path',
        }),
        create: (ctx, name, args)=> new ArcLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            ArcLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    private classStrings?: string[]      // the WebGL path's class strings by state (drawLinks)
    needs = <const>['data', 'transform', 'style']

    constructor(view:LayerContext, name:string, args:ArcLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        // the paths change with the hover and selection state: their data
        style:          ()=> this.args.role === 'paths' ? this.d3updatePattern.update.data() : this.d3updatePattern.update.style()
    }

    // paths: layer options hover / selection false or 'none' leave out the highlight path
    // or the selection paths (other paths, e.g. a query, are always drawn)
    private data() : N[] {
        const nodes = layerData(this.view, this.args.data, this)
        if (this.args.role !== 'paths') return nodes
        const off = m=> m === false || m === 'none'
        if (!off(this.args.highlight) && !off(this.args.selection)) return nodes
        return nodes.filter(d=> d.pathes.partof.some(p=>
            p.type === 'HighlightPath'     ? !off(this.args.highlight) :
            p.type === 'SelectionPath' ? !off(this.args.selection) : true))
    }

    private path(d:N) : string {
        const p = this.view.projection
        return d.parent ? p.geodesic(d.cache, d.parent.cache, this.args.curvature) : stemPath(this.view, d, this.args.curvature)
    }

    // an arc's width as drawn: option strokeWidth (in the middle of the disk), shrunk toward
    // the rim (shrinkAtRim: the layer's, else draw.link's), at least draw.link.minStrokeWidth
    private width(d:N) : number {
        return linkWidthAt(this.view, this.args.strokeWidth(d), d, this.args.shrinkAtRim)
    }

    // WebGL (view.renderer 'webgl'): the same arcs as curves (the disk's directly, another
    // projection's as numbers from its geodesicCurve, else from its path), the classes and
    // the inline stroke as in svg;
    // links and paths clipped to the disk (the paths since 2026-12-04: their round ends and
    // faint edges reached beyond the rim; on the GPU the clip costs nothing, unlike svg's)
    public drawGL(gl:GLContext) : boolean {
        const links = this.args.role !== 'paths', b = gl.batch, g = this.d3updatePattern.group
        const proj = this.view.projection, poincare = proj.kind === 'poincare', curvature = this.args.curvature
        const stroke = this.args.stroke
        // the class strings by state (bit 0 highlighted, bit 1 selected), built once
        const C = this.classStrings || (this.classStrings = links
            ? ['', ' highlighted', ' selected', ' highlighted selected'].map(s=> this.args.className + s)
            : ['', ' highlighted-path', ' selected-path', ' highlighted-path selected-path'].map(s=> this.args.className + s))
        // one link (or path) into the batch as one curve; state: its two bits
        const draw = (d:N, state:number)=> {
            const paint = gl.styles.paint(g, 'path', C[state], undefined, links ? d.pathes.finalcolor || stroke(d) : d.pathes.finalcolor)
            if (!paint.stroke) return
            const w = widthOf(paint.width, this.width(d))
            const p = d.parent
            // (the disk's arc from the two positions, no path string and no object: GLBatch.arc;
            // another projection's curve as numbers where it gives them, else read from its path)
            if (poincare && p) return b.arc(d.cache.re, d.cache.im, p.cache.re, p.cache.im, curvature, w, paint.px, paint.stroke)
            const k = p && proj.geodesicCurve ? proj.geodesicCurve(d.cache, p.cache, curvature) : null
            if (k) b.curve(k, w, paint.px, paint.stroke)
            else strokePath(b, this.path(d), w, paint.px, paint.stroke)
        }
        const data = this.data()
        if (!links) {
            for (let i = 0; i < data.length; i++) {
                const d = data[i]
                draw(d, (d.pathes.isPartOfAnyHighlightPath ? 1 : 0) + (d.pathes.isPartOfAnySelectionPath ? 2 : 0))
            }
            return true
        }
        // the whole tree from the GPU (in the tree's order), then the paths' links over it
        // as in the filtered mode (they are visible nodes: their view positions are there)
        const gpu = !!gl.gpu
        if (gpu) this.drawGPU(gl)
        // The links: a link's state asked once (until 2026-12-05 up to three times per link
        // and frame: for the order, its counterpart and the class). The links on a path last,
        // above the others (as the svg's, moved to the end of the group).
        const hm = this.args.highlight, sm = this.args.selection
        const later = this.later, laterState = this.laterState
        for (let i = 0; i < data.length; i++) {
            const d = data[i]
            const state = (showsState(hm, d, 'highlight') ? 1 : 0) + (showsState(sm, d, 'selection') ? 2 : 0)
            if (state) { later.push(d); laterState.push(state) }
            else if (!gpu) draw(d, 0)
        }
        for (let i = 0; i < later.length; i++) draw(later[i], laterState[i])
        later.length = 0; laterState.length = 0
        return true
    }
    // drawGL's links on a path and their states (kept between frames, emptied after each)
    private later:N[] = []
    private laterState:number[] = []

    // view.webgl.nodes 'all': every link of the tree from the GPU tree; its color and its
    // width in the middle of the disk, at least draw.link.minStrokeWidth (the shader shrinks
    // every link down to nothing at the rim, whatever shrinkAtRim says)
    private drawGPU(gl:GLContext) {
        const g = this.d3updatePattern.group, f = gl.gpu!
        const style:GPULinkStyle = n=> {
            let classes = this.args.className
            if (showsState(this.args.highlight, n, 'highlight')) classes += ' highlighted'
            if (showsState(this.args.selection, n, 'selection')) classes += ' selected'
            const paint = gl.styles.paint(g, 'path', classes, undefined, (n.pathes && n.pathes.finalcolor) || this.args.stroke(n))
            if (!paint.stroke) return null
            const w = widthOf(paint.width, Math.max(this.args.strokeWidth(n), minLinkWidth(this.view.model, n)))
            return { color: paint.stroke, hw0: (paint.px ? w * gl.batch.unitPerPx : w) / 2 }
        }
        f.tree.drawLinks(f.root, style, this.args.curvature, gl.reason !== 'transform', f.P, f.θ, f.proj, f.clip)
    }

    private attach() {
        // (on every frame while dragging: written only when changed, dom-write.ts)
        const args = this.args
        const style = this.args.role === 'paths'
            ? (s)=> s.each(function(d) {
                        setClass(this, 'highlighted-path',  d.pathes && d.pathes.isPartOfAnyHighlightPath)
                        setClass(this, 'selected-path', d.pathes && d.pathes.isPartOfAnySelectionPath)
                        setStyle(this, 'stroke', d.pathes && d.pathes.finalcolor)
                    })
            : (s)=> s.each(function(d) {
                        setStyle(this, 'stroke', (d.pathes && d.pathes.finalcolor) || args.stroke(d))
                        const highlighted = showsState(args.highlight, d, 'highlight'), selected = showsState(args.selection, d, 'selection')
                        setClass(this, 'highlighted',  highlighted)
                        setClass(this, 'selected', selected)
                        // a link on a path above the others (the end of the group; moved only
                        // when a link off the paths follows it: once per change of the paths)
                        const next = this.nextElementSibling
                        if ((highlighted || selected) && next && !next.classList.contains('highlighted') && !next.classList.contains('selected'))
                            this.parentNode.appendChild(this)
                    })
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            // the links' group clipped to the disk. The paths' group not in svg: clipped as a whole,
            // every change of the highlight path rastered it again (the longest frame twice as long,
            // 28-34 ms instead of 15-20, measured 2026-12-04); in WebGL it is (drawGL)
            clip:              this.args.role === 'links' ? '#circle-clip' + this.view.model.view.clipRadius : undefined,
            data:              ()=> this.data(),
            name:              this.name,
            className:         this.args.className,
            elementType:       'path',
            create:            s=> s.attr("stroke-linecap", "round"),   // constant: set once
            updateColor:       style,
            updateTransform:   s=> attrs(attrs(s, "d", d=> this.path(d)), "stroke-width", d=> this.width(d)),
        })
    }
}
