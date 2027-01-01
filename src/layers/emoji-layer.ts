import { N }               from '../data/n'
import { C }               from '../geometry/hyperbolic-math'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { attrs, styles, setAttr } from '../view/dom-write'
import { LabelTransitions } from './label-transition'
import { iconSizeAt, offsetFactor, Box } from './label-geometry'
import { textImage, prepareTextImages, fontKey, TextImages, LINUX, classFamily, emojisFontCannotDraw, iconKey, isImageKey, onIconImage, bitmapGeneration } from './text-image'
import { GLContext }       from '../webgl/draw'
import type { ShrinkAtRim } from '../config/schema'
import type { IconSize }   from './caption-px'

export interface EmojiLayerArgs extends ILayerArgs
{
    className?:  string,
    offset?:     (d:N, i?, v?)=> C,     // the offset of the emoji's middle from its node (default: none)
    // an icon's size in the middle of the disk: the font size its emoji is drawn with (an image
    // icon is as large as an emoji), as a CSS size ('24px', '1.5rem': resolved in the tree's
    // element), or a function giving one per node (some icons larger; its second argument as
    // draw.label.fontSize's). Its own size on the screen: the label font, the projection and
    // the tree's size do not change it, the rim shrink (shrinkAtRim) does
    size?:       IconSize,
    // the emojis, and the disks under them (emoji-backgrounds), toward the rim
    // (shrink-at-rim.ts); null: draw.label.shrinkAtRim
    shrinkAtRim?: ShrinkAtRim | null,
    // the page's emoji font (the class caption-icon) instead of the system's: 'always',
    // 'missing' (only when the system's cannot draw one of the tree's emojis), null (never),
    // or a function of the tree's distinct emojis (default: 'always' on desktop Linux, else null)
    fontFallback?: 'always' | 'missing' | ((emojis:string[])=> boolean) | null,
    // ms of fading in and out when an icon appears or disappears, as the labels do (0: at once)
    transition?: number,
}

// The emojis (precalc.icon, set in data.initBFS; an emoji or an image { href }) centered on their node, every one the
// layer's data holds (no label choice). Each distinct emoji is drawn once as a bitmap
// (text-image.ts) and reused: svg <image> elements, WebGL sprites. Emoji glyphs as svg
// text would be rasterized again on every update.
//
// Appearing and disappearing (option transition, label-transition.ts): an icon that is shown
// fades in; one no longer shown fades out and is drawn until it is gone. Where: at its node
// while that is drawn (the icon lost its room, filter.icons); when its node is no longer
// drawn (the frame no longer places it), at the offset from its parent it had when it was last
// shown, as long as the parent is drawn; without the parent it is gone at once. The disks under
// the icons (emoji-backgrounds) fade and move with them: leaving, opacityOf, centerOf.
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
            // (twice the default label font)
            size:       '24px',
            shrinkAtRim: null,
            fontFallback: LINUX ? 'always' : null,
            transition: 0,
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
    public classOf() : string {
        // (the string kept: built anew per call, every bitmap lookup hashed it again)
        const own = this.args.className
        if (!this.fallback()) return own
        if (this.fallbackOf !== own) { this.fallbackOf = own; this.fallbackClass = own + ' caption-icon' }
        return this.fallbackClass
    }
    private fallbackOf:string | undefined
    private fallbackClass = ''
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

    // the size: the option size in the units of the disk (iconSizeAt, with the rim factor: the
    // layer's shrinkAtRim, else draw.label's), the scale of the bitmap, which is one em of its font
    private place(d:N, i?, v?) : { x:number, y:number, k:number } {
        const own = this.args.shrinkAtRim
        const delta = this.args.offset(d, i, v), f = offsetFactor(this.view, d, own), c = this.centerOf(d)
        return { x: c.re + delta.re*f, y: c.im + delta.im*f, k: iconSizeAt(this.view, d, this.args.size, own) }
    }
    private transform(d:N, i?, v?) : string {
        const p = this.place(d, i, v)
        return ` translate(${p.x} ${p.y}) scale(${p.k})`
    }
    // the layer's data: its channel or function
    private items() : N[] { return typeof this.args.data === 'function' ? (<any>this.args.data)(this) || [] : layerData(this.view, this.args.data) }

    // --- option transition: icons fading in and out ---
    private transitions = new LabelTransitions(
        ()=> this.args.transition,
        // (a frame of the tree: the disks under the icons are drawn again with them)
        ()=> this.view.hypertree.frames.request('style'),
        ()=> !!this.d3updatePattern && !this.args.hidden,
        ()=> this.view.hypertree.isAnimationRunning(),
        // while the tree is hidden (api.startAfter) nothing fades: the layer is drawn for its
        // warm-up with every icon, before filter.icons chooses (filter/icons.ts). The first
        // picture shows the chosen ones opaque and none of the others (without this the ones
        // without room stood there opaque and faded out)
        ()=> this.view.hypertree.treeHidden)
    // a shown icon's offset from its parent in its last frame (view coordinates): where it
    // fades out when its node is no longer drawn
    private offsets = new WeakMap<N, { x:number, y:number }>()
    private shown:N[] = []           // this frame's icons: the data, then the ones fading out
    private gone:N[] = []            // the ones fading out alone
    private steppedAt = -1           // the frame (the layer stack's count) whose step the transition took
    /** Whether icons fade in and out (option transition). */
    public fades() : boolean { return this.args.transition > 0 }
    // This frame's step of the transition, once per frame of the layer stack whoever asks first
    // (the disks' layer lies under this one and draws before it).
    private step() : void {
        const frame = this.view.layerstack.frameCount
        if (this.steppedAt === frame) return
        this.steppedAt = frame
        const items = this.items(), frameNo = this.view.cache.frameNo
        const drawn = (n:N)=> n.shownAt === frameNo && !n.outOfView
        // (an icon fading out stays while its node is drawn, or its parent with an offset to go by)
        const all = this.transitions.advance(items, n=> drawn(n) || (!!n.parent && drawn(n.parent) && this.offsets.has(n)))
        this.shown = all
        this.gone = all.length > items.length ? all.slice(items.length) : NONE
        for (const n of items) {
            const p = n.parent
            if (!p || p.shownAt !== frameNo) continue
            let o = this.offsets.get(n)
            if (!o) this.offsets.set(n, o = { x: 0, y: 0 })
            o.x = n.cache.re - p.cache.re
            o.y = n.cache.im - p.cache.im
        }
        this.transitions.finish()
    }
    // the icons to draw: the layer's data, with a transition also the ones fading out
    private drawn() : N[] {
        if (!this.fades()) return this.items()
        this.step()
        return this.shown
    }
    /** The icons that fade out in this frame: no longer in the layer's data, still drawn (none without a transition). */
    public leaving() : N[] {
        if (!this.fades()) return NONE
        this.step()
        return this.gone
    }
    /** An icon's opacity in this frame, 0 … 1 (1 without a transition). */
    public opacityOf(d:N) : number { return this.fades() ? this.transitions.opacity(d) : 1 }
    /**
     * The middle of a node's icon in this frame (view coordinates): its node's place; one
     * fading out whose node is no longer drawn: at its last offset from its parent.
     */
    public centerOf(d:N) : C {
        if (!this.fades() || d.shownAt === this.view.cache.frameNo) return d.cache
        const o = this.offsets.get(d), p = d.parent
        return o && p && this.transitions.fading(d) === 'out' ? { re: p.cache.re + o.x, im: p.cache.im + o.y } : d.cache
    }

    // WebGL (view.renderer 'webgl'): the same bitmaps as sprites
    public canDrawGL() : boolean { return true }
    private images = new TextImages()
    public drawGL(gl:GLContext) : boolean {
        const b = gl.batch, g = this.d3updatePattern.group, className = this.classOf(), images = this.images
        images.begin(g)
        const fades = this.fades()
        this.drawn().forEach((d:N, i:number, v:N[])=> {
            const image = images.get(g, className, iconKey(d.precalc.icon), true)
            if (!image) return
            const p = this.place(d, i, v)
            b.sprite(image.href, p.x + p.k * image.x, p.y + p.k * image.y, p.k * image.w, p.k * image.h, fades ? this.transitions.opacity(d) : 1)
        })
        return false
    }

    /**
     * The icons this layer draws in this frame as boxes (center and size, view coordinates;
     * an icon not drawn yet: a square of its size), into `into` by node: what labels
     * keep off (filter.labels.avoidIcons). None while the layer is hidden.
     */
    private boxImages = new TextImages()
    public boxesInto(into:Map<N, Box>) : void {
        if (this.args.hidden || (this.args.hideOnDrag && this.view.hypertree.isAnimationRunning())) return
        const g = this.d3updatePattern && this.d3updatePattern.group, className = this.classOf()
        if (g) this.boxImages.begin(g)
        this.items().forEach((d:N, i:number, v:N[])=> {
            const image = g ? this.boxImages.get(g, className, iconKey(d.precalc.icon), true) : undefined
            const p = this.place(d, i, v)
            const w = image ? image.w : 1, h = image ? image.h : 1
            into.set(d, { x: p.x + p.k * (image ? image.x + w/2 : 0), y: p.y + p.k * (image ? image.y + h/2 : 0), w: p.k * w, h: p.k * h })
        })
    }

    private attach() {
        const offset = (d, i, v)=> this.transform(d, i, v)
        // the bitmap and its box (in em of its font) for the svg's font now (fontKey), the class
        // (classOf, a new tree may decide another) and the node's icon; again when one of them changed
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
            data:              ()=> this.drawn(),
            name:              this.name,
            className:         this.args.className,
            elementType:       'image',
            create:            s=> { const font = fontOf(s.node() && s.node().parentNode); return s.each(function(d) { setImage(this, d, font) }) },
            updateColor:       s=> s,
            updateTransform:   s=> {
                                    const first = s.node(), font = first ? fontOf(first.parentNode) : ''
                                    return s.each(function(d) { if (this.__font !== font || this.__icon !== d.precalc.icon) setImage(this, d, font) })
                                            .call(s=> attrs(s, "transform", offset))
                                            // (fading in or out: the opacity; opaque: no style)
                                            .call(s=> styles(s, 'opacity', (d:N)=> this.fades() ? this.transitions.opacityStyle(d) : null))
                                }
        })
    }
}

const NONE:N[] = []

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
