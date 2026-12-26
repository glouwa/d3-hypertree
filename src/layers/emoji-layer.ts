import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { attrs, setAttr }  from '../view/dom-write'
import { sizeAt, offsetFactor, labelFont, Box } from './label-geometry'
import { textImage, prepareTextImages, fontKey, TextImages, LINUX, classFamily, emojisFontCannotDraw, iconKey, isImageKey, onIconImage, bitmapGeneration } from './text-image'
import { GLContext }       from '../webgl/draw'

export interface EmojiLayerArgs extends ILayerArgs
{
    className?:  string,
    offset?:     (d:N, i?, v?)=> C,     // the offset of the emoji's middle from its node (default: none)
    // the emoji's size (twice the label font) times this, a constant or a function of the
    // node (bound to the data; default 1), times draw.label.shrinkAtRim
    scale?:      number | ((n:N)=> number),
    // the page's emoji font (the class caption-icon) instead of the system's: 'always',
    // 'missing' (only when the system's cannot draw one of the tree's emojis), null (never),
    // or a function of the tree's distinct emojis (default: 'always' on desktop Linux, else null)
    fontFallback?: 'always' | 'missing' | ((emojis:string[])=> boolean) | null,
}

// The emojis (precalc.icon, set in data.initBFS; an emoji or an image { href }) centered on their node, every one the
// layer's data holds (no label choice). Each distinct emoji is drawn once as a bitmap
// (text-image.ts) and reused: svg <image> elements, WebGL sprites. Emoji glyphs as svg
// text would be rasterized again on every update.
export class EmojiLayer implements ILayer
{
    static type : LayerType<EmojiLayerArgs> = {
        defaults: ()=> ({
            hidden:     false,
            hideOnDrag: false,
            className:  'caption',
            data:       'emojis',
            // the middle of the emoji on the node (the bitmap is centered)
            offset:     ()=> ({ re: 0, im: 0 }),
            scale:      1,
            fontFallback: LINUX ? 'always' : null,
        }),
        create: (ctx, name, args)=> new EmojiLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            EmojiLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.update.data()
    }

    constructor(view:LayerContext, name:string, args:EmojiLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
        // an image icon a frame asked for is drawn: a frame shows it (while this layer is in its stack)
        const off = onIconImage(()=> {
            const ht = this.view.hypertree, stack = this.view.layerstack
            if (stack && stack.layers && stack.layers[this.name] !== this) { off(); return }
            if (ht && ht.frames) ht.frames.request('style')
        })
    }

    /**
     * The class the bitmaps are measured and drawn in: with caption-icon (the page's emoji
     * font) by fontFallback. Decided once per tree from all of its emojis (the font is
     * downloaded only when the class is used); the emoji backgrounds ask it too.
     */
    public classOf() : string { return this.args.className + (this.fallback() ? ' caption-icon' : '') }
    private decided:{ data:any, option:any, className:string, fallback:boolean } | undefined
    private fallback() : boolean {
        const option = this.args.fontFallback
        if (!option) return false
        if (option === 'always') return true
        const ht = this.view.hypertree, data = ht && ht.data, d = this.decided
        if (d && d.data === data && d.option === option && d.className === this.args.className) return d.fallback
        const group = this.view.parent && this.view.parent.node()
        const family = option === 'missing' && group ? classFamily(group, this.args.className) : undefined
        if (option === 'missing' && !family) return false               // not rendered yet: asked again
        const emojis = [...new Set<string>(data ? data.descendants().map((n:N)=> iconKey(n.precalc.icon)).filter((t:string)=> t && !isImageKey(t)) : [])]
        const fallback = typeof option === 'function' ? !!option(emojis) : emojisFontCannotDraw(family, emojis).length > 0
        this.decided = { data, option, className: this.args.className, fallback }
        return fallback
    }

    /**
     * The bitmaps of these nodes' emojis made before they are drawn (prepareTextImages;
     * Hypertree api.prepareImages). onProgress(0..1). Resolved with the bitmaps' URLs
     * (WebGL makes its textures of them before the tree is shown).
     */
    public async prepareImages(nodes:N[], onProgress?:(f:number)=> void) : Promise<string[]> {
        const group = this.view.parent && this.view.parent.node()
        if (!group) return []
        const className = this.classOf(), texts = nodes.map(d=> iconKey(d.precalc.icon)).filter(t=> t)
        await prepareTextImages(group, className, texts, true, (done, total)=> { if (onProgress) onProgress(total ? done / total : 1) })
        const hrefs = new Set<string>()
        for (const text of new Set(texts)) {
            const image = textImage(group, className, text, true)
            if (image) hrefs.add(image.href)
        }
        return [...hrefs]
    }

    // the size: the option scale, twice the label font (sizeAt, with draw.label.shrinkAtRim)
    private place(d:N, i?, v?) : { x:number, y:number, k:number } {
        const delta = this.args.offset(d, i, v), f = offsetFactor(this.view, d)
        return { x: d.cache.re + delta.re*f, y: d.cache.im + delta.im*f, k: sizeAt(this.view, this.args.scale, d) * 2 }
    }
    private transform(d:N, i?, v?) : string {
        const p = this.place(d, i, v)
        return ` translate(${p.x} ${p.y}) scale(${p.k})`
    }
    // the layer's data: its channel or function
    private items() : N[] { return typeof this.args.data === 'function' ? (<any>this.args.data)(this) || [] : layerData(this.view, this.args.data) }

    // WebGL (view.renderer 'webgl'): the same bitmaps as sprites
    public canDrawGL() : boolean { return true }
    private images = new TextImages()
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group, className = this.classOf(), images = this.images
        images.begin(g)
        this.items().forEach((d:N, i:number, v:N[])=> {
            const image = images.get(g, className, iconKey(d.precalc.icon), true)
            if (!image) return
            const p = this.place(d, i, v)
            b.sprite(image.href, p.x + p.k * image.x, p.y + p.k * image.y, p.k * image.w, p.k * image.h)
        })
        return false
    }

    /**
     * The icons this layer draws in this frame as boxes (center and size, view coordinates;
     * an icon not drawn yet: a square of the labels' font), into `into` by node: what labels
     * keep off (filter.labels.avoidIcons). None while the layer is hidden.
     */
    private boxImages = new TextImages()
    public boxesInto(into:Map<N, Box>) : void {
        if (this.args.hidden || (this.args.hideOnDrag && this.view.hypertree.isAnimationRunning())) return
        const g = this.d3updatePattern && this.d3updatePattern.group, className = this.classOf(), font = labelFont(this.view)
        if (g) this.boxImages.begin(g)
        this.items().forEach((d:N, i:number, v:N[])=> {
            const image = g ? this.boxImages.get(g, className, iconKey(d.precalc.icon), true) : undefined
            const p = this.place(d, i, v)
            const w = image ? image.w : font, h = image ? image.h : font
            into.set(d, { x: p.x + p.k * (image ? image.x + w/2 : 0), y: p.y + p.k * (image ? image.y + h/2 : 0), w: p.k * w, h: p.k * h })
        })
    }

    private attach() {
        const offset = (d, i, v)=> this.transform(d, i, v)
        // the bitmap and its size for the svg's font now (fontKey), the class (classOf, a
        // new tree may decide another) and the node's icon; again when one of them changed
        const fontOf = (group:Element)=> fontKey(group) + '\u0000' + this.classOf() + '\u0000' + bitmapGeneration()
        const setImage = (el:any, d:N, font:string)=> {
            const image = textImage(el.parentNode, this.classOf(), iconKey(d.precalc.icon), true)
            if (!image) return
            el.__font = font
            el.__icon = d.precalc.icon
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
            create:            s=> { const font = fontOf(s.node() && s.node().parentNode); return s.each(function(d) { setImage(this, d, font) }) },
            updateColor:       s=> s,
            updateTransform:   s=> {
                                    const first = s.node(), font = first ? fontOf(first.parentNode) : ''
                                    return s.each(function(d) { if (this.__font !== font || this.__icon !== d.precalc.icon) setImage(this, d, font) })
                                            .call(s=> attrs(s, "transform", offset))
                                }
        })
    }
}

/**
 * The icons of a frame by node: the boxes of every emoji layer of the stack that is not hidden
 * (EmojiLayer.boxesInto). Collected once per filter pass (cache.frameNo): the label choice
 * and the labels-force layer of a frame share them.
 */
const sharedBoxes = new WeakMap<object, { frameNo:number, boxes:Map<N, Box> }>()
export function iconBoxes(layers:{ [name:string]: ILayer }, cache:{ frameNo?:number }) : Map<N, Box> {
    const last = sharedBoxes.get(cache)
    if (last && last.frameNo === cache.frameNo) return last.boxes
    const boxes = new Map<N, Box>()
    for (const name in layers) {
        const l = layers[name]
        if (l instanceof EmojiLayer) l.boxesInto(boxes)
    }
    sharedBoxes.set(cache, { frameNo: cache.frameNo, boxes })
    return boxes
}
