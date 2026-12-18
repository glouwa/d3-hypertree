import { N }               from '../data/n'
import { LayerContext }    from '../view/layer'
import { setClass, setStyle, setAttr } from '../view/dom-write'
import { captionBox, labelWidth } from './label-measure'
import { shownLabel, shownLabelLen } from './label-geometry'

// How labels look (the label layers' option style): every member a constant or a function
// of the node. The node says what it is (n.highlighted, n.selected, !n.parent for the
// root, n.isCenterNode, n.onCenterPath, n.pathes.isPartOfAnyHighlightPath, the color of
// its selection n.pathes.labelcolor, its data), so a function decides per label; grouping
// labels into kinds is the application's own matter.

/**
 * The style of the labels: every member a constant or a function of the node; undefined
 * (also as a function's result): the theme's CSS decides.
 */
export interface LabelStyle {
    fill?:       string | ((n:N)=> string | undefined)                       // the text's color
    box?:        boolean | string | ((n:N)=> boolean | string | undefined)    // an opaque box with a border behind the label: true the theme's (rect.caption-hover), or its fill color
    boxStroke?:  string | ((n:N)=> string | undefined)                       // the color of the box's border
    fullSize?:   boolean | ((n:N)=> boolean | undefined)                     // true: the label does not shrink toward the rim (draw.label.shrinkAtRim)
    className?:  string | ((n:N)=> string | undefined)                       // one more CSS class on the label's text
}

/** The style of one label: every member a value. */
export interface LabelLook {
    fill?:       string
    box?:        boolean | string
    boxStroke?:  string
    fullSize?:   boolean
    className?:  string
}

/**
 * The library's style: the highlighted node's label in a box; a selected node's text, and
 * the border of its box when it has one, in the selection's color.
 */
export const defaultLabelStyle = () : LabelStyle => ({
    fill:        (n:N)=> (n.pathes && n.pathes.labelcolor) || undefined,
    box:         (n:N)=> !!n.highlighted,
    boxStroke:   (n:N)=> (n.selected && n.pathes && n.pathes.labelcolor) || undefined,
    fullSize:    false,
    className:   undefined,
})

const value = (v:any, n:N)=> typeof v === 'function' ? v(n) : v

/** The look of a node's label: the style's members evaluated for the node. */
export function labelLook(style:LabelStyle | undefined, n:N) : LabelLook {
    if (!style) return NO_LOOK
    return {
        fill:      value(style.fill, n) || undefined,
        box:       value(style.box, n) || undefined,
        boxStroke: value(style.boxStroke, n) || undefined,
        fullSize:  !!value(style.fullSize, n),
        className: value(style.className, n) || undefined,
    }
}

const NO_LOOK:LabelLook = {}

/**
 * Applies the looks to a label layer's text elements (on every style and transform update;
 * written only when changed, dom-write.ts): the text color, the style's own class, the
 * classes caption-highlighted (the highlighted node's label) and caption-boxed (a label
 * with a box) for the theme's CSS, and for a label with a box an opaque rect with a border
 * behind it (rect.caption-hover, in the label's group just before the text, with the text's
 * transform and opacity).
 *
 * layer: the label layer (its name: the measured width precalc.<name>len), for the box
 * without measuring in the DOM (boxOf).
 */
export function styleLabels(s, layer:{ name:string, view:LayerContext }, lookOf:(d:N)=> LabelLook) {
    const boxed:any[] = []
    s.each(function(d:N) {
        const look = d ? lookOf(d) || NO_LOOK : NO_LOOK
        setClass(this, 'caption-highlighted', d && d.highlighted)
        setClass(this, 'caption-boxed', look.box)
        // the style's own class: the one before goes when it changes
        const own = look.className || '', before = this.__lookClass || ''
        if (own !== before) {
            if (before) setClass(this, before, false)
            if (own) setClass(this, own, true)
            this.__lookClass = own
        }
        setStyle(this, 'fill', look.fill)
        if (look.box) { this.__look = look; boxed.push(this) }
    })
    const first = s.node()
    const group = first && first.parentNode
    if (!group) return
    // the boxes of labels that have none any more (or are gone) go
    for (const r of [...group.querySelectorAll(':scope > rect.caption-hover')] as any[])
        if (!boxed.includes(r.__for)) r.remove()
    for (const text of boxed) {
        let rect:SVGRectElement = text.__hoverRect
        if (!rect || rect.parentNode !== group) {
            rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect') as SVGRectElement
            rect.setAttribute('class', 'caption-hover')
            ;(rect as any).__for = text
            text.__hoverRect = rect
        }
        if (rect.nextSibling !== text) group.insertBefore(rect, text)
        boxFor(rect, text, layer)
        const look:LabelLook = text.__look
        setStyle(rect, 'stroke', look.boxStroke)
        setStyle(rect, 'fill', typeof look.box === 'string' ? look.box : undefined)
    }
    // the labels with a box on top of the others, the highlighted node's last: the join keeps
    // its elements in the order they came, so a label that gets its box later lay under labels
    // created after it. Moved only when they are not at the end already (each with its box and
    // its background, rect.caption-background just before the box).
    boxed.sort((a, b)=> (a.__data__ && a.__data__.highlighted ? 1 : 0) - (b.__data__ && b.__data__.highlighted ? 1 : 0))
    const parts = (t:any) : Element[] => {
        const r = t.__hoverRect, bg = r && r.previousElementSibling
        return bg && bg.classList.contains('caption-background') && bg.__data__ === t.__data__ ? [bg, r, t] : [r, t]
    }
    const tail = boxed.flatMap(parts), kids = group.children, k = kids.length
    let onTop = k >= tail.length
    for (let i = 0; onTop && i < tail.length; i++) onTop = kids[k - tail.length + i] === tail[i]
    if (!onTop) for (const e of tail) group.appendChild(e)
}

// the box behind a label
function boxFor(rect:SVGRectElement, text:SVGTextElement, layer?:{ name:string, view:LayerContext }) {
    // a label with a background (rect.caption-background just before it): the box
    // takes its shape and covers it exactly (it lies between background and text)
    let background = rect.previousElementSibling
    if (background && !background.classList.contains('caption-background')) background = null
    if (background) {
        for (const a of ['x', 'y', 'width', 'height', 'rx', 'ry'])
            setAttr(rect, a, background.getAttribute(a) || '0')
    }
    else {
        // the text's box in its own coordinates, from the widths measured at the
        // initialization (boxOf)
        const b = boxOf(text, layer)
        if (!b) { setAttr(rect, 'width', 0); return }
        const pad = b.height * .25
        setAttr(rect, 'x', b.x - pad)
        setAttr(rect, 'y', b.y - pad * .5)
        setAttr(rect, 'width', b.width + 2 * pad)
        setAttr(rect, 'height', b.height + pad)
        setAttr(rect, 'rx', pad)
        setAttr(rect, 'ry', null)
    }
    setAttr(rect, 'transform', text.getAttribute('transform') || null)
    // a label fading in or out (label-transition.ts): the box fades with its text
    setStyle(rect, 'opacity', text.style.opacity || null)
}

// The box of a label's text in its own coordinates (the text starts at x 0 on the
// baseline; its transform places and scales it, so draw.label.shrinkAtRim and the
// size bound to the data are in the transform, the box is the same for 'none', 'damped' and
// 'full'). Computed from what the initialization measured (label-measure.ts): the
// width precalc.<layer>len and the line box (captionBox: its middle and height, the
// distance of the lines), with no measuring in the DOM: getBBox forces a layout for
// every newly boxed label (with highlight.node 'center' on every change of the center
// node while dragging). Not measured (another text, no SVG yet): getBBox, once per text,
// class and font size.
const boxes = new WeakMap<SVGTextElement, { key:string, x:number, y:number, width:number, height:number }>()
function boxOf(text:SVGTextElement, layer?:{ name:string, view:LayerContext }) {
    const d = (text as any).__data__ as N
    const m = layer && captionBox(layer.view.hypertree)
    // the width: the measured one of the text shownLabel gives (precalc.label or labelDetail),
    // or another text measured on the canvas the same way (labelWidth)
    const own = (text as any).__labelText
    const w = !layer || !d || !d.precalc ? undefined
        : own === shownLabel(d) ? shownLabelLen(d, layer.name + 'len')
        : typeof own === 'string' && own ? labelWidth(layer.view.hypertree, own) : undefined
    if (w && m) {
        const lines = text.childElementCount || 1
        const height = m.height + (lines - 1) * m.line
        const x = text.getAttribute('text-anchor') === 'middle' ? -w / 2 : 0
        return { x, y: m.center - m.height / 2, width: w, height }
    }
    const svg = text.ownerSVGElement
    const key = `${text.textContent}\0${text.getAttribute('class')}\0${svg ? svg.style.fontSize : ''}`
    const known = boxes.get(text)
    if (known && known.key === key) return known.width ? known : null
    const b = text.getBBox()
    const box = { key, x: b.x, y: b.y, width: b.width, height: b.height }
    boxes.set(text, box)
    return box.width ? box : null
}

/**
 * A label's box moved into the view: its center (view coordinates) toward the middle of the
 * view until the center is inside the rim (projection.rim). The box may reach beyond the rim
 * (until 2026-12-18 all four corners had to be inside: a wide label near the rim was pushed far
 * in). For the labels the label choice keeps in view (filter/labels.ts keptInView).
 * (w, h: the box's size, kept for the callers; only its center counts.)
 */
export function intoView(ctx:LayerContext, center:{ x:number, y:number }, w:number, h:number) : void {
    const proj = ctx.projection, mid = proj.toView({ re: 0, im: 0 })
    const inside = ()=> proj.rim({ re: center.x, im: center.y }) < .97
    for (let i = 0; i < 40 && !inside(); i++) {
        center.x += (mid.re - center.x) * .08
        center.y += (mid.im - center.y) * .08
    }
}
