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
    focusR:         number
    centerNode:     N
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
    // the nodes filter.culling.minAngle hid in this frame (with their subtrees; 0 or unset: none)
    angleCulled?:   number
    // the weight filter's last selection (magic-filter.ts adjustMagic): the magic at
    // which the next visible node is hidden, the next hidden one shows (null: none)
    nextHideAt?:    number | null
    nextShowAt?:    number | null
    hideAts?:       number[]                 // the thresholds W / w of the visible nodes magic can hide (culling.ts jumpDown)
    // of the visible nodes those drawn whatever their weight (in the focus circle or a
    // child of a node in it); adjustMagic counts only the others against visibleNodes
    focusCount?:    number
    // filter.relatedness: the node the relation is measured from in this frame (culling.ts
    // referenceNode; undefined without relatedness); the label score gets it
    relReference?:  N
    links:          N[]
    spezialNodes:   N[]
    paths:          N[]
    weights:        N[]
    // the labels (labels.ts): computed when a label layer asks, once per frame and limit
    // (since 2026-12-02; before, `labels` was sorted on every frame)
    labelRanking?:  LabelRanking             // the frame's candidates, the root apart, the others ranked once
    labels?:        N[]                      // the labels of the default limit (DEFAULT_MAX_LABELS)
    labelsByMax?:   { [max:number]: N[] }   // labels of layers with their own maxLabels
    emojis:         N[]
    images:         N[]

    voronoiDiagram: VoronoiDiagram<N>
    cells:          VoronoiPolygon<N>[] = []
}
