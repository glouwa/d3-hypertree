import { attrs, setAttr, setClass, setStyle } from '../view/dom-write'
import { N }               from '../data/n'
import { ILayer, ILayerArgs, LayerContext, LayerType } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { ArcCurvature }    from '../projection/projection'
import { stemPath }        from './stem-path'
import { GLContext, strokePath, widthOf } from '../webgl/draw'
import { linkWidthAt }     from './shrink-at-rim'
import type { ShrinkAtRim } from '../config/schema'

export interface StemLayerArgs extends ILayerArgs
{
    className?:  string,
    curvature?:  ArcCurvature,       // 1 the geodesic into the gap, 0 straight, else the arc for that curvature (stem-path.ts)
    strokeWidth?:      (d:N)=> number,     // the width with the root in the middle of the disk; default draw.link.strokeWidth
    // the stem toward the rim, by the root's place (shrink-at-rim.ts); null: draw.link.shrinkAtRim
    shrinkAtRim?:      ShrinkAtRim | null,
}

// The root's stem: from the root into the gap of the root wedge (the rim of the disk,
// infinity in the half-plane view; stem-path.ts), as a link (stem-link) and as a path
// over it (stem-path, the hover and selection path colors).
export class StemLayer implements ILayer
{
    static type : LayerType<StemLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:  false,
            hideOnDrag: false,
            className:  'arc',
            curvature:  ctx.model.draw.link.curvature,
            strokeWidth:      (d:N)=> ctx.model.draw.link.strokeWidth(d),
            shrinkAtRim:      null,
        }),
        create: (ctx, name, args)=> new StemLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            StemLayerArgs
    d3updatePattern: D3UpdatePattern
    d3updatePattern2: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']

    constructor(view:LayerContext, name:string, args:StemLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    update = {
        parent:         ()=> this.attach(),
        data:           ()=> {
            this.d3updatePattern.update.data()
            this.d3updatePattern2.update.data()
        },
        transformation: ()=> {
            this.d3updatePattern.update.transformation()
            this.d3updatePattern2.update.transformation()
        },
        style:          ()=> {
            this.d3updatePattern.update.style()
            this.d3updatePattern2.update.style()
        }
    }

    // the stem's width as drawn: option strokeWidth of the root (in the middle of the disk),
    // shrunk toward the rim (shrinkAtRim: the layer's, else draw.link's), at least
    // draw.link.minStrokeWidth
    private width(root:N) : number {
        return linkWidthAt(this.view, this.args.strokeWidth(root), root, this.args.shrinkAtRim)
    }

    // WebGL (view.renderer 'webgl'): the stem as a link and as a path over it, as in svg
    public drawGL(gl:GLContext) : boolean {
        const root = this.view.hypertree.data
        if (!root) return true
        const b = gl.batch, d = stemPath(this.view, root, this.args.curvature)
        const highlighted = root.pathes && root.pathes.isPartOfAnyHighlightPath, selected = root.pathes && root.pathes.isPartOfAnySelectionPath
        const stroke = root.pathes && root.pathes.finalcolor, w = this.width(root)
        const link = gl.styles.paint(this.d3updatePattern.group, 'path', this.args.className + (highlighted ? ' highlighted' : '') + (selected ? ' selected' : ''), undefined, stroke)
        strokePath(b, d, widthOf(link.width, w), link.px, link.stroke)
        const path = gl.styles.paint(this.d3updatePattern2.group, 'path', this.args.className + (highlighted ? ' highlighted-path' : '') + (selected ? ' selected-path' : ''), undefined, stroke)
        // (in its own group, as svg: #stem-path's opacity over the link once)
        gl.group(this.d3updatePattern2.group, ()=> strokePath(b, d, widthOf(path.width, w + (highlighted || selected ? .015 : 0)), path.px, path.stroke))
        return true
    }

    private attach() {
        const root = ()=> this.view.hypertree.data ? [this.view.hypertree.data] : []
        const path = (d:N)=> stemPath(this.view, d, this.args.curvature)
        const w = (d:N)=> this.width(d)
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            clip:              '#circle-clip' + this.view.model.view.clipRadius,
            data:              root,
            name:              'stem-link',
            className:         this.args.className,
            elementType:       'path',
            create:            s=> s.attr("stroke-linecap", "round"),   // constant: set once
            // (written only when changed, dom-write.ts; the width here, not in
            // updateTransform: both run in the join, the later one won)
            updateColor:       s=> s.each(function(d) {
                                        setClass(this, 'highlighted',  d.pathes && d.pathes.isPartOfAnyHighlightPath)
                                        setClass(this, 'selected', d.pathes && d.pathes.isPartOfAnySelectionPath)
                                        setStyle(this, 'stroke',   d.pathes && d.pathes.finalcolor)
                                        setAttr(this,  'stroke-width', w(d))
                                    }),
            updateTransform:   s=> attrs(s, "d", d=> path(d)),
        })
        this.d3updatePattern2 = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            clip:              '#circle-clip' + this.view.model.view.clipRadius,
            data:              root,
            name:              'stem-path',
            className:         this.args.className,
            elementType:       'path',
            create:            s=> s.attr("stroke-linecap", "round"),   // constant: set once
            updateColor:       s=> s.each(function(d) {
                                        const onPath = d.pathes && (d.pathes.isPartOfAnySelectionPath || d.pathes.isPartOfAnyHighlightPath)
                                        setClass(this, 'highlighted-path',  d.pathes && d.pathes.isPartOfAnyHighlightPath)
                                        setClass(this, 'selected-path', d.pathes && d.pathes.isPartOfAnySelectionPath)
                                        setStyle(this, 'stroke',        d.pathes && d.pathes.finalcolor)
                                        setAttr(this,  'stroke-width',  w(d) + (onPath ? .015 : 0))
                                    }),
            updateTransform:   s=> attrs(s, "d", d=> path(d)),
        })
    }
}
