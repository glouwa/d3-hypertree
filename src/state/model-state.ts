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
    // visible node count is within filter.culling.weightFilter.rangeNodes, then adapted per frame
    magic:           number
}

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
        magic:          20,
    }
}
