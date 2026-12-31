import { C, Cp, Ck }     from '../geometry/hyperbolic-math'
import { Path } from '../state/path';

/** A node's icon: an emoji (text), or an image by its URL, drawn at the size of an emoji. */
export type Icon = string | { href:string }

export interface NodePrecalulations {
    layoutWeight:       number
    angleWeight?:       number      // the part of the parent's wedge (layout.fan (Bergé), fan-weight.ts)
    angleShare?:        number      // its angle weight over the sum of its siblings' (Bergé, layout-types.ts prepare: once per tree)
    labelBase?:         number      // the labels' subtree term of cullingWeight (filter.labels.filters.branchWeight; data/weights.ts)
    fanRun?:            number      // leaves per run of the staircase of the leaf children (layout.fan 'multirow' (Bergé); 1: one row)
    linkFactor?:        number      // the length of the link to the parent in λ (layout.rootLinkRamp (Bergé))
    linkStretch:        number      // hyperbolic units added to that link (layout.squeeze type 'link' (Bergé)); 0: none
    cullingWeight:      number      // filter.weights.branchWeight summed over the subtree (data/weights.ts)
    importanceMax?:     number      // the largest filter.weights.importance in the subtree (the culling's importance term); undefined without an importance
    // the static part of the culling's weight: the subtree term of cullingWeight times the
    // importance filter of importanceMax (filter.nodes.filters; data/weights.ts, once per tree
    // and configuration: the filter multiplies only the relatedness term per frame)
    cullBase:           number
    
    weight:             number
    weightScale:        number    
    label:              string
    // a second text of the node, shown instead of label while the node is highlighted (e.g.
    // more lines, or a node without a label of its own: its ancestor's name), and on a node
    // without a label of its own while it is pinned (showsDetail). Set like label by
    // the application (lang.initBFS), constant for the tree and the language; the label layers
    // draw it (layers/label-geometry.ts shownLabel). labelDetaillen: its width, measured once
    // when the node is highlighted (state/highlight.ts) or pinned (filter/labels.ts), reset
    // when the labels are measured.
    labelDetail?:       string
    labelDetaillen?:    number
    labelOnHover?:      boolean     // no candidate of the label quotas pinned, focus and areas: its label only as the root's, the highlighted or a selected node's, or on the highlight path (filter.labels.quotas)
    labellen:           number
    labelLines?:        number      // the lines of label ('\n'), counted with its width (layers/label-measure.ts)
    
    icon:               Icon        // the emojis layer's: an emoji, or an image { href } drawn at an emoji's size
    imageHref:          string    
    clickable:          boolean
    cell:               boolean
    // an application's own fields (e.g. a link text for a details panel), set in its initBFS
    [own:string]:       any
}

export interface NodeLayout {
    // the node's slice of its parent's wedge, in the parent's own coordinates (layout/layouts.ts)
    wedge: {
        α:              number,      // where it begins
        Ω:              number,      // where it ends
        L?:             number,      // the row of a staircase of leaf children
        w?:             number,      // its width (α and Ω alone cannot tell a full circle from none)
    },
    z?:                 Ck,          // the position, in the layout's coordinates
    t?:                 number,      // the link's length to the parent as tanh(length / 2): the radius of the node seen from its parent
    dir?:               number,      // the direction in which the link leaves the parent, in the parent's own coordinates
    // a layout that places a node in its parent's coordinates (Layout.relative; layouts.ts):
    sre?:               number,      // the node seen from its parent, t·e^(i·dir)
    sim?:               number,
    θre?:               number,      // how the node's own coordinates are turned in the layout's (a unit number)
    θim?:               number,
    up?:                boolean,     // the origin or an ancestor of it: placed from the origin upward (Layout.origin)
    // Bergé: the node's own wedge in its own coordinates (from a0, aw wide) for the zoom its
    // rule ran with, and whether its children's slices are written for it (false: open,
    // written when the first child asks: layouts.ts bergéSlices)
    a0?:                number,
    aw?:                number,
    sliced?:            boolean,
}

export interface NodeTransformation {
    cache?:               C,
    cacheDisk?:           C,         // half-plane view: the disk position (cache holds the view position)
    outOfView?:           boolean,   // half-plane view: far above the view (no labels, emojis, symbols)
    cachep?:              Cp,
    // (until 2026-12-02 also strCache, transformStrCache, transformStrCacheZ and
    // scaleStrText, strings built on every frame; a layer builds its transform from cache)
    distScale?:           number,
    diskDistScale?:       number,    // distScale before the projection (filter/culling.ts): the rim shrink of labels and emojis
    dampedDiskDistScale?: number,    // diskDistScale blended with its average: the rim shrink of labels and emojis

    seen?:                number,    // the filter pass that processed the node last (cache.frameNo)
    pathSeen?:            number,    // the pass that added the node for a selected path (culling.ts addPathToUnculled)
    minWeight?:           number,    // the weight below which the filter hides the node this frame
    isOut99?:             boolean,   // outside the culling radius
    isOutWeight?:         boolean,   // hidden by its weight
    isOut?:               boolean,   // not drawn (culling.ts processNode)
    hasOutChildren?:      boolean,   // some child is not drawn (the lazy dot)
    // on the path from the root to the frame's center node (the node nearest to the middle),
    // the center node itself too: for an application's link width or color along the way
    // to the middle (culling.ts markCenterPath, 2026-12-04)
    onCenterPath?:        boolean,
    // the frame's center node itself (cache.centerNode): the last node of the center path
    // (culling.ts markCenterPath, set again only when the center node changes)
    isCenterNode?:        boolean,
    shownAt?:            number,    // the filter pass (cache.frameNo) that last kept the node: n.shownAt === cache.frameNo is "drawn in this frame" (culling.ts accept; angleKeep asks the pass before)
    iconAt?:             number,    // the filter pass that last drew the node's icon (filter/icons.ts): n.iconAt === n.shownAt is "its icon is drawn in this frame"
    eff?:                 number,    // the culling's weight of the node in this frame: the product of its filters (filter.nodes.filters; culling.ts)
    flags?:               number,    // what the node is, as bits (F_CLICKABLE, F_LABEL, …; nodeFlags below)
    // the angle culling's loss (the smallest gap in degrees, the factor kept) and the label
    // choice's score, each valid while its stamp equals seen (the inputs of scales, SCALE_INPUTS)
    angleGap?:            number,
    angleFactor?:         number,
    angleSeen?:           number,
    labelScore?:          number,
    labelSeen?:           number,
    // (until 2026-12-02 also hasOutPeriChildren and hasOutWeightChildren, read by no one)

    forcepoints?:         { x:number, y:number }                     // labels-force: center of the label
    placedLabel?:         { x:number, y:number, w:number, h:number } // labels-placed: box of the label
}

/**
 * A node's precalc: one object literal with every key the library sets, so all of them
 * share one shape with in-object fields. Created as {} and filled key by key (the label
 * widths by a computed key), every precalc object ended up in V8's dictionary mode, each
 * access a hash lookup (measured 2026-12-05: 12 203 of 12 203 on the Tree of Life). It has
 * to stay a literal returned directly. An application adds its own fields by name in its
 * initBFS, the same ones in the same order for every node.
 */
export function newPrecalc() : NodePrecalulations {
    return <any>{
        layoutWeight: 0, angleWeight: undefined, angleShare: undefined, fanRun: undefined, linkFactor: undefined, linkStretch: 0,
        cullingWeight: 0, importanceMax: undefined, cullBase: 1, labelBase: 1,
        weight: undefined, weightScale: 0,
        label: undefined, labelDetail: undefined, labelDetaillen: undefined, labelOnHover: undefined, labellen: undefined, labelLines: undefined,
        icon: undefined, imageHref: undefined, clickable: false, cell: false,
        labelslen: undefined, emojislen: undefined,
    }
}

/** A node's path state (state/selection.ts): one literal, one shape, as newPrecalc. */
export function newPathes() : NodePath {
    return <any>{ headof: undefined, partof: undefined, finalcolor: undefined, labelcolor: undefined,
                  isPartOfAnyHighlightPath: false, isPartOfAnySelectionPath: false, isPartOfAnyQuery: false }
}

/**
 * Every per-frame field of a node set once, in one order, when the tree is loaded
 * (tree/lifecycle.ts initData): all nodes then share one object shape, and the filter's
 * and the layers' property accesses stay monomorphic. Before (until 2026-12-02) the fields
 * appeared on a node when the filter first touched it, in whatever order its path took,
 * which gave the nodes many shapes and the hot loops polymorphic accesses.
 *
 * The rule: every field the filter, the interaction or a layer writes on a node is created
 * here. A field that first appears while the tree runs brings the shapes back: eff,
 * shownAt and onCenterPath, added on 2026-12-04/05 without a line here, gave the nodes 7
 * shapes in the filter's walk and cost 15 % of a phone's frame (test shapes.spec.mjs).
 */
export function initNodeFields(n:any) {
    n.cache = { re: 0, im: 0 }
    n.cacheDisk = undefined
    n.outOfView = undefined
    n.cachep = { θ: NaN, r: 0 }
    n.distScale = 1
    n.diskDistScale = 1
    n.dampedDiskDistScale = 1
    n.seen = 0
    n.pathSeen = 0
    n.minWeight = 0
    n.isOut99 = false
    n.isOutWeight = false
    n.isOut = false
    n.hasOutChildren = false
    n.relUp = undefined
    n.relDown = undefined
    n.relatedness = undefined
    n.relFrame = 0
    n.highlighted = false
    n.showsDetail = false
    n.selected = false
    n.underMouse = false
    n.forcepoints = undefined
    n.placedLabel = undefined
    n.onCenterPath = false
    n.isCenterNode = false
    n.shownAt = -1
    n.iconAt = -2
    n.eff = 0
    // the marks of the relatedness (culling.ts referenceUps, majorityNode), each valid for its stamp
    n.relPathUp = 0
    n.relPathStamp = 0
    n.majCount = 0
    n.majStamp = 0
    n.flags = 0
    // what the angle culling's loss and the label choice computed for a node, each valid for
    // its stamp (= n.seen: this frame): the inputs of scales (SCALE_INPUTS angleGap, angleFactor, labelScore).
    // The three that hold fractions start as NaN (no value yet; never read: their stamps start
    // at -1, which no n.seen is). Not 0 or 1: a field created with a small integer and given a
    // fraction while the tree runs changes how the engine stores it for every node
    // (2026-12-16: 0.5–2 ms of a phone's frame on a deep tree); not undefined: then every
    // write would allocate.
    n.angleGap = NaN
    n.angleFactor = NaN
    n.angleSeen = -1
    n.labelScore = NaN
    n.labelSeen = -1
}

// What a node is, as bits (n.flags): from its precalc and the tree, set for every node when
// the tree and its labels are initialized (tree/lifecycle.ts updateLang_) and for a node
// whose label the highlight lends (state/highlight.ts). The filter sorts a node it keeps
// into the frame's groups by them (culling.ts accept); until 2026-12-05 every group was a
// filter over all visible nodes per frame, each asking a precalc field.
export const F_CLICKABLE = 1, F_LABEL = 2, F_LABEL_ON_HOVER = 4, F_ICON = 8, F_IMAGE = 16, F_LEAF = 32, F_EXIT = 64
export function nodeFlags(n:N) : number {
    const p = n.precalc, leaf = !n.children || !n.children.length
    return (p.clickable ? F_CLICKABLE : 0) | (p.label ? F_LABEL : 0) | (p.labelOnHover ? F_LABEL_ON_HOVER : 0)
         | (p.icon ? F_ICON : 0) | (p.imageHref ? F_IMAGE : 0) | (leaf ? F_LEAF : 0)
         | (leaf && n.data && n.data.numLeafs ? F_EXIT : 0)
}

export interface NodePath {
    headof:                    Path,
    partof:                    Path[],
    finalcolor:                string,
    labelcolor:                string,

    isPartOfAnySelectionPath?: boolean,
    isPartOfAnyHighlightPath?:     boolean,
    isPartOfAnyQuery?:         boolean,
}

export interface N extends NodeTransformation {    
    mergeId:            number,
    id:                 string,        // mess
    name?:              string,

    data:               any,           // d3
    parent:             N,             
    children:           Array<N>,      
    depth:              number,        
    height:             number,
    value?:             number,        

    ancestors,
    descendants,
    leaves,
    each,
    sum,

    precalc:            NodePrecalulations
    pathes:             NodePath

    // interaction state, set by the interaction (hover strategy, selection strategy);
    // the layers only decide how they show it
    highlighted?:           boolean
    // a pinned label without a label of its own: the node shows its precalc.labelDetail as a
    // highlighted one does (filter/labels.ts chooseLabels, quotas.pinned; label-geometry.ts showsDetail)
    showsDetail?:       boolean
    selected?:          boolean
    // the node under the mouse (also when interaction.highlight.node is not 'mousehover');
    // false while a button is pressed and when the mouse left the tree (interaction-layer.ts)
    underMouse?:        boolean

    minWeight:          number
/*
    unitdisk: 
    {
        layout:         NodeLayout,
        transformation: NodeTransformation
    }
    navigationUnitdisk: 
    {
        layout:         NodeLayout,
        transformation: NodeTransformation
    }    
    */
    layout:             NodeLayout
}


