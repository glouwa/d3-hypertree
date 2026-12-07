import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { LabelChoiceLayerArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle, attrs, setAttr } from '../view/dom-write'
import { labelsWithHover } from '../filter/labels'
import { DEFAULT_MAX_LABELS } from '../filter/labels'
import { sizeAt, labelSizeAt, offsetFactor, labelOffset, paddingLeftRight, paddingTopBottom } from './label-geometry'
import { captionFactor }   from './caption-px'
import { captionBox }      from './label-measure'
import { GLContext }       from '../webgl/draw'

/**
 * What a label layer draws: 'text' the labels (precalc.label) beside their node; 'emoji'
 * the emojis (precalc.icon) centered on their node, as bitmaps (asImage).
 */
export type LabelKind = 'text' | 'emoji'

export interface LabelLayerArgs extends LabelChoiceLayerArgs
{
    className?:  string,
    kind?:       LabelKind,
    text?:       (d:N)=> string,
    offset?:      (d:N, i?, v?)=> C,    // the offset from the node (measured at the damped scale)
    fill?:      (d:N)=> any,
    // kind 'emoji' only: the emoji's size (twice the label font) times this, a constant or
    // a function of the node (bound to the data; default 1), times draw.label.shrinkAtRim.
    // A text label's size is draw.label.fontSize (a CSS size or a function of the node;
    // until 2026-11-29 also this option, the two factors multiplied)
    scale?:      number | ((n:N)=> number),
    asImage?:    boolean,      // draw each distinct text once as a bitmap and reuse it
}

/**
 * The halo width of a text label (draw.label.strokeWidth: a number, a function of the node, or
 * null for the theme's CSS), as the inline stroke-width every label layer writes, in em of the
 * label's font (the halo keeps its share of the letters whatever the disk's size on the
 * screen); undefined: none written (the CSS decides).
 */
export function captionHalo(view:LayerContext, d:N) : string | undefined {
    const h = view.model.draw.label.strokeWidth
    const v = typeof h === 'function' ? h(d) : h
    return v === null || v === undefined ? undefined : v + 'em'
}

// Labels at their node (option kind 'text') or emojis (kind 'emoji'), without placement
// against each other; the layers labels-force and labels-placed place labels apart.
export class LabelLayer implements ILayer
{
    static text : LayerType<LabelLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:  false,
            hideOnDrag: false,
            className:  'caption',
            kind:       'text',
            data:       (layer:LabelLayer)=> labelsWithHover(ctx.unitdisk, layer.args),
            text:       (d:N)=> d.precalc.label,
            offset:      (d:N)=> labelOffset(ctx, d, 'labelslen'),
            fill:      ()=> undefined,
            background: false,
            maxLabels:  DEFAULT_MAX_LABELS,
            highlightLabel: false,
            highlightPathLabels: false,
            highlightPathMax: null,
            rootLabel:  false,
            asImage:    false,
        }),
        create: (ctx, name, args)=> new LabelLayer(ctx, name, args),
    }
    // each distinct emoji drawn once as a bitmap: emoji glyphs as SVG text were
    // re-rasterized on every update (the most expensive layer by far)
    static emoji : LayerType<LabelLayerArgs> = {
        defaults: (ctx)=> ({
            hidden:  false,
            hideOnDrag: false,
            className:  'caption',
            kind:       'emoji',
            data:       'emojis',
            text:       (d:N)=> d.precalc.icon,
            // the middle of the emoji on the node (the bitmap and the text are centered;
            // until v2 the box offset bboxCenter, which missed the emoji's double size)
            offset:      ()=> ({ re: 0, im: 0 }),
            fill:      ()=> undefined,
            background: false,
            scale:      1,
            asImage:    true,
        }),
        create: (ctx, name, args)=> new LabelLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            LabelLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> {
            this.d3updatePattern.update.data()
            if (this.args.background)
                this.d3updatePattern.addTextBackgroundRects(
                    paddingLeftRight,
                    paddingTopBottom,
                    .05,
                    this.name,
                    this.args.background)
        },
        transformation: ()=> this.d3updatePattern.update.transformation(),
        // the labels change with the hover state (highlightLabel, highlightPathLabels): their data
        style:          ()=> this.update.data()
    }

    constructor(view:LayerContext, name:string, args:LabelLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    /**
     * Option asImage: the bitmaps of these nodes' texts made before they are drawn
     * (prepareTextImages; Hypertree api.prepareImages). onProgress(0..1). Resolved with
     * the bitmaps' URLs (WebGL makes its textures of them before the tree is shown).
     */
    public async prepareImages(nodes:N[], onProgress?:(f:number)=> void) : Promise<string[]> {
        const group = this.args.asImage && this.view.parent && this.view.parent.node()
        if (!group) return []
        // the class as the layer draws it (setImage: caption-icon for an emoji on Linux)
        const linux = navigator.platform.includes('inux'), byClass = new Map<string, string[]>()
        for (const d of nodes) {
            const text = this.args.text(d)
            if (!text) continue
            const c = this.args.className + (linux && this.args.kind === 'emoji' && d.precalc.icon ? ' caption-icon' : '')
            if (!byClass.has(c)) byClass.set(c, [])
            byClass.get(c).push(text)
        }
        const classes = [...byClass]
        for (let i = 0; i < classes.length; i++)
            await prepareTextImages(group, classes[i][0], classes[i][1], this.args.kind === 'emoji',
                (done, total)=> { if (onProgress) onProgress((i + (total ? done / total : 1)) / classes.length) })
        const hrefs = new Set<string>()
        for (const [className, texts] of classes) for (const text of new Set(texts)) {
            const image = textImage(group, className, text, this.args.kind === 'emoji')
            if (image) hrefs.add(image.href)
        }
        return [...hrefs]
    }

    // the size: draw.label.shrinkAtRim times a text label's draw.label.fontSize
    // (labelSizeAt; the offset follows it), or an emoji's scale, twice as large (sizeAt)
    private place(d:N, i?, v?) : { x:number, y:number, k:number } {
        const emoji = this.args.kind === 'emoji', delta = this.args.offset(d, i, v)
        const f = offsetFactor(this.view, d) * (emoji ? 1 : captionFactor(<any>this.view.hypertree, d))
        const k = emoji ? sizeAt(this.view, this.args.scale, d) * 2 : labelSizeAt(this.view, d)
        return { x: d.cache.re + delta.re*f, y: d.cache.im + delta.im*f, k }
    }
    private transform(d:N, i?, v?) : string {
        const p = this.place(d, i, v)
        return ` translate(${p.x} ${p.y}) scale(${p.k})`
    }
    // the layer's data: its channel or function
    private items() : N[] { return typeof this.args.data === 'function' ? (<any>this.args.data)(this) || [] : layerData(this.view, this.args.data) }

    // WebGL (view.renderer 'webgl'): only as bitmaps (asImage: the emojis); text stays svg
    public canDrawGL() : boolean { return !!this.args.asImage }
    private images = new TextImages()
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group, className = this.args.className
        const emoji = this.args.kind === 'emoji', iconClass = LINUX && emoji ? className + ' caption-icon' : className
        const images = this.images
        images.begin(g)
        this.items().forEach((d:N, i:number, v:N[])=> {
            const image = images.get(g, d.precalc.icon ? iconClass : className, this.args.text(d), emoji)
            if (!image) return
            const p = this.place(d, i, v)
            b.sprite(image.href, p.x + p.k * image.x, p.y + p.k * image.y, p.k * image.w, p.k * image.h)
        })
        return false
    }

    private attach() {
        const $this = this
        const offset = (d, i, v)=> this.transform(d, i, v)
        const data = ()=> this.items()

        // option asImage: every text as a cached bitmap (see textImage)
        if (this.args.asImage) {
            const className = this.args.className
            const linux = navigator.platform.includes('inux')
            // the bitmap and its size for the svg's font now (fontKey); again when it changed
            const setImage = (el:any, d:N, font:string)=> {
                const image = textImage(el.parentNode, className + (linux && $this.args.kind === 'emoji' && d.precalc.icon ? ' caption-icon' : ''), $this.args.text(d), $this.args.kind === 'emoji')
                if (!image) return
                el.__font = font
                setAttr(el, 'href', image.href)
                setAttr(el, 'x', image.x)
                setAttr(el, 'y', image.y)
                setAttr(el, 'width', image.w)
                setAttr(el, 'height', image.h)
            }
            this.d3updatePattern = new D3UpdatePattern({
                parent:            this.view.parent,
                layer:             this,
                data,
                name:              this.name,
                className:         this.args.className,
                elementType:       'image',
                create:            s=> { const font = fontKey(s.node() && s.node().parentNode); return s.each(function(d) { setImage(this, d, font) }) },
                updateColor:       s=> s,
                updateTransform:   s=> {
                                        const first = s.node(), font = first ? fontKey(first.parentNode) : ''
                                        return s.each(function(d) { if (this.__font !== font) setImage(this, d, font) })
                                                .call(s=> attrs(s, "transform", offset))
                                    }
            })
            return
        }

        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data,
            name:              this.name,
            className:         this.args.className,
            elementType:       'text',
            create:            s=> s.classed("P",            d=> d.name == 'P')
                                    // (caption-icon: the emoji font for the emojis on Linux and Android; never for a text
                                    // label: its space came from the emoji font, twice as wide, 2026-12-01)
                                    .classed("caption-icon", d=> this.args.kind === 'emoji' && d.precalc.icon && navigator.platform.includes('inux'))
                                    // emojis as text: centered on the node
                                    .attr("text-anchor",       this.args.kind === 'emoji' ? 'middle' : null)
                                    .attr("dominant-baseline", this.args.kind === 'emoji' ? 'central' : null)
                                    .style("stroke",         d=> d.pathes && d.pathes.labelcolor)
                                    .style("fill",           d=> this.args.fill(d) )
                                    .style("stroke-width",   d=> this.args.kind === 'text' ? captionHalo(this.view, d) : undefined)
                                    .call(s=> setLabelText(s, this.args.text)),
            // (on every frame while dragging: written only when changed, dom-write.ts)
            updateColor:       s=> s.each(function(d) {
                                        setStyle(this, 'stroke', d.pathes && d.pathes.labelcolor)
                                        setStyle(this, 'fill', $this.args.fill(d))
                                        if ($this.args.kind === 'text') setStyle(this, 'stroke-width', captionHalo($this.view, d))
                                    })
                                    .call(markHoveredLabel, this),
            updateTransform:   s=> attrs(s, "transform", offset)
                                    .call(markHoveredLabel, this)
        })
    }
}

/**
 * Text as a bitmap (option asImage, used by the emoji layer). Emoji glyphs drawn as
 * SVG text get re-rasterized on every update, which made the emoji layer the most
 * expensive one. Each distinct text is measured once as SVG text in its layer (so
 * size and position match the text it replaces), drawn once on a canvas in the same
 * font, and then reused as an <image>.
 *
 * Making a bitmap is expensive (the canvas encoded as a PNG: 100 to 400 ms on a slow
 * phone); one made inside a frame stopped a drag for that long (docs/dev/rendering/RENDER-AUDIT.md,
 * finding 1). So they are made before: prepareTextImages (Hypertree api.prepareImages,
 * e.g. behind the loading screen) encodes them asynchronously (canvas.toBlob, off the
 * main thread); textImage makes one in the frame only for a text nobody prepared.
 *
 * The bitmap depends on the font family and the text only; its size in SVG units also
 * on the svg's font size (a window resize changes it): bitmaps by family and text,
 * their geometry computed per font size.
 */
type Bitmap = { href:string, width:number, height:number }
const bitmaps = new Map<string, Bitmap>()
const pending = new Set<string>()
const bitmapKey = (family:string, text:string, centered:boolean)=> family + '\u0000' + text + (centered ? '\u0000c' : '')

// The font of a caption class, measured once per class and svg font size
// (draw.label.fontSize sets the svg's font size, caption-px.ts): the family, and the
// size of one canvas pixel in the units of the SVG (unit: the probe's box height by
// the font's box height on the canvas at px). Until v2.0 every new emoji was measured
// as SVG text with getBBox, a forced layout per emoji (9 ms each on a phone, with
// dozens of new emojis in a frame while dragging).
// canvas font: crisp up to ~50 px on screen (the emojis are drawn at about 20 px; until
// 2026-11-30 96 px: a PNG four times the size, its encoding eight times as long)
const PX = ()=> 48 * (window.devicePixelRatio || 1)
const classFonts = new Map<string, { family:string, unit:number, ascent:number, descent:number, y:number }>()
function classFont(group:Element, className:string) {
    const svg = (<SVGElement>group).ownerSVGElement
    const key = className + '\u0000' + ((svg && svg.style.fontSize) || '')
    let f = classFonts.get(key)
    if (f) return f
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    probe.setAttribute('class', className)
    probe.textContent = 'M'
    group.appendChild(probe)
    const bb = probe.getBBox()
    const family = getComputedStyle(probe).fontFamily
    group.removeChild(probe)
    if (!bb.width || !bb.height || !family) return undefined          // not rendered (yet)
    const px = PX()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = `${px}px ${family}`
    const m = ctx.measureText('M')
    const ascent = m.fontBoundingBoxAscent || px * .9, descent = m.fontBoundingBoxDescent || px * .25
    classFonts.set(key, f = { family, unit: bb.height / (ascent + descent), ascent, descent, y: bb.y })
    return f
}

/**
 * centered: the bitmap holds only the ink of the text and is centered on the origin
 * (the emojis: their middle exactly on the node). Otherwise it covers the text's box
 * at the text's own position (labels).
 */
// the svg's font size (draw.label.fontSize sets it, caption-px.ts): a bitmap's size in SVG
// units belongs to it; elements remember it and take a new one when it changed (a window
// resize: until 2026-11-29 the emojis kept their first size in disk units and grew and
// shrank with the window, the labels did not)
export function fontKey(group:Element) : string {
    const svg = group && (<SVGElement>group).ownerSVGElement
    return (svg && svg.style.fontSize) || ''
}
// the text drawn on a canvas (not yet encoded)
function drawText(font:{ family:string, ascent:number, descent:number }, text:string, centered:boolean) : HTMLCanvasElement {
    const px = PX()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.font = `${px}px ${font.family}`
    const m = ctx.measureText(text)
    const { ascent, descent } = font
    if (centered) {
        // the ink box (actualBoundingBox: left and ascent are positive toward the
        // left and up), one pixel of margin
        const left = m.actualBoundingBoxLeft || 0, right = m.actualBoundingBoxRight || m.width
        const up = m.actualBoundingBoxAscent || ascent, down = m.actualBoundingBoxDescent || descent
        const pad = 1, inkW = left + right, inkH = up + down
        canvas.width = Math.max(1, Math.ceil(inkW + 2*pad))
        canvas.height = Math.max(1, Math.ceil(inkH + 2*pad))
        ctx.font = `${px}px ${font.family}`
        ctx.textBaseline = 'alphabetic'
        ctx.fillText(text, pad + left, pad + up)
        return canvas
    }
    canvas.width = Math.max(1, Math.ceil(m.width))
    canvas.height = Math.max(1, Math.ceil(ascent + descent))
    ctx.font = `${px}px ${font.family}`
    ctx.textBaseline = 'alphabetic'
    // center the ink horizontally (the canvas may pick another fallback font with
    // other side bearings than the SVG text; emoji glyphs are centered in their box)
    const inkLeft = m.actualBoundingBoxLeft || 0, inkWidth = (m.actualBoundingBoxRight || m.width) + inkLeft
    ctx.fillText(text, (canvas.width - inkWidth) / 2 + inkLeft, ascent)
    return canvas
}

/** Linux: an emoji's caption gets the class caption-icon (asked once, not per emoji and frame). */
export const LINUX = typeof navigator !== 'undefined' && navigator.platform.includes('inux')

/**
 * The images of a layer's texts (textImage) kept by class and text for the svg's font
 * size: a frame asks the DOM for that size once (begin) and finds an image drawn before
 * without it. Until 2026-12-05 every emoji of every frame read ownerSVGElement and its
 * style and built two key strings, in the emoji layer and again in its background layer.
 */
export class TextImages {
    private font:string | undefined
    private byClass = new Map<string, Map<string, { href:string, x:number, y:number, w:number, h:number }>>()
    /** Once per frame before get: a new svg font size forgets the images (their size belongs to it). */
    begin(group:Element) : void {
        const font = fontKey(group)
        if (font !== this.font) { this.font = font; this.byClass.clear() }
    }
    get(group:Element, className:string, text:string, centered:boolean) {
        let byText = this.byClass.get(className)
        if (!byText) this.byClass.set(className, byText = new Map())
        let image = byText.get(text)
        if (!image) {
            image = textImage(group, className, text, centered)
            if (image) byText.set(text, image)                          // (not yet rendered: asked again)
        }
        return image
    }
}

export function textImage(group:Element, className:string, text:string, centered = false) {
    const font = classFont(group, className)
    if (!font) return undefined
    const key = bitmapKey(font.family, text, centered)
    let b = bitmaps.get(key)
    if (!b) {                    // not prepared: made now, in the frame
        const canvas = drawText(font, text, centered)
        bitmaps.set(key, b = { href: canvas.toDataURL(), width: canvas.width, height: canvas.height })
    }
    // its size in SVG units by the ratio of the SVG text's box to the font box (unit);
    // centered: on the origin, otherwise the text's box at its own position (from x 0,
    // text-anchor start)
    const w = b.width * font.unit, h = b.height * font.unit
    return centered ? { href: b.href, x: -w/2, y: -h/2, w, h } : { href: b.href, x: 0, y: font.y, w, h }
}

/**
 * Makes the bitmaps of texts before they are drawn (textImage then finds them): drawn
 * a few at a time between tasks, encoded asynchronously (canvas.toBlob, a blob URL).
 * group: an element of the layer's svg (the class's font); onProgress(done, total).
 * Resolved when all are there (also when the svg is not rendered: nothing to prepare).
 */
export async function prepareTextImages(group:Element, className:string, texts:string[], centered:boolean,
                                        onProgress?:(done:number, total:number)=> void) : Promise<void> {
    const font = classFont(group, className)
    const todo = font ? [...new Set(texts)].filter(t=> t && !bitmaps.has(bitmapKey(font.family, t, centered)) && !pending.has(bitmapKey(font.family, t, centered))) : []
    let done = 0
    if (onProgress) onProgress(0, todo.length)
    const encoded:Promise<void>[] = []
    let slice = performance.now()
    for (const text of todo) {
        const key = bitmapKey(font.family, text, centered)
        pending.add(key)
        const canvas = drawText(font, text, centered)
        encoded.push(new Promise<void>(ok=> canvas.toBlob(blob=> {
            pending.delete(key)
            // (textImage may have made it meanwhile, in a frame: that one stays)
            if (blob && !bitmaps.has(key)) bitmaps.set(key, { href: URL.createObjectURL(blob), width: canvas.width, height: canvas.height })
            done++
            if (onProgress) onProgress(done, todo.length)
            ok()
        })))
        // a task ends after about 50 ms of drawing: the page stays responsive (a loading
        // screen's CSS transitions run on anyway), and few slices wait behind the frames
        // of the start animation (with 8 ms the waiting was most of the time)
        if (performance.now() - slice > 50) { await new Promise(ok=> setTimeout(ok, 0)); slice = performance.now() }
    }
    await Promise.all(encoded)
}

/**
 * Sets the text of label elements. A '\n' in the text gives several lines (tspans
 * below each other, 1.2 em apart); the first line stays where a one-line label is.
 */
export function setLabelText(s, text:(d)=> string) {
    return s.each(function(d) {
        const t = text(d)
        // unchanged text: setting it again would make the browser shape it again
        if (this.__labelText === t && this.__labelText !== undefined) return
        this.__labelText = t
        const lines = typeof t === 'string' ? t.split('\n') : [t]
        if (lines.length === 1) { this.textContent = t === undefined || t === null ? '' : t; return }
        this.textContent = ''
        lines.forEach((line, i)=> {
            const span = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
            span.setAttribute('x', '0')
            if (i > 0) span.setAttribute('dy', '1.2em')
            span.textContent = line
            this.appendChild(span)
        })
    })
}

/**
 * The label of the highlighted node stands out (all label layers): class caption-highlighted
 * on its text (an opaque halo, CSS) and an opaque box with a border behind it
 * (rect.caption-hover, in the label's group just before the text, with the text's
 * transform). Called with the layer's text elements on every style and transform
 * update; a label can be highlighted by pointing at the label itself
 * (interaction-layer-2.ts: labelNodeAt).
 *
 * layer: the label layer (its name: the measured width precalc.<name>len), for the box
 * without measuring in the DOM (hoveredBox).
 * marked: which labels are drawn so (default the highlighted node's; a layer can add more,
 * e.g. the root's with rootLabelHighlight); each gets its own box.
 */
// stroke: the box's border color of a marked label (undefined: the theme's .caption-hover)
export function markHoveredLabel(s, layer?:{ name:string, view:LayerContext }, marked:(d:N)=> boolean = d=> !!(d && d.highlighted), stroke?:(d:N)=> string | undefined) {
    s.each(function(d) { setClass(this, 'caption-highlighted', !!d && marked(d)) })   // only when changed
    const first = s.node()
    const group = first && first.parentNode
    if (!group) return
    const texts:SVGTextElement[] = []
    s.each(function(d) { if (d && marked(d)) texts.push(this) })
    // the boxes of labels no longer marked (or gone) go
    for (const r of [...group.querySelectorAll(':scope > rect.caption-hover')] as any[])
        if (!texts.includes(r.__for)) r.remove()
    for (const text of texts as any[]) {
        let rect:SVGRectElement = text.__hoverRect
        if (!rect || rect.parentNode !== group) {
            rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect') as SVGRectElement
            rect.setAttribute('class', 'caption-hover')
            ;(rect as any).__for = text
            text.__hoverRect = rect
        }
        if (rect.nextSibling !== text) group.insertBefore(rect, text)
        boxFor(rect, text, layer)
        setStyle(rect, 'stroke', stroke ? stroke(text.__data__) : undefined)
    }
}
// the box behind a marked label
function boxFor(rect:SVGRectElement, text:SVGTextElement, layer?:{ name:string, view:LayerContext }) {
    // a label with a background (rect.caption-background just before it): the box
    // takes its shape and covers it exactly (it lies between background and text)
    let background = rect.previousElementSibling
    if (background && !background.classList.contains('caption-background')) background = null
    if (background) {
        for (const a of ['x', 'y', 'width', 'height', 'rx', 'ry'])
            rect.setAttribute(a, background.getAttribute(a) || '0')
    }
    else {
        // the text's box in its own coordinates, from the widths measured at the
        // initialization (hoveredBox)
        const b = hoveredBox(text, layer)
        if (!b) { rect.setAttribute('width', '0'); return }
        if (rect.dataset.box !== b.key) {
            const pad = b.height * .25
            rect.setAttribute('x', String(b.x - pad))
            rect.setAttribute('y', String(b.y - pad * .5))
            rect.setAttribute('width', String(b.width + 2 * pad))
            rect.setAttribute('height', String(b.height + pad))
            rect.setAttribute('rx', String(pad))
            rect.removeAttribute('ry')
            rect.dataset.box = b.key
        }
    }
    const t = text.getAttribute('transform')
    if (t) rect.setAttribute('transform', t); else rect.removeAttribute('transform')
}

// The box of a label's text in its own coordinates (the text starts at x 0 on the
// baseline; its transform places and scales it, so draw.label.shrinkAtRim and the
// size bound to the data are in the transform, the box is the same for 'none', 'damped' and
// 'full'). Computed from what the initialization measured (label-measure.ts): the
// width precalc.<layer>len and the line box (captionBox: its middle and height, the
// distance of the lines), with no measuring in the DOM: getBBox forced a layout for
// every newly highlighted label (with highlight.node 'center' on every change of the
// center node while dragging). Not measured (another text, no SVG yet): getBBox, once
// per text, class and font size.
const boxes = new WeakMap<SVGTextElement, { key:string, x:number, y:number, width:number, height:number }>()
function hoveredBox(text:SVGTextElement, layer?:{ name:string, view:LayerContext }) {
    const d = (text as any).__data__ as N
    const w = layer && d && d.precalc && d.precalc[layer.name + 'len']
    const m = layer && captionBox(layer.view.hypertree)
    if (w && m && (text as any).__labelText === d.precalc.label) {
        const lines = text.childElementCount || 1
        const height = m.height + (lines - 1) * m.line
        const x = text.getAttribute('text-anchor') === 'middle' ? -w / 2 : 0
        return { key: `${w}\0${lines}\0${m.center}\0${m.height}`, x, y: m.center - m.height / 2, width: w, height }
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
