import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData, FrameReason } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { iconSizeAt, rimScale } from './label-geometry'
import { iconFactor, cssPx } from './caption-px'
import { textImage, fontKey, TextImages, iconKey, bitmapGeneration } from './text-image'
import { EmojiLayer }      from './emoji-layer'
import type { EmojiLayerArgs } from './emoji-layer'
import { attrs, styles, setAttr } from '../view/dom-write'
import { GLContext, widthOf } from '../webgl/draw'

const NEEDS = <const>['data', 'transform'], FADING_NEEDS = <const>['data', 'transform', 'style']
// a color (RGBA, or none) with its opacity times o
const faded = (c:any, o:number)=> c ? [c[0], c[1], c[2], c[3] * o] : c

export interface EmojiBackgroundLayerArgs extends ILayerArgs
{
    className?:   string,
    emojiLayer?:  string,                   // the emoji layer it lies under: its emojis' size and its shrinkAtRim
    padding?:     number,                   // the disk's radius: half the emoji's larger side times this
    r?:           (d:N)=> string | undefined,   // the disk's radius itself in the middle of the disk, a CSS size ('20px'; whatever the emoji's size); undefined: by padding
    fill?:        (d:N)=> any,              // default: the theme (class emoji-background)
    stroke?:      (d:N)=> any,
    strokeDasharray?: (d:N)=> number | undefined,   // the border in dashes of this length, the gaps as long (screen pixels); undefined: solid
}

// A disk with a border under every emoji (the emoji layer's data, centered on the
// node like the emojis), as large as the emoji: the emoji stands out on links and
// cells. Off by default. Where the emoji layer fades its icons in and out (its option
// transition), the disks fade and move with them.
export class EmojiBackgroundLayer implements ILayer
{
    static type : LayerType<EmojiBackgroundLayerArgs> = {
        defaults: ()=> ({
            hidden:   true,
            hideOnDrag:  false,
            className:   'emoji-background',
            data:        'emojis',
            emojiLayer:  'emojis',
            padding:     1.2,
            r:           n=> undefined,
            fill:        n=> undefined,
            stroke:      n=> undefined,
            strokeDasharray: n=> undefined,
        }),
        create: (ctx, name, args)=> new EmojiBackgroundLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            EmojiBackgroundLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    // (a style frame too while the emoji layer fades its icons: its transition draws with such
    // frames; and while a disk waits for its icon's bitmap: the emoji layer asks for a style
    // frame when the bitmap is there)
    get needs() : readonly FrameReason[] { return this.fading() || this.waiting ? FADING_NEEDS : NEEDS }
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.fading() || this.waiting ? this.d3updatePattern.update.data() : this.d3updatePattern.update.style()
    }
    // A disk made before its icon's bitmap was there (an image icon is loaded and drawn
    // asynchronously, text-image.ts) has the size of no bitmap. It takes its radius again in
    // the frames that follow, until the bitmap is there. (Until 2026-12-29 it kept that size
    // for as long as its element lived.)
    private missed = false                      // radius(): the icon's bitmap was not there
    private waiting = false                     // a drawn disk (svg) still has the size of no bitmap

    constructor(view:LayerContext, name:string, args:EmojiBackgroundLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    private emojiLayer() : any {
        return this.view.layerstack.layers && this.view.layerstack.layers[this.args.emojiLayer]
    }
    // the options of the emoji layer it lies under (none in the stack: that type's defaults)
    private noEmojiLayer:EmojiLayerArgs | undefined
    private emojiArgs() : EmojiLayerArgs {
        const layer = this.emojiLayer()
        return layer ? layer.args : this.noEmojiLayer || (this.noEmojiLayer = EmojiLayer.type.defaults(this.view))
    }
    // the emoji layer while it fades its icons in and out (EmojiLayer.fades), else null
    private fading() : any {
        const layer = this.emojiLayer()
        return layer && layer.fades && layer.fades() ? layer : null
    }
    // the disks to draw: the layer's data, and under icons that fade out theirs
    private items(fading = this.fading()) : N[] {
        const data = layerData(this.view, this.args.data, this)
        const leaving:N[] = fading ? fading.leaving() : null
        return leaving && leaving.length ? data.concat(leaving) : data
    }

    // the icon's size in the units of the disk (the emoji layer's option size): the scale the
    // disk is drawn with, as its emoji, before the rim factor
    private factor(d:N) : number { return iconFactor(<any>this.view.hypertree, d, this.emojiArgs().size) }
    // the option r of a node in disk units (undefined: none, the radius by padding)
    private ownRadius(d:N) : number | undefined {
        const size = this.args.r(d)
        if (size === undefined || size === null) return undefined
        const ht = <any>this.view.hypertree, px = ht ? ht.state.pxPerUnit : 0
        return px > 0 ? cssPx(ht, size) / px : 0
    }
    // the radius before the scale: the option r (the icon's size, which the disk is drawn
    // with, taken out), else half the larger side of the emoji's bitmap (the emoji layer's,
    // measured once per emoji, in em of its font; no bitmap yet: half an em) times padding
    private radius(group:Element, d:N, factor = this.factor(d), images?:TextImages) : number {
        const own = this.ownRadius(d)
        if (own !== undefined) return factor > 0 ? own / factor : 0
        const e = this.emojiArgs()
        const text = iconKey(d.precalc.icon)
        const layer = this.emojiLayer()
        const className = layer && layer.classOf ? layer.classOf() : e.className
        const image = !text ? undefined : images ? images.get(group, className, text, true) : textImage(group, className, text, true)
        if (text && !image) this.missed = true
        const half = image ? Math.max(image.w, image.h) / 2 : .5
        return half * this.args.padding
    }
    private images = new TextImages()           // (drawGL: the emojis' bitmaps without the DOM per emoji)

    // WebGL (view.renderer 'webgl'): the disks, as in svg
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group, e = this.emojiArgs()
        const images = this.images
        images.begin(g)
        const fading = this.fading()
        for (const d of this.items(fading)) {
            const paint = gl.styles.paint(g, 'circle', this.args.className, this.args.fill(d), this.args.stroke(d))
            const f = this.factor(d), k = rimScale(this.view, d, e.shrinkAtRim) * f, sw = widthOf(paint.width, 1)
            const r = this.radius(g, d, f, images) * k, dash = this.args.strokeDasharray(d)
            // (fading with its icon: the colors' opacity times the icon's, at the icon's place)
            const o:number = fading ? fading.opacityOf(d) : 1, c:C = fading ? fading.centerOf(d) : d.cache
            const fill = o < 1 ? faded(paint.fill, o) : paint.fill, stroke = o < 1 ? faded(paint.stroke, o) : paint.stroke
            b.disk(c.re, c.im, r, fill, dash ? null : stroke, paint.px ? sw : sw * k, paint.px)
            if (dash) b.dashedCircle(c.re, c.im, r, dash, paint.px ? sw : sw * k, paint.px, stroke)
        }
        return false
    }

    /** The radius a node's disk is drawn with (view units), for the frame (images.begin once before). */
    public radiusOf() : ((n:N)=> number) | undefined {
        const g = this.d3updatePattern && this.d3updatePattern.group
        if (this.args.hidden || !g) return undefined
        const e = this.emojiArgs()
        this.images.begin(g)
        return n=> { const f = this.factor(n); return this.radius(g, n, f, this.images) * rimScale(this.view, n, e.shrinkAtRim) * f }
    }

    /** The node whose disk lies at a view position, for the pointer; of overlapping disks the one whose middle is nearest, relative to its size. */
    public nodeAt(v:C) : N | undefined {
        const radius = this.radiusOf()
        if (!radius) return undefined
        let best:N = undefined, nearest = 1
        for (const d of layerData(this.view, this.args.data, this)) {
            if (!d.precalc.clickable) continue
            const q = Math.hypot(d.cache.re - v.re, d.cache.im - v.im) / radius(d)
            if (q <= nearest) { nearest = q; best = d }
        }
        return best
    }

    // at the node (under an icon that fades out without its node: where the icon is), scaled
    // like the emoji (the emoji layer's size, its rim factor)
    private transform(d:N, fading:any) : string {
        const e = this.emojiArgs()
        const k = iconSizeAt(this.view, d, e.size, e.shrinkAtRim), c:C = fading ? fading.centerOf(d) : d.cache
        return `translate(${c.re} ${c.im}) scale(${k})`
    }

    private attach() {
        const $this = this
        // the radius for the svg's font now (the emoji's bitmap, fontKey); again when it
        // changed (a window resize), when the node's icon did, and while the icon's bitmap
        // was not there (waits)
        // (a disk with the option r: its radius has the icon's factor taken out, so it is
        // taken again when that factor changed: the emoji layer's size, or its function's size
        // for the node; __f undefined: by padding, which does not depend on it)
        const setRadius = (e:any, d:N, font:string)=> {
            e.__font = font
            e.__icon = d.precalc.icon
            this.missed = false
            const f = this.factor(d)
            e.__f = this.args.r(d) === undefined ? undefined : f
            setAttr(e, 'r', this.radius(e.parentNode, d, f))
            e.__waits = this.missed
        }
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.items(),
            name:              this.name,
            className:         this.args.className,
            elementType:       'circle',
            create:            s=> s.each(function(d:N) { setRadius(this, d, fontKey(this.parentNode) + bitmapGeneration()) })
                                    .style("fill",   d=> this.args.fill(d))
                                    .style("stroke", d=> this.args.stroke(d))
                                    .style("stroke-dasharray", d=> this.args.strokeDasharray(d) || null),
            updateColor:       s=> s,
            updateTransform:   s=> {
                                    const first = s.node(), font = first ? fontKey(first.parentNode) + bitmapGeneration() : ''
                                    const fading = this.fading()
                                    let waiting = false
                                    s.each(function(d:N) {
                                        if (this.__font !== font || this.__icon !== d.precalc.icon || this.__waits
                                            || (this.__f !== undefined && this.__f !== $this.factor(d))) setRadius(this, d, font)
                                        if (this.__waits) waiting = true
                                    })
                                    $this.waiting = waiting
                                    return s.call(s=> attrs(s, "transform", d=> this.transform(d, fading)))
                                            // (fading with its icon: the opacity; opaque: no style)
                                            .call(s=> styles(s, 'opacity', (d:N)=> { const o = fading ? fading.opacityOf(d) : 1; return o < 1 ? o : null }))
                                },
        })
    }
}

/** The radius of a node's icon as drawn (filter.icons): its disk's, of the first emoji-backgrounds layer that is shown; none: undefined. */
export function iconRadius(layers:{ [name:string]: ILayer } | undefined) : ((n:N)=> number) | undefined {
    for (const name in layers) {
        const l = layers[name], r = l instanceof EmojiBackgroundLayer ? l.radiusOf() : undefined
        if (r) return r
    }
    return undefined
}
/** The node whose emoji disk lies at a view position, over the emoji-backgrounds layers of a stack. */
export function emojiDiskAt(layers:{ [name:string]: ILayer }, v:C) : N | undefined {
    for (const name in layers) {
        const l = layers[name], n = l instanceof EmojiBackgroundLayer ? l.nodeAt(v) : undefined
        if (n) return n
    }
    return undefined
}
