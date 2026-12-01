// The state of a hypertree (ht.state), apart from its configuration (ht.args): what
// the user and the filter change while the tree is shown. Until 2026-11-28 it lived
// in the model (objects, navigation.transformation, filter.culling.weightFilter.magic), so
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
    // dragging, pinching, the wheel and goto change) and the frame cache it holds
    transformation:  Transformation<N>
    selections:      N[]                // the selected nodes (state/selection.ts)
    pathes:          Path[]             // the hover and selection paths
    traces:          Trace[]            // touch traces (interaction-layer.ts)
    // the weight filter's factor (filter/culling.ts): set at initialization so the
    // visible node count is within filter.culling.weightFilter.visibleNodes, then adapted per frame
    magic:           number
    // the zoom bounds in effect: navigation.zoom.min / max with minFill
    // applied for the loaded tree (layout/fit.ts applyλBounds); null before a tree is
    // loaded. The configuration (ht.args) keeps the configured values.
    zoomBounds:      [number, number] | null
    // the height of a label line in disk units: draw.caption.size in the units of the
    // disk times draw.caption.ratio, measured in the SVG (layers/caption-px.ts
    // sizeCaptions) after loading and whenever the drawn size changes; CAPTION_HEIGHT_START
    // before. (Until 2026-11-29 the option draw.caption.height, overwritten by the measure.)
    captionHeight:   number
}

/** The label line height before the first measure (a tree without an SVG yet). */
export const CAPTION_HEIGHT_START = .04

/** The weight filter's factor at the start of a tree (resetData; the zoom bounds are measured with it, layout/fit.ts). */
export const MAGIC_START = 20

export function createState() : HypertreeState {
    return {
        transformation: new HyperbolicTransformation({
            P:          { re: 0, im: 0 },
            θ:          { re: 1, im: 0 },
            λ:          .1,
        }),
        selections:     [],
        pathes:         [],
        traces:         [],
        magic:          MAGIC_START,
        zoomBounds:     null,
        captionHeight:  CAPTION_HEIGHT_START,
    }
}
