// What a layer gets to draw itself with the WebGL renderer (ILayer.drawGL), and helpers for
// the geometry the svg layers have as path strings or transform attributes.

import { GLBatch, ClipShape } from './renderer'
import { StyleResolver } from './styles'
import type { GPUTree, GPUProjection } from './gpu-tree'
import type { N } from '../data/n'
import { pathPolylines, arcPoints, translateScale } from './path-points'
import { diskArc } from '../projection/bend'
import { C } from '../geometry/hyperbolic-math'

export { translateScale }

export interface GLContext {
    batch:  GLBatch
    styles: StyleResolver
    svg:    SVGSVGElement
    /** why this frame is drawn ('style': the hover or the selection changed, the colors again) */
    reason: 'data' | 'transform' | 'style'
    /** view.webgl.nodes 'all': the whole tree on the GPU (the links and nodes layers draw it) */
    gpu:    GPUFrame | null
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

/** The samples of a curve this long (view units) on the screen: one every ~6 px, 2 to 20. */
export const samplesFor = (b:GLBatch, length:number) : number => Math.max(2, Math.min(20, Math.round(length / b.unitPerPx / 6)))

/** A path string (a geodesic, the stem) drawn as polylines. */
export function strokePath(b:GLBatch, d:string, width:number, px:boolean, color:any) {
    if (!color || !d) return
    for (const p of pathPolylines(d, 10)) b.polyline(p, width, px, color)
}

/**
 * The points of a disk geodesic from a to b (view positions of the Poincaré disk, maybe
 * turned: a rotation keeps the arcs), as the svg's arc (bend.ts diskArc, arcPath): the
 * minor arc on the side away from its circle's center.
 */
export function diskGeodesic(b:GLBatch, a:C, z:C, curvature:number) : number[] {
    const arc = diskArc(a, z, curvature)
    if (!arc) return [a.re, a.im, z.re, z.im]
    const cross = (z.re - a.re) * (arc.c.im - a.im) - (z.im - a.im) * (arc.c.re - a.re)
    const chord = Math.hypot(z.re - a.re, z.im - a.im)
    return [a.re, a.im, ...arcPoints(a.re, a.im, z.re, z.im, arc.r, false, cross >= 0, samplesFor(b, chord))]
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
