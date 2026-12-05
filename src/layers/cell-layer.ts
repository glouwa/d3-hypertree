import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs } from '../view/dom-write'
import { GLContext, widthOf } from '../webgl/draw'

export interface CellLayerArgs extends ILayerArgs
{
    // whether the layer shows the interaction state (the events and callbacks
    // don't depend on it): the cell under the mouse, the cells of selected nodes
    highlight?:      boolean,
    selection?:  boolean,
    fill?:       (d)=> any,
    stroke?:     (d)=> any,
    strokeWidth?:(d)=> any,
    // the gap between the cells: each cell's polygon shrunk by half of it on every side, so
    // what lies under the cells shows between them. A number in disk units, a CSS pixel size
    // ('2px'), or a function of the cell for either (undefined, 0: none). A cell too small
    // for it is not drawn. (2026-12-04)
    gap?:        number | string | ((d)=> number | string | undefined),
}

/**
 * A convex polygon (a voronoi cell: [x, y] pairs, maybe closed, the first point repeated)
 * shrunk by h on every side: each edge moved inward by h, the new corners where the moved
 * edges meet. null when it vanishes (an edge turned around: the cell is narrower than 2h).
 */
export function insetPolygon(poly:[number, number][], h:number) : [number, number][] | null {
    const p:[number, number][] = []
    for (const q of poly) { const l = p[p.length - 1]; if (!l || Math.abs(l[0] - q[0]) + Math.abs(l[1] - q[1]) > 1e-12) p.push(q) }
    if (p.length > 1 && Math.abs(p[0][0] - p[p.length - 1][0]) + Math.abs(p[0][1] - p[p.length - 1][1]) <= 1e-12) p.pop()
    const n = p.length
    if (n < 3) return null
    let area = 0
    for (let i = 0; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1] }
    const s = area > 0 ? 1 : -1
    // The cell (convex: a voronoi cell) cut by every edge's line moved inward by h (the
    // interior to the edge's left for a positive orientation): the intersection of the
    // half-planes is the exact inset. A short edge whose offset line passes the rest falls
    // out by itself; null only when nothing is left. (Until 2026-12-05 the offset lines of
    // neighbouring edges were intersected corner by corner, and a cell with one short edge,
    // which such an inset turns around, was dropped as a whole: on the app's branch pages
    // 399 of 928 filled cells vanished, among them cells of 2000 px².)
    let out:[number, number][] = p
    for (let i = 0; i < n && out.length > 2; i++) {
        const a = p[i], b = p[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy)
        if (len < 1e-12) continue
        const nx = -s * dy / len, ny = s * dx / len                // the inward unit normal
        const c = a[0] * nx + a[1] * ny + h                        // inside: q·n >= c
        const next:[number, number][] = []
        for (let k = 0; k < out.length; k++) {
            const q = out[k], r = out[(k + 1) % out.length]
            const fq = q[0] * nx + q[1] * ny - c, fr = r[0] * nx + r[1] * ny - c
            if (fq >= 0) next.push(q)
            if ((fq >= 0) !== (fr >= 0)) { const t = fq / (fq - fr); next.push([q[0] + t * (r[0] - q[0]), q[1] + t * (r[1] - q[1])]) }
        }
        out = next
    }
    return out.length > 2 ? out : null
}

// the class strings of a cell by its state (bit 0 highlighted, bit 1 selected), built once
const CELL_CLASSES = ['cell lazy', 'cell lazy highlighted', 'cell lazy selected', 'cell lazy highlighted selected']

// The voronoi cells of the clickable nodes (the click areas); hidden by default,
// the themes color the highlighted and selected cells.
export class CellLayer implements ILayer
{
    static type : LayerType<CellLayerArgs> = {
        defaults: ()=> ({
            hidden:   true,
            hideOnDrag:  true,
            data:        'cells',
            highlight:       true,
            selection:   true,
            fill:        n=> undefined,
            stroke:      n=> undefined,
            strokeWidth: n=> undefined,
            gap:         0,
        }),
        create: (ctx, name, args)=> new CellLayer(ctx, name, args),
    }

    view:             LayerContext
    args:             CellLayerArgs
    d3updatePattern:  D3UpdatePattern
    name:             string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:CellLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    // the cell's gap in disk units (option gap; unitPerPx: the disk units of a CSS pixel)
    private gapOf(d, unitPerPx:number) : number {
        const g = this.args.gap
        const v = typeof g === 'function' ? g(d) : g
        if (v === undefined || v === null) return 0
        return typeof v === 'string' && /px$/.test(v) ? parseFloat(v) * unitPerPx : Number(v) || 0
    }
    // the polygon drawn for a cell: shrunk by half its gap (null: too small, not drawn)
    private shape(d, unitPerPx:number) : [number, number][] | null {
        const g = this.gapOf(d, unitPerPx)
        return g > 0 ? insetPolygon(d, g / 2) : d
    }
    // the disk units of a CSS pixel in the svg (its screen transform; 1 without one)
    private svgUnitPerPx() : number {
        const node = this.view.parent && this.view.parent.node && <SVGGraphicsElement>this.view.parent.node()
        const m = node && node.getScreenCTM && node.getScreenCTM()
        const k = m ? Math.hypot(m.a, m.b) : 0
        return k > 0 ? 1 / k : 1
    }

    // WebGL (view.renderer 'webgl'): the polygons filled and outlined, the classes and
    // inline styles as in svg; clipped like the svg group
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group
        const showHover = this.args.highlight !== false, showSelection = this.args.selection !== false
        for (const d of layerData(this.view, this.args.data, this)) {
            const n = d.data
            if (!n || d.length < 3) continue
            const classes = CELL_CLASSES[(showHover && n.highlighted ? 1 : 0) + (showSelection && n.selected ? 2 : 0)]
            // the colors: the layer's options and the theme only; a selected path colors
            // its links and labels, not the cells (the user, 2026-12-02: an application
            // that wants that writes it into its fill lambda)
            const paint = gl.styles.paint(g, 'polygon', classes, this.args.fill(d), this.args.stroke(d), this.args.strokeWidth(d))
            // (the polygon's pairs straight into the batch: until 2026-12-02 a flat copy per cell)
            const p = this.shape(d, b.unitPerPx)
            if (!p) continue
            b.polygonPairs(p, paint.fill)
            if (paint.stroke) b.polylinePairs(p, widthOf(paint.width, 1), paint.px, paint.stroke, true)
        }
        return true
    }

    private attach() {
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            clip:              '#circle-clip' + this.view.model.view.clipRadius,
            data:              ()=> layerData(this.view, this.args.data, this),
            name:              this.name,
            className:         'cell',
            elementType:       'polygon',
            create:            s=> s.attr('id', d=> 'cell-' + d.data.mergeId)
                                    .classed("leaf", false)
                                    .classed("lazy", true)
                                    .style("stroke",       d=> this.args.stroke(d))
                                    .style("stroke-width", d=> this.args.strokeWidth(d)),
            // d is a voronoi polygon; d.data is its node. Only the cell of the node
            // under the mouse is "highlighted", and only cells of selected nodes are
            // "selected" (not every cell on the path to them).
            // (on every frame while dragging: written only when changed, dom-write.ts)
            updateColor:       s=>  {
                                    // the node state set by the interaction (n.highlighted, n.selected)
                                    const showHover = this.args.highlight !== false
                                    const showSelection = this.args.selection !== false
                                    const fill = this.args.fill
                                    return s.each(function(d) {
                                        setClass(this, 'highlighted',  showHover && !!d.data.highlighted)
                                        setClass(this, 'selected', showSelection && !!d.data.selected)
                                        setStyle(this, 'fill', fill(d))
                                    })
                               },
            updateTransform:   s=> {
                                    // (the pixel scale once per frame, only with a gap)
                                    const u = this.args.gap ? this.svgUnitPerPx() : 1
                                    return attrs(s, "points", d=> { const p = d && this.shape(d, u); return p ? p.join(" ") : "" })
                               },
        })
    }
}
