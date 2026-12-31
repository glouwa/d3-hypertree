// The configuration of a hypertree: the option types (HypertreeArgs), the core
// defaults (coreDefaults) and what a change of an option affects (affects).
//
// Rules (docs/dev/architecture/REFACTORING.md, section 2):
//   - a default lives exactly once, next to the definition of the option: the core
//     options here, a layer's options in the layer class (static defaults)
//   - resolve.ts merges the defaults and the overlays (presets, the application) into
//     one complete ResolvedModel; nothing downstream falls back at the place of use
//   - the layers are data (LayerSpec): type, name, cache channel, options

import { N }                   from '../data/n'
import { LoaderFunction }      from '../data/loaders'
import { LayoutFunction }      from '../layout/layout-types'
import { registerTypedFamily } from './typed'
import { FAN_DEFAULTS, leafWeight } from '../data/fan-weight'
import { C, sigmoid01 }        from '../geometry/hyperbolic-math'
import { TransformationFactory } from '../navigation/transformation'
export type { TransformationFactory }
import { IUnitDisk }           from '../view/unitdisk'
import { ILayer }              from '../view/layer'
import { Projection }          from '../projection/projection'
import type { ProjectionName }  from '../projection/index'
import type { LabelFontSize }   from '../layers/caption-px'
import type { Growth }          from '../projection/projection'

export type { ArcCurvature } from '../projection/projection'
import type { ArcCurvature } from '../projection/projection'
import type { ScaleSpec }    from './scale'

// The choices of the options, each a named type (an enum, as C# would declare it): the
// tools list them by name (build/ts-types.mjs → src/meta/ts-types.ts, the playground's
// type filter). Their meanings are at the options below.
// layout.squeeze.at: where the squeeze compensation applies ('all': at every node, each
// child; 'dominant': only where one child outweighs all its siblings together, that child
// against the others as one group; a function: at the nodes it returns true for, as 'all')
export type SqueezeAt        = 'all' | 'dominant' | ((n:any)=> boolean)
// layout.squeeze.type: with what the small children get their room ('angle': a wider part
// of the wedge; 'link': the parts in proportion, a longer link instead, which widens the
// child's own wedge by the same factor)
export type SqueezeType      = 'angle' | 'link'
// layout.squeeze.exponent: how much (a number for every node, or a function: per node, read
// once when the layout is prepared)
export type SqueezeExponent  = number | ((n:any)=> number)
export type FanType          = 'multirow'                               // layout.fan.type
export type ChildOrder       ='data' | 'balanced' | 'balanced-leaves-outside' | 'balanced-leaves-inside' | 'alternating'      // layout.childOrder
export type Renderer         = 'svg' | 'webgl'                          // view.renderer
export type WebGLNodes       = 'filtered' | 'all'                       // view.webgl.nodes
export type RelatednessReference = 'center' | 'middle' | 'majority'     // filter.weights.relatedness.reference
// How much smaller a thing is at the rim than in the middle (draw.shrinkAtRim, draw.node / draw.link /
// draw.label .shrinkAtRim, a layer's option shrinkAtRim; layers/shrink-at-rim.ts): 0 not at all, .5 half
// its size, 1 down to nothing; or a function of the node giving that number, or null for a node it says
// nothing own about (the next place counts for that node: a layer's function names only its exceptions)
export type ShrinkAtRim      = number | ((n:N)=> number | null | undefined)
export type HighlightNode    = 'mousehover' | 'center' | 'none'         // interaction.highlight.node
export type HighlightUpdate  = 'live' | 'settled'                       // interaction.highlight.update
export type SelectionMode    = 'none' | 'single' | 'multi'              // interaction.selection.mode

/** A layer of the stack: its type (layerTypes), name, cache channel and options. */
export interface LayerSpec {
    type:       string                   // a registered layer type (layers/index.ts)
    name?:      string                   // the layer's name (default: the type's)
    data?:      string                   // a channel of the frame cache (e.g. 'links'); default from the type
    options?:   { [option:string]: any } // the layer's options, over the type's defaults
    removed?:   boolean                  // taken out of the stack (layerOptions[name].hidden hides one instead)
}

/** The hierarchy: where it comes from and what each node gets once it is loaded. */
export interface DataOptions {
    loader?:        LoaderFunction
    initBFS:        (ht, n:N)=> void                  // per node after loading: emoji, imageHref, clickable, cell
    icons?:       {} | null                         // node name (or id) -> emoji or { href } (an image), applied once at initialization
    /**
     * The initialization of a loaded tree, step by step: called before each step starts with
     * its name ('tree', 'weights', 'nodes', 'labels', 'zoom'), its index and the number of
     * steps, and once more with 'done' when the tree is ready. A language change reports its
     * one step 'labels'. With a function the tree yields to the browser before every step (the
     * steps run on later tasks), so a loading screen can draw its progress; null: one
     * synchronous run (the default).
     */
    progress?:    InitProgress | null
}

/** data.progress: a step of the initialization starts (step 'done': the tree is ready). */
export type InitProgress = (step:InitStep, index:number, count:number)=> void
export type InitStep = 'tree' | 'weights' | 'nodes' | 'labels' | 'zoom' | 'done'

/** The labels' language: the language map and what each node gets from it. */
export interface LangOptions {
    loader?:        (ok)=> void                       // delivers the language map (node name -> label text)
    initBFS:        (ht, n:N)=> void                  // per node after both loaders (and on a language change): the label
    map?:           {} | null                         // node name -> label text: the base of the language map, the loader's over it
}

// the sections in the order of the render pipeline: the data and its labels, the
// layout, the navigation (the transformation), the filter, the projection, what the
// layers draw with, the layers, the interaction
export interface HypertreeArgs
{
    data:                   DataOptions
    lang:                   LangOptions
    layout:                 LayoutOptions
    navigation:             NavigationOptions
    // which nodes are drawn and which get a label (filter/, docs/dev/filter/FILTER-CONCEPT.md): the
    // weights the terms read, the culling (its gates and its terms), the focus circle, the
    // label choice (its score and its quotas)
    filter: {
        weights:            WeightsOptions
        nodes:              NodesOptions
        icons:              IconChoiceOptions | null  // which icons are drawn; null: every kept node's
        labels:             LabelChoiceOptions
    }
    view:                   ViewOptions
    draw:                   DrawOptions
    layers:                 LayersOptions
    interaction: {
        // strategies that set the node state (n.highlighted, n.selected); layers only show it
        highlight:          HighlightOptions
        selection:          SelectionOptions
        hold:               HoldOptions
        click:              ClickOptions
        pinch:              PinchOptions
        wheelFactor:        number                   // zoom step per wheel notch (the zoom's bounds: navigation.zoom)
        // ms: a notch's zoom glides at a constant speed and is reached this long after the
        // latest notch (quick notches add up); 0: each notch jumps (until 2026-12-03)
        wheelGlide:         number
        // a fast drag or pinch goes on after the release and brakes like an object under
        // friction (InertiaOptions; null: it stops at once, the default). The wheel is not
        // affected (its glide: wheelGlide)
        inertia:            InertiaOptions | null
        animation:          AnimationOptions
        onCenterNodeChange: (n:N, s:string)=> void
        // λ or the zoom bounds changed (wheel, pinch, an animation, configure; once after the
        // first frame too), reported after the frame: e.g. to disable zoom buttons at a bound
        onZoomChange:       (λ:number, zoom:{ min:number, max:number, atMin:boolean, atMax:boolean })=> void
        // matchers (one per name): a predicate and an onChange; the library tracks per frame
        // the visible node with the smallest cachep.r for which match(n) is true (piggyback
        // on the filter walk, one more comparison per visible node per matcher) and fires
        // onChange when the min node changes from the last fired, under these rules:
        //  - at rest (!isAnimationRunning && !isGliding): fire at once;
        //  - during an active drag or wheel: fire, but at most once every `timeout` ms (so
        //    the Wikipedia panel does not load an article per frame while the view is
        //    pulled around); `timeout: 0` (default) suppresses the dispatch during active
        //    input and leaves only the at-rest fire;
        //  - during a glide after release (inertia; isGliding()): no dispatch at all — the
        //    glide carries the view through many candidates on its way to rest, and the
        //    final article only lands with the at-rest fire.
        // A matcher with no `onChange` is a tracker: it only fills `cache.matchers[name]`.
        //
        // Generic (the library knows nothing of the app's domain): the app passes whichever
        // predicate it needs. Example (hypertree-of-life): the wiki panel follows the nearest
        // visible node with a Wikipedia article in a chosen language.
        matchers:           { [name:string]: { match:(n:N)=> boolean, onChange?:(n:N | undefined)=> void, timeout?:number } }
    }
}

/**
 * The layout: the positions of the nodes. A typed option (config/typed.ts): its type
 * (layout/layout-types.ts: a registered name or an own function), the members of every
 * layout, the members of the type (their defaults in its class); a switch of the type
 * keeps the other type's members in inactive.
 */
export type LayoutOptions = BergeLayoutOptions | BuchheimLayoutOptions | SpiralLayoutOptions
                          | LayoutOptionsOf<'unitLines' | 'unitVectors' | LayoutFunction | string>

/** The members of every layout type. */
export interface LayoutBase {
    weight:         (n:N)=> number                   // the layout weight, summed over the subtree: the share of the wedge
    // order of the children in their wedge: 'data' (as given) or 'balanced' (the
    // heaviest child in the middle, the others on the lighter side: the heaviest path
    // runs straight, like a spruce; children-order.ts); 'balanced-leaves-outside' the
    // same with the leaf children on the outer ends, half on each side;
    // 'balanced-leaves-inside' with them between the two heaviest inner children
    childOrder:     ChildOrder
    rootWedge:      RootWedge
    // the members of the other types, kept when the type was switched (no effect)
    inactive?:      { [type:string]: { [member:string]: any } }
}
export type LayoutOptionsOf<T> = LayoutBase & { type: T }

/** The root's wedge: where the root's children go; the gap is where the stem goes. */
export interface RootWedge {
    orientation:    number                           // its direction (rad)
    angle:          number                           // its opening angle (rad)
}

/** The Bergé layout (layout-types.ts BergeLayout, its defaults there; data/fan-weight.ts). */
export interface BergeLayoutOptions extends LayoutBase {
    type:           'berge'
    // the leaf children of a node with many of them (a fan): a typed entry; null: one row,
    // every leaf its own angle
    fan:            BergeFan | null
    rootLinkLength: number                           // the root's children's link length in λ (e.g. .5)
    // false: all other links whole; true: shorter links near the root, growing linearly
    // from rootLinkLength at the root's children to whole ones at the leaves (by the place
    // between root and leaves)
    rootLinkRamp:   boolean
    linkDecay:      number                           // the link length × this per level (1: every link λ)
    // the room of small children beside big siblings: a typed entry; null: none, the parts
    // of the wedge in proportion to the angle weights
    squeeze:        BergeSqueeze | null
}

/**
 * The fan of a Bergé node, a typed entry (layout.fan; its defaults: layout-types.ts fanTypes,
 * fanBaseDefaults). 'multirow': the leaf children in several rows (a staircase), the node
 * needs the angle of its columns only.
 */
export interface BergeFan {
    type:           FanType
    min:            number                           // a fan from this many leaf children on (fewer: one row)
    step?:          number                           // 'multirow': every further row this many link lengths out
    runDivisor?:    number                           // 'multirow': k / ln k / runDivisor leaves per run of k leaf children
    inactive?:      { [type:string]: { [member:string]: any } }
}

/**
 * The squeeze compensation of the Bergé layout, a typed entry (layout.squeeze; its defaults:
 * layout-types.ts squeezeTypes, squeezeBaseDefaults): a child much lighter than its siblings
 * gets a thin part of the wedge; this gives it more room. The type is with what: 'angle' a
 * wider part of the wedge, 'link' a longer link.
 */
export interface BergeSqueeze {
    type:           SqueezeType
    at:             SqueezeAt                        // where (default 'all')
    exponent:       SqueezeExponent                  // how much: the gain of the parts by angle weight to this power (1: none, .5: square root); a function: per node, at the node whose children share its wedge
    inactive?:      { [type:string]: { [member:string]: any } }
}

/** The tidy tree (layout-types.ts BuchheimLayout, its defaults there). */
export interface BuchheimLayoutOptions extends LayoutBase {
    type:             'buchheim'
    cousinSeparation: number                         // the gap of neighboring subtrees of different parents (siblings: 1)
    depthDivides:     boolean                        // the gaps divided by the depth (the radial variant)
}

/** The spiral (layout-types.ts SpiralLayout, its defaults there). */
export interface SpiralLayoutOptions extends LayoutBase {
    type:           'spiral'
    nodesPerTurn:   number                           // nodes per turn
    zoom:           boolean                          // follows λ: node i at the hyperbolic radius λ√i
}

/** How the plane is shown on the screen (projection/). */
export interface ViewOptions {
    // the projection of the hyperbolic plane onto the screen: the disk, the rectangular
    // half-plane view, the rectangle (the conformal image of the whole disk,
    // Schwarz–Christoffel), ..., or an own Projection; a typed option (config/typed.ts,
    // projection/index.ts): { type: 'poincare' } (a name alone stands for it)
    projection:     { type: ProjectionName | Projection, inactive?: { [type:string]: { [member:string]: any } } }
    // the screen direction the tree grows in from the root (the stem opposite): the
    // view of the projection turned (projection/oriented.ts). null: as the projection
    // draws it (up; the band and the half band to the right)
    growth:         Growth | 'auto'
    diskSize:       number                           // the diameter of the disk in the square view (.96); > 1: beyond the view
    clipRadius:     number                           // the radius of the clip circle of the disk
    // px at the edges of the tree's element that the page covers (buttons, links over the tree): the
    // root's label at the rim (labels-force rootAt 'rim') stays clear of them. Not the tree itself
    inset:          ViewInset
    // how the layers are drawn: 'svg' every layer an svg group (default); 'webgl' one
    // canvas under the svg for the layers that can (background, cells, links, paths, stem,
    // nodes, emoji disks, emojis), the others (labels, the highlight marker, the mouse)
    // in the svg above (webgl/renderer.ts; without WebGL2: svg)
    renderer:       Renderer
    webgl:          WebGLOptions
}

/** px at the edges of the tree's element (view.inset). */
export interface ViewInset { top:number, right:number, bottom:number, left:number }

/** The WebGL renderer (view.renderer 'webgl'). */
export interface WebGLOptions {
    // which nodes and links the canvas draws: 'filtered' the ones the weight filter shows
    // (as svg); 'all' every node and link of the tree, transformed on the GPU (the filter
    // still chooses the cells, labels, emojis and paths)
    // DOUBTFUL (2026-12-01, not decided): with 'all' the filter keeps choosing those layers
    // while every node is drawn, so drawn nodes may lack a label or a cell; whether 'all'
    // should bypass the filter (or keep it only for the labels) is open
    // (docs/dev/rendering/WEBGL-RENDERER.md, GPU tree)
    nodes:          WebGLNodes
}

/** The layer stack (layers/index.ts). */
export interface LayersOptions {
    // the stack in drawing order: specs, or the name of a default layer
    // (defaultLayers) for its spec
    stack:          (LayerSpec | string)[]
    options:        { [name:string]: { [option:string]: any } }   // options per layer name, over the specs
}

/** What the layers draw with, shared by several of them. */
export interface DrawOptions {
    // how much smaller everything gets toward the rim: 0 not at all, .5 to half its size, 1 down
    // to nothing (in between by the distance from the middle of the disk: at the radius r a
    // thing has 1 − shrinkAtRim · (1 − √(1 − r²)) of its size), or a function of the node giving
    // that number. The same setting stands at three places and the more specific one counts:
    // here for everything, in node / link / label for the layers of that kind, as a
    // layer's option shrinkAtRim for that layer; null there: nothing own (layers/shrink-at-rim.ts)
    shrinkAtRim:    ShrinkAtRim
    node:           NodeOptions
    link:           LinkOptions
    label:          LabelOptions
    stem:           StemOptions
}

/** The root's stem (layers/stem-path.ts). */
export interface StemOptions {
    // how far the stem's end may move from the middle: its offset across the growth
    // direction at most range × the rim's half width (the rectangle's, the disk's
    // radius); beyond, the stem stays at that point of the rim. null: free, the geodesic
    // into the gap wherever it is; 0: always the middle of the edge
    range:          number | null
}

/** How the view navigates and where it starts. */
export interface NavigationOptions {
    // the transformation of the view (navigation/transformation.ts), a typed option:
    // 'hyperbolic' the Möbius transformation (default), a registered name, or an own
    // factory (start)=> Transformation; the
    // running one with the current view is ht.state.transformation (state/model-state.ts)
    transformation: { type: 'hyperbolic' | string | TransformationFactory }
    // The node at the center of the layout's coordinates, the origin (navigation/origin.ts):
    // the view { P, θ } is relative to it, and the positions near it are exact. 'center'
    // (default): it follows the node in the middle of the view, so a tree can be as deep
    // and zoomed in as far as one likes; 'root': it stays the root (P is then where the
    // root is shown, in every view; trees of some 20 link lengths at most); a function
    // (center, origin)=> node decides (null: the root). Only with a layout that places its
    // nodes relative to their parents (Bergé); else the root.
    origin:         'center' | 'root' | ((center:N, origin:N)=> N | null)
    start:          StartOptions
    zoom:           ZoomOptions                      // where λ may be (every zoom: the start, the wheel, pinch, gotoλ)
    bounds:         BoundsOptions                    // where the view's center may go (dragging, pinching, the wheel)
}

/** A click on a node (interaction-layer.ts). */
export interface ClickOptions {
    // what a click does besides onClick, a typed option (config/typed.ts; the types'
    // defaults in clickActionTypes): 'select' toggles the selection, 'goto' animates the
    // node to the center, 'link' follows the address in the node's data[field] (a node
    // without one: nothing) in this window, or in a new one with newWindow; 'none'
    action:         ClickAction
    // (button: the mouse's, as in the DOM: 0 left or a touch, 1 middle, 2 right)
    onClick:        (n:N, m:C, l:ILayer, button?:number)=> void
}
export type ClickAction = { inactive?: { [type:string]: { [member:string]: any } } } & (
    | { type: 'select' | 'goto' | 'none' }
    | { type: 'link', field: string, newWindow: boolean })
/** The click actions and the defaults of their members (interaction.click.action). */
export const clickActionTypes : { [type:string]: { [member:string]: any } } = {
    select: {},
    goto:   {},
    link:   { field: 'href', newWindow: false },
    none:   {},
}
registerTypedFamily('interaction.click.action', {
    base:        [],
    types:       ()=> clickActionTypes,
    isTypeValue: v=> typeof v === 'string',
})

/** Where the view may go (interaction/view-bounds.ts). */
export interface BoundsOptions {
    // the center of the view stays in the hyperbolic convex hull of the tree's nodes, or
    // beside it by at most a slack: dragging, pinching and zooming out can't take it
    // farther (the disk view only; view-bounds.ts has the rule)
    keepTreeInView: boolean
    // the radius (disk units) within which the pointer acts: the capture circle of clicks,
    // hover and drag (the interaction layer), the clamp of a drag point and of the pinch
    // center (beyond, a Möbius shift grows without bound)
    pointerRadius:  number
}

/**
 * A filter of the culling's weight (filter.nodes.filters) or of the label score
 * (filter.labels.filters; filter/terms.ts): its slot's value, to the power of weight, is a
 * factor of the product. null: the filter is off (its factor is 1). Until 2026-12-12 the
 * culling's filters were "terms", a scale or null, and the labels' filters had `on` beside
 * the weight: now off is null for both, and a term's exponent is the weight.
 */
export interface Filter {
    weight:         number                           // the exponent of the value in the product (1: the value as it is, 0: no influence)
}
/**
 * A scale of a filter's value, before the weight: the library's scale description
 * (config/scale.ts, without an input: `{ scale: 'symlog' }`, `{ scale: 'linear', domain,
 * range, clamp }`) or a function of the value. A scale without a domain and range maps the
 * value as is. The output must be positive and must not reverse the order of its input (the
 * culling compares with a threshold); the library keeps it above 1e-9.
 */
export type ValueScale = ScaleSpec | ((value:number)=> number)
/** A filter that may read its value through a scale first; without one the value as it is. */
export interface ScaledFilter extends Filter {
    scale?:         ValueScale
}

/**
 * The values the filters read (filter/weights, docs/dev/filter/FILTER-CONCEPT.md §3):
 * defined once, used by the culling's and the labels' filters.
 */
export interface WeightsOptions {
    // the own weight of a node, summed over the subtree once per tree: precalc.cullingWeight
    // (default: leaves 1, inner nodes height²; the culling's threshold compares it)
    branchWeight:   (n:N)=> number
    // an importance per node from the data (e.g. a felt importance), not summed; the culling
    // reads the maximum over the subtree (precalc.importanceMax, once per tree), the labels
    // the node's own value. reference: the node the relatedness is measured from in this
    // frame (undefined without it). undefined, null or NaN: the term is 1 for that node.
    // null: no importance
    importance:     ((n:N, reference?:N)=> number) | null
    // experimental: the relation in the tree to the center node as a factor ρ per frame
    // (RelatednessOptions); null: ρ is 1
    relatedness:    RelatednessOptions | null
    // what a node's distance r from the center of the view counts (r in the disk: 0 the center, 1
    // the rim), read by the filters centerDistance of the culling and of the labels. A function
    // of r, not of the node: the culling drops a branch before its nodes have a position, with
    // the least r they can have. It must not grow with r. Default √(1 − r²), the display scale
    centerDistance: (r:number)=> number
    // the angle between siblings seen from their parent (AngleOptions), read by the culling's
    // filter nodes.filters.angle
    angle:          AngleOptions
}

/** The angle culling (filter/culling.ts siblingCuller): siblings whose links leave their parent too close together. */
export interface AngleOptions {
    // siblings whose links leave their parent (the drawn arcs, draw.link.curvature) in directions that
    // differ by less than this angle (degrees) look like one line: the lighter one (by the branch
    // weight, precalc.cullingWeight, whatever the filters are) loses weight by the filter
    // nodes.filters.angle, which also switches it on and off. A function or a scale of the
    // parent decides per parent (e.g. by its distance from the center: input 'r'); 0 or null:
    // none there.
    minAngle:       number | ((parent:N)=> number | null) | ScaleSpec
}

/** The culling's filters: the product of the ones that are on is the weight compared with the threshold. */
export interface NodeFilters {
    branchWeight:   ScaledFilter | null              // of precalc.cullingWeight, the branch weight (default { weight: 1 })
    importance:     ScaledFilter | null              // of precalc.importanceMax (default null)
    relatedness:    ScaledFilter | null              // of ρ (default null)
    // of weights.centerDistance at the node's drawn position (1 in the center of the view, 0 at
    // the rim): a node weighs less the nearer the rim it is drawn, so the count filter spends
    // its nodes in the middle of the view instead of on heavy groups at the rim. The filter
    // must not grow toward the rim (the walk's pre-test relies on it). The default weighs the
    // middle: up to ×10 from r .35 inward (√(1 − r²) .937 … 1), elsewhere 1, so the
    // neighborhood of the center shows within the count (until 2026-12-14 the focus circle,
    // filter.nodes.focus, showed it outside the count; the same day ×100 first, then ×10,
    // the user's choice). null: off
    centerDistance: ScaledFilter | null
    // of the gap to a heavier sibling over weights.angle.minAngle (0 … 1; 1: none within the
    // angle), the angle between the two links at their parent: weight 2 leaves the lighter one
    // a quarter of its weight at half the angle. It is hidden, with its subtree, only where the
    // threshold says so, so the count decides how many crowded siblings are drawn, and
    // without the count filter the angle hides nothing. The nodes on the way to the center
    // node always stay. null (default): off. (Until 2026-12-23 weights.angle.factor, a function
    // of the gap and the angle, on by weights.angle.minAngle.)
    angle:          ScaledFilter | null
}

/** The label score's filters: the product of the ones that are on ranks the candidates. Each value is in 0 … 1. */
export interface LabelFilters {
    branchWeight:   ScaledFilter | null              // of precalc.cullingWeight over the root's (default { weight: 1 })
    importance:     ScaledFilter | null              // of weights.importance(n, reference), expected in 0 … 1 (default null)
    relatedness:    Filter | null                    // ρ over its largest value (default null)
    // of weights.centerDistance (times the projection's local scale): how the distance from the
    // center of the view lowers the score. Default weight 2: heavy nodes near the center first.
    centerDistance: Filter | null
}

/**
 * The values of a node a function in place of the filters gets: the same numbers the filters
 * read, without a scale or a weight. One without its source is 1 (no weights.importance, no
 * weights.relatedness, no sibling within weights.angle.minAngle, the labels' angle).
 */
export interface FilterValues { readonly branchWeight:number, readonly importance:number, readonly relatedness:number, readonly centerDistance:number, readonly angle:number }
/**
 * filter.nodes.filters or filter.labels.filters as a function (2026-12-25): the weight or the
 * score of a node from its values, e.g. `({ branchWeight, centerDistance })=> branchWeight * centerDistance ** 2`.
 * Called for every node a frame looks at: plain arithmetic, a small power as multiplications
 * (`x ** 4` per node was measurable on a phone). For the culling the result must not
 * fall when a value rises (the walk drops a branch by the most a node can have).
 */
export type FilterFunction = (values:FilterValues, n:N)=> number

/** What is culled (filter/culling.ts): beyond a radius, by weight (the terms) and by angle. */
export interface NodesOptions {
    radius:         number                           // nodes beyond this radius are hidden
    // the weight threshold's controller: the number of visible nodes (visibleNodes) decides
    // how many are drawn, the terms which; null: no culling by weight, every node within
    // radius is visible
    count: {
        visibleNodes: { min:number, max:number }
        alpha:      number                           // how fast the threshold adapts per update
    } | null
    // against flicker: a node shown in the last frame counts this much heavier (1: no
    // preference). It is hidden only under threshold / keep, so the nodes at the threshold do
    // not come and go with every step of it; and of siblings closer than weights.angle.minAngle
    // the shown ones are placed first, a newcomer fills a gap wide enough or displaces a shown
    // one only when heavier by keep, so a fan does not show another set of its children on every
    // zoom step. (Until 2026-12-23 two options, count.keep, default 1, and weights.angle.keep, 1.5.)
    // A function (or a scale) gives the factor per node, e.g. the nodes with an icon held longer:
    // read once per tree, not per frame (filter/keep.ts); a node counts with the largest factor
    // in its subtree, because it is drawn only while its ancestors are
    keep:           number | ((n:N)=> number) | ScaleSpec
    // the weight the threshold compares: the product of the filters that are on, or an own function
    filters:        NodeFilters | FilterFunction
}

/** filter.labels.quotas.*.show: whether a quota's node needs to be drawn to get its label. */
export type LabelShow = 'ifVisible' | 'evenIfNotVisible'

/**
 * A quota of the label choice that follows a rule (the root, the highlighted node, the
 * selected nodes, the pinned ones, the highlight path): how many labels it gives at most
 * and whether a node that is not drawn in the frame gets its label too.
 */
export interface LabelQuota {
    max:            number                           // at most this many labels; 0: the quota is off
    // 'ifVisible': only while the node is visible, the label at its node;
    // 'evenIfNotVisible': the label is kept inside the view, also while the node is not
    // visible, as far as the frame has the node's position (the root always; a node the
    // filter keeps, e.g. a selected one): no position is computed for a label
    show:           LabelShow
}
/** The quota of the nodes an application always labels. */
export interface PinnedQuota extends LabelQuota {
    // chosen from the frame's candidates (the drawn nodes with a permanent label that have
    // none yet, the best score first), e.g. the strongest fork in view. reference: as for
    // weights.importance; center: the node in the center of the view (its ancestors: the
    // stem). null: none
    nodes:          ((candidates:N[], reference?:N, center?:N)=> N[]) | null
    // whether they keep off the icons too (filter.labels.avoidIcons). false: they may lie over
    // an icon (the spacing stays)
    avoidIcons:     boolean
    // whether they take places of the middle and the area they lie in (focus, areas), which
    // then give so many labels fewer; false: they are on top
    countInAreas:   boolean
}
/** The quota of the middle of the view: the candidates within r of the disk's center. */
export interface FocusQuota {
    max:            number                           // 0: the middle is no area of its own
    r:              number                           // disk units, 0 … 1
}
/**
 * The quotas of the rest of the view by area, a typed option (config/typed.ts; the types
 * and the defaults of their members: filter/label-areas.ts areaTypes). Every type has
 *   max:      the labels per area
 *   unusedTo: the index of the area (ringSectors: or areas) that also gets the places the middle (focus) and the
 *             other areas leave unused; null: unused places stay unused
 */
export type LabelAreas = { inactive?: { [type:string]: { [member:string]: any } } } & (
    // rings of the distance from the center of the disk: n bounds (radii, ascending) give
    // n + 1 rings, the innermost first
    | { type: 'rings',   bounds: number[], max: number[], unusedTo: number | null }
    // sectors seen from the center of the disk: n bounds (degrees, ascending in 0 … 360;
    // 0 is right, 90 down, 270 up, as layout.rootWedge.orientation) give n sectors, sector
    // i from bounds[i] to the next bound, the last one around to bounds[0]
    | { type: 'sectors', bounds: number[], max: number[], unusedTo: number | null }
    // rings cut into sectors: bounds as for rings, parts[i] equal sectors in ring i from 0°
    // (right) clockwise; the areas ring by ring, the innermost first
    | { type: 'ringSectors', bounds: number[], parts: number[], max: number[], unusedTo: number | number[] | null }
)

/**
 * The label quotas: where labels are and how many. Served from top to bottom; a label
 * counts in exactly one quota, the first its node belongs to, and the quotas' sum is the
 * most labels a frame shows. root … path follow a rule; focus and areas share out the other
 * candidates by their place in the view, the best score first.
 */
export interface LabelQuotas {
    root:           LabelQuota                       // the root
    highlighted:    LabelQuota                       // the highlighted node (interaction.highlight.node)
    selected:       LabelQuota                       // the selected nodes, the oldest first
    pinned:         PinnedQuota                      // the nodes the application always labels
    path:           LabelQuota                       // the path from the highlighted node to the root, nearest first
    focus:          FocusQuota                       // the middle of the view
    areas:          LabelAreas | null                // the rest of the view; null: no labels by score there
}

/**
 * Which kept nodes' icons are drawn (filter/icons.ts), so that they do not pile up: the ones with
 * room, by priority. Needs a shown emoji-backgrounds layer: its disks are the icons' sizes.
 */
export interface IconChoiceOptions {
    priority:       (n:N)=> number                   // the highest takes its place first
    overlap:        number                           // 0 … 1: how much two may overlap, of the sum of their radii
    keep:           number                           // one shown in the last frame may overlap this much more (against flicker)
    // one shown in the last frame gets this much more priority: it takes its place before a new
    // one of about its rank, so two that cannot both be shown do not swap while the view moves.
    // Not set or 0: by priority alone
    keepPriority?:  number
}

/**
 * Which nodes get a label (filter/labels.ts), after the nodes are filtered: the quotas say
 * where and how many, the score (the filters, combined) which ones within a quota.
 */
export interface LabelChoiceOptions {
    // the score of a candidate: each filter that is on gives a value in 0 … 1. The center of
    // the view (centerDistance) is a point of the picture, not the center node. The score is
    // their product, or an own function (until 2026-12-25 `combine` beside the filters)
    filters:        LabelFilters | FilterFunction
    // the least distance between two labels (em of the labels' font, between their nodes:
    // the same on every disk size): a candidate nearer to a label already taken is left out
    // and its place goes on to the next one. The root's, the highlighted and the selected
    // nodes' labels are always there; the pinned ones keep the distance from each other
    // (the first always stays); the path's and the areas' from every label taken before.
    spacing:        { on: boolean, em: number }
    // experimental: labels keep off the icons the emoji layers draw (those not hidden): a
    // candidate whose label at its rest place would cover another node's icon is left out
    // and its place goes on to the next one (as with spacing: not the root's, the
    // highlighted and the selected nodes' labels, nor the pinned ones with
    // quotas.pinned.avoidIcons false); the labels-force layer pushes its labels
    // off the icons and sets a node's label beyond its own icon. margin: the free space
    // between a label and an icon, em of the labels' font. null: off
    avoidIcons:     { margin: number } | null
    quotas:         LabelQuotas
}

/**
 * Experimental: the relation in the tree to the center node (cache.centerNode) as a
 * factor ρ per frame (filter.weights.relatedness; the culling's and the labels' term
 * `relatedness` read it: filter/culling.ts, filter/labels.ts; docs/dev/filter/WEIGHTS-CONCEPT.md).
 * up: how many levels above the center node a node's branch leaves the path to it (0: the
 * center, its subtree, its ancestors); down: how far below that branch point the node
 * lies. ρ = up 0 ? below[down] (beyond the table 1) : up[up], beyond the table its last
 * value × beyond per level more.
 */
/**
 * interaction.inertia (2026-12-05, an experiment): after a fast drag or pinch the view goes on
 * in the last direction with the speed of the release and brakes, as maps do: at first at
 * deceleration, then the braking fades out (the speed falls as (1 − τ)², a soft end; 1000 px/s
 * go on for 1.33 s over 440 px with the preset inertia). Members not given take INERTIA_DEFAULTS.
 */
export interface InertiaOptions {
    deceleration?:      number                   // CSS px/s²: how fast a drag's glide brakes at first (1500); the braking fades out, a soft end
    pinchDeceleration?: number                   // CSS px/s² each finger brakes at first after a pinch (5000: a short continuation); the braking fades out, a soft end
    maxSpeed?:          number                   // CSS px/s: faster releases glide as fast as this (3000)
    minSpeed?:          number                   // CSS px/s: slower releases stop at once (100)
    window?:            number                   // ms before the release the speed is measured over (100); a pointer that rested longer than half of it stops at once; a pinch's fingers lifted within twice of it count as together
}
// (deceleration 3400 for an hour on 2026-12-05, Leaflet's number: the user saw no glide; Leaflet
// multiplies it by its easeLinearity .2, an average of 680 px/s² over a front-loaded curve)
export const INERTIA_DEFAULTS : Required<InertiaOptions> = { deceleration: 1500, pinchDeceleration: 5000, maxSpeed: 3000, minSpeed: 100, window: 100 }

export interface RelatednessOptions {
    up:             number[]                         // by up: 0 (1), 1 siblings, 2 cousins …
    beyond:         number                           // per level beyond the up table
    min:            number                           // the floor of ρ (far relatives less likely, never impossible), e.g. .01
    below:          number[]                         // the center's subtree by down: the center, children, grandchildren …
    ancestors?:     boolean                          // labels: the center's ancestors weakened by their level like a sibling branch there (the culling keeps them: the path)
    named?:         boolean                          // up counts only the ancestors with a name in the data (data.name), not every level (trees with many unnamed levels)
    reference?:     RelatednessReference             // from what: the center node (default), the common ancestor of the visible nodes within middleRadius of the center of the view (steadier), or the deepest node below which most of them lie ('majority')
    middleRadius?:  number                           // for reference 'middle' and 'majority' (default .5)
    boost?:         number                           // with boostRadius: the reference's subtree × boost in the middle of the view, fading to × 1 at boostRadius (instead of below)
    boostRadius?:   number                           // e.g. .5
}

/** The node disks (layer nodes). */
export interface NodeOptions {
    r:              (ud:IUnitDisk, n:N)=> number         // the radius in the middle of the disk
    shrinkAtRim:    ShrinkAtRim | null               // the node disks toward the rim (DrawOptions.shrinkAtRim); null: draw.shrinkAtRim
    // (which nodes get a disk: the nodes layer's option show; until 2026-11-29 also filter here)
}

/** The links (the arc layers, the stem). */
export interface LinkOptions {
    strokeWidth:    (n:N)=> number                   // the width in the middle of the disk
    // the smallest width a link, a path over it and the stem are drawn with, in disk units
    // (applied after the shrinking toward the rim; a screen pixel is 1 / ht.state.pxPerUnit),
    // or a function of the node; null: none
    minStrokeWidth: number | ((n:N)=> number) | null
    shrinkAtRim:    ShrinkAtRim | null               // the links, the paths over them and the stem toward the rim (DrawOptions.shrinkAtRim); null: draw.shrinkAtRim
    // the curvature of the links, the constant in the formula of the disk's arcs
    // (projection/bend.ts): 1 the hyperbolic geodesic, −1 a great circle of a sphere
    // (the links arch outward like flight routes over a planet), 0 straight, any real
    // number; a layer can override it
    curvature:      ArcCurvature
}

/** The labels' size (layers/label-measure.ts, layers/caption-px.ts). */
export interface LabelOptions {
    // the font family the labels are measured in while there is no SVG to measure in
    // (label-measure.ts; the size comes from size); with an SVG the CSS's font counts
    fontFamily:     string
    // the labels' font size as a CSS size ('13px', '0.9rem', '1.2em': resolved in the
    // tree's element), or a function giving one per node (some labels larger); the
    // projection does not change it, the rim shrink (shrinkAtRim) does; kept on resize
    // (layers/caption-px.ts)
    fontSize:       LabelFontSize
    // the height of a label line (its box) this many times the font: measured into
    // ht.state.labelHeight (disk units)
    lineHeight:     number
    shrinkAtRim:    ShrinkAtRim | null               // the labels, the highlight marker and the emojis with the disks under them toward the rim (DrawOptions.shrinkAtRim; default .5: half their size at the rim); null: draw.shrinkAtRim
    // the width of the labels' halo, the stroke behind their letters (paint-order: stroke;
    // its color is the theme's .caption stroke), in em of the label's font, or a function per
    // node; scaled with the label (shrinkAtRim). null: the theme's CSS decides (.2em)
    strokeWidth:    number | ((n:N)=> number) | null
}

/** The members of every start type. */
export interface StartBase {
    // the members of the other types, kept when the type was switched (no effect)
    inactive?:      { [type:string]: { [member:string]: any } }
}
/** The start types and the defaults of their members (navigation.start). */
export const startTypes : { [type:string]: { [member:string]: any } } = {
    fit:      { size: .97, position: null },
    overview: {},
    view:     { P: { re: 0, im: 0 }, λ: .3, path: [], animate: true },
    node:     { find: null, λ: .3, P: { re: 0, im: 0 }, animate: true },
}
registerTypedFamily('navigation.start', {
    base:        [],
    types:       ()=> startTypes,
    isTypeValue: v=> typeof v === 'string',
})
/**
 * Where the navigation starts, a typed option (config/typed.ts; the types' defaults in
 * startTypes): 'fit' the tree as loaded, no animation; 'overview', 'view' and 'node' a
 * start view: the tree zooms up to it and moves there, api.gotoStart() goes back. With
 * animate false ('view', 'node') the first frame shows the start view, nothing moves.
 */
export type StartOptions = StartBase & (
    | { type: 'fit',      size: number, position: C | null }  // the outermost visible node within size of the disk radius; position the initial translation
    | { type: 'overview' }                                   // api.overview(): the root at the bottom, the main branchings in the middle
    // a given view: the node at path (child indices from the root in the data's order,
    // api.pathOf; [] the root) shown at P, e.g. api.view() of a shared link; a path that
    // names no node: as 'overview'
    | { type: 'view',     P: C, λ: number, path: number[], animate: boolean }
    // the first node for which find returns true shown at P (default the middle), at zoom λ
    // (e.g. a node named in a shared link, or one clicked on another page of the same tree:
    // api.view(n) gives its P); no such node (or find null): as 'overview'
    | { type: 'node',     find: ((n:N)=> boolean) | null, λ: number, P: C, animate: boolean })

/** The highlighted node (n.highlighted, the highlight path and label; state/highlight.ts). */
export interface HighlightOptions {
    // where it comes from: 'mousehover' the node under the mouse, 'center' the node
    // nearest to the center (also while dragging; touch screens), 'none'
    node:           HighlightNode
    // when: 'live' at once (every mouse move, every frame while dragging), 'settled'
    // when the view stands still and the mouse / center rested delay ms
    update:         HighlightUpdate
    delay:          number
    // a highlighted node without a label: 'ancestor' shows its nearest ancestor's label
    // (only as the highlight label), 'none' no label; a function (n, ancestor)=> text
    // gives the text itself (measured like the labels; '' none)
    // the highlighted node changed (mouse or center; undefined when leaving the tree)
    onChange:       (n:N)=> void
}

/** The selected nodes (n.selected, ht.state.selections; state/selection.ts). */
export interface SelectionOptions {
    mode:           SelectionMode                    // 'single': a new selection replaces the old one
    max:            number                           // 'multi': the oldest selection is dropped beyond this
    // every selection change (api.toggleSelection/select/deselect/clearSelection,
    // clickAction 'select', replaced or dropped selections); selected = new state
    onChange:       (n:N, selected?:boolean)=> void
}

/** Holding the pointer on a node (interaction-layer.ts). */
/**
 * The two-finger pinch (interaction-layer.ts, docs/dev/interaction/PINCH.md): what stays under the
 * fingers. An experiment (2026-12-02): the modes can be compared, the rotation stays
 * locked in every mode.
 *   ratio:  λ × (finger distance / its start)^γ, γ by the fingers' start distance (close
 *           together .5 … far apart 1.6; interaction-layer.ts PINCH_GAMMA, measured against
 *           mode nodes; the exponent was 1 until 2026-12-02), the node under the fingers'
 *           midpoint moves with the midpoint
 *   nodes:  the node under each finger is an anchor: λ is solved so that the anchors'
 *           screen distance is the finger distance, P puts them under the fingers
 *   points: the picture point under each finger is an anchor: a mix of its three nearest
 *           nodes (hyperboloid barycenter) that moves with them when λ changes
 *   anchor: with nodes and points, where P puts the anchors: their midpoint under the
 *           fingers' midpoint (the rotation rest split on both), or the first anchor
 *           exactly under the first finger
 */
export interface PinchOptions {
    mode:           'ratio' | 'nodes' | 'points'
    anchor:         'midpoint' | 'first'
}

export interface HoldOptions {
    duration:       number                           // ms without moving
    // pointer pressed on a node for duration ms without moving; no click follows.
    // null: no hold (a long press is a click)
    onHold:         ((n:N, m:C, l:ILayer)=> void) | null
}

/** The zoom λ: where it may be (layout/fit.ts, hypertree.ts clampλ; navigation.zoom). */
export interface ZoomOptions {
    // the range of λ: start zoom, wheel, pinch and gotoλ stay inside. λ is the length of
    // a normal link whose parent is in the middle of the disk (share of the disk radius),
    // so max is the longest such link when zoomed in. (Until 2026-11-29 the pair bounds:
    // a preset could not set one end alone)
    min:            number
    max:            number
    // the tree never fills less than this share of the disk radius (e.g. .9): the
    // lower bound is computed per tree after loading, replacing min
    minFill:        number | null
}

/** The animations of goto, gotoNode, gotoHome, gotoλ, gotoOverview. */
export interface AnimationOptions {
    // ms of an animation without a way (a zoom alone), and at least of one that also zooms;
    // with speed null of every animation (0: no animations, the view jumps)
    duration:       number
    // the tree's speed on its way: hyperbolic units per second (an animation takes its way's
    // length / speed); null: every animation takes duration
    speed:          number | null
    // the share of the way at a share of the time, both 0..1 (default: a symmetric
    // sigmoid, tanh, which starts and stops softly)
    easing:         (t:number)=> number
    // how an animation reaches a node out of view (with a layout whose origin moves):
    // 'stages' along the tree path, node by node in view to the middle (default; the
    // picture turns a little at each); 'geodesic' the middle of the view on the geodesic
    // toward it (a straight way); a function (origin, target) that decides per animation
    far:            FarWay | ((origin:N, target:N)=> FarWay)
}
export type FarWay = 'stages' | 'geodesic'

/** A partial model: an overlay over the defaults (a preset, the application's options). */
export type ModelOverlay = DeepPartial<HypertreeArgs>
export type DeepPartial<T> = { [P in keyof T]?: T[P] extends (...a:any[])=> any ? T[P] : T[P] extends object ? DeepPartial<T[P]> | T[P] : T[P] }

const π = Math.PI
const isLeaf = (n:N)=> !n.children || !n.children.length

/**
 * The core defaults (everything but the layers; those come from the layer classes,
 * layers/index.ts). A fresh object on every call (configure changes the resolved model
 * in place). The state (the view, the selections) is ht.state (state/model-state.ts).
 */
export const coreDefaults = () : HypertreeArgs => ({
    data: {
        initBFS: (ht, n:N)=> {
            n.precalc.imageHref = undefined
            n.precalc.icon = undefined
            n.precalc.clickable = true
            n.precalc.cell = true
        },
        progress: null,
    },
    lang: {
        loader:  ok=> ok(),
        initBFS: (ht, n:N)=> {
            // the language map's text for the node name (lang.map or lang.loader), set once
            n.precalc.label = ht.langMap && n.data ? ht.langMap[n.data.name] : undefined
        },
    },
    layout: {
        type:               'berge',                 // its own members' defaults: layout-types.ts
        // Bergé's fan on in the default configuration (Bergé's own default: null, one row),
        // its members written out (their values: data/fan-weight.ts FAN_DEFAULTS, as the
        // type's own defaults, layout-types.ts fanTypes); a type switch keeps it in
        // layout.inactive.berge
        fan: {
            type:           'multirow',
            min:            FAN_DEFAULTS.min,
            step:           FAN_DEFAULTS.step,
            runDivisor:     FAN_DEFAULTS.runDivisor,
        },
        weight:             leafWeight,
        childOrder:         'data',
        rootWedge: {
            orientation:    3*π/2,
            angle:          3*π/2,
        },
    } as LayoutOptions,
    navigation: {
        transformation:     { type: 'hyperbolic' },
        origin:             'center',
        start:              { type: 'fit' } as StartOptions,   // the types' members: startTypes
        zoom: {
            min:            1/40,
            max:            .65,
            minFill:        null,
        },
        bounds: {
            keepTreeInView: true,
            pointerRadius:  .9,
        },
    },
    filter: {
        weights: {
            branchWeight:   (n:N)=> (isLeaf(n) ? 1 : n.height*n.height),
            importance:     null,
            relatedness:    null,
            centerDistance: (r)=> Math.sqrt(1 - r * r),
            angle: {
                minAngle:       10,
            },
        },
        nodes: {
            radius:         .99,
            count: {
                visibleNodes: { min:150, max:500 },
                // (1.05 until 2026-12-14: a step brings 0.4–3.6 % nodes, finer than the window,
                // and the count filter caught up slowly, e.g. × 100 in 94 frames; 1.2: 25)
                alpha:      1.2,
            },
            keep:           1.5,
            filters: {
                branchWeight:   { weight: 1 },
                importance:     null,
                relatedness:    null,
                centerDistance: { weight: 1, scale: { scale: 'linear', domain: [.937, 1], range: [1, 10], clamp: true } },
                angle:          null,
            },
        },
        icons:          null,
        labels: {
            filters: {
                branchWeight:   { weight: 1 },
                importance:     null,
                relatedness:    null,
                centerDistance: { weight: 2 },
            },
            spacing:        { on: false, em: 2 },
            avoidIcons:     null,
            quotas: {
                root:           { max: 1,  show: 'ifVisible' },
                highlighted:    { max: 0,  show: 'ifVisible' },
                selected:       { max: 0,  show: 'ifVisible' },
                pinned:         { max: 5,  show: 'ifVisible', nodes: null, avoidIcons: true, countInAreas: false },
                path:           { max: 0,  show: 'ifVisible' },
                focus:          { max: 0,  r: .35 },
                // one ring, the whole view (the members' defaults: label-areas.ts areaTypes)
                areas:          { type: 'rings' } as LabelAreas,
            },
        },
    },
    view: {
        projection:         { type: 'poincare' },
        growth:             'auto',
        diskSize:           .96,
        renderer:           'svg',
        webgl:              { nodes: 'filtered' },
        clipRadius:         1,
        inset:              { top: 0, right: 0, bottom: 0, left: 0 },
    },
    draw: {
        // everything shrinks down to nothing at the rim, the labels (label below) to half
        // their size (until 2026-12-30: draw.node.scale and the factor distScale in the
        // width's formula; the labels' 'damped')
        shrinkAtRim:        1,
        node: {
            // relative to the width of the node's link in the middle of the disk: inner nodes
            // half the link width, so the disk never sticks out of the link; leaves 1.5 times
            // (a disk three times as wide as the link), else they would be invisible at
            // the end of their thin links
            // (nodes with hidden children larger: the nodes layer's lazyScale; until
            // 2026-11-29 also × .8 in the scale, against its 1.5)
            r:              (ud:IUnitDisk, d:N)=> ud.args.model.draw.link.strokeWidth(d) * (isLeaf(d) ? 1.5 : .5),
            shrinkAtRim:    null,
        },
        link: {
            strokeWidth:    (d:N)=> .025 * d.precalc.weightScale,
            minStrokeWidth: null,
            shrinkAtRim:    null,
            curvature:      1,
        },
        label: {
            fontFamily:     'Roboto',
            fontSize:       '12px',
            lineHeight:     1.25,
            shrinkAtRim:    .5,
            strokeWidth:    null,
        },
        stem: {
            range:          null,
        },
    },
    layers: {
        stack:              [],                   // filled by resolve.ts from the layer types
        options:            {},
    },
    interaction: {
        highlight: {
            node:           'mousehover',
            update:         'live',
            delay:          0,
            onChange:       (n:N)=> {},
        },
        selection: {
            mode:           'multi',
            max:            10,
            onChange:       ()=> {},
        },
        hold: {
            duration:       500,
            onHold:         null,
        },
        pinch: {
            mode:           'ratio',
            anchor:         'midpoint',
        },
        wheelFactor:        1.175,
        wheelGlide:         150,
        inertia:            null,
        animation: {
            duration:       750,
            speed:          3,
            easing:         sigmoid01,
            far:            'stages' as FarWay,
        },
        click: {
            action:         { type: 'none' } as ClickAction,
            onClick:        (n:N, m:C)=> {},
        },
        onCenterNodeChange: (n:N)=> {},
        onZoomChange:       ()=> {},
        matchers:           {},
    },
})

/**
 * What a change of an option needs (ht.configure, ht.reconfigure): the longest matching
 * path prefix of `affects` gives its effect; an effect implies others (`implies`), the
 * closure is applied in the order of `effectOrder` (hypertree.ts applyEffects). The tree
 * is never created again: every change goes into the running one, the view stays
 * (docs/dev/architecture/LIVE-UPDATES.md).
 */
export type Effect = 'data' | 'tree' | 'lang' | 'layout' | 'bounds' | 'layers' | 'labels' | 'start' | 'frame' | 'style' | 'none'

/** What each effect does (the playground shows them with an option). */
export const effectDocs : { [e in Effect]: string } = {
    data:   'the data loaded again and the tree initialized anew (the view kept)',
    tree:   'the loaded tree initialized again without loading: the root\'s wedge, data.initBFS, the icons, the weights, the child order, the labels, the start zoom (the view kept)',
    lang:   'the language map loaded again, the labels again (the data stays)',
    layout: 'the layout weights and the layout again (a new layout instance)',
    bounds: 'the zoom bounds computed again from the loaded tree, λ clamped to them',
    layers: 'the projection and the transformation created again, the layer stack built again',
    labels: 'the labels measured again',
    start:  'the start view computed again (api.gotoStart goes there)',
    frame:  'a frame: the filter and the layers',
    style:  'the hover and selection styles only',
    none:   'read at its next use',
}

/** The effects an effect brings along (transitively): e.g. a new layout reaches elsewhere, so the zoom bounds. */
export const implies : { [e in Effect]: Effect[] } = {
    data:   [],                                   // (initializes everything itself)
    tree:   ['layers', 'start'],                  // (initializes the layout, the labels and the bounds itself; the projection takes the root's wedge)
    lang:   [],                                   // (the loader's callback measures the labels)
    layout: ['bounds', 'start', 'frame'],         // minFill measures how far this layout reaches; an overview depends on it
    bounds: ['frame'],
    layers: ['frame'],
    labels: ['frame'],
    start:  [],
    frame:  [],
    style:  [],
    none:   [],
}

/** The order the effects are applied in, the strongest first (configure returns the strongest). */
export const effectOrder : Effect[] = ['data', 'tree', 'lang', 'layout', 'layers', 'labels', 'bounds', 'start', 'frame', 'style', 'none']

export const affects : { [pathPrefix:string]: Effect } = {
    'data':                       'data',       // a new loader: the data loaded again
    'data.initBFS':               'tree',       // the loaded nodes initialized again
    'data.icons':               'tree',
    'lang':                       'lang',
    'layout':                     'layout',
    'layout.rootWedge':           'tree',       // the root's wedge is set when the tree is initialized
    'filter':                     'frame',
    // the subtree weight and the importance maximum are summed with the layout weights
    // (data/weights.ts); the relatedness is per frame
    'filter.weights':             'layout',
    'filter.weights.relatedness': 'frame',
    'filter.weights.centerDistance': 'frame',
    // the filters of the subtree weight and the importance are applied once per node, with
    // the weights (precalc.cullBase, labelBase: data/weights.ts); the other filters per frame
    'filter.nodes.filters':             'layout',
    'filter.nodes.filters.relatedness': 'frame',
    'filter.nodes.filters.centerDistance': 'frame',
    'filter.nodes.filters.angle':       'frame',
    'filter.labels.filters':            'layout',     // (precalc.labelBase: a function gets the branch weight's plain value)
    'filter.labels.filters.importance': 'frame',
    'filter.labels.filters.relatedness': 'frame',
    'filter.labels.filters.centerDistance': 'frame',
    'view':                       'layers',     // the projection created again (turned, sized, clipped), the unit disk built again
    'view.inset':                 'none',       // configure measures ht.state.visibleBox (layers/caption-px.ts)
    'layers':                     'layers',
    'draw':                       'frame',
    'draw.label.fontFamily':          'labels',
    'draw.label.fontSize':          'none',       // configure measures ht.state.labelHeight and measures the labels again (layers/caption-px.ts)
    'draw.label.lineHeight':         'none',
    'draw.link.curvature':        'layers',     // the arc layers take it as their default when they are created
    'navigation':                 'none',
    'navigation.origin':          'frame',      // the next frame moves the origin (the picture stays)
    'navigation.start':           'start',      // the start view is computed once per tree
    'navigation.transformation':  'layers',     // a new transformation (the view kept), the unit disk built again
    'interaction':                'none',
    'navigation.bounds.pointerRadius': 'layers',  // the interaction layer takes it when it is created (its capture circle)
    // the zoom bounds depend on the loaded tree only: computed again, λ clamped (zoom.min,
    // zoom.max; zoom.minFill applies over min)
    'navigation.zoom':                'bounds',
}

/** The effect of a changed option path (e.g. 'draw.label.fontFamily'), without what it implies. */
export function effectOf(path:string) : Effect {
    // the kept members of another type of a typed option (config/typed.ts): no effect
    if (/(^|\.)inactive(\.|$)/.test(path)) return 'none'
    let best:Effect = 'frame', bestLen = -1
    for (const prefix in affects)
        if ((path === prefix || path.startsWith(prefix + '.')) && prefix.length > bestLen) { best = affects[prefix]; bestLen = prefix.length }
    return best
}

/** Effects with everything they imply, in the order they are applied (effectOrder). */
export function closeEffects(effects:Effect[]) : Effect[] {
    const all = new Set<Effect>()
    const add = (e:Effect)=> { if (all.has(e)) return; all.add(e); for (const x of implies[e]) add(x) }
    effects.forEach(add)
    return effectOrder.filter(e=> all.has(e))
}

/** What a change of the path brings about: its effect and everything implied, in order. */
export const effectsOf = (path:string) : Effect[] => closeEffects([effectOf(path)])
