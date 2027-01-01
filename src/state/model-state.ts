// The state of a hypertree (ht.state), apart from its configuration (ht.args): what
// the user and the filter change while the tree is shown. Until 2026-11-28 it lived
// in the model (objects, navigation.transformation, filter.nodes.count's magic), so
// configure / reconfigure had to carry it over and the playground showed it as
// options. Created once per hypertree; a new tree (setModel, a data effect) resets
// what belongs to the old tree (resetData).
import { N }                        from '../data/n'
import { Path }                     from './path'
import { Trace }                    from './trace'
import { Transformation }           from '../navigation/transformation'
import { HyperbolicTransformation } from '../navigation/transformation'

export interface HypertreeState
{
    // the view: the Möbius transformation {P, θ, λ} of the disk onto itself (what
    // dragging, pinching, the wheel and goto change) and the frame cache it holds. It maps
    // the layout's coordinates, whose center is the origin (a node: ht.layout.origin, the
    // root at the start): P is where the origin is shown (navigation/origin.ts)
    transformation:  Transformation
    // how the picture is turned at the root: no view turns it there (while the root is the
    // origin this is the view's own θ; navigation/origin.ts)
    rotation:        { re:number, im:number }
    selections:      N[]                // the selected nodes (state/selection.ts)
    pathes:          Path[]             // the hover and selection paths
    traces:          Trace[]            // touch traces (interaction-layer.ts)
    // the weight filter's factor (filter/culling.ts): set at initialization so the
    // visible node count is within filter.nodes.count.visibleNodes, then adapted per frame
    magic:           number
    // the zoom bounds in effect: navigation.zoom.min / max with minFill
    // applied for the loaded tree (layout/fit.ts applyλBounds); null before a tree is
    // loaded. The configuration (ht.args) keeps the configured values.
    zoomBounds:      [number, number] | null
    // the height of a label line in disk units: draw.label.fontSize in the units of the
    // disk times draw.label.lineHeight, measured in the SVG (layers/caption-px.ts
    // sizeCaptions) after loading and whenever the drawn size changes; CAPTION_HEIGHT_START
    // before. (Until 2026-11-29 the option draw.label.height, overwritten by the measure.)
    labelHeight:   number
    // the part of the view the browser window shows, in the units of the disk (the view's
    // coordinates): the svg's box without view.inset, cut by the window, measured with labelHeight (sizeCaptions:
    // after loading and on a resize of the tree's element); null before. A label pinned to the
    // rim is kept inside it (labels-force rootAt 'rim').
    visibleBox:    VisibleBox | null
    // the screen (CSS) pixels of one unit of the disk at scale 1, i.e. the disk's radius in
    // pixels: measured with labelHeight (sizeCaptions); 0 before. For sizes an application
    // gives in pixels (a line at least one pixel wide: 1 / pxPerUnit in the disk's units).
    pxPerUnit:     number
}
export type VisibleBox = { x0:number, y0:number, x1:number, y1:number }

/** The label line height before the first measure (a tree without an SVG yet). */
export const CAPTION_HEIGHT_START = .04

/** The weight filter's factor at the start of a tree (resetData; the zoom bounds are measured with it, layout/fit.ts). */
export const MAGIC_START = 20

/**
 * magic at the start of a tree: the threshold 1 / magic is the root's static culling weight
 * (precalc.cullBase: the terms branchWeight and importance) over MAGIC_START. The start zoom
 * and the zoom bounds are measured with it (layout/fit.ts), so they depend on the tree and
 * the configuration only. (Until 2026-12-14 the threshold was W / magic every frame, W the
 * start node's weight, and the start was MAGIC_START itself: the same threshold at the
 * root. Without W magic is on the scale of the weights.)
 */
export function startMagic(root:{ precalc:{ cullBase:number } } | undefined) : number {
    const w = root ? root.precalc.cullBase : 1
    return w > 0 ? MAGIC_START / w : MAGIC_START
}

export function createState() : HypertreeState {
    return {
        transformation: new HyperbolicTransformation({
            P:          { re: 0, im: 0 },
            θ:          { re: 1, im: 0 },
            λ:          .1,
        }),
        rotation:       { re: 1, im: 0 },
        selections:     [],
        pathes:         [],
        traces:         [],
        magic:          MAGIC_START,
        zoomBounds:     null,
        labelHeight:  CAPTION_HEIGHT_START,
        visibleBox:   null,
        pxPerUnit:    0,
    }
}
