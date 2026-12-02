import { N }                              from '../data/n'
import { VoronoiDiagram, VoronoiPolygon } from './voronoi'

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
    unculledNodes:  N[]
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
    labels:         N[]
    labelsByMax?:   { [max:number]: N[] }   // labels of layers with their own maxLabels
    emojis:         N[]
    images:         N[]

    voronoiDiagram: VoronoiDiagram<N>
    cells:          VoronoiPolygon<N>[] = []
}
