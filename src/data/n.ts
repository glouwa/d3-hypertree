import { C, Cp, Ck }     from '../geometry/hyperbolic-math'
import { HierarchyNode } from 'd3'
import { Path } from '../state/path';

export interface NodePrecalulations {
    layoutWeight:       number
    angleWeight?:       number      // the part of the parent's wedge (layout.multirow (Bergé), fan-weight.ts)
    fanRun?:            number      // leaves per run of the staircase of the leaf children (multirowHighDegreeNodes; 1: one row)
    linkFactor?:        number      // the length of the link to the parent in λ (layout.rootLinkRamp (Bergé))
    cullingWeight:      number
    visWeight:          number
    
    weight:             number
    weightScale:        number    
    label:              string
    labelOnHover?:      boolean     // the label only shows for the highlighted node / its path (highlightLabel, highlightPathLabels)
    labellen:           number
    
    icon:               string  
    imageHref:          string    
    clickable:          boolean
    cell:               boolean
    // an application's own fields (e.g. a link text for a details panel), set in its initBFS
    [own:string]:       any
}

export interface NodeLayout {
    wedge: {
        α:              number,
        Ω:              number,
        L?:             number,
    },
    z?:                 Ck,
    zp?:                Cp,
    dist?:              number,      // the link's hyperbolic length (to the parent; culling.ts layoutNode)
}

export interface NodeTransformation {
    cache?:               C,
    cacheDisk?:           C,         // half-plane view: the disk position (cache holds the view position)
    outOfView?:           boolean,   // half-plane view: far above the view (no labels, emojis, symbols)
    cachep?:              Cp,
    // (until 2026-12-02 also strCache, transformStrCache, transformStrCacheZ and
    // scaleStrText, strings built on every frame; a layer builds its transform from cache)
    distScale?:           number,
    dampedDistScale?:     number,
    diskDistScale?:       number,    // distScale before the projection (filter/culling.ts): the rim shrink of labels and emojis
    dampedDiskDistScale?: number,

    seen?:                number,    // the filter pass that processed the node last (cache.frameNo)
    pathSeen?:            number,    // the pass that added the node for a selected path (culling.ts addPathToUnculled)
    dh?:                  number,    // the hyperbolic distance from the center of the view (2·atanh r; culling.ts)
    minWeight?:           number,    // the weight below which the filter hides the node this frame
    isOutλ?:              boolean,   // outside the focus circle
    isOut99?:             boolean,   // outside the culling radius
    isOutWeight?:         boolean,   // hidden by its weight
    isOut?:               boolean,   // not drawn (culling.ts processNode)
    hasOutChildren?:      boolean,   // some child is not drawn (the lazy dot)
    // on the path from the root to the frame's center node (the node nearest to the middle),
    // the center node itself too: for an application's link width or color along the way
    // to the middle (culling.ts markCenterPath, 2026-12-04)
    onCenterPath?:        boolean,
    shownAt?:             number,    // the frame the angle culling last kept the node (culling.ts cullByAngle, angleKeep)
    // (until 2026-12-02 also hasOutPeriChildren and hasOutWeightChildren, read by no one)

    forcepoints?:         { x:number, y:number }                     // labels-force: center of the label
    placedLabel?:         { x:number, y:number, w:number, h:number } // labels-placed: box of the label
}

/**
 * Every per-frame field of a node set once, in one order, when the tree is loaded
 * (tree/lifecycle.ts initData): all nodes then share one object shape, and the filter's
 * and the layers' property accesses stay monomorphic. Before (until 2026-12-02) the fields
 * appeared on a node when the filter first touched it, in whatever order its path took,
 * which gave the nodes many shapes and the hot loops polymorphic accesses.
 */
export function initNodeFields(n:any) {
    n.cache = { re: 0, im: 0 }
    n.cacheDisk = undefined
    n.outOfView = undefined
    n.cachep = { θ: 0, r: 0 }
    n.distScale = 1
    n.dampedDistScale = 1
    n.diskDistScale = 1
    n.dampedDiskDistScale = 1
    n.seen = 0
    n.pathSeen = 0
    n.dh = undefined
    n.minWeight = 0
    n.isOutλ = false
    n.isOut99 = false
    n.isOutWeight = false
    n.isOut = false
    n.hasOutChildren = false
    n.relUp = undefined
    n.relDown = undefined
    n.relatedness = undefined
    n.relFrame = 0
    n.highlighted = false
    n.selected = false
    n.forcepoints = undefined
    n.placedLabel = undefined
}

export interface NodePath {
    headof:                    Path,
    partof:                    Path[],
    finalcolor:                string,
    labelcolor:                string,

    isPartOfAnySelectionPath?: boolean,
    isPartOfAnyHighlightPath?:     boolean,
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
    selected?:          boolean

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
    layoutReference:    NodeLayout
}


