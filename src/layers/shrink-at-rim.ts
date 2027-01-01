import { N }                          from '../data/n'
import { HypertreeArgs, ShrinkAtRim } from '../config/schema'
import type { LayerContext }          from '../view/layer'

// Shrinking toward the rim: one setting, shrinkAtRim, for everything the layers draw. It says how
// much smaller a thing is at the rim than in the middle of the disk: 0 not at all, .5 half its
// size, 1 down to nothing. In between by the distance from the middle: x = √(1 − r²) is 1 in the
// middle and 0 at the rim (n.diskDistScale), and a thing at the radius r has
//
//     1 − shrinkAtRim · (1 − x)
//
// of its size in the middle. A function of the node gives the number per node (some nodes shrink
// less); a scale description becomes such a function (config/scale.ts).
//
// The setting stands at three places, the more specific one counts:
//
//     draw.shrinkAtRim                                   everything
//     draw.node / draw.link / draw.label .shrinkAtRim    the layers of a kind
//     a layer's option shrinkAtRim                       one layer
//
// null at a place: nothing own there. A function may say null for a node: nothing own for this
// node, the next place counts for it (a layer's function names only its exceptions). The kinds:
// the node disks and the images (node); the links, the paths over them and the stem (link); the
// labels, the highlight marker and the emojis with the disks under them (label).
//
// What is measured in disk units (nodes, links) also follows the projection's own scale at its
// place (sizeFactor); what is measured in screen pixels (labels, emojis) does not (rimFactor): a
// label has the same size in every projection.

/** The kinds of things the layers draw (draw.node, draw.link, draw.label). */
export type DrawKind = 'node' | 'link' | 'label'

// what a place says for a node: its number, or null (nothing own: the place is null, or its
// function says no number for this node)
function said(s:ShrinkAtRim | null | undefined, n:N) : number | null {
    const v = typeof s === 'function' ? s(n) : s
    return typeof v === 'number' && v === v ? v : null
}

/**
 * The shrinkAtRim that counts for a node in a layer of a kind: the first of the layer's own
 * option, the kind's and draw.shrinkAtRim that says a number for it (none: 0, no shrinking).
 * Read when used: draw changes with a frame, the layers stay.
 */
export function shrinkAtRimOf(model:HypertreeArgs, kind:DrawKind, n:N, own?:ShrinkAtRim | null) : number {
    let v = said(own, n)
    if (v === null) v = said(model.draw[kind].shrinkAtRim, n)
    if (v === null) v = said(model.draw.shrinkAtRim, n)
    return v === null ? 0 : v
}

/**
 * shrinkAtRimOf for all the nodes a layer draws in one frame, as a function of the node: the
 * three places are read once. A place that is a number ends the search, so per node only the
 * functions before it are asked (none: that number for every node).
 */
export function shrinkAtRimIn(model:HypertreeArgs, kind:DrawKind, own?:ShrinkAtRim | null) : (n:N)=> number {
    const asked:ShrinkAtRim[] = []
    let rest = 0
    for (const s of [own, model.draw[kind].shrinkAtRim, model.draw.shrinkAtRim]) {
        if (typeof s === 'function') asked.push(s)
        else if (typeof s === 'number' && s === s) { rest = s; break }
    }
    return n=> {
        for (let i = 0; i < asked.length; i++) { const v = said(asked[i], n); if (v !== null) return v }
        return rest
    }
}

/** What is left of a size at the rim value x (1 in the middle of the disk, 0 at the rim) with the amount s. */
export const rimFactorAt = (s:number, x:number) : number => s === 1 ? x : s ? 1 - s * (1 - x) : 1

/**
 * What is left of a size measured in screen pixels (the kind label: labels, the highlight
 * marker, emojis and their disks) at the node's place: by its distance from the middle of the
 * disk alone, with the shrinkAtRim that counts for the node (own: the layer's option). x: the
 * rim value of another place than the node's (the marker between two nodes).
 */
export function rimFactorOf(ctx:LayerContext, n:N, own?:ShrinkAtRim | null, x:number = n.diskDistScale) : number {
    return rimFactorAt(shrinkAtRimOf(ctx.model, 'label', n, own), x)
}

/**
 * What is left of a size measured in disk units (a node's radius, a link's width) at the node's
 * place with the amount s: the same, times the projection's own scale there. n.distScale holds
 * both (the amount 1: n.distScale itself), n.diskDistScale the disk's part, so their ratio is
 * the projection's. max: the projection's largest n.distScale (Projection.maxDistScale, default
 * 1): where a thing shrinks less it still is never larger than the projection draws it in the
 * middle.
 */
export function sizeFactor(s:number, n:N, max = 1) : number {
    if (s === 1) return n.distScale
    const x = n.diskDistScale, f = rimFactorAt(s, x) * (x > 0 ? n.distScale / x : 1)
    return f < max ? f : max
}

/** sizeFactor for a layer of a kind: with the shrinkAtRim that counts for the node (own: the layer's option). */
export function sizeFactorOf(ctx:LayerContext, kind:DrawKind, n:N, own?:ShrinkAtRim | null) : number {
    return sizeFactor(shrinkAtRimOf(ctx.model, kind, n, own), n, ctx.projection.maxDistScale)
}

/** sizeFactorOf for all the nodes a layer draws in one frame (shrinkAtRimIn; the projection's largest scale read once). */
export function sizeFactorsIn(ctx:LayerContext, kind:DrawKind, own?:ShrinkAtRim | null) : (n:N)=> number {
    const shrink = shrinkAtRimIn(ctx.model, kind, own), max = ctx.projection.maxDistScale
    return n=> sizeFactor(shrink(n), n, max)
}

/** draw.link.minStrokeWidth for a node's link (a number or a function of the node; 0: none). */
export function minLinkWidth(model:HypertreeArgs, n:N) : number {
    const min = model.draw.link.minStrokeWidth
    return typeof min === 'function' ? +min(n) || 0 : min || 0
}

/**
 * The widths of the links a layer draws in one frame (the arc layers, the stem), as a function
 * of the node: strokeWidth, the layer's width in the middle of the disk, what shrinkAtRim
 * leaves of it at the node's place (the layer's own, else draw.link's, else draw's), at least
 * draw.link.minStrokeWidth. The settings are read once, their functions asked per node.
 */
export function linkWidthsIn(ctx:LayerContext, strokeWidth:(n:N)=> number, own?:ShrinkAtRim | null) : (n:N)=> number {
    const factor = sizeFactorsIn(ctx, 'link', own), model = ctx.model
    const least = typeof model.draw.link.minStrokeWidth === 'function' ? null : model.draw.link.minStrokeWidth || 0
    return n=> {
        const w = strokeWidth(n) * factor(n), min = least === null ? minLinkWidth(model, n) : least
        return w < min ? min : w
    }
}
