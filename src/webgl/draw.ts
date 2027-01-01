// What a layer gets to draw itself with the WebGL renderer (ILayer.drawGL), and helpers for
// the geometry the svg layers have as path strings or transform attributes.

import { GLBatch, ClipShape } from './renderer'
import { StyleResolver } from './styles'
import type { GPUTree, GPUProjection } from './gpu-tree'
import type { N } from '../data/n'
import { pathCurves, translateScale, geodesicCurve } from './path-points'
import { C } from '../geometry/hyperbolic-math'

export { translateScale, geodesicCurve }

export interface GLContext {
    batch:  GLBatch
    styles: StyleResolver
    svg:    SVGSVGElement
    /** why this frame is drawn ('style': the hover or the selection changed, the colors again) */
    reason: 'data' | 'transform' | 'style'
    /** view.webgl.nodes 'all': the whole tree on the GPU (the links and nodes layers draw it) */
    gpu:    GPUFrame | null
    /**
     * Draws what draw puts into the batch as one group with the CSS opacity of the svg
     * group g (and its ancestors), as svg composites it: for a part of a layer in another
     * group than the layer's own (the stem's path, #stem-path). The layer stack does this
     * for every layer with its own group.
     */
    group:  (g:Element, draw:()=> void)=> void
    /** Draws what the batch holds now (what a layer puts in later lies above it: its boxed labels over the others). */
    flush:  ()=> void
}

/** The GPU tree's frame (gpu-tree.ts): the tree, the view, the projection's shader form. */
export interface GPUFrame {
    tree:   GPUTree
    root:   N
    P:      C
    θ:      C
    proj:   GPUProjection
    clip:   ClipShape | null
}

/** A stroke's width: the CSS's (or the inline style's) when it sets one, else the element's own. */
export const widthOf = (cssWidth:number | null, own:number) : number => cssWidth !== null ? cssWidth : own

/** A path string (a geodesic of another projection, the stem) drawn as its curves. */
export function strokePath(b:GLBatch, d:string, width:number, px:boolean, color:any) {
    if (!color || !d) return
    for (const c of pathCurves(d)) b.curve(c, width, px, color)
}


/**
 * The attributes a projection's create function sets (projection.background(): a d3
 * selection is expected): recorded on a stand-in.
 */
export function recordAttrs(create:(s:any)=> void) : { [k:string]: string } {
    const rec:{ [k:string]: string } = {}
    const s:any = { attr: (k:string, v:any)=> { rec[k] = String(v); return s }, style: (k:string, v:any)=> { rec[k] = String(v); return s },
                    classed: ()=> s, each: ()=> s, call: (f:any)=> { f(s); return s }, on: ()=> s }
    create(s)
    return rec
}
