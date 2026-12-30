// d3-hypertree: the public API, name by name (docs/readme.md is its reference).
// Everything else in src/ is internal. Other entries of the package:
//   d3-hypertree/math   the hyperbolic geometry, for those who write layouts or projections
//   d3-hypertree/layout the layout functions and the child order, for layouts and data tools
//   d3-hypertree/meta   the option catalog and the stack format, for tools

// --- the tree -------------------------------------------------------------------------
export { Hypertree }                 from './hypertree'
export type { NamedOverlay }         from './hypertree'
export type { HypertreeState }       from './state/model-state'
export type { TreeView, ViewTarget, StartView } from './tree/animation'

// --- the configuration: the model, overlays, presets, what an option affects -----------
export type { HypertreeArgs, ModelOverlay, LayerSpec, Effect } from './config/schema'
export { coreDefaults, effectOf, effectsOf, effectDocs, effectOrder } from './config/schema'
export { defaults, presets }         from './config/presets'
export { resolveModel, mergeInto, composeOverlays, whence, pathsOf } from './config/resolve'
export { typedFamilies, registerTypedFamily } from './config/typed'
export { SCALE_TYPES, SCALE_INPUTS, scaleOf, scaleFunction, valueScaleOf, inputOf, domainOf, cssCurve, isScaleSpec } from './config/scale'
export type { ScaleSpec }            from './config/scale'
export type { TypedFamily }          from './config/typed'
export type { LabelFontSize, IconSize, CaptionCss } from './layers/caption-px'
// values of the data as sizes and colors (the infovis presets' building blocks)
export { colorBy, sizeBy, nodeValues } from './config/infovis'

// --- the data: nodes, loaders, generated trees ------------------------------------------
export type { N, NodePrecalulations, NodeLayout, NodeTransformation, NodePath, Icon } from './data/n'
export { fromFile, fromData, fromLangFile, generators } from './data/loaders'
export type { LoaderFunction }       from './data/loaders'

// --- extending: layouts, projections, the way to navigate --------------------------------
export { Layout, BergeLayout, BuchheimLayout, SpiralLayout, UnitLinesLayout, UnitVectorsLayout, FunctionLayout,
         layoutTypes, registerLayout, createLayout } from './layout/layout-types'
export type { LayoutFunction }       from './layout/layout-types'
export { PROJECTION_NAMES, createProjection,
         PoincareProjection, CayleyProjection, SchwarzChristoffelProjection, GlatzhoferProjection, BandProjection, HalfBandProjection,
         RadialProjection, StretchProjection, SquircleProjection, SectorProjection } from './projection'
export type { Projection, ViewBox }  from './projection/projection'
export { HyperbolicTransformation, transformationTypes, registerTransformation, createTransformation } from './navigation/transformation'
export type { Transformation, TransformationFactory } from './navigation/transformation'

// --- extending: layers ------------------------------------------------------------------
export { layerTypes, defaultLayers, layerTypeName } from './layers'
export { layerData }                 from './view/layer'
export type { LayerContext, ILayer, ILayerArgs, LayerType } from './view/layer'
export type { LabelLayerBaseArgs, StateLayerArgs } from './layers/layer-args'
export type { IUnitDisk }            from './view/unitdisk'
// the d3 join the layers draw with, the cells' layout, and the label helpers (which
// nodes get a label, where it stands, how large it is)
export { D3UpdatePattern }           from './view/d3-join'
export type { D3UpdatePatternArgs }  from './view/d3-join'
export { voronoiLayout }             from './filter/voronoi'
export { chooseLabels, labelScore, labelScorer, keptInView } from './filter/labels'
export { registerLabelAreas }        from './filter/label-areas'
export type { LabelAreaType }        from './filter/label-areas'
export { nodeShapes, nodeSymbols }   from './layers/node-drawings'
export type { NodeDrawing, NodeDrawingValue, NodeDrawingOption } from './layers/node-drawings'
export { defaultLabelStyle }         from './layers/label-style'
export type { LabelStyle }           from './layers/label-style'
export { bboxCenter, bboxOval, labelOffset, labelFont, iconSizeAt, labelSizeAt, rimScale } from './layers/label-geometry'

import * as cell from './layers/cell-layer'
import * as arc  from './layers/link-layer'
import * as node from './layers/node-layer'
import * as img  from './layers/image-layer'
import * as text from './layers/label-layer'
import * as emo  from './layers/emoji-layer'
import * as textf from './layers/label-force-layer'
import * as textp from './layers/label-placement-layer'
import * as bg   from './layers/background-layer'
import * as foc  from './layers/focus-layer'
import * as int2  from './interaction/interaction-layer'

/** The layer classes and their option types, to derive own layers from. */
export namespace layers
{
    export const CellLayer = cell.CellLayer
    export type CellLayerArgs        = cell.CellLayerArgs
    export const ArcLayer = arc.ArcLayer
    export type ArcLayerArgs         = arc.ArcLayerArgs
    export const NodeLayer = node.NodeLayer
    export type NodeLayerArgs        = node.NodeLayerArgs
    export const ImageLayer = img.ImageLayer
    export type ImageLayerArgs       = img.ImageLayerArgs
    export const LabelLayer = text.LabelLayer
    export type LabelLayerArgs       = text.LabelLayerArgs
    export const EmojiLayer = emo.EmojiLayer
    export type EmojiLayerArgs       = emo.EmojiLayerArgs
    export const LabelForceLayer = textf.LabelForceLayer
    export type LabelForceLayerArgs  = textf.LabelForceLayerArgs
    export const LabelPlacementLayer = textp.LabelPlacementLayer
    export type LabelPlacementLayerArgs = textp.LabelPlacementLayerArgs
    export const BackgroundLayer = bg.BackgroundLayer
    export type BackgroundLayerArgs  = bg.BackgroundLayerArgs
    export const FocusLayer = foc.FocusLayer
    export type FocusLayerArgs       = foc.FocusLayerArgs
    export const InteractionLayer2 = int2.InteractionLayer2
    export type InteractionLayer2Args = int2.InteractionLayer2Args
}

// --- the types of points in the plane (the functions on them: d3-hypertree/math) ---------
export type { C, Ck, Cp, T, R2 }     from './geometry/hyperbolic-math'
