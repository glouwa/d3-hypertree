// The options several layer types share, as base interfaces of their *LayerArgs: the
// option paths stay the same (layers.options[name].<option>), the types and
// their docs live once. The defaults stay with each layer class (static defaults).
import { ILayerArgs }   from '../view/layer'
import { StateDisplay } from './state-display'
import type { LabelStyle } from './label-style'
import type { ShrinkAtRim } from '../config/schema'

/** When a label is joined to its node by a line (labels-force, labels-placed). */
export type LeaderLines = 'auto' | 'always' | 'never'

/**
 * What the types of the label layer share (labels-fixed, labels-force, labels-placed): the
 * layer draws and places the labels the label choice gives it (filter.labels,
 * filter/labels.ts chooseLabels: its default data); its type is the placement.
 */
export interface LabelLayerBaseArgs extends ILayerArgs
{
    type?:            string    // the layer type that draws the layer, i.e. the placement: 'labels-fixed', 'labels-force' or 'labels-placed' (layers/index.ts layerTypeName)
    className?:       string
    // (the text: precalc.label, or precalc.labelDetail while highlighted, set on the node;
    // label-geometry.ts shownLabel. No layer option.)
    background?:      any       // falsy, true (every label, CSS color) or a function of the node: falsy, true or a color
    // how the labels look (label-style.ts): the text's color, a box, its border, full size
    // at the rim, a class; each a constant or a function of the node
    style?:           LabelStyle
    // this layer's labels toward the rim (shrink-at-rim.ts); null: draw.label.shrinkAtRim
    shrinkAtRim?:     ShrinkAtRim | null
}

/** A layer that shows the node state n.highlighted / n.selected: nodes, the arc layers. */
export interface StateLayerArgs extends ILayerArgs
{
    highlight?:           StateDisplay   // how hover is shown: 'path' (default), 'node' or false
    selection?:       StateDisplay   // how selection is shown: 'path' (default), 'node' or false
}
