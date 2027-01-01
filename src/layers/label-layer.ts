import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { LabelLayerBaseArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setStyle, attrs, setAttr } from '../view/dom-write'
import { chooseLabels } from '../filter/labels'
import { labelSizeAt, offsetFactor, labelOffset, paddingLeftRight, paddingTopBottom, placeRootLabel, shownLabel, textScale } from './label-geometry'
import { captionFactor }   from './caption-px'
import { LabelLook, labelLook, styleLabels, defaultLabelStyle } from './label-style'
import { LabelCell }       from './label-cells'
import { labelCells }      from './label-measure'
import { GLContext }       from '../webgl/draw'
import { textImage, prepareTextImages, fontKey, TextImages } from './text-image'

// (a text label's size is draw.label.fontSize, a CSS size or a function of the node)
export interface LabelLayerArgs extends LabelLayerBaseArgs
{
    offset?:      (d:N, i?, v?)=> C,    // the offset from the node (measured at the damped scale)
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

// The labels at their node (the label layer's type 'labels-fixed'), without placement
// against each other; the types labels-force and labels-placed place labels apart. (The
// emojis: emoji-layer.ts.)
export class LabelLayer implements ILayer
{
    static text : LayerType<LabelLayerArgs> = {
        defaults: (ctx)=> ({
            type:       'labels-fixed',
            hidden:  false,
            hideOnDrag: false,
            className:  'caption',
            data:       ()=> chooseLabels(ctx.unitdisk),
            offset:      (d:N)=> labelOffset(ctx, d, 'labelslen'),
            background: false,
            style:      defaultLabelStyle(),
            shrinkAtRim: null,
            asImage:    false,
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
        // the highlight or a selection changed: the label choice and the looks follow them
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
        const className = this.args.className, texts = nodes.map(d=> shownLabel(d)).filter(t=> t)
        await prepareTextImages(group, className, texts, false, (done, total)=> { if (onProgress) onProgress(total ? done / total : 1) })
        const hrefs = new Set<string>()
        for (const text of new Set(texts)) {
            const image = textImage(group, className, text, false)
            if (image) hrefs.add(image.href)
        }
        return [...hrefs]
    }

    // the look (option style)
    private look(d:N) : LabelLook { return labelLook(this.args.style, d) }
    // the size: the rim factor (shrinkAtRim: the layer's, else draw.label's) times
    // draw.label.fontSize (labelSizeAt; the offset
    // follows it). A label the label choice
    // keeps (show 'evenIfNotVisible') stands at its node like every other (the user,
    // 2026-12-19, "so wie die anderen labels"; until then moved toward the middle of the view
    // until its middle was inside the rim).
    private place(d:N, i?, v?) : { x:number, y:number, k:number } {
        const delta = this.args.offset(d, i, v)
        const own = this.args.shrinkAtRim
        const f = offsetFactor(this.view, d, own) * captionFactor(<any>this.view.hypertree, d)
        const k = textScale(labelSizeAt(this.view, d, own))
        return { x: d.cache.re + delta.re*f, y: d.cache.im + delta.im*f, k }
    }
    private transform(d:N, i?, v?) : string {
        const p = this.place(d, i, v)
        return ` translate(${p.x} ${p.y}) scale(${p.k})`
    }
    // the layer's data: its channel or function
    private items() : N[] { return typeof this.args.data === 'function' ? (<any>this.args.data)(this) || [] : layerData(this.view, this.args.data) }

    // WebGL (view.renderer 'webgl'): only as bitmaps (asImage); text stays svg
    public canDrawGL() : boolean { return !!this.args.asImage }
    private images = new TextImages()
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group, className = this.args.className
        const images = this.images
        images.begin(g)
        this.items().forEach((d:N, i:number, v:N[])=> {
            const image = images.get(g, className, shownLabel(d), false)
            if (!image) return
            const p = this.place(d, i, v)
            b.sprite(image.href, p.x + p.k * image.x, p.y + p.k * image.y, p.k * image.w, p.k * image.h)
        })
        return false
    }

    private attach() {
        const $this = this
        const offset = (d, i, v)=> this.transform(d, i, v)
        const lookOf = (d:N)=> this.look(d)
        // (the root's label while the root is not drawn: its position this frame)
        const items = ()=> { const list = this.items(); placeRootLabel(this.view, list); return list }

        // option asImage: every text as a cached bitmap (see textImage)
        if (this.args.asImage) {
            const className = this.args.className
            // the bitmap and its size for the svg's font now (fontKey); again when it changed
            const setImage = (el:any, d:N, font:string)=> {
                const image = textImage(el.parentNode, className, shownLabel(d), false)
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
                data:              ()=> this.items(),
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
            data:              items,
            name:              this.name,
            className:         this.args.className,
            elementType:       'text',
            create:            s=> s.classed("P",            d=> d.name == 'P')
                                    .call(s=> setLabelText(s, shownLabel, t=> labelCells(this.view.hypertree, t))),
            // (on every frame while dragging: written only when changed, dom-write.ts)
            // the color, classes and box: the look (styleLabels)
            updateColor:       s=> s.each(function(d) { setStyle(this, 'stroke-width', captionHalo($this.view, d)) })
                                    .call(styleLabels, this, lookOf),
            updateTransform:   s=> attrs(s, "transform", offset)
                                    .call(s=> setLabelText(s, shownLabel, t=> labelCells(this.view.hypertree, t)))
                                    .call(styleLabels, this, lookOf)
        })
    }
}

/**
 * Sets the text of label elements. A '\n' in the text gives several lines (tspans
 * below each other, 1.2 em apart); the first line stays where a one-line label is. With
 * cells ('\t', label-cells.ts; cells: their places, label-measure.ts labelCells) a tspan per
 * cell at its column (svg: the text's own units are label units), its __cell for the
 * cell's fill (label-style.ts styleLabels).
 */
export function setLabelText(s, text:(d)=> string, cells?:(t:string)=> LabelCell[] | undefined) {
    return s.each(function(d) {
        const t = text(d), c = cells && typeof t === 'string' ? cells(t) : undefined
        // unchanged text: setting it again would make the browser shape it again
        if (this.__labelText === t && this.__labelText !== undefined && this.__labelCells === c) return
        this.__labelText = t
        this.__labelCells = c
        if (c) {
            this.textContent = ''
            for (const cell of c) {
                const span = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
                span.setAttribute('x', String(cell.x))
                span.setAttribute('y', cell.line ? (cell.line * 1.2) + 'em' : '0')
                span.textContent = cell.text
                ;(span as any).__cell = cell
                this.appendChild(span)
            }
            return
        }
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

