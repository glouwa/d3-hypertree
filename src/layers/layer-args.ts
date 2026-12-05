// The options several layer types share, as base interfaces of their *LayerArgs: the
// option paths stay the same (layers.options[name].<option>), the types and
// their docs live once. The defaults stay with each layer class (static defaults).
import { ILayerArgs }   from '../view/layer'
import { StateDisplay } from './state-display'

/** When a label is joined to its node by a line (labels-force, labels-placed). */
export type LeaderLines = 'auto' | 'always' | 'never'

/** A layer that chooses which nodes get a label: labels, labels-force, labels-placed. */
export interface LabelChoiceLayerArgs extends ILayerArgs
{
    background?:      any       // falsy, true (every label, CSS color) or a function of the node: falsy, true or a color
    maxLabels?:       number    // at most this many labels
    highlightLabel?:      boolean   // always a label for the node under the mouse (counts in maxLabels)
    highlightPathLabels?: boolean   // labels on the path from the node under the mouse to the root, with the highlight label at most highlightPathMax
    highlightPathMax?:    number | null   // with highlightPathLabels: at most this many labels for the path, the highlight label included; null (default): half of maxLabels
    rootLabel?:       boolean   // the root's label always (first in maxLabels, also with precalc.labelOnHover)
}

/** A layer that shows the node state n.highlighted / n.selected: nodes, symbols, the arc layers. */
export interface StateLayerArgs extends ILayerArgs
{
    highlight?:           StateDisplay   // how hover is shown: 'path' (default), 'node' or false
    selection?:       StateDisplay   // how selection is shown: 'path' (default), 'node' or false
}
