// draw.label.fontSize: the labels' font size as a CSS size ('13px', '0.9rem', '1.2em'), or
// a function giving one per node. In the units of the disk a label would be as large as
// the disk (4 px on a phone, much larger on a big screen); here the font of the labels
// (CSS, in em: the font size of the svg scales them) is set so a caption has the size on
// the screen, and ht.state.labelHeight (the label boxes, the placement) caption.ratio
// times that font (until 2026-11-29 the option draw.label.height). The projection does not change the size (the rim shrink does,
// draw.label.shrinkAtRim: label-geometry.ts rimScale). With a function, the font is
// the root's size and every other label a factor of it (captionFactor: in its
// transform and its box alike). Kept when the tree's element changes its size
// (ResizeObserver), its lang, class or style (a language with another script), and
// when caption.size changes (configure). Until 2026-11-29 draw.label.px, a number.

import { N } from '../data/n'
import type { ViewInset } from '../config/schema'

/**
 * The second argument of draw.label.fontSize as a function: var(name, fallback) is a CSS
 * custom property of the tree's element as a number (e.g. a factor per script set by
 * :lang rules: '--label-script'), the fallback when it is not set.
 */
export interface CaptionCss {
    var: (name:string, fallback?:number)=> number
}
export type LabelFontSize = string | ((n:N, css:CaptionCss)=> string)
/** An emoji layer's option size: the icons' size as a CSS size, or a function giving one per node (as LabelFontSize). */
export type IconSize = string | ((n:N, css:CaptionCss)=> string)

/** What the sizing needs of the hypertree. */
export interface CaptionHost {
    data?:     N
    view_:     { parent:HTMLElement, html?:HTMLElement }
    args:      { draw: { label: { fontSize: LabelFontSize, lineHeight: number } }, view: { inset: ViewInset } }
    state:     { labelHeight:number, pxPerUnit:number, visibleBox:{ x0:number, y0:number, x1:number, y1:number } | null }
    remeasureLabels: (later?:boolean, sizeOnly?:boolean)=> void   // the labels' widths at the new size and a frame (later: asked of the scheduler)
    frames:    { beforeFrame(task:()=> void): void }
    resizeHeld?:     ()=> boolean              // api.suspendResize: true while held (noted)
    captionResized?: (()=> void) | null        // watchCaptionSize's report, for api.resumeResize
}

// per tree: the screen pixels of each CSS size met (resolved in the tree's element), the
// CSS custom properties read (CaptionCss.var), and the base font's pixels (the size of a
// string, or a function's size for the root); the first two are read again on every
// sizing (a resize, a language, a class)
const resolved = new WeakMap<object, Map<string, number>>()
const vars = new WeakMap<object, Map<string, number>>()
const bases = new WeakMap<object, number>()
const cssOf = new WeakMap<object, CaptionCss>()

/** The CSS helper a size function gets for this tree. */
function captionCss(ht:CaptionHost) : CaptionCss {
    let c = cssOf.get(ht)
    if (!c) cssOf.set(ht, c = { var: (name, fallback = 1)=> {
        let cache = vars.get(ht)
        if (!cache) vars.set(ht, cache = new Map())
        let v = cache.get(name)
        if (v === undefined) {
            const parent = ht.view_ && ht.view_.parent
            const text = parent ? getComputedStyle(parent).getPropertyValue(name).trim() : ''
            const x = parseFloat(text)
            v = isFinite(x) ? x : NaN
            cache.set(name, v)
        }
        return isNaN(v) ? fallback : v
    } })
    return c
}

const PX = /^\s*(-?[\d.]+)\s*px\s*$/

/** The screen pixels of a CSS size in the tree's element ('13px' directly; rem, em, pt, ... measured once). */
export function cssPx(ht:CaptionHost, size:string) : number {
    let cache = resolved.get(ht)
    if (!cache) resolved.set(ht, cache = new Map())
    let px = cache.get(size)
    if (px !== undefined) return px
    const m = PX.exec(size)
    if (m) px = parseFloat(m[1])
    else {
        const parent = ht.view_ && ht.view_.parent
        if (!parent) return 0
        const probe = document.createElement('span')
        probe.style.cssText = 'position:absolute;visibility:hidden;line-height:1;padding:0;border:0'
        probe.style.fontSize = size
        parent.appendChild(probe)
        px = parseFloat(getComputedStyle(probe).fontSize) || 0
        parent.removeChild(probe)
    }
    cache.set(size, px)
    return px
}

/** The base font's screen pixels: the size, or a function's size for the root. */
function basePx(ht:CaptionHost) : number {
    const size = ht.args.draw.label.fontSize
    const s = typeof size === 'function' ? (ht.data ? size(ht.data, captionCss(ht)) : undefined) : size
    return s ? cssPx(ht, s) : 0
}

/**
 * A label's size relative to the base font (1 for a size that is a string): the factor a
 * function gives a node's label, in its transform and its box.
 */
export function captionFactor(ht:CaptionHost | undefined, n:N) : number {
    const size = ht && ht.args.draw.label.fontSize
    if (typeof size !== 'function') return 1
    const base = bases.get(ht)
    const s = size(n, captionCss(ht))
    if (!base || !s) return 1
    return cssPx(ht, s) / base
}

/**
 * A node's icon size in screen pixels: its emoji layer's option size, the font size its emoji
 * is drawn with (0: no size). A CSS size is resolved once per sizing (cssPx), so a function
 * that returns one of a few strings costs a lookup per node.
 */
export function iconPx(ht:CaptionHost, n:N, size:IconSize) : number {
    const s = typeof size === 'function' ? size(n, captionCss(ht)) : size
    return s ? cssPx(ht, s) : 0
}

// an icon's size in the units of the disk while the view is not sized yet (the emoji layer's
// default size in a view of 400 pixels per unit)
const ICON_UNSIZED = .06

/**
 * An icon's size in the units of the disk, in its middle: its emoji layer's option size by the
 * screen pixels of a unit. The factor its bitmap is drawn with: an icon's bitmap is measured
 * in em of its own font (text-image.ts, centered), so the icon has its size on the screen
 * whatever the labels' font is.
 */
export function iconFactor(ht:CaptionHost | undefined, n:N, size:IconSize) : number {
    const scale = ht ? ht.state.pxPerUnit : 0
    return scale > 0 ? iconPx(ht, n, size) / scale : ICON_UNSIZED
}

/**
 * Sizes the labels to draw.label.fontSize (nothing without an SVG yet). changed: the size
 * option itself changed (configure, reconfigure): the labels measured and drawn again even
 * when the base font stayed (a function with the same root size gives the other labels
 * new factors; until 2026-11-29 nothing was drawn then). later: the frame through the frame
 * scheduler (watchCaptionSize, in an animation frame's task).
 */
export function sizeCaptions(ht:CaptionHost, changed = false, later = false) : void {
    const html = ht.view_ && ht.view_.html
    const ud = html && <SVGGElement>html.querySelector('.unitDisc')
    const svg = ud && ud.ownerSVGElement
    if (!ud || !svg) return
    resolved.delete(ht); vars.delete(ht)                      // rem, em, a language: read again
    const want = basePx(ht)
    if (!(want > 0)) return
    bases.set(ht, want)
    // the caption's font relative to the svg's (the CSS: e.g. .002em), measured with a
    // large svg font: a browser may clamp tiny computed sizes (Chromium's minimum
    // logical font size, 6 px), which made the measured size of .002em × 16 px wrong
    const before = svg.style.fontSize
    const BIG = 10000
    svg.style.fontSize = `${BIG}px`
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    probe.setAttribute('class', 'caption')
    probe.textContent = 'M'
    ud.appendChild(probe)
    const m = probe.getScreenCTM()
    const em = parseFloat(getComputedStyle(probe).fontSize) / BIG
    const scale = m ? Math.hypot(m.a, m.b) : 0                // screen pixels per unit of the disk
    ud.removeChild(probe)
    const box = m ? visibleBox(svg, m, ht.args.view.inset) : null
    const boxChanged = JSON.stringify(box) !== JSON.stringify(ht.state.visibleBox)
    ht.state.visibleBox = box
    if (!(em > 0) || !(scale > 0)) { svg.style.fontSize = before; return }
    ht.state.pxPerUnit = scale
    const font = want / scale                                 // the caption's font in the units of the disk
    svg.style.fontSize = `${font / em}px`
    const labelHeight = font * ht.args.draw.label.lineHeight
    // unchanged (a resize that kept the scale): no measuring, no frame
    if (!changed && !boxChanged && svg.style.fontSize === before && Math.abs(labelHeight - ht.state.labelHeight) < 1e-9) return
    // the label boxes follow (the labels' widths scaled to the new size, a frame)
    ht.state.labelHeight = labelHeight
    ht.remeasureLabels(later, true)
}

/**
 * The part of the view inside the browser window (ht.state.visibleBox): the svg's box cut by
 * the window, its corners in the units of the disk (m: the disk group's screen matrix), as a
 * box; null when nothing of it is in the window. Without what the page covers (view.inset, px).
 */
function visibleBox(svg:SVGSVGElement, m:DOMMatrix | SVGMatrix, inset:ViewInset) : { x0:number, y0:number, x1:number, y1:number } | null {
    const s = svg.getBoundingClientRect()
    const x0 = Math.max(s.left + inset.left, 0), y0 = Math.max(s.top + inset.top, 0)
    const x1 = Math.min(s.right - inset.right, window.innerWidth), y1 = Math.min(s.bottom - inset.bottom, window.innerHeight)
    if (!(x1 > x0 && y1 > y0)) return null
    const i = m.inverse()
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y])=> [i.a * x + i.c * y + i.e, i.b * x + i.d * y + i.f])
    const r = (v:number)=> Math.round(v * 1e6) / 1e6
    return { x0: r(Math.min(...pts.map(p=> p[0]))), y0: r(Math.min(...pts.map(p=> p[1]))),
             x1: r(Math.max(...pts.map(p=> p[0]))), y1: r(Math.max(...pts.map(p=> p[1]))) }
}

/**
 * Sizes the labels again whenever the tree's element changes its size, or its lang,
 * class or style (a size in em, or a language whose labels the application sizes
 * otherwise); at most once per animation frame, through the frame scheduler: a frame the
 * measuring draws covers the one a resize asked for. Held while api.suspendResize holds.
 */
export function watchCaptionSize(ht:CaptionHost) : void {
    if (!ht.view_ || !ht.view_.parent) return
    const size = ()=> sizeCaptions(ht, false, true)
    const report = ()=> ht.frames.beforeFrame(size)
    const again = ()=> { if (!(ht.resizeHeld && ht.resizeHeld())) report() }
    ht.captionResized = report
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(again).observe(ht.view_.parent)
    if (typeof MutationObserver !== 'undefined') new MutationObserver(again).observe(ht.view_.parent, { attributes: true, attributeFilter: ['lang', 'class', 'style'] })
}
