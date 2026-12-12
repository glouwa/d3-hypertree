import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { attrs, setAttr }  from '../view/dom-write'
import { sizeAt, offsetFactor } from './label-geometry'
import { textImage, prepareTextImages, fontKey, TextImages, LINUX } from './text-image'
import { GLContext }       from '../webgl/draw'

export interface EmojiLayerArgs extends ILayerArgs
{
    className?:  string,
    offset?:     (d:N, i?, v?)=> C,     // the offset of the emoji's middle from its node (default: none)
    // the emoji's size (twice the label font) times this, a constant or a function of the
    // node (bound to the data; default 1), times draw.label.shrinkAtRim
    scale?:      number | ((n:N)=> number),
}

// The emojis (precalc.icon, set in data.initBFS) centered on their node, every one the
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
    }

    // the class the bitmaps are measured and drawn in: caption-icon (the emoji font) on Linux and Android
    private classOf() : string { return this.args.className + (LINUX ? ' caption-icon' : '') }

    /**
     * The bitmaps of these nodes' emojis made before they are drawn (prepareTextImages;
     * Hypertree api.prepareImages). onProgress(0..1). Resolved with the bitmaps' URLs
     * (WebGL makes its textures of them before the tree is shown).
     */
    public async prepareImages(nodes:N[], onProgress?:(f:number)=> void) : Promise<string[]> {
        const group = this.view.parent && this.view.parent.node()
        if (!group) return []
        const className = this.classOf(), texts = nodes.map(d=> d.precalc.icon).filter(t=> t)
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
            const image = images.get(g, className, d.precalc.icon, true)
            if (!image) return
            const p = this.place(d, i, v)
            b.sprite(image.href, p.x + p.k * image.x, p.y + p.k * image.y, p.k * image.w, p.k * image.h)
        })
        return false
    }

    private attach() {
        const offset = (d, i, v)=> this.transform(d, i, v)
        const className = this.classOf()
        // the bitmap and its size for the svg's font now (fontKey); again when it changed
        const setImage = (el:any, d:N, font:string)=> {
            const image = textImage(el.parentNode, className, d.precalc.icon, true)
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
    }
}
