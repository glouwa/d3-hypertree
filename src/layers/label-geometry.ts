import { N }               from '../data/n'
import { C, CaddC, CptoCk } from '../geometry/hyperbolic-math'
import { Projection }      from '../projection/projection'
import { LayerContext }    from '../view/layer'
import { captionFactor }   from './caption-px'
import { captionBox }      from './label-measure'
import { stemEnd }         from './stem-path'

// Geometry shared by the label layers (labels, emojis, labels-force, labels-placed):
// sizes toward the rim, offsets from the node, and the rest position of labels placed
// away from their node.
//
// The rest position of a label goes smoothly from "directly above its node" in the
// center to "outward, beyond its node" toward the rim; a label only leaves it when it
// would overlap another one. Outward is what the projection says (radial in the disk,
// up toward the border in the half-plane view).

export interface Box { x:number, y:number, w:number, h:number }   // center, size

/**
 * The height of a label line in disk units (ht.state.labelHeight: draw.label.fontSize
 * times draw.label.lineHeight, measured; layers/caption-px.ts).
 */
export const labelHeight = (ctx:LayerContext) : number => ctx.hypertree.state.labelHeight

// the room around a label's text in its background box, at a caption height of
// .05; paddingsFor: for any caption height (the box keeps its shape when an application
// sizes its labels, e.g. in screen pixels: until v2 the paddings stayed .08 / .02, so
// larger labels got relatively thin boxes, smaller ones thick ones)
export const paddingLeftRight = .08
export const paddingTopBottom = .02
export function paddingsFor(labelHeight:number) : { lr:number, tb:number } {
    return { lr: labelHeight * paddingLeftRight / .05, tb: labelHeight * paddingTopBottom / .05 }
}

// Size of labels and emojis: a size bound to the data (a text label: draw.label.fontSize,
// labelSizeAt; an emoji: its layer's option scale, a number or a function of the node,
// default 1, sizeAt) times the rim factor of draw.label.shrinkAtRim:
// 'none' constant, 'damped' (default) from 1 in the center to 0.5 at the rim,
// 'full' like the links (to 0 at the rim). Times the growth of the tree while it zooms
// up from a point (Hypertree.animateUp: from 0 to 1; else 1). The rim factor is the
// distance in the disk alone, before the projection (diskDistScale): a label has the
// same size in every projection (until 2026-11-29 the rectangle's map scale at the
// center was in it).
const diskScale = (d:N)=> d.diskDistScale !== undefined ? d.diskDistScale : d.distScale
const dampedDiskScale = (d:N)=> d.dampedDiskDistScale !== undefined ? d.dampedDiskDistScale : d.dampedDistScale
export function rimScale(ctx:LayerContext, d:N) : number {
    const mode = ctx.model.draw.label.shrinkAtRim
    const growth = ctx.hypertree ? ctx.hypertree.growth : 1
    return (mode === 'none' ? 1 : mode === 'full' ? diskScale(d) : dampedDiskScale(d)) * growth
}
export function sizeAt(ctx:LayerContext, scale:number | ((n:N)=> number) | undefined, d:N) : number {
    const s = scale === undefined || scale === null ? 1 : typeof scale === 'function' ? scale(d) : scale
    return rimScale(ctx, d) * s
}
/**
 * A text label's size: the rim factor times its size relative to the base font
 * (draw.label.fontSize as a function of the node: some labels larger; caption-px.ts
 * captionFactor). The label layers use it for the text and its box alike. (Until
 * 2026-11-29 also times the layer option scale.)
 */
export function labelSizeAt(ctx:LayerContext, d:N) : number {
    return rimScale(ctx, d) * captionFactor(<any>ctx.hypertree, d)
}
/**
 * A text's scale as drawn, in steps of 1/64 (under 2 % of the size, a fraction of a pixel of
 * the glyphs): each new scale is a new font size for the browser, which lays the text out
 * again; with steps a moving label keeps its scale over many frames.
 */
export function textScale(k:number) : number {
    return Math.round(k * 64) / 64
}
/** A text label's size at full size (the label style's fullSize): without the rim factor, only the tree's growth. */
export function labelFullSize(ctx:LayerContext, d:N) : number {
    return captionFactor(<any>ctx.hypertree, d) * (ctx.hypertree ? ctx.hypertree.growth : 1)
}
/**
 * The root's label while the filter left the root out of the frame (the label choice gives
 * it with the root quota's show 'evenIfNotVisible'): the root's position in this frame. The
 * root is laid out in every frame, so it is one transformation of one node; no other node
 * that is not drawn gets a position.
 */
export function placeRootLabel(ctx:LayerContext, labels:N[]) : void {
    const frameNo = ctx.cache.frameNo
    for (const n of labels) if (!n.parent && n.shownAt !== frameNo) {
        n.cache = ctx.projection.toView(ctx.unitdisk.args.transformation.transformPoint(n.layout.z)) as any
        return
    }
}
// offsets (delta) are measured at the damped scale: factor for the actual rim scale
export const offsetFactor = (ctx:LayerContext, d:N)=> rimScale(ctx, d) / dampedDiskScale(d)

// the box of bboxCenter / bboxOval in em of the label's font: its height and the room left and
// right / above and below (relative to the font, so a label keeps its offset on every disk size)
const BOX_H = 1.12, BOX_PAD_LR = 2, BOX_PAD_TB = .5
// without a font given: the box in disk units (BOX_* at a font of .04 disk units)
const NO_FONT = .04

/** The font of the labels in disk units (the label height over draw.label.lineHeight). */
export const labelFont = (ctx:LayerContext) : number => labelHeight(ctx) / ctx.model.draw.label.lineHeight

/**
 * The offset that centers a label (its measured width precalc[cacheId]) on its node. font: the
 * labels' font in disk units (labelFont); without it a fixed one (.04).
 */
export var bboxCenter = (d:N, cacheId = 'labelslen', font?:number)=> {
    var w = shownLabelLen(d, cacheId)
    var h = BOX_H * (font || NO_FONT)
    console.assert(!!w)
    return { re:-w/2, im:h/3 }
}

/**
 * The offset that puts a label's box beside its node, on the side away from the center.
 * font: the labels' font in disk units (labelFont); without it a fixed one (.04).
 */
export var bboxOval = (d:N, cacheId = 'labelslen', θn = undefined, font?:number)=> {
    var w = shownLabelLen(d, cacheId)
    const em = font || NO_FONT
    var h = BOX_H * em
    console.assert(!!w)
    // (the angle of the node in the view from its position: n.cachep has no θ in the disk since 2026-12-05)
    const θ = θn ? θn.θ : Math.atan2(d.cache.im, d.cache.re)
    const result = {
        re:(BOX_PAD_LR * em/2 + w/2) * Math.cos(θ) - w/2,
        im:(BOX_PAD_TB * em/2 + h/2) * Math.sin(θ) + h/3
    }
    console.assert(!!result.re)
    return result
}

/** The offset of a label from its node: outward by the node radius, then its box beside the node. */
export function labelOffset(ctx:LayerContext, d:N, cacheId = 'labelslen') : C {
    const r = ctx.model.draw.node.r(ctx.unitdisk, d) * d.distScale * 1.5
    return CaddC(CptoCk({ θ: Math.atan2(d.cache.im, d.cache.re), r }), bboxOval(d, cacheId, undefined, labelFont(ctx)))
}

/** The direction away from the center (unit vector, view coordinates). */
export function outward(n:N, projection:Projection) : C {
    return projection.outward(n.cache)
}

const smoothstep = (a:number, b:number, x:number)=> {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
}

/** 0 in the center (label above its node) .. 1 near the rim (label outward). */
export function rimness(n:N, projection:Projection) : number {
    return smoothstep(.3, .85, projection.rim(n.cache))
}

/**
 * The text a label layer draws for n: precalc.labelDetail while n is highlighted (if set),
 * else precalc.label. Both are set on the node; the layers only read them.
 */
export function shownLabel(n:N) : string {
    const p = n.precalc
    return n.highlighted && p.labelDetail ? p.labelDetail : p.label
}
/**
 * The width of the text shownLabel gives: labelDetaillen for the detail, else the layer's
 * measured width of precalc.label (lenKey: the layer's name + 'len').
 */
export function shownLabelLen(n:N, lenKey:string) : number {
    const p = n.precalc
    return n.highlighted && p.labelDetail ? p.labelDetaillen : p[lenKey]
}

/**
 * The box of a label: width from the measured text, height from the caption height and its
 * lines (precalc.labelLines, counted when the labels are measured; a detail's here: it shows
 * for the highlighted node only).
 */
export function labelSize(n:N, lenprop:string, labelHeight:number, k:number) : { w:number, h:number } {
    const p = n.precalc
    const lines = n.highlighted && p.labelDetail ? String(p.labelDetail).split('\n').length : p.labelLines || 1
    return { w: (shownLabelLen(n, lenprop) || 0) * k, h: labelHeight * lines * k }
}

/** The center of a box at distance `gap` from the node in direction u (box edge to node). */
export function besideNode(n:N, u:C, w:number, h:number, gap:number) : C {
    const d = Math.abs(u.re) * w / 2 + Math.abs(u.im) * h / 2 + gap
    return { re: n.cache.re + u.re * d, im: n.cache.im + u.im * d }
}

/**
 * The gap from a node to its label's box in the labels-force layer: LABEL_GAP em of the
 * labels' font at the label's size k; with the node's own icon (filter.labels.avoidIcons)
 * at least above it and margin (toward the rim the relaxation pushes the label off it).
 * textMiddle: where the drawn text's middle lies below the box's center (textMiddle).
 */
export const LABEL_GAP = .52
export function labelGap(ctx:LayerContext, k:number, icon?:Box, margin = 0, textMiddle = 0) : number {
    const g = LABEL_GAP * labelFont(ctx) * k
    return icon ? Math.max(g, icon.h / 2 + margin + textMiddle) : g
}
/**
 * How far below a label's box center its drawn text's middle lies (negative: above) at its
 * size k: the labels-force layer centers the box on the text's baseline, the glyphs stand
 * above it (captionBox: measured; 0 before the measuring).
 */
export function textMiddle(ctx:LayerContext, k:number) : number {
    const b = captionBox(ctx.hypertree)
    return b ? b.center * k : 0
}

/** The rest position (box center): above the node in the center, outward toward the rim. */
export function restCenter(n:N, w:number, h:number, gap:number, projection:Projection) : C {
    const t = rimness(n, projection)
    const above = besideNode(n, { re: 0, im: -1 }, w, h, gap)
    const out = besideNode(n, outward(n, projection), w, h, gap)
    return { re: above.re + (out.re - above.re) * t, im: above.im + (out.im - above.im) * t }
}

/**
 * The rest position of the root's label at the end of its stem (labels-force rootAt
 * 'stemEnd'): its box inside the rim, beside the stem's end toward the middle of the view.
 */
export function stemEndCenter(ctx:LayerContext, root:N, w:number, h:number, gap:number) : C {
    const e = stemEnd(ctx, root), u = ctx.projection.outward(e)
    const d = Math.abs(u.re) * w / 2 + Math.abs(u.im) * h / 2 + gap
    return { re: e.re - u.re * d, im: e.im - u.im * d }
}

/**
 * The place of the root's label at the rim (labels-force rootAt 'rim'): its middle where the
 * ray from the view's middle through the end of the root's stem (the other end of the root's
 * link, stemEnd; it stays near the stem's direction wherever the root is) meets the rim
 * (projection rim 1). null: the ray does not reach the rim.
 */
export function rimCenter(ctx:LayerContext, root:N) : C | null {
    const p = ctx.projection, d = stemEnd(ctx, root)
    if (!(Math.hypot(d.re, d.im) > 1e-9)) return null
    const at = (t:number)=> ({ re: d.re * t, im: d.im * t })
    let lo = 0, hi = 1
    while (p.rim(at(hi)) < 1) { lo = hi; hi *= 2; if (hi > 1e6) return null }
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (p.rim(at(m)) < 1) lo = m; else hi = m }
    return at(hi)
}

/** Overlap of two boxes along x and y (both > 0: they overlap), with a margin. */
export function overlap(a:Box, b:Box, margin = 0) : { x:number, y:number } {
    return {
        x: (a.w + b.w) / 2 + margin - Math.abs(a.x - b.x),
        y: (a.h + b.h) / 2 + margin - Math.abs(a.y - b.y),
    }
}
export const overlapping = (a:Box, b:Box, margin = 0)=>
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 + margin && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + margin

/** Distance from a point to a box (0 inside). */
export function distanceToBox(p:C, b:Box) : number {
    const dx = Math.max(0, Math.abs(p.re - b.x) - b.w / 2)
    const dy = Math.max(0, Math.abs(p.im - b.y) - b.h / 2)
    return Math.hypot(dx, dy)
}
