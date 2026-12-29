import { IUnitDisk }   from './unitdisk'
import { ILayer, LayerContext, FrameReason } from './layer'
import { LayerSpec }   from '../config/schema'
import { mergeInto }   from '../config/resolve'
import { layerTypes, defaultLayers, layerTypeName } from '../layers'
import { planes, planeOf, compositedPlanes, compositing } from './planes'
import { WebGLRenderer, ClipShapeCache, ClipShape } from '../webgl/renderer'
import { GPUTree, gpuProjection } from '../webgl/gpu-tree'
import type { GLContext } from '../webgl/draw'

export interface LayerStackArgs
{
    parent,
    unitdisk: IUnitDisk
}

// The layers of a unit disk, built from the model's layer specs (layers.stack,
// layerOptions), grouped in compositor planes, drawn by frame(reason).
export class LayerStack
{
    args:         LayerStackArgs
    mainSvgGroup: any
    planes:       { [key:string]: any }       // compositor planes (see planes.ts)
    layers:       { [key:string]: ILayer }
    d3meta
    // the WebGL renderer (view.renderer 'webgl') and the layers it draws, in stack order
    gl:           WebGLRenderer | null = null
    glLayers:     ILayer[] = []
    // counts the frames drawn, whatever their reason: what a layer does once per frame, when
    // another layer reads it before it draws itself
    frameCount = 0
    private clipCache = new ClipShapeCache()  // the plane's clip shape for drawGL, kept between frames
    gpuTree:      GPUTree | null = null       // view.webgl.nodes 'all'

    public update = {
        parent: ()=> this.updateLayers(),
        data:   ()=> this.frame('data'),
        pathes: ()=> this.frame('style'),
    }

    constructor(args: LayerStackArgs)
    {
        this.args = args
        this.mainSvgGroup = this.args.parent.append('g')
        this.updateLayers()
    }

    private context() : LayerContext {
        const ud = this.args.unitdisk
        return {
            parent:     this.mainSvgGroup,
            layerstack: this,
            unitdisk:   ud,
            hypertree:  ud.view.hypertree,
            model:      ud.args.model,
            cache:      ud.cache,
            projection: ud.args.projection,
        }
    }

    /**
     * A layer from a spec: the type's defaults, the spec's options, the model's
     * layerOptions[name]. A string is the name of a default layer (its spec).
     */
    private createLayer(spec:LayerSpec | string | ((ctx, ud)=> ILayer), layerOptions:{ [name:string]: any }) : ILayer | undefined {
        const ctx = this.context()
        if (typeof spec === 'string') {
            const name = spec
            spec = defaultLayers().find(s=> s.name === name)
            if (!spec) { console.warn(`d3-hypertree: no default layer ${name}`); return undefined }
        }
        if (typeof spec === 'function') {            // an own layer, created by a function
            const layer = spec(ctx, this.args.unitdisk)
            const options = layerOptions[layer.name]
            if (options && options.removed) return undefined
            if (options) mergeInto(layer.args, options)
            return layer
        }
        const name = spec.name || spec.type
        const options = layerOptions[name]
        // (the layer's option type over the spec's: layers/index.ts layerTypeName)
        const type = layerTypes[layerTypeName(spec, options)]
        if (!type) { console.warn(`d3-hypertree: unknown layer type ${spec.type} (layer ${name})`); return undefined }
        if (spec.removed || (options && options.removed)) return undefined
        const args = mergeInto({}, type.defaults(ctx))
        if (spec.data !== undefined) args.data = spec.data
        mergeInto(args, spec.options)
        mergeInto(args, options)
        return type.create(ctx, name, args)
    }

    private updateLayers() : void
    {
        this.layers = {}
        const model = this.args.unitdisk.args.model
        const layerOptions = model.layers.options || {}
        for (const spec of <any[]>model.layers.stack) {
            const layer = this.createLayer(spec, layerOptions)
            if (layer) this.layers[layer.name] = layer
        }

        // one group per compositor plane, the layer groups in their plane (in order)
        this.mainSvgGroup.selectAll('*').remove()
        this.planes = {}
        for (const plane of planes) {
            const g = this.mainSvgGroup.append('g').attr('class', `plane plane-${plane}`)
            if (compositing.mode === 'planes' && compositedPlanes.includes(plane))
                g.style('will-change', 'transform')
            this.planes[plane] = g
        }
        for (var l in this.layers) {
            const layer = this.layers[l]
            layer.view.parent = this.planes[planeOf(layer)]
            layer.update.parent()
        }
        this.setupGL()
        this.showTree(!this.args.unitdisk.view.hypertree.treeHidden)
    }

    /**
     * view.renderer 'webgl': one canvas under the svg, the layers that can draw themselves
     * there (ILayer.drawGL) drawn by it, the others stay in the svg above. Without WebGL2
     * the svg draws everything (a warning). A lost context the browser gives back, or a page
     * visible again with the context still lost: built here again, a new renderer with all
     * its WebGL objects.
     */
    private setupGL() {
        const ud = this.args.unitdisk, svg = <SVGSVGElement>ud.view.parent, container = svg && svg.parentElement
        const old = container && container.querySelector(':scope > canvas.hypertree-webgl')
        if (old) { const r = (old as any).__renderer; if (r) r.destroy(); else old.remove() }
        this.gl = null
        this.glLayers = []
        this.gpuTree = null
        if (ud.args.model.view.renderer !== 'webgl' || !container) return
        const gl = WebGLRenderer.create(container, svg)
        if (!gl) { console.warn('d3-hypertree: no WebGL2, view.renderer webgl falls back to svg'); return }
        ;(gl.canvas as any).__renderer = gl
        gl.onNeedsFrame = ()=> ud.view.hypertree.frames.request('style')
        // (a data frame: when the new renderer cannot be made, the svg draws the layers the
        // canvas drew and needs their elements)
        gl.onNeedsRebuild = ()=> { this.setupGL(); ud.view.hypertree.frames.request('data') }
        this.gl = gl
        this.glLayers = Object.values(this.layers).filter(l=> typeof l.drawGL === 'function' && (!l.canDrawGL || l.canDrawGL()))
    }

    // the WebGL layers' frame: all of them, every frame (the canvas is cleared)
    private drawGL(reason:FrameReason, timings:number[], names:string[]) {
        const gl = this.gl, ud = this.args.unitdisk, ht = ud.view.hypertree
        if (!gl.begin(<any>this.mainSvgGroup.node())) return
        const svg = <SVGSVGElement>ud.view.parent
        const clip = this.clipCache.get(svg, 'circle-clip' + ud.args.model.view.clipRadius)
        // a layer (or a part of one) as one group with its svg group's CSS opacity
        // (#path-arcs, #stem-path: .3), as svg composites it: drawn into a texture, laid
        // over the canvas once (WebGLRenderer.beginGroup)
        // (a part of a layer: flushed with the clip shape, the stem's path is clipped)
        const group = (g:Element | null, draw:()=> void)=> {
            const o = g ? gl.styles.groupOpacity(g) : 1
            if (!(o < 1)) { draw(); return }
            gl.flush(clip)                  // what the layer drew before: outside the group
            draw()
            composite(o, clip)
        }
        // the batch drawn as one group with opacity o: the texture only when there is
        // something to draw (no path: no texture, no full-screen quad)
        const composite = (o:number, c:ClipShape | null)=> {
            const own = o < 1 && !gl.batch.empty && gl.beginGroup(o)
            gl.flush(c)
            if (own) gl.endGroup()
        }
        const ctx:GLContext = { batch: gl.batch, styles: gl.styles, svg, reason, gpu: null, group, flush: ()=> gl.flush(null) }
        // the texts' bitmaps: a budget for new ones per frame (text-atlas.ts)
        const texts = gl.batch.textAtlas
        if (texts) texts.begin()
        // view.webgl.nodes 'all': the whole tree on the GPU (the disk and the rectangle;
        // another projection: the filtered nodes), its base again when needed
        const proj = ud.args.model.view.webgl.nodes === 'all' && ht.data ? gpuProjection(ud.args.projection) : null
        if (proj) {
            const s = ud.args.transformation.state
            if (!this.gpuTree) this.gpuTree = new GPUTree(gl)
            this.gpuTree.prepare(ht.data, s.λ, s.P, s.θ, λ=> ht.layout.place(ht.data, λ), reason === 'data', ht.layout.origin)
            ctx.gpu = { tree: this.gpuTree, root: ht.data, P: s.P, θ: s.θ, proj, clip }
        }
        const animating = ht.isAnimationRunning(), treeHidden = ht.treeHidden
        // the tree hidden (showTree, api.startAfter: only the disk is drawn): a layer's batch
        // is still built and drawn into a group's texture that is dropped, nothing reaches
        // the canvas. So the first visible frame finds the style probes answered, the buffers
        // grown, the programs and the texture used and the code warm: until 2026-12-02 the
        // layers were skipped while hidden, and the first frame after the loading screen
        // took four times as long as the next (a clade page on a phone: 80 ms, the WebGL
        // layers 47 of them). Not with the GPU tree, which draws directly.
        const warm:GLContext = { ...ctx, group: (_g, draw)=> draw(), flush: ()=> {} }
        for (const layer of this.glLayers) {
            if (layer.args.hidden || (animating && layer.args.hideOnDrag)) continue
            if (treeHidden && planeOf(layer) !== 'disk') {
                if (!ctx.gpu) {
                    layer.drawGL(warm)
                    if (gl.beginGroup(.5)) { gl.flush(clip); gl.abortGroup() } else gl.batch.clear()
                }
                continue
            }
            const t0 = performance.now()
            // (a layer whose group has an opacity draws only into the batch; the layers that
            // draw on the GPU directly, links and nodes with the GPU tree, have none)
            const g = (<any>layer).d3updatePattern && (<any>layer).d3updatePattern.group
            const clipped = layer.drawGL(ctx)
            composite(g ? gl.styles.groupOpacity(g) : 1, clipped ? clip : null)
            timings.push(performance.now() - t0)
            names.push(layer.name)
        }
        // texts over the budget: drawn in the next frame; while the view moves that comes anyway
        // (a frame asked for here ran the whole frame, the filter too, between the gesture's
        // frames: 2026-12-27 a phone's main thread 98 instead of 43 ms per drag frame)
        if (texts && texts.missed && !animating) ht.frames.request('style')
    }

    /**
     * The tree shown or hidden, the disk always shown: every plane but the disk's (the
     * content and the overlay with the mouse capture: a hidden tree is not dragged).
     * Hypertree api.startAfter: nothing of the tree until the application says so.
     */
    public showTree(on:boolean) {
        for (const plane of planes) if (plane !== 'disk' && this.planes[plane])
            this.planes[plane].style('visibility', on ? null : 'hidden')
        // the canvas: drawn again with or without the tree's layers
        if (this.gl) this.args.unitdisk.view.hypertree.frames.request('style')
    }

    /**
     * Draws the frame: every layer that needs the reason ('data': the visible set may
     * have changed, 'transform': positions changed, 'style': the hover and selection
     * state changed). A layer declares its needs (default: data and transform).
     */
    public frame(reason:FrameReason) {
        this.frameCount++
        const timings = [], names = []
        const gl = this.gl ? new Set(this.glLayers) : null
        for (var l in this.layers) {
            const layer = this.layers[l]
            if (gl && gl.has(layer)) continue           // drawn by the WebGL renderer below
            const needs = layer.needs || ['data', 'transform']
            if (!needs.includes(reason)) continue
            const t0 = performance.now()
            if (reason === 'style') layer.update.style()
            else layer.update.data()
            timings.push(performance.now() - t0)
            names.push(layer.name)
        }
        if (gl) this.drawGL(reason, timings, names)
        this.d3meta = { Δ:timings, names:names }
    }
}
