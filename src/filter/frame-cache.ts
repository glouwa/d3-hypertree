import { N }                              from '../data/n'
import { VoronoiDiagram, VoronoiPolygon } from './voronoi'
import type { LabelRanking }              from './labels'

// The result of a frame of the filter (filter/culling.ts cacheUpdate): the visible
// nodes, the center node, the groups the layers draw (links, paths, labels, emojis,
// cells) and the weight filter's state between frames. Held by the transformation
// (navigation/transformation.ts) for historical reasons, filled by the filter, read
// by the layers. The name is v1's and part of the public API.
export class TransformationCache
{
    N:              number
    centerNode:     N
    // interaction.matchers: per name the visible node with the smallest cachep.r for which
    // the matcher's predicate was true in this frame, or undefined if none matched (set in
    // culling.ts processNodeTransformation at the same place centerNode is; reset per walk).
    // The lib dispatches onChange only at rest (hypertree.ts update.matchers): oscillations
    // during a drag or glide do not reach the app
    matchers?:      { [name:string]: N | undefined }
    // the path from the root to the center node, marked on its nodes (n.onCenterPath;
    // culling.ts markCenterPath): the nodes, and the center node it was marked for
    centerPath?:    N[]
    centerPathFor?: N
    unculledNodes:  N[]
    // the pass that filled this cache (culling.ts collectNodesByWeight): a node with
    // n.seen === frameNo was processed in it; the start node of its walk
    frameNo?:       number
    startNode?:     N
    // the walk's counts (the perf suites): nodes the walk looked at, and of those the
    // ones its pre-test dropped without transforming them (culling.ts abortfilter)
    visited?:       number
    skipped?:       number
    // the siblings filter.nodes.filters.angle hid in this frame (their subtrees are not walked; 0 or unset: none)
    angleCulled?:   number
    // the culling's weight of a node in this frame: the product of filter.nodes.filters
    // (precalc.cullBase times the relatedness term), built per pass (collectNodesByWeight); n.eff holds its value
    eff?:           (n:N, r:number)=> number
    // the weight filter's last selection (magic-filter.ts adjustMagic): the magic at
    // which the next visible node is hidden, the next hidden one shows (null: none)
    nextHideAt?:    number | null
    nextShowAt?:    number | null
    hideAts?:       number[]                 // the thresholds 1 / w of the visible nodes magic can hide (culling.ts jumpDown)
    // filter.relatedness: the node the relation is measured from in this frame (culling.ts
    // referenceNode; undefined without relatedness); the label score gets it
    relReference?:  N
    // the reference's ancestors as marked on the nodes (culling.ts referenceUps): for which
    // reference, with rel.named or not, and the stamp of the marks
    relPathRef?:    N
    relPathNamed?:  boolean
    relPathStamp?:  number
    links:          N[]
    spezialNodes:   N[]
    paths:          N[]
    weights:        N[]
    // the labels (labels.ts): computed when a label layer asks
    labelRanking?:  LabelRanking             // the frame's candidates, ranked once when the choice needs the order
    labels?:        N[]                      // the labels of the last choice (chooseLabels; undefined: none asked in this frame)
    labelsInView?:  Set<N>                   // of those the ones the label layer keeps inside the view (a quota's show 'evenIfNotVisible'; undefined: none)
    labelsOverIcons?: Set<N>                 // of those the pinned ones that may lie over icons (quotas.pinned.avoidIcons false)
    emojis:         N[]
    iconsAt?:       number                   // the pass (frameNo) that last chose the icons (icons.ts)
    images:         N[]
    // the kept nodes by what they are (n.flags), filled as the filter accepts them (culling.ts
    // acceptInto): the clickable ones (the voronoi diagram) and the candidates for a
    // permanent label (with a label, not labelOnHover; labels.ts labelRanking)
    clickable?:     N[]
    labelCandidates?: N[]

    voronoiDiagram: VoronoiDiagram<N>
    // the diagram of this frame's pass when it computed one (labels.ts doVoronoiStuff;
    // undefined: none in this frame, e.g. a cells layer with hideOnDrag while dragging).
    // voronoiDiagram stays the last one computed: the pointer asks it between frames
    cellsOf?:       VoronoiDiagram<N>
    /** The frame's voronoi cells: built when asked (the diagram keeps them). */
    get cells() : VoronoiPolygon<N>[] { return this.cellsOf ? this.cellsOf.polygons() : NO_CELLS }
}
const NO_CELLS:VoronoiPolygon<N>[] = []
