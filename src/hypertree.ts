import * as d3                 from 'd3'
import { HTML }                from './util/ducd'
import { clone }               from './util/ducd'
import { HypertreeArgs, ModelOverlay, Effect, effectOf, effectOrder, closeEffects } from './config/schema'
import { resolveModel, mergeInto, pathsOf, Provenance, completeTyped } from './config/resolve'
import { defaults }            from './config/presets'
import { completeLayerOptions } from './config/layer-options'
import { LayerContext }        from './view/layer'
import { Projection }          from './projection/projection'
import { createProjection }    from './projection'
import { N }                   from './data/n'
import { Path }                from './state/path'
import { computeWeights }      from './data/weights'
import { orderChildren }       from './data/children-order'
import { setZ }                from './layout/layouts'
import { Layout, createLayout } from './layout/layout-types'
import { keepTreeInView }      from './interaction/view-bounds'
import { createTransformation } from './navigation/transformation'
import { applyλBounds, findInitλ } from './layout/fit'
import { settleMagic }         from './filter/culling'
import { overview, OverviewOptions, OverviewView } from './layout/overview'
import { πify }                from './geometry/hyperbolic-math'
import { C }                   from './geometry/hyperbolic-math'
import { CassignC }            from './geometry/hyperbolic-math'
import { CaddC, CsubC, CmulR } from './geometry/hyperbolic-math'
import { compose, shift }      from './geometry/hyperbolic-math'
import { diskPos }             from './geometry/cayley'
import { IUnitDisk, UnitDisk } from './view/unitdisk'
import { measureLabels }       from './layers/label-measure'
import { sizeCaptions, watchCaptionSize } from './layers/caption-px'
import { Animation, Transition } from './interaction/animation'
import * as selection          from './state/selection'
import { Highlight }           from './state/highlight'
import { HypertreeState, createState, MAGIC_START } from './state/model-state'

export { Transition, Frame } from './interaction/animation'

/** An overlay with the name it gets in the provenance (a preset, the application). */
export interface NamedOverlay { name:string, overlay:ModelOverlay }

let globelhtid = 0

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


// the same value for reconfigure: plain objects and arrays by their content, functions
// by their source text (presets create them anew), everything else by identity
function sameValue(a:any, b:any) : boolean {
    if (a === b) return true
    if (typeof a === 'function' && typeof b === 'function') return a.toString() === b.toString()
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i)=> sameValue(x, b[i]))
    const plain = (o:any)=> o !== null && typeof o === 'object' && Object.getPrototypeOf(o) === Object.prototype
    if (plain(a) && plain(b)) {
        const keys = new Set([...Object.keys(a), ...Object.keys(b)])
        for (const k of keys) if (!sameValue(a[k], b[k])) return false
        return true
    }
    return false
}
const valueAt = (o:any, path:string)=> path.split('.').reduce((v, k)=> v === undefined || v === null ? undefined : v[k], o)

// the option paths whose values differ between two resolved models
function changedPaths(a:any, b:any) : string[] {
    const paths = new Set([...pathsOf(a), ...pathsOf(b)])
    return [...paths].filter(p=> !sameValue(valueAt(a, p), valueAt(b, p)))
}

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
    layout         : Layout                    // layout.* (layout/layout-types.ts), created again when a layout option changes
    data           : N
    langMap        : {}

    view_: {
        parent         : HTMLElement,
        html?          : HTMLElement,
    }

    unitdisk       : IUnitDisk
    transition     : Transition
    log            = []

    modelMeta
    langMeta
    layoutMeta

    initPromise : Promise<void>
    isInitializing = false

    lastCenterNode = undefined

    // the highlighted node (state/highlight.ts, interaction.highlight.node): offered by
    // the mouse (interaction-layer.ts) or the center node (update.centernode)
    public highlighting = new Highlight(this)
    /** the highlighted node (undefined: none) */
    public get highlighted() : N | undefined { return this.highlighting.node }

    /**
     * @param args  the application's overlay over the defaults, or a stack of named
     *              overlays [{ name, overlay }] applied in order (the name goes into
     *              the provenance; e.g. presets and the application's own options)
     */
    /**
     * Resolved when the start animation (navigation.start overview or view: zoomed up, then moved to
     * the start view) is done; right after initPromise with start fit.
     */
    startPromise : Promise<void>

    constructor(view:{ parent:HTMLElement }, args:ModelOverlay | NamedOverlay[]) {
        this.view_ = view
        // (setModel also starts the start animation, startPromise; first, then the label
        // size: its frame would show the full tree before it shrinks to a point)
        this.initPromise = this.api.setModel(args)
        // draw.caption.size: the labels in screen pixels (layers/caption-px.ts)
        this.initPromise.then(()=> sizeCaptions(this), ()=> {})
        watchCaptionSize(this)
    }

    // the start view of the tree (navigation.start), computed once per tree
    // (api.overview lays the tree out several times)
    private startView_ : { P:C, λ:number } | null = null
    // the zoom findInitλ found for the tree (the view of start fit)
    private initλ : number

    /**
     * The start view { P, λ }: navigation.start (overview: api.overview(), view: a
     * given { P, λ }), fit: the view the tree started with (its position, the
     * zoom of the initialization). Computed once per tree.
     */
    public startView() : { P:C, λ:number } {
        if (this.startView_) return this.startView_
        const s = this.args.navigation.start
        const v = s.type === 'overview' ? this.api.overview()
                : s.type === 'view' ? { P: s.P, λ: s.λ }
                : { P: (s.type === 'fit' && s.position) || { re: 0, im: 0 }, λ: this.initλ }
        return this.startView_ = { P: { re: v.P.re, im: v.P.im }, λ: this.clampλ(v.λ) }
    }

    // navigation.start overview or view: the start animation, zoomed up to its λ, then moved to its P
    private playStart() : Promise<void> {
        if (this.args.navigation.start.type === 'fit' || !this.data) return Promise.resolve()
        const v = this.startView()
        this.state.transformation.state.λ = v.λ
        return new Promise<void>((ok, err)=> this.animateUp(ok, err))
            .then(()=> this.api.goto(v.P, null))
            .then(()=> {})
    }

    // the model resolved and the tree loaded (setModel); resolved when it is initialized
    private loadModel(model:ModelOverlay | NamedOverlay[]) : Promise<void> {
        return new Promise<void>((ok, err)=> {
            this.isInitializing = true
            const stack:NamedOverlay[] = Array.isArray(model) ? model : [{ name: 'app', overlay: model }]
            // the defaults with the overlays
            const resolved = resolveModel(defaults(), stack.map(o=> ({ name: o.name, overlay: o.overlay })))
            this.args = resolved.model
            this.provenance = resolved.provenance
            completeLayerOptions(this.args, this.provenance, this.layerContext())
            this.useTransformation()
            this.projection = createProjection(this.args.view.projection.type, this.args.layout.rootWedge, this.args.view.growth)

            this.update.view.parent()
            this.api.setDataloader(ok, err, this.args.data.loader)
            this.api.setLangloader(ok, err, this.args.lang.loader)
        })
    }

    public api = {
        /**
         * A new model (the data included): a new tree. Its navigation starts anew: P and λ
         * of the new tree's start (resetData, findInitλ), and with start overview or view
         * its start animation (startPromise, set anew on every call). Resolved when the
         * tree is initialized (not waiting for the start animation).
         */
        setModel: (model:ModelOverlay | NamedOverlay[])=> {
            const init = this.loadModel(model)
            this.startPromise = init.then(()=> this.playStart())
            this.startPromise.catch(()=> {})              // a failed load: reported by init
            return init
        },
        setLangloader: (ok, err, ll)=> {
            this.args.lang.loader = ll

            ll((langMap, t1, dl)=> {
                // a loader set since (a language switched again before this one's files
                // arrived): its map is stale, it would overwrite the newer language
                if (this.args.lang.loader !== ll) return
                // lang.map (labels by node name) the base, the loader's labels over it
                this.langMap = Object.assign({}, this.args.lang.map || {}, langMap || {})
                this.updateLang_(dl)
                this.update.data()

                if (this.data) { this.isInitializing=false;  ok() }
            })
        },
        setDataloader: (ok, err, dl)=> {
            this.args.data.loader = dl
            const t0 = performance.now()
            this.resetData()

            this.args.data.loader((d3h, t1, dl)=> {
                // no data (e.g. the file could not be loaded; the loader reported why):
                // initPromise fails instead of a TypeError deep in the initialization
                if (!d3h) {
                    this.isInitializing = false
                    err(new Error('d3-hypertree: the dataloader delivered no data'))
                    return
                }
                this.initData(d3h, t0, t1, dl)

                // If the language map arrived first (the default lang.loader is
                // synchronous), its callback found no data and didn't render;
                // render now. Without this, asynchronously loaded data (CSV,
                // SKOS, TreeML files) stayed invisible until the next interaction.
                if (this.langMap) { this.update.data(); this.isInitializing=false;  ok() }
            })
        },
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
        gotoHome: ()=>     new Promise((ok, err)=> this.animateTo(ok, err, { re:0, im:0 }, null)),
        /** Animates to the start view (startView(): navigation.start), e.g. for a home button. */
        gotoStart: ()=>    { const v = this.startView(); return new Promise((ok, err)=> this.animateTo(ok, err, v.P, v.λ)) },
        /**
         * Animates a node to the center. Its path from the root is laid out at the current
         * zoom first (the layout is computed lazily, for visible nodes only), so a node that
         * was never visible can be the target (e.g. a search result).
         */
        gotoNode: (n:N)=> {
            const λ = this.state.transformation.state.λ
            n.ancestors().reverse().forEach(a=> this.layout.place(a, λ, true))
            return new Promise((ok, err)=> this.animateTo(ok, err, CmulR({ re:n.layout.z.re, im:n.layout.z.im }, -1), null))
        },

        goto:     (p, l)=> new Promise((ok, err)=> this.animateTo(ok, err, p, l)),
        gotoλ:    (l)=>    new Promise((ok, err)=> this.animateToλ(ok, err, l)),
        /**
         * A view with a good overview of the tree structure: { P, λ } with the root
         * at the bottom, the main branchings in the middle, the branches filling the
         * disk (layout/overview.ts). Only computes; the view stays.
         */
        overview: (o?:OverviewOptions) : OverviewView=> {
            const state = this.state.transformation.state
            const v = overview(this.data, (n, λ)=> this.layout.place(n, λ), this.args.layout.rootWedge.orientation,
                state.λ, this.zoomBounds, o)
            this.layout.place(this.data, state.λ)          // the layout of the current view again
            v.P = this.projection.overviewClamp(v.P)            // the root in the picture
            return v
        },
        /** Animates to api.overview(). */
        gotoOverview: (o?:OverviewOptions)=> {
            const v = this.api.overview(o)
            return new Promise((ok, err)=> this.animateTo(ok, err, v.P, v.λ))
        }
    }

    // The layers' context of this tree for their defaults (config/layer-options.ts): every
    // member is read when it is used, so a default's function stays valid when the unit
    // disk is built again. model: another model than the one in use (its defaults that
    // read the model at once, e.g. the arcs' curvature).
    private layerContext(model?:HypertreeArgs) : LayerContext {
        const ht = this
        return {
            hypertree: ht,
            get parent()     { return undefined },
            get layerstack() { return ht.unitdisk && ht.unitdisk.layerStack },
            get unitdisk()   { return ht.unitdisk },
            get model()      { return model || ht.args },
            get cache()      { return ht.unitdisk && ht.unitdisk.cache },
            get projection() { return ht.projection },
        } as LayerContext
    }

    /**
     * The complete defaults for this tree: the library's defaults with every default
     * layer's options (what ht.args is without any overlay). For tools that show what a
     * value would be if nothing set it.
     */
    public defaultArgs() : HypertreeArgs {
        const model = defaults()
        completeLayerOptions(model, {}, this.layerContext(model))
        return model
    }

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
            nodes:      this.data ? this.data.descendants().length : 0,
            visible:    cache && cache.unculledNodes ? cache.unculledNodes.length : 0,
            λ:          s.λ,
            P:          { re: s.P.re, im: s.P.im },
            centerNode: cache ? cache.centerNode : undefined,
            layerMs,
            frameMs:    Object.values(layerMs).reduce((a, b)=> a + b, 0),
        }
    }

    /**
     * Changes options at runtime: the overlay is merged into the model and what the
     * changed options affect is updated (config/schema.ts
     * affects: the data, the layout, the label measures, the layer stack, a frame, the
     * styles). Returns the effect applied.
     */
    public configure(overlay:ModelOverlay) : Effect {
        mergeInto(this.args, overlay, 'configure', this.provenance)
        completeTyped(this.args, this.provenance)          // a switched type: its defaults
        // the layers' defaults again (one may follow a changed option, e.g. the arcs' curvature)
        completeLayerOptions(this.args, this.provenance, this.layerContext())
        const paths = pathsOf(overlay)
        const effect = this.applyEffects(paths.map(effectOf))
        this.settleFilter(paths, effect)
        // the labels in screen pixels: measured in the SVG (layers/caption-px.ts)
        if (this.data && paths.some(p=> p === 'draw.caption.size' || p === 'draw.caption.ratio')) sizeCaptions(this, true)
        if (effect !== 'data') this.validateView(paths)
        return effect
    }

    /**
     * The labels measured again and drawn (the effect 'labels'): after the label line
     * height (ht.state.captionHeight) changed (layers/caption-px.ts sizeCaptions).
     */
    public remeasureLabels() : void {
        this.applyEffects(['labels'])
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
    public reconfigure(model:ModelOverlay | NamedOverlay[]) : Effect {
        const stack:NamedOverlay[] = Array.isArray(model) ? model : [{ name: 'app', overlay: model }]
        const resolved = resolveModel(defaults(), stack.map(o=> ({ name: o.name, overlay: o.overlay })))
        const old = this.args, next = resolved.model
        // the layers' options complete in the new model too, before the two are compared
        completeLayerOptions(next, resolved.provenance, this.layerContext(next))
        // (the state, ht.state, stays as it is: the view, the selections, the weight
        // filter's magic; the zoom bounds are computed again by the effect)
        const paths = changedPaths(old, next)
        // the node in the center and where it is in the disk: put back there after the
        // update (a new λ, a new layout, another projection), as the wheel keeps the
        // node under the pointer
        const anchor:N = this.data && this.state.transformation.cache.centerNode
        const anchorAt:C = anchor && diskPos(anchor) ? { re: diskPos(anchor).re, im: diskPos(anchor).im } : null
        // in place: the unit disk and the layers hold this object
        for (const key of Object.keys(old)) delete (old as any)[key]
        Object.assign(old, next)
        this.provenance = resolved.provenance
        // (again on the model in use: the defaults' functions read the live context)
        completeLayerOptions(this.args, this.provenance, this.layerContext())
        const effect = this.applyEffects(paths.map(effectOf))
        this.settleFilter(paths, effect)
        if (anchor && anchorAt && effect !== 'data') this.keepAt(anchor, anchorAt)
        // the labels in screen pixels: the line height (ht.state.captionHeight) follows
        // caption.size and caption.ratio of the new model (layers/caption-px.ts)
        if (this.data) sizeCaptions(this, paths.some(p=> p === 'draw.caption.size' || p === 'draw.caption.ratio'))
        if (effect !== 'data') this.validateView(paths)
        return effect
    }

    // A changed filter option (e.g. filter.relatedness) can change how many nodes are
    // visible without changing rangeNodes. The frame of the effect ran adjustMagic with
    // the count from before (in the range: no step) and nothing followed: the tree stayed
    // below rangeNodes.min until the next interaction. So magic settles at once (the
    // steps without drawing, as settleMagic after a wheel burst), then one frame shows it.
    // (A 'data' effect settles in its initialization.)
    private settleFilter(paths:string[], effect:Effect) {
        if (!this.data || !this.unitdisk || effect === 'data' || !this.args.filter.culling.weightFilter) return
        if (!paths.some(p=> p === 'filter' || p.startsWith('filter.'))) return
        settleMagic(this.unitdisk, this.unitdisk.cache, 50)
        this.update.transformation()
    }

    // the effects of changed options with everything they imply (config/schema.ts
    // implies), in effectOrder: 'data' initializes everything (asynchronously, the
    // loaders); the others compute, and one frame at the end draws what changed ('layers'
    // draws itself: the unit disk is built again). Returns the strongest of the given ones.
    private applyEffects(effects:Effect[]) : Effect {
        const strongest = effectOrder.find(e=> effects.includes(e)) || 'none'
        const all = closeEffects(effects)
        if (all.includes('data')) { this.applyEffect('data'); return 'data' }
        let dirty = false, drew = false
        for (const e of all) {
            if (e === 'none') continue
            if (e === 'style') { if (!dirty && !drew) this.applyEffect('style'); continue }
            if (e === 'layers') { this.applyEffect('layers'); dirty = false; drew = true; continue }
            this.applyEffect(e)
            if (e !== 'start') dirty = true
        }
        if (dirty && this.data) this.update.data()
        return strongest
    }

    // a change of the geometry (effects tree, layout, bounds, layers) can leave the view
    // where navigation.bounds.keepTreeInView would not let it go: made valid at once
    // (from the frame just drawn), not by a jump at the next drag. After configure and
    // reconfigure (there after keepAt).
    private validateView(paths:string[]) {
        if (!this.data || !this.unitdisk) return
        const all = closeEffects(paths.map(effectOf))
        if (!all.some(e=> e === 'tree' || e === 'layout' || e === 'bounds' || e === 'layers')) return
        if (keepTreeInView(this.unitdisk as any, true)) this.update.transformation()
    }

    // node n back at the disk position at (the center node after a reconfigure): its path
    // laid out for the current λ, then the translation that moves it there (as the
    // wheel does, interaction-layer.ts)
    private keepAt(n:N, at:C) {
        const state = this.state.transformation.state
        this.updateLayoutPath_(n)
        state.P = compose(state, shift(state, { re: 0, im: 0 }, at)).P
        this.update.transformation()
    }

    // the zoom bounds again (layout/fit.ts: zoom.minFill over zoom.min) and λ
    // clamped to them
    private updateBounds() {
        if (!this.data) return
        applyλBounds(this)
        const state = this.state.transformation.state
        const λ = this.clampλ(state.λ)
        if (λ !== state.λ) {
            state.λ = λ
            this.layout.place(this.data, λ)
        }
    }

    private applyEffect(effect:Effect) {
        if (!this.data) return                      // not loaded yet: read at initialization
        const state = this.state.transformation.state
        switch (effect) {
            case 'data': {
                // the view stays (P, θ, λ clamped to the new bounds): the initialization
                // starts from a point (λ .001, for the start animation, which only the
                // constructor plays); without this the tree stayed a point
                const keep = { P: { ...state.P }, θ: { ...state.θ }, λ: state.λ }
                const restore = ()=> {
                    const s = this.state.transformation.state
                    if (!this.data) return
                    s.P = { ...keep.P }; s.θ = { ...keep.θ }; s.λ = this.clampλ(keep.λ)
                    this.growTo = null
                    this.layout.place(this.data, s.λ)
                    this.update.data()
                }
                this.api.setDataloader(restore, ()=> {}, this.args.data.loader)
                this.api.setLangloader(restore, ()=> {}, this.args.lang.loader)
                break
            }
            case 'tree': {
                // the loaded tree initialized again, without loading (data.initBFS,
                // data.iconmap, layout.rootWedge); the view stays, λ within the new bounds
                const keep = { P: { ...state.P }, θ: { ...state.θ }, λ: state.λ }
                this.initTree()
                const s = this.state.transformation.state
                s.P = { ...keep.P }; s.θ = { ...keep.θ }; s.λ = this.clampλ(keep.λ)
                this.growTo = null
                this.layout.place(this.data, s.λ)
                break
            }
            case 'lang':
                // the language map loaded again and the labels again (the data stays);
                // the loader's callback measures and draws
                this.api.setLangloader(()=> {}, ()=> {}, this.args.lang.loader)
                break
            case 'layout':
                // a new instance: the per-node layout cache (culling.ts layoutNode) renews
                this.layout = createLayout(this.args.layout)
                computeWeights(this.data, this.args, this.layout)
                orderChildren(this.data, this.args.layout.childOrder)
                this.layout.place(this.data, state.λ)
                break
            case 'bounds':
                this.updateBounds()
                break
            case 'labels':
                measureLabels(this)
                break
            case 'start':
                // the start view again at the next api.gotoStart (computed once per tree)
                this.startView_ = null
                break
            case 'layers':
                this.useTransformation()
                this.projection = createProjection(this.args.view.projection.type, this.args.layout.rootWedge, this.args.view.growth)
                this.update.view.unitdisk()
                this.unitdisk.args.data = this.data
                this.update.data()
                break
            case 'frame':
                break                                   // (applyEffects draws once at the end)
            case 'style':
                this.update.pathes()
                break
        }
    }

    // findInitλ runs (the weight filter takes plain steps, filter/culling.ts)
    public findingInitλ = false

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
        }
    }

    //########################################################################################################
    //##
    //## View
    //##
    //########################################################################################################

    protected updateParent()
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
                if (!this.projection.followsSize || !this.view_.html) return
                const p = this.viewPosition()
                const g = this.view_.html.querySelector('.unitdisk-nav > svg > .unitDisc')
                if (g) g.setAttribute('transform', p)
                // a projection whose map depends on the box (the rectangle's aspect
                // ratio): the positions follow in a frame
                if (this.data && !this.isInitializing) this.update.transformation()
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
    private useTransformation() {
        const type = this.args.navigation.transformation.type, src = String(type)
        if (src === this.transformationSource) return
        const s = this.state.transformation.state
        this.state.transformation = createTransformation(type, { P: { ...s.P }, θ: { ...s.θ }, λ: s.λ })
        this.transformationSource = src
    }

    protected updateUnitdiskView()
    {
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
    }

    //########################################################################################################
    //##
    //## Data
    //##
    //########################################################################################################

    protected resetData() {
        this.unitdisk.args.data = undefined
        this.data = undefined
        this.langMap = undefined

        this.startView_ = null
        this.state.transformation.state.λ = .001
        this.state.transformation.state.P.re = 0
        this.state.transformation.state.P.im = 0
        this.state.magic = MAGIC_START
        this.state.transformation.cache.centerNode = undefined

        this.state.selections = []
        this.state.pathes = []
        this.state.traces = []

        requestAnimationFrame(()=> this.update.data())
    }

    protected initData(d3h, t0, t1, dl) {
        var t2 = performance.now()
        var ncount = 1
        globelhtid++
        this.data = <N & d3.HierarchyNode<N>>d3
            .hierarchy(d3h)
            .each((n:any)=> {
                n.globelhtid = globelhtid
                n.mergeId = ncount++
                n.data = n.data || {}
                n.precalc = {}
                n.pathes = {}
                n.layout = null
                n.layoutReference = null
            })
        this.unitdisk.args.data = this.data
        this.state.transformation.cache.N = this.data.descendants().length
        this.initTree(t0, t1, t2, ncount - 1, dl)
        // with a start view the tree starts as a point (playStart zooms it up): already
        // the first frame, else it showed the tree at the initial zoom for a moment
        if (this.args.navigation.start.type !== 'fit') {
            this.growTo = this.initλ
            this.state.transformation.state.λ = .001
        }
    }

    /**
     * The loaded tree initialized: the root's wedge, the layout and its weights,
     * data.initBFS, the child order, the icons, the labels, the zoom bounds and the start
     * zoom. After loading (initData), and again without loading for the effect 'tree'
     * (data.initBFS, data.iconmap, layout.rootWedge changed; the caller keeps the view).
     */
    private initTree(t0 = 0, t1 = 0, t2 = performance.now(), nodecount = this.data.descendants().length, dl = 0) {
        // (again: what the last initialization set goes, e.g. the icons of an initBFS
        // that is no longer there)
        this.data.each((n:any)=> { n.precalc = {}; n.layout = null })

        // the root wedge (layout.rootWedge) and the root in the center
        const startAngle    = this.args.layout.rootWedge.orientation
        const defAngleWidth = this.args.layout.rootWedge.angle
        this.data.layout = {
            wedge: {
                α: πify(startAngle - defAngleWidth/2),
                Ω: πify(startAngle + defAngleWidth/2)
            }
        }
        setZ(this.data, { re:0, im:0 })

        var t3 = performance.now()
        this.layout = createLayout(this.args.layout)
        computeWeights(this.data, this.args, this.layout)

        this.data.each(n=> n.precalc.clickable = true)
        // data.initBFS: emoji, imageHref, ...
        this.data.each(n=> this.args.data.initBFS(this, n))
        // layout.childOrder: after data.initBFS (which may reorder children)
        orderChildren(this.data, this.args.layout.childOrder)
        // iconmap: an emoji per node name (or id), applied once
        const iconmap = this.args.data.iconmap
        if (iconmap) this.data.each(n=> {
            const icon = iconmap[n.data.name] !== undefined ? iconmap[n.data.name] : iconmap[n.data.id]
            if (icon !== undefined) n.precalc.icon = icon
        })
        this.modelMeta = {
            Δ: [t1-t0, t2-t1, t3-t2, performance.now()-t3],
            filesize: dl,
            nodecount
        }
        // lang.initBFS (the labels) separately: the language can change alone
        this.updateLang_()

        applyλBounds(this)
        findInitλ(this)
        this.initλ = this.state.transformation.state.λ
        this.startView_ = null
        this.data.each((n:N)=> n.layoutReference = clone(n.layout))
    }

    protected updateLang_(dl=0) : void {
        const t0 = performance.now()

        if (this.data) {
            this.data.each(n=> this.args.lang.initBFS(this, n))
            measureLabels(this)
        }

        if (dl || !this.langMeta) this.langMeta = {
            Δ: [performance.now()-t0],
            map:this.langMap,
            filesize:dl
        }
    }

    /** Measures the labels again (layers/label-measure.ts), e.g. after a font change. */
    public updateLabelLen_() : void { measureLabels(this) }

    public updateLayoutPath_(preservingnode:N) : void {
        const t = this.state.transformation
        console.assert(!!preservingnode)
        const t0 = performance.now()

        preservingnode.ancestors().reverse().forEach(n=> this.layout.place(n, t.state.λ, true))
        t.state.P = CmulR(preservingnode.layout.z, -1) // set preserving node back to .... zero? no, orig pos?
        // the next frame's path search starts here: the one node whose chain was just
        // laid out for the new λ and that the caller keeps in place (wheel, pinch)
        t.cache.centerNode = preservingnode

        this.layoutMeta = { Δ: performance.now()-t0 }
    }

    //########################################################################################################
    //##
    //## Animations (interaction/animation.ts)
    //##
    //########################################################################################################

    public drawDetailFrame()
    {
        this.update.data()
    }

    // An animation (goto, gotoλ, animateUp, gotoStart, ...) ended at its target: its
    // frames had the low detail; a detail frame, unless the next animation started
    // right away (a chain like animateUp, then goto: only after the last one) or the
    // user took over. Until v2 every application drew it itself (.then(drawDetailFrame)).
    private detailFrameAfterAnimation() {
        requestAnimationFrame(()=> {
            if (!this.transition && !this.isAnimationRunning()) this.drawDetailFrame()
        })
    }

    public animateUp(ok, err) : void {
        const newλ = this.state.transformation.state.λ
        this.state.transformation.state.λ = .001
        // the tree grows from a point: what has a size of its own (labels, emojis, the
        // highlight marker) grows with it (growth); they were full size on a tree that
        // was a dot
        this.growTo = this.clampλ(newλ)
        const grown = (f)=> (...a)=> { this.growTo = null; f(...a) }
        this.animateToλ(grown(ok), grown(err), newλ)
    }

    // the target zoom of a running animateUp
    private growTo : number | null = null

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

    public animateToλ(ok, err, newλ) : void {
        newλ = this.clampλ(newλ)
        const initλ = this.state.transformation.state.λ
        const way = initλ - newλ
        new Animation({
            name: 'animateToλ',
            hypertree: this,
            duration: this.args.interaction.animation.duration,
            resolve: ok,
            reject: err,
            done: ()=> this.detailFrameAfterAnimation(),
            frame: (progress01)=> {
                const waydone01 = 1-this.args.interaction.animation.easing(progress01)
                console.assert(waydone01 >= 0 && waydone01 <= 1)
                const waydone = way * waydone01
                const λ = newλ + waydone
                this.state.transformation.state.λ = λ
                this.updateLayoutPath_(this.state.transformation.cache.centerNode)
                this.update.transformation()
            }
        })
    }

    /** Animates the translation to newP and, if newλ is given, the zoom to newλ. */
    public animateTo(resolve, reject, newP:C, newλ:number) : void {
        const state = this.state.transformation.state
        const initTS = clone(state)
        const way = CsubC(initTS.P, newP)
        const zoom = newλ !== null && newλ !== undefined
        const targetλ = zoom ? this.clampλ(newλ) : undefined
        const wayλ = zoom ? initTS.λ - targetλ : 0
        new Animation({
            name: 'animateTo',
            resolve: resolve,
            reject: reject,
            done: ()=> this.detailFrameAfterAnimation(),
            hypertree: this,
            duration: this.args.interaction.animation.duration,
            frame: (progress01)=> {
                const waydone01 = 1-this.args.interaction.animation.easing(progress01)
                console.assert(waydone01 >= 0 && waydone01 <= 1)
                if (zoom) {
                    // as animateToλ: the layout depends on λ. updateLayoutPath_ also
                    // recenters the center node, so the translation is set afterwards.
                    state.λ = targetλ + wayλ * waydone01
                    this.updateLayoutPath_(this.state.transformation.cache.centerNode)
                }
                const waydone = CmulR(way, waydone01)
                const animP = CaddC(newP, waydone)
                state.P = { re: state.P.re, im: state.P.im }   // updateLayoutPath_ may have replaced it
                CassignC(state.P, animP)
                this.update.transformation()
            }
        })
    }

    /**
     * Stops a running animation (goto, gotoλ, ...) where it is. Called when a drag,
     * pinch or wheel starts: an animation that kept running fought with the drag, both
     * set the translation, and the tree jumped between both states on every frame
     * (flickering branches; e.g. dragging right after a click that started a goto).
     */
    public stopAnimation() : void {
        if (this.transition) {
            this.transition.cancel()
            this.transition = undefined
        }
    }

    public isAnimationRunning() : boolean {
        const view = this.unitdisk && this.unitdisk.isDraging
        const wheel = this.unitdisk && this.unitdisk.isWheeling
        const lowdetail = this.transition?this.transition.lowdetail:false
        return view || wheel || lowdetail
    }
}
