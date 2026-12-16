import { N }               from '../data/n'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { sizeAt }          from './label-geometry'
import { textImage, fontKey, TextImages, iconKey, bitmapGeneration } from './text-image'
import { attrs, setAttr } from '../view/dom-write'
import { GLContext, widthOf } from '../webgl/draw'

export interface EmojiBackgroundLayerArgs extends ILayerArgs
{
    className?:   string,
    emojiLayer?:  string,                   // the emoji layer it lies under: its scale and its emojis' size
    padding?:     number,                   // the disk's radius: half the emoji's larger side times this
    fill?:        (d:N)=> any,              // default: the theme (class emoji-background)
    stroke?:      (d:N)=> any,
}

// A disk with a border under every emoji (the emoji layer's data, centered on the
// node like the emojis), as large as the emoji: the emoji stands out on links and
// cells. Off by default.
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
            fill:        n=> undefined,
            stroke:      n=> undefined,
        }),
        create: (ctx, name, args)=> new EmojiBackgroundLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            EmojiBackgroundLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:EmojiBackgroundLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    private emojiLayer() : any {
        return this.view.layerstack.layers && this.view.layerstack.layers[this.args.emojiLayer]
    }
    private emojiArgs() {
        const layer = this.emojiLayer()
        return layer ? layer.args : {}
    }

    // the radius before the scale: half the larger side of the emoji's bitmap (the
    // emoji layer's, measured once per emoji), times padding
    private radius(group:Element, d:N, e = this.emojiArgs(), images?:TextImages) : number {
        const text = iconKey(d.precalc.icon)
        const layer = this.emojiLayer()
        const className = layer && layer.classOf ? layer.classOf() : (e.className || 'caption')
        const image = !text ? undefined : images ? images.get(group, className, text, true) : textImage(group, className, text, true)
        const half = image ? Math.max(image.w, image.h) / 2 : .025
        return half * this.args.padding
    }
    private images = new TextImages()           // (drawGL: the emojis' bitmaps without the DOM per emoji)

    // WebGL (view.renderer 'webgl'): the disks, as in svg
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group, e = this.emojiArgs(), scale = e.scale
        const images = this.images
        images.begin(g)
        for (const d of layerData(this.view, this.args.data, this)) {
            const paint = gl.styles.paint(g, 'circle', this.args.className, this.args.fill(d), this.args.stroke(d))
            const k = sizeAt(this.view, scale, d) * 2, sw = widthOf(paint.width, 1)
            b.disk(d.cache.re, d.cache.im, this.radius(g, d, e, images) * k, paint.fill, paint.stroke, paint.px ? sw : sw * k, paint.px)
        }
        return false
    }

    // at the node, scaled like the emoji (its scale, draw.label.shrinkAtRim, twice the label size)
    private transform(d:N) : string {
        const k = sizeAt(this.view, this.emojiArgs().scale, d) * 2
        return `translate(${d.cache.re} ${d.cache.im}) scale(${k})`
    }

    private attach() {
        const $this = this
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> layerData(this.view, this.args.data, this),
            name:              this.name,
            className:         this.args.className,
            elementType:       'circle',
            // the radius for the svg's font now (the emoji's bitmap, fontKey); again when it
            // changed (a window resize)
            create:            s=> s.each(function(d:N) { this.__font = fontKey(this.parentNode) + bitmapGeneration(); this.__icon = d.precalc.icon; setAttr(this, 'r', $this.radius(this.parentNode, d)) })
                                    .style("fill",   d=> this.args.fill(d))
                                    .style("stroke", d=> this.args.stroke(d)),
            updateColor:       s=> s,
            updateTransform:   s=> {
                                    const first = s.node(), font = first ? fontKey(first.parentNode) + bitmapGeneration() : ''
                                    return s.each(function(d:N) { if (this.__font !== font || this.__icon !== d.precalc.icon) { this.__font = font; this.__icon = d.precalc.icon; setAttr(this, 'r', $this.radius(this.parentNode, d)) } })
                                            .call(s=> attrs(s, "transform", d=> this.transform(d)))
                                },
        })
    }
}
