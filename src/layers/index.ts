// The layer types and the default layer stack (docs/dev/architecture/REFACTORING.md, section 2.2).
//
// A layer is data: { type, name, data, options } (LayerSpec, config/schema.ts). The
// type names a LayerType here; its defaults (in the layer class) are merged with the
// spec's options and the model's layers.options[name]. Applications add their
// own types to layerTypes and their own specs to layers.stack.

import { LayerSpec }            from '../config/schema'
import { LayerType, LayerContext } from '../view/layer'
import { BackgroundLayer }      from './background-layer'
import { CellLayer }            from './cell-layer'
import { FocusLayer }           from './focus-layer'
import { NodeLayer }            from './node-layer'
import { ArcLayer }             from './link-layer'
import { StemLayer }            from './stem-layer'
import { SymbolLayer }          from './symbol-layer'
import { ImageLayer }           from './image-layer'
import { LabelLayer }           from './label-layer'
import { EmojiLayer }           from './emoji-layer'
import { LabelForceLayer }      from './label-force-layer'
import { LabelPlacementLayer }  from './label-placement-layer'
import { EmojiBackgroundLayer } from './emoji-background-layer'
import { InteractionLayer2 }    from '../interaction/interaction-layer'
import { TraceLayer }           from './trace-layer'
import { HighlightMarkerLayer } from './highlight-marker-layer'

export const layerTypes : { [type:string]: LayerType } = {
    'background':     BackgroundLayer.type,
    'cells':          CellLayer.type,
    'focus':          FocusLayer.type,
    'nodes':          NodeLayer.type,
    'arcs':           ArcLayer.links,
    'paths':          ArcLayer.paths,
    'stem':           StemLayer.type,
    'symbols':        SymbolLayer.type,
    'images':         ImageLayer.type,
    'emojis':         EmojiLayer.type,
    'emoji-backgrounds': EmojiBackgroundLayer.type,
    // the label layer's types: how the labels are placed (the layer option type chooses one)
    'labels-fixed':   LabelLayer.text,
    'labels-force':   LabelForceLayer.type,
    'labels-placed':  LabelPlacementLayer.type,
    'interaction':    InteractionLayer2.type,
    'traces':         TraceLayer.type,
    'highlight-marker': HighlightMarkerLayer.type,
}

/**
 * The type that draws a layer: the option type of the layer (layers.options[name].type)
 * when it names a layer type, else the type of its spec in the stack. So an overlay
 * chooses a layer's type without replacing the stack (the label layer: its placement).
 */
export function layerTypeName(spec:LayerSpec, options:any) : string {
    const t = options && options.type
    return typeof t === 'string' && layerTypes[t] ? t : spec.type
}

/** The default layer stack, in drawing order (a fresh list on every call). */
export const defaultLayers = () : LayerSpec[] => [
    { type: 'background', name: 'background' },
    { type: 'cells',      name: 'cells' },
    // indicator circles of the disk (hidden; the playground shows them)
    { type: 'focus',      name: 'culling-r',  options: { r: (ctx:LayerContext)=> ctx.model.filter.culling.radius } },
    { type: 'focus',      name: 'mouse-r',    options: { r: (ctx:LayerContext)=> ctx.model.navigation.bounds.pointerRadius } },
    { type: 'focus',      name: 'focus-r',    options: { r: (ctx:LayerContext)=> ctx.cache.focusR } },
    // the λ circle at the point of the last pinch (the center while not pinching)
    { type: 'focus',      name: 'λ',          options: { hidden: false, hideOnDrag: false,
                                                         r:      (ctx:LayerContext)=> ctx.hypertree.state.transformation.state.λ,
                                                         center: (ctx:LayerContext)=> ctx.unitdisk.pinchcenter || { re: 0, im: 0 } } },
    { type: 'focus',      name: '(0,0)',      options: { hidden: false, hideOnDrag: false, className: 'zerozero-circle', r: ()=> .004 } },
    { type: 'nodes',      name: 'center-node', options: { hidden: true, hideOnDrag: true, className: 'center-node', r: ()=> .1,
                                                          data: (layer)=> layer.view.cache.centerNode ? [layer.view.cache.centerNode] : [] } },
    { type: 'paths',      name: 'path-arcs' },
    { type: 'arcs',       name: 'link-arcs' },
    { type: 'stem',       name: 'stem-arc' },
    { type: 'nodes',      name: 'nodes' },
    { type: 'symbols',    name: 'symbols' },
    // a disk on the highlighted node that moves along the tree (off by default)
    { type: 'highlight-marker', name: 'highlight-marker' },
    { type: 'images',     name: 'images' },
    // a disk under every emoji (off by default)
    { type: 'emoji-backgrounds', name: 'emoji-backgrounds' },
    { type: 'emojis',     name: 'emojis' },
    // the labels the label choice gives (filter.labels); its option type: the placement
    // ('labels-fixed' beside the node, 'labels-force', 'labels-placed')
    { type: 'labels-fixed', name: 'labels' },
    // mouse, touch and wheel; a click calls interaction.click.action and onNodeClick
    { type: 'interaction', name: 'interaction' },
    { type: 'traces',     name: 'traces' },
]
