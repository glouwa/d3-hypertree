import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs } from '../view/dom-write'
import { GLContext, widthOf } from '../webgl/draw'
import { N } from '../data/n'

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
    const n = insetInto(poly, h)
    if (n < 3) return null
    const out:[number, number][] = []
    for (let i = 0; i < n; i++) out.push([insetResult[2 * i], insetResult[2 * i + 1]])
    return out
}

// insetPolygon's buffers (x0, y0, x1, y1, …), kept and grown: the polygon as given, and two
// the cuts go back and forth between. A frame of the Tree of Life insets a thousand cells;
// with a new array per edge and per corner (until 2026-12-05) that were some 20 000 arrays
// per frame, 3.8 ms of a phone's frame.
let insetSource = new Float64Array(64), insetA = new Float64Array(64), insetB = new Float64Array(64)
/** The result of the last insetInto: its coordinates (valid until the next call). */
export let insetResult = insetA

/**
 * insetPolygon without allocating: the number of points of the inset polygon (0: it
 * vanished), its coordinates in insetResult. poly: [x, y] pairs, maybe closed.
 */
export function insetInto(poly:ArrayLike<[number, number]>, h:number) : number {
    const room = 2 * poly.length + 8
    if (insetSource.length < room) { insetSource = new Float64Array(2 * room); insetA = new Float64Array(2 * room); insetB = new Float64Array(2 * room) }
    // the polygon without repeated points (a closed one: without its last)
    const p = insetSource
    let n = 0
    for (let i = 0; i < poly.length; i++) {
        const x = poly[i][0], y = poly[i][1]
        if (n && Math.abs(p[2 * n - 2] - x) + Math.abs(p[2 * n - 1] - y) <= 1e-12) continue
        p[2 * n] = x; p[2 * n + 1] = y; n++
    }
    if (n > 1 && Math.abs(p[0] - p[2 * n - 2]) + Math.abs(p[1] - p[2 * n - 1]) <= 1e-12) n--
    if (n < 3) return 0
    let area = 0
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += p[2 * i] * p[2 * j + 1] - p[2 * j] * p[2 * i + 1] }
    const s = area > 0 ? 1 : -1
    // The cell (convex: a voronoi cell) cut by every edge's line moved inward by h (the
    // interior to the edge's left for a positive orientation): the intersection of the
    // half-planes is the exact inset. A short edge whose offset line passes the rest falls
    // out by itself; nothing only when nothing is left. (Until 2026-12-05 the offset lines of
    // neighbouring edges were intersected corner by corner, and a cell with one short edge,
    // which such an inset turns around, was dropped as a whole: on the app's branch pages
    // 399 of 928 filled cells vanished, among them cells of 2000 px².)
    let out = insetA, next = insetB, m = n
    for (let i = 0; i < 2 * n; i++) out[i] = p[i]
    for (let i = 0; i < n && m > 2; i++) {
        const j = (i + 1) % n
        const ax = p[2 * i], ay = p[2 * i + 1], dx = p[2 * j] - ax, dy = p[2 * j + 1] - ay, len = Math.sqrt(dx * dx + dy * dy)
        if (len < 1e-12) continue
        const nx = -s * dy / len, ny = s * dx / len                // the inward unit normal
        const c = ax * nx + ay * ny + h                            // inside: q·n >= c
        let k2 = 0
        for (let k = 0; k < m; k++) {
            const l = (k + 1) % m
            const qx = out[2 * k], qy = out[2 * k + 1], rx = out[2 * l], ry = out[2 * l + 1]
            const fq = qx * nx + qy * ny - c, fr = rx * nx + ry * ny - c
            if (fq >= 0) { next[k2++] = qx; next[k2++] = qy }
            if ((fq >= 0) !== (fr >= 0)) { const t = fq / (fq - fr); next[k2++] = qx + t * (rx - qx); next[k2++] = qy + t * (ry - qy) }
        }
        m = k2 / 2
        const swap = out; out = next; next = swap
    }
    insetResult = out
    return m > 2 ? m : 0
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
    // (a CSS size is parsed once and kept while the next cells give the same string: a
    // function's '1.4px' was matched and parsed for every cell and frame until 2026-12-05)
    private gapString:string | undefined
    private gapNumber = 0
    private gapIsPx = false
    private gapOf(d, unitPerPx:number) : number {
        const g = this.args.gap
        const v = typeof g === 'function' ? g(d) : g
        if (v === undefined || v === null) return 0
        if (typeof v !== 'string') return Number(v) || 0
        if (v !== this.gapString) { this.gapString = v; this.gapIsPx = /px$/.test(v); this.gapNumber = this.gapIsPx ? parseFloat(v) : Number(v) || 0 }
        return this.gapIsPx ? this.gapNumber * unitPerPx : this.gapNumber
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
        // one cell into the batch: the polygon shrunk by half its gap (in the inset's
        // buffer, no array per cell), filled and outlined
        const draw = (d, paint)=> {
            const gap = this.gapOf(d, b.unitPerPx)
            if (gap > 0) {
                const m = insetInto(d, gap / 2)
                if (!m) return
                b.polygon(insetResult, paint.fill, m)
                if (paint.stroke) b.polyline(insetResult, widthOf(paint.width, 1), paint.px, paint.stroke, true, m)
            }
            else {
                b.polygonPairs(d, paint.fill)
                if (paint.stroke) b.polylinePairs(d, widthOf(paint.width, 1), paint.px, paint.stroke, true)
            }
        }
        // the colors: the layer's options and the theme only; a selected path colors
        // its links and labels, not the cells (the user, 2026-12-02: an application
        // that wants that writes it into its fill lambda)
        const paintOf = (n:N, d)=> gl.styles.paint(g, 'polygon',
            CELL_CLASSES[(showHover && n.highlighted ? 1 : 0) + (showSelection && n.selected ? 2 : 0)],
            this.args.fill(d), this.args.stroke(d), this.args.strokeWidth(d))
        // The frame's voronoi cells (the channel 'cells'): first the color of a node's cell,
        // and its polygon only when it is drawn; a cell without fill and stroke is invisible
        // (most of the cells where only some have a fill: the application's main page 92 of
        // 960). fill, stroke and strokeWidth get the cell as { data: node } there, without
        // its points; gap gets the polygon. (Until 2026-12-05 every polygon was built first.)
        const diagram = this.args.data === 'cells' ? this.view.cache.cellsOf : undefined
        if (diagram && diagram.nodes && diagram.polygon) {
            const nodes = diagram.nodes, cell = this.probe
            for (let i = 0; i < nodes.length; i++) {
                const n = cell.data = nodes[i]
                const paint = paintOf(n, cell)
                if (!paint.fill && !paint.stroke) continue
                const d = diagram.polygon(i)
                if (d && d.length >= 3) draw(d, paint)
            }
            cell.data = undefined
            return true
        }
        for (const d of layerData(this.view, this.args.data, this)) {
            const n = d.data
            if (!n || d.length < 3) continue
            draw(d, paintOf(n, d))
        }
        return true
    }
    // the stand-in for a cell whose polygon is not built yet (drawGL)
    private probe:{ data:N | undefined } = { data: undefined }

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
