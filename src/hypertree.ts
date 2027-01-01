import { HTML }                from './util/ducd'
import { HypertreeArgs, ModelOverlay, Effect } from './config/schema'
import { Provenance }          from './config/resolve'
import { LayerContext }        from './view/layer'
import { Projection }          from './projection/projection'
import { N, nodeFlags }        from './data/n'
import { forgetNodeKeeps }     from './filter/keep'
import { pathOf, nodeAt }      from './data/children-order'
import { Path }                from './state/path'
import { Layout }              from './layout/layout-types'
import { createTransformation } from './navigation/transformation'
import { originOf, setOrigin, rootView } from './navigation/origin'
import { overview, OverviewOptions, OverviewView } from './layout/overview'
import { C }                   from './geometry/hyperbolic-math'
import { IUnitDisk, UnitDisk } from './view/unitdisk'
import { measureLabels, rescaleLabels } from './layers/label-measure'
import { sizeCaptions, watchCaptionSize } from './layers/caption-px'
import { Transition }          from './interaction/animation'
import * as selection          from './state/selection'
import { Highlight }           from './state/highlight'
import { FrameScheduler }      from './view/frame-scheduler'
import { HypertreeState, createState } from './state/model-state'
import * as lifecycle          from './tree/lifecycle'
import * as configure          from './tree/configure'
import * as animation          from './tree/animation'
import { bitmapGeneration }   from './layers/text-image'

export { Transition, Frame } from './interaction/animation'

/** An overlay with the name it gets in the provenance (a preset, the application). */
export interface NamedOverlay { name:string, overlay:ModelOverlay }

const grad = [255,96,36,0]
const bubbleSvgDef =
    `<defs>
        <radialGradient id="exampleGradient">
            <stop offset="58%"  stop-color="rgb(${grad[0]},${grad[0]},${grad[0]})" stop-opacity=".15"/>
            <stop offset="92%"  stop-color="rgb(${grad[1]},${grad[1]},${grad[1]})" stop-opacity=".15"/>
            <stop offset="98%"  stop-color="rgb(${grad[2]},${grad[2]},${grad[2]})" stop-opacity=".15"/>
            <stop offset="100%" stop-color="rgb(${grad[3]},${grad[3]},${grad[3]})" stop-opacity=".15"/>
        </radialGradient>
    </defs>`

const hypertreehtml =
    `<div class="unitdisk-nav">
        <svg width="100%" height="100%" preserveAspectRatio="xMidYMid meet" viewBox="-0 0 1000 1000">
            ${bubbleSvgDef}
        </svg>
    </div>`


/**
 * The hypertree: wires the stages (config, data, layout, filter, projection, layers,
 * interaction, animation) and exposes the api.
 *
 * Configuration: the model given to the constructor is an overlay over the defaults
 * (config/schema.ts); args is the resolved model, provenance says where each value
 * came from, configure() changes options at runtime.
 */
export class Hypertree
{
    args           : HypertreeArgs             // the resolved model
    // the state (the view, the selections, the paths, the traces, the weight filter's
    // factor): what the user and the filter change, apart from the configuration
    // (state/model-state.ts); configure and reconfigure leave it as it is
    readonly state : HypertreeState = createState()
    provenance     : Provenance                // option path -> 'defaults' | 'app' (or the stack's names) | 'configure'
    projection     : Projection                // view.projection
    /** @internal */
    layout         : Layout                    // layout.* (layout/layout-types.ts), created again when a layout option changes
    data           : N
    langMap        : {}

    /** @internal the element and the tree's own html in it (applications: ht.element) */
    view_: {
        parent         : HTMLElement,
        html?          : HTMLElement,
    }

    /** @internal */
    unitdisk       : IUnitDisk
    /** @internal */
    transition     : Transition
    /** @internal */
    log            = []

    /** @internal */
    modelMeta
    /** @internal */
    langMeta
    /** @internal */
    layoutMeta

    initPromise : Promise<void>
    /** @internal */
    isInitializing = false

    /** @internal */
    lastCenterNode = undefined

    // the highlighted node (state/highlight.ts, interaction.highlight.node): offered by
    // the mouse (interaction-layer.ts) or the center node (update.centernode)
    /** @internal */
    public highlighting = new Highlight(this)

    // at most one frame per browser frame: the pointer, the wheel, the animations, the
    // weight filter and the highlight ask here (view/frame-scheduler.ts)
    /** @internal */
    public frames = new FrameScheduler((reason, keepInView)=> { if (this.unitdisk) this.unitdisk.frame(reason, keepInView) })
    /** the highlighted node (undefined: none) */
    public get highlighted() : N | undefined { return this.highlighting.node }

    /**
     * @param args  the application's overlay over the defaults, or a stack of named
     *              overlays [{ name, overlay }] applied in order (the name goes into
     *              the provenance; e.g. presets and the application's own options)
     */
    /**
     * Resolved when the start animation (navigation.start overview, view or node: zoomed up, then moved to
     * the start view) is done; right after initPromise with start fit.
     */
    startPromise : Promise<void>

    /** The element the tree was created in (the constructor's parent). */
    public get element() : HTMLElement { return this.view_.parent }

    constructor(view:{ parent:HTMLElement }, args:ModelOverlay | NamedOverlay[]) {
        this.view_ = view
        // (setModel also starts the start animation, startPromise; first, then the label
        // size: its frame would show the full tree before it shrinks to a point)
        this.initPromise = this.api.setModel(args)
        // draw.label.fontSize: the labels in screen pixels (layers/caption-px.ts)
        this.initPromise.then(()=> sizeCaptions(this), ()=> {})
        watchCaptionSize(this)
    }

    // the start view of the tree (navigation.start), computed once per tree
    // (api.overview lays the tree out several times)
    /** @internal */
    startView_ : animation.StartView | null = null
    // the zoom findInitλ found for the tree (the view of start fit)
    /** @internal */
    initλ : number

    /**
     * The start view { node, P, λ }: the node shown at P at the zoom λ (node undefined: P is
     * where the root is shown). navigation.start: overview api.overview(), view its { path,
     * P, λ }, node its node in the middle, fit the view the tree started with (its position,
     * the zoom of the initialization). Computed once per tree.
     */
    public startView() : animation.StartView { return animation.startView(this) }

    /** @internal tree/animation.ts */
    public playStart() : Promise<void> { return animation.playStart(this) }

    // what the start waits for (api.startAfter), per setModel
    /** @internal */
    startHolds : Promise<any>[] = []
    /** @internal the tree invisible until the holds are done, then its first frame of the start */
    public async waitForStart() : Promise<void> {
        const holds = this.startHolds
        if (!holds.length) return
        this.setTreeHidden(true)
        // the start view now, while the holds (e.g. a loading screen) still run: api.overview
        // lays the tree out several times (about 120 ms for 50 000 nodes on a desktop); until
        // 2026-12-01 computed in showStartPoint, after the loading screen was gone
        animation.startView(this)
        await Promise.all(holds)
        animation.showStartPoint(this)
        this.setTreeHidden(false)
    }
    // the tree hidden, the disk (its background) shown: the layer stack's planes but the
    // disk's (view/layerstack.ts; also a layer stack built while it is hidden)
    /** @internal */
    treeHidden = false
    /** @internal */
    public setTreeHidden(on:boolean) {
        this.treeHidden = on
        if (this.unitdisk && this.unitdisk.layerStack) this.unitdisk.layerStack.showTree(!on)
    }

    /** @internal tree/lifecycle.ts */
    public loadModel(model:ModelOverlay | NamedOverlay[]) : Promise<void> { return lifecycle.loadModel(this, model) }

    public api = {
        /**
         * A new model (the data included): a new tree. Its navigation starts anew: P and λ
         * of the new tree's start (resetData, findInitλ), and with start overview, view or node
         * its start animation (startPromise, set anew on every call). Resolved when the
         * tree is initialized (not waiting for the start animation).
         */
        setModel: (model:ModelOverlay | NamedOverlay[])=> {
            const init = this.loadModel(model)
            this.startHolds = []
            this.startPromise = init.then(()=> this.waitForStart()).then(()=> this.playStart())
            this.startPromise.catch(()=> {})              // a failed load: reported by init
            return init
        },
        /** @internal the loaders by their callbacks (tree/lifecycle.ts); applications: setLanguage, setModel */
        setLangloader: (ok, err, ll)=> lifecycle.setLangloader(this, ok, err, ll),
        /** @internal */
        setDataloader: (ok, err, dl)=> lifecycle.setDataloader(this, ok, err, dl),
        /**
         * Another language: the loader of the labels (lang.loader, e.g. fromLangFile) set and
         * run. The tree and the view stay; resolved when the labels are drawn.
         */
        setLanguage: (loader)=> new Promise<void>((ok, err)=> {
            if (!this.data) { this.args.lang.loader = loader; ok(); return }
            lifecycle.setLangloader(this, ok, err, loader)
        }),
        // the selection (state/selection.ts): interaction.selection.mode decides
        toggleSelection: (n:N)=> selection.select(this, n, !this.state.selections.includes(n)),
        select:          (n:N)=> selection.select(this, n, true),
        deselect:        (n:N)=> selection.select(this, n, false),
        clearSelection:  ()=> selection.clearSelection(this),
        setPathHead: (pathType:Path, n:N)=> {
            if (!this.isInitializing && !this.isAnimationRunning()) {
                selection.setPathHead(this, pathType, n)
                this.update.pathes()
            }
        },
        selectQuery: (query:string, prop?:string)=> selection.selectQuery(this, query),
        /**
         * After a change of what a node is in its precalc while the tree runs (label,
         * labelOnHover, icon, imageHref, clickable): its flags again (data/n.ts nodeFlags; all
         * nodes without an argument) and a frame. The tree sets them itself when it is
         * initialized and when the labels are (data.initBFS, lang.initBFS, setLanguage).
         */
        refreshNodeFlags: (n?:N)=> {
            if (!this.data) return
            if (n) n.flags = nodeFlags(n)
            else this.data.each((m:N)=> { m.flags = nodeFlags(m) })
            // (filter.nodes.keep as a function may read what changed: its factors again)
            forgetNodeKeeps(this.data)
            this.update.data()
        },
        gotoHome: ()=>     new Promise((ok, err)=> this.animateTo(ok, err, { re:0, im:0 }, null)),
        /**
         * The tree waits for this promise before it shows anything and plays its start
         * animation (navigation.start overview, view or node), e.g. until a loading screen is gone:
         * `ht.api.startAfter(loadingScreenGone)`, right after the constructor or setModel (for
         * that tree). Until then the tree is invisible, its disk stays (it is laid out and measured
         * as usual). A rejected promise counts as done.
         */
        // (the tree hidden at once: also the frames while the data loads and the tree is
        // initialized draw nothing of it; until 2026-12-01 hidden only after init, its
        // cells and links flashed up behind a loading screen)
        startAfter: (p:Promise<any>)=> { this.startHolds.push(Promise.resolve(p).catch(()=> {})); this.setTreeHidden(true) },
        /** Animates to the start view (startView(): navigation.start), e.g. for a home button. */
        gotoStart: ()=>    { const v = this.startView(); return new Promise((ok, err)=> animation.animateToStart(this, ok, err, v, v.λ)) },
        /**
         * Animates a node to the center. Its path from the root is laid out at the current
         * zoom first (the layout is computed lazily, for visible nodes only), so a node that
         * was never visible can be the target (e.g. a search result).
         */
        gotoNode: (n:N)=> new Promise((ok, err)=> animation.animateToNode(this, ok, err, n)),

        /**
         * Animates to a view: goto(P, λ) the root shown at the disk position P, at the zoom λ
         * (null: kept); goto({ node | path, P, λ }) the node (or the node at the path of child
         * indices, pathOf) shown at P (default the middle), e.g. a view saved with view().
         * A path that names no node: rejected.
         */
        goto: (p:C | animation.ViewTarget, l?:number | null)=> new Promise<void>((ok, err)=> {
            if ((<C>p).re !== undefined) { this.animateTo(ok, err, <C>p, l); return }
            const v = <animation.ViewTarget>p
            const λ = v.λ !== undefined && v.λ !== null ? v.λ : l !== undefined ? l : null
            const P = v.P || { re: 0, im: 0 }
            // (no node: P is where the root is shown, as goto(P, λ); e.g. api.overview()'s { P, λ })
            if (v.node === undefined && v.path === undefined) { this.animateTo(ok, err, P, λ); return }
            const n = v.node || nodeAt(this.data, v.path)
            if (!n) { err(new Error(`d3-hypertree: goto: no node at the path [${Array.from(v.path).join(', ')}]`)); return }
            animation.animateToView(this, ok, err, n, P, λ)
        }),
        /**
         * The view, serializable: the node at the center of the layout's coordinates (the
         * origin; at rest the node in the middle) as its path of child indices, where it is
         * shown (P) and the zoom. goto(view) goes back to it, also in another session with the
         * same data. With a node drawn in this frame: the same view as that node's path and the
         * disk position it is shown at (e.g. navigation.start 'node' with P on another page of
         * the same tree, so the node stays where it was).
         */
        view: (n?:N) : animation.TreeView=> {
            const s = this.state.transformation.state
            if (n) { const z = n.cacheDisk || n.cache; return { path: pathOf(n), P: { re: z.re, im: z.im }, λ: s.λ } }
            return { path: pathOf(originOf(this)), P: { re: s.P.re, im: s.P.im }, λ: s.λ }
        },
        /** The path of child indices from the root to n, in the order the data gave ([]: the root). */
        pathOf: (n:N) : number[]=> pathOf(n),
        /** The node at a path of child indices (pathOf); null when there is none. */
        nodeAt: (path:ArrayLike<number>) : N | null=> this.data ? nodeAt(this.data, path) : null,
        /** The first node (breadth first) for which test returns true; null when there is none. Walks the tree: O(N). */
        find: (test:(n:N)=> boolean) : N | null=> {
            let found:N | null = null
            if (this.data) this.data.each((n:N)=> { if (!found && test(n)) found = n })
            return found
        },
        gotoλ:    (l)=>    new Promise((ok, err)=> this.animateToλ(ok, err, l)),
        /**
         * Zooms at a constant speed around the center, λ × rate per second (rate > 1 in,
         * < 1 out), until zoomStop or a zoom bound, e.g. while a zoom button is held. Called
         * again while it runs: the new rate, a pending stop lifted (not queued). Another
         * running animation is stopped; a pointer stops this one.
         */
        zoomStart: (rate:number)=> animation.zoomStart(this, rate),
        /** Ends the zoom of zoomStart now, or afterMs later (e.g. so a short click is a full step). */
        zoomStop:  (afterMs?:number)=> animation.zoomStop(this, afterMs),
        /**
         * A view with a good overview of the tree structure: { P, λ } with the root
         * at the bottom, the main branchings in the middle, the branches filling the
         * disk (layout/overview.ts). Only computes; the view stays.
         */
        overview: (o?:OverviewOptions) : OverviewView=> {
            const state = this.state.transformation.state
            // (searched in the root's coordinates: the layout's origin back at the root
            // meanwhile; the view itself is not touched)
            const origin = this.layout.origin
            this.layout.setOrigin(null)
            let v:OverviewView
            try {
                v = overview(this.data, (n, λ)=> this.layout.place(n, λ), this.args.layout.rootWedge.orientation,
                    state.λ, this.zoomBounds, o)
            }
            finally {
                this.layout.setOrigin(origin)
                this.layout.place(this.data, state.λ)      // the layout of the current view again
            }
            v.P = this.projection.overviewClamp(v.P)            // the root in the picture
            return v
        },
        /** Animates to api.overview(). */
        gotoOverview: (o?:OverviewOptions)=> {
            const v = this.api.overview(o)
            return new Promise((ok, err)=> this.animateTo(ok, err, v.P, v.λ))
        },
        /**
         * Makes the bitmaps the layers draw texts with (the emojis; a text label layer with option asImage) for
         * every node of the tree, before they come into view. Made in a frame instead,
         * the first time a node shows up, one takes 100 to 400 ms on a slow phone and stops
         * a drag. E.g. behind a loading screen:
         * `initPromise.then(()=> ht.api.prepareImages(f=> bar(f)))`. onProgress(0..1);
         * resolved when they are there. The page stays responsive meanwhile.
         * With view.renderer 'webgl' also their textures (decoded and uploaded: the last
         * tenth of the progress), which the canvas otherwise makes when they first show, and
         * the nodes' shape and symbol drawings for the canvas (the nodes layer).
         */
        prepareImages: async (onProgress?:(f:number)=> void) : Promise<void>=> {
            const stack = this.data && this.unitdisk && this.unitdisk.layerStack
            const layers = stack ? Object.values(stack.layers).filter((l:any)=> typeof l.prepareImages === 'function') : []
            const nodes = layers.length ? this.data.descendants() : []
            const gl = stack && stack.gl, share = gl ? .9 : 1
            const hrefs:string[] = [], generation = bitmapGeneration()
            for (let i = 0; i < layers.length; i++)
                hrefs.push(...(await (<any>layers[i]).prepareImages(nodes, f=> { if (onProgress) onProgress(share * (i + f) / layers.length) }) || []))
            if (gl && hrefs.length) await gl.preload(hrefs, f=> { if (onProgress) onProgress(share + (1 - share) * f) })
            // bitmaps a frame drew before their font was there, drawn again: a frame shows them
            if (bitmapGeneration() !== generation && this.data) this.frames.request('style')
            if (onProgress) onProgress(1)
        },
        /**
         * Holds the tree's following of its element's size (the viewBox, the label size, their
         * frames) until resumeResize, e.g. while the application drags a splitter: the browser
         * scales the picture meanwhile. Nothing is queued but the fact that a resize came.
         */
        suspendResize: ()=> { this.resizeSuspended = true },
        /** Ends suspendResize: when the size changed meanwhile, the tree follows it once. */
        resumeResize: ()=> {
            if (!this.resizeSuspended) return
            this.resizeSuspended = false
            if (!this.resizePending) return
            this.resizePending = false
            this.followSize()
        },
        /**
         * The tree follows its element's size now, not when the browser reports the change: for
         * an application that rearranges its page itself (a turned phone, a moved panel) and
         * wants the tree's frame in the same picture as the new page. Called where the page
         * changes (a resize event): the frame is drawn in the next animation frame. Held like
         * every resize while suspendResize holds.
         */
        resize: ()=> { if (!this.resizeHeld()) this.followSize() },
    }
    // the viewBox first, at once; the canvas sized anew and the label size at the next
    // animation frame (which reads the viewBox), one frame for all of it
    private followSize() {
        if (this.onResize) this.onResize()
        const gl = this.unitdisk && this.unitdisk.layerStack && this.unitdisk.layerStack.gl
        if (gl) { gl.viewChanged(); if (this.data && !this.isInitializing) this.frames.request('style') }
        if (this.captionResized) this.captionResized()
    }
    // api.suspendResize: held, and whether a resize came meanwhile
    private resizeSuspended = false
    private resizePending = false
    /** @internal a resize reported now: false, or true when it is held (and noted for resumeResize) */
    public resizeHeld() : boolean {
        if (this.resizeSuspended) this.resizePending = true
        return this.resizeSuspended
    }
    /** @internal api.suspendResize holds now (asked without noting a resize: a layer that draws meanwhile) */
    public isResizeSuspended() : boolean { return this.resizeSuspended }
    /** @internal the label size watcher's report (layers/caption-px.ts watchCaptionSize) */
    captionResized : (()=> void) | null = null

    /** @internal tree/configure.ts */
    public layerContext(model?:HypertreeArgs) : LayerContext { return configure.layerContext(this, model) }
    // the layers' context (configure.ts layerContext): plain members, written when they change
    /** @internal */
    layerCtx : LayerContext | null = null

    /**
     * The complete defaults for this tree: the library's defaults with every default
     * layer's options (what ht.args is without any overlay). For tools that show what a
     * value would be if nothing set it.
     */
    public defaultArgs() : HypertreeArgs { return configure.defaultArgs(this) }

    /**
     * Numbers about the tree as it is drawn now, for a status line or a test: the nodes
     * of the data and the visible ones, the view, the node nearest to the center, and
     * the time each layer took for the last frame (ms).
     */
    public stats() : { nodes:number, visible:number, λ:number, P:C, centerNode:N | undefined, layerMs:{ [layer:string]: number }, frameMs:number } {
        const cache = this.unitdisk && this.unitdisk.cache
        const meta = this.unitdisk && this.unitdisk.layerStack && this.unitdisk.layerStack.d3meta
        const s = this.state.transformation.state
        const layerMs:{ [layer:string]: number } = {}
        if (meta) meta.names.forEach((n:string, i:number)=> { layerMs[n] = meta.Δ[i] })
        return {
            // (the count kept at loading: descendants() builds an array of every node, and a
            // status line asks per frame)
            nodes:      this.data ? this.state.transformation.cache.N || this.data.descendants().length : 0,
            visible:    cache && cache.unculledNodes ? cache.unculledNodes.length : 0,
            λ:          s.λ,
            // (where the root is shown: the view's own P while the root is the origin)
            P:          rootView(this),
            centerNode: cache ? cache.centerNode : undefined,
            layerMs,
            frameMs:    Object.values(layerMs).reduce((a, b)=> a + b, 0),
        }
    }

    /**
     * Changes options at runtime: the overlay is merged into the model and what the
     * changed options affect is updated (config/schema.ts
     * affects: the data, the layout, the label measures, the layer stack, a frame, the
     * styles). The node in the middle of the view stays at its place, as with reconfigure().
     * Returns the effect applied.
     */
    public configure(overlay:ModelOverlay) : Effect { return configure.configure(this, overlay) }

    /**
     * The labels measured again and drawn (the effect 'labels'): after the label line
     * height (ht.state.labelHeight) changed (layers/caption-px.ts sizeCaptions). later: the
     * frame asked of the frame scheduler instead of drawn now (a resize: it may have asked
     * for a transform frame in the same animation frame; one frame draws both). sizeOnly:
     * the same texts at another size (sizeCaptions): their widths are scaled, not measured
     * (layers/label-measure.ts rescaleLabels).
     */
    public remeasureLabels(later = false, sizeOnly = false) : void {
        if (sizeOnly && rescaleLabels(this)) { if (later) this.frames.request('data'); else this.update.data(); return }
        if (!later) { this.applyEffects(['labels']); return }
        this.applyEffect('labels')
        if (this.data) this.frames.request('data')
    }

    /**
     * Replaces the configuration: the model is resolved again from the library defaults
     * and the given overlays (like the constructor), and only what the changed options
     * affect is updated. The data, the view (P, θ, λ, clamped to the new zoom bounds),
     * the selection and the weight filter's state stay. For a configuration that also
     * takes options back (an overlay of another view: what the old one set and the new
     * one does not returns to its default), where configure() can only add.
     * Function values count as unchanged when their source text is the same (presets
     * create them anew); returns the strongest effect.
     */
    public reconfigure(model:ModelOverlay | NamedOverlay[]) : Effect { return configure.reconfigure(this, model) }

    /** @internal tree/configure.ts */
    public settleFilter(paths:string[], effect:Effect) { return configure.settleFilter(this, paths, effect) }

    /** @internal tree/configure.ts */
    public applyEffects(effects:Effect[]) : Effect { return configure.applyEffects(this, effects) }

    /** @internal tree/configure.ts */
    public validateView(paths:string[]) { return configure.validateView(this, paths) }

    /** @internal tree/configure.ts */
    public keepAt(n:N, at:C) { return configure.keepAt(this, n, at) }

    /** @internal tree/configure.ts */
    public updateBounds() { return configure.updateBounds(this) }

    /** @internal tree/configure.ts */
    public applyEffect(effect:Effect) { return configure.applyEffect(this, effect) }


    /** @internal the frames (applications: configure, drawDetailFrame) */
    public update = {
        view: {
            parent:     ()=> this.updateParent(),
            unitdisk:   ()=> this.updateUnitdiskView(),
        },
        data:           ()=> this.unitdisk.update.data(),
        transformation: ()=> this.unitdisk.update.transformation(),
        pathes:         ()=> this.unitdisk.update.pathes(),
        centernode:     (centerNode)=> {
            if (this.lastCenterNode && this.lastCenterNode.mergeId == centerNode.mergeId)
                return

            this.lastCenterNode = centerNode

            // highlight.node 'center': offered from inside the frame (filter/culling.ts),
            // after the filter: this frame's layers draw the new state
            if (this.args.interaction.highlight.node === 'center')
                this.highlighting.offer(centerNode, true)

            const pathStr = centerNode
                .ancestors()
                .reduce((a, e)=> `${e.precalc.label?("  "+e.precalc.label+"  "):''}${a?"›":""}${a}`, '')

            if (this.args.interaction.onCenterNodeChange)
                this.args.interaction.onCenterNodeChange(centerNode, pathStr)
        },
        // after every frame (filter/culling.ts): interaction.onZoomChange when λ or the zoom
        // bounds differ from the last report
        zoom:           ()=> {
            const λ = this.state.transformation.state.λ, [min, max] = this.zoomBounds
            const last = this.lastZoom
            if (last && last[0] === λ && last[1] === min && last[2] === max) return
            this.lastZoom = [λ, min, max]
            const ε = 1e-9 * max
            if (this.args.interaction.onZoomChange)
                this.args.interaction.onZoomChange(λ, { min, max, atMin: λ <= min + ε, atMax: λ >= max - ε })
        },
        // after every frame (filter/culling.ts): dispatches interaction.matchers[name].onChange
        // by these rules (schema.ts matchers):
        //  - a glide after release (isGliding): no dispatch at all; the glide carries the
        //    view through many candidates on its way to rest, and the final article lands
        //    with the at-rest fire;
        //  - at rest (!isAnimationRunning): fire at once when the matcher's min node differs
        //    from the last one fired;
        //  - during an active drag or wheel: fire on change, but at most once every
        //    matcher.timeout ms; timeout 0 (default) suppresses dispatches during active
        //    input (only the at-rest fire comes).
        // A matcher with no onChange is a tracker: it only fills cache.matchers[name].
        matchers:       ()=> {
            const matchers = this.args.interaction.matchers
            if (!matchers) return
            if (this.isGliding()) return                                   // suppressed during inertia glide
            const atRest = !this.isAnimationRunning()
            const current = this.unitdisk && this.unitdisk.cache && this.unitdisk.cache.matchers
            const t = performance.now()
            for (const name in matchers) {
                const m = matchers[name]
                const node = current ? current[name] : undefined
                if (this.lastMatchers[name] === node) continue
                if (!atRest) {
                    const since = t - (this.lastMatcherTimes[name] || 0)
                    if (since < (m.timeout || 0)) continue                 // throttle during active input
                }
                this.lastMatchers[name] = node
                this.lastMatcherTimes[name] = t
                if (m.onChange) m.onChange(node)
            }
        },
    }
    private lastZoom : [number, number, number] = null
    private lastMatchers : { [name:string]: N | undefined } = {}
    private lastMatcherTimes : { [name:string]: number } = {}

    //########################################################################################################
    //##
    //## View
    //##
    //########################################################################################################

    /** @internal */
    public updateParent()
    {
        this.view_.parent.innerHTML = ''
        this.view_.html = HTML.parse<HTMLElement>(hypertreehtml)()
        this.view_.parent.appendChild(this.view_.html)

        this.updateUnitdiskView()
    }

    // The view: the projection's viewBox for the drawn box (view.diskSize); a
    // projection that follows the size (the half-plane: the aspect ratio of the box)
    // is updated on resizes.
    private viewPosition() : string {
        const svg = this.view_.html.querySelector('.unitdisk-nav > svg')
        // the svg's own box (the parent element can be larger: other content in it)
        const s = svg.getBoundingClientRect(), p = this.view_.parent.getBoundingClientRect()
        const r = s.width > 0 && s.height > 0 ? s : p
        const v = this.projection.viewBox(r.width, r.height, this.args.view.diskSize)
        svg.setAttribute('viewBox', v.viewBox)
        if (this.projection.followsSize && !this.onResize) {
            this.onResize = ()=> {
                if (!this.projection.followsSize || !this.view_.html || this.resizeHeld()) return
                const p = this.viewPosition()
                const g = this.view_.html.querySelector('.unitdisk-nav > svg > .unitDisc')
                if (g) g.setAttribute('transform', p)
                // the canvas's matrix follows the viewBox (its own observer sees only a size
                // change of the canvas, none when the resize was held)
                const gl = this.unitdisk && this.unitdisk.layerStack && this.unitdisk.layerStack.gl
                if (gl) gl.viewChanged()
                // a projection whose map depends on the box (the rectangle's aspect
                // ratio): the positions follow in a frame, through the frame scheduler (the
                // window and both observed boxes report the same resize: one frame)
                if (this.data && !this.isInitializing) this.frames.request('transform')
            }
            window.addEventListener('resize', this.onResize)
            // the element changes size without the window too (a splitter: the tree
            // next to the Wikipedia panel); the view kept the old aspect ratio and part
            // of the half-plane was outside it
            if (typeof ResizeObserver !== 'undefined') {
                const o = new ResizeObserver(()=> this.onResize())
                o.observe(this.view_.parent)
                o.observe(svg)                  // the box that is drawn (it can differ)
            }
        }
        return v.transform
    }
    private onResize : ()=> void = null

    // ht.state.transformation from navigation.transformation (its type: a name or an own
    // factory): a new one when the type changed (a factory by its source text), the view
    // { P, θ, λ } carried over
    private transformationSource : string | null = null
    /** @internal */
    useTransformation() {
        const type = this.args.navigation.transformation.type, src = String(type)
        if (src === this.transformationSource) return
        const s = this.state.transformation.state, N = this.state.transformation.cache.N
        this.state.transformation = createTransformation(type, { P: { ...s.P }, θ: { ...s.θ }, λ: s.λ })
        // (the node count of the loaded tree: kept, the new cache knows it only at the next load)
        if (N !== undefined) this.state.transformation.cache.N = N
        this.transformationSource = src
    }

    /** @internal */
    public updateUnitdiskView()
    {
        // the current projection on the nav element (data-projection: 'poincare',
        // 'schwarz-christoffel', 'equal-area', …) — one signal applications can key
        // CSS off, in place of their own attribute on html (the app's ball background:
        // hypertree-of-life/src/css/ball.scss)
        if (this.projection) this.view_.html.dataset.projection = this.projection.kind
        var udparent = this.view_.html.querySelector('.unitdisk-nav > svg')
        udparent.innerHTML = bubbleSvgDef
        this.unitdisk = new UnitDisk({
            parent:             udparent,
            className:          'unitDisc',
            position:           this.viewPosition(),
            hypertree:          this,
        },
        {
            data:               null,
            transformation:     this.state.transformation,
            transform:          (n:N)=> this.unitdisk.args.transformation.transformPoint(n.layout.z),
            model:              this.args,
            projection:         this.projection,
        })
        // the layers' context: the new unit disk, its layer stack and cache, the projection
        configure.bindLayerContext(this)
    }

    //########################################################################################################
    //##
    //## Data
    //##
    //########################################################################################################

    /** @internal tree/lifecycle.ts */
    public resetData() { return lifecycle.resetData(this) }

    /** @internal tree/lifecycle.ts */
    public initData(d3h, t0, t1, dl) { return lifecycle.initData(this, d3h, t0, t1, dl) }

    /** @internal tree/lifecycle.ts */
    public initTree(t0?, t1?, t2?, nodecount?, dl?) { return lifecycle.initTree(this, t0, t1, t2, nodecount, dl) }

    /** @internal tree/lifecycle.ts */
    public updateLang_(dl?) : void { lifecycle.updateLang_(this, dl) }

    /** @internal Measures the labels again (layers/label-measure.ts); applications: remeasureLabels. */
    public updateLabelLen_() : void { measureLabels(this) }

    /**
     * The node at the center of the layout's coordinates: the view's P is where it is
     * shown. The root at the start and with a layout that cannot move it; else it follows
     * the node in the middle of the view (navigation/origin.ts).
     */
    public get origin() : N { return originOf(this) }
    /** @internal another origin (null: the root), the picture stays as it is */
    public setOrigin(n:N | null) : boolean { return setOrigin(this, n) }
    /** @internal the layout's coordinates changed (navigation/origin.ts): the tree on the GPU keeps positions of its own */
    public originChanged(H:{ P:C, θ:C } | null) : void {
        const stack = this.unitdisk && this.unitdisk.layerStack
        if (stack && stack.gpuTree) stack.gpuTree.originMoved(H)
    }

    /** @internal tree/animation.ts */
    public updateLayoutPath_(preservingnode:N) : void { animation.updateLayoutPath_(this, preservingnode) }
    /** @internal the chain root → n laid out for λ, P untouched (the pinch's anchors) */
    public layoutChain(n:N, λ:number) : void { animation.layoutChain(this, n, λ) }

    //########################################################################################################
    //##
    //## Animations (interaction/animation.ts)
    //##
    //########################################################################################################

    public drawDetailFrame()
    {
        this.update.data()
    }

    /** @internal tree/animation.ts */
    public detailFrameAfterAnimation() { return animation.detailFrameAfterAnimation(this) }

    public animateUp(ok, err) : void { animation.animateUp(this, ok, err) }

    // the target zoom of a running animateUp
    /** @internal */
    growTo : number | null = null

    /**
     * 1, or while the tree zooms up from a point (animateUp) the share of the zoom
     * reached: the size factor of labels, emojis and the highlight marker
     * (layers/label-geometry.ts rimScale).
     */
    public get growth() : number {
        return this.growTo ? Math.min(1, this.state.transformation.state.λ / this.growTo) : 1
    }

    /**
     * The zoom bounds in effect [min, max]: navigation.zoom.min and max with minFill
     * applied for the loaded tree (ht.state.zoomBounds; before a tree is
     * loaded the configured ones).
     */
    public get zoomBounds() : [number, number] {
        const zoom = this.args.navigation.zoom
        return this.state.zoomBounds || [zoom.min, zoom.max]
    }

    /** λ limited to the zoom bounds in effect (zoomBounds, inclusive). */
    public clampλ(λ:number) : number {
        const [min, max] = this.zoomBounds
        return Math.min(max, Math.max(min, λ))
    }

    public animateToλ(ok, err, newλ) : void { animation.animateToλ(this, ok, err, newλ) }

    /** Animates the translation to newP and, if newλ is given, the zoom to newλ. */
    public animateTo(resolve, reject, newP:C, newλ:number) : void { animation.animateTo(this, resolve, reject, newP, newλ) }

    /**
     * Stops a running animation (goto, gotoλ, ...) where it is. Called when a drag,
     * pinch or wheel starts: an animation that kept running fought with the drag, both
     * set the translation, and the tree jumped between both states on every frame
     * (flickering branches; e.g. dragging right after a click that started a goto).
     */
    public stopAnimation() : void { animation.stopAnimation(this) }

    public isAnimationRunning() : boolean { return animation.isAnimationRunning(this) }

    /**
     * Whether the view glides on by itself after a drag or pinch was released
     * (interaction.inertia): from the release until it has come to rest or a pointer, the wheel
     * or an animation stops it. False while a pointer is down. E.g. to hold back work that
     * follows the center node (interaction.onCenterNodeChange) until the view rests.
     */
    public isGliding() : boolean { return !!(this.unitdisk && this.unitdisk.isGliding) }
}
