// Changing the configuration of a tree that is shown: configure (an overlay merged in),
// reconfigure (the model resolved again), and the effects of the changed options
// (config/schema.ts affects) with what keeps the view valid. Functions of the tree; the
// class Hypertree (../hypertree.ts) holds the members and delegates.
import * as d3                 from 'd3'
import { HTML }                from '../util/ducd'
import { clone }               from '../util/ducd'
import { HypertreeArgs, ModelOverlay, Effect, effectOf, effectOrder, closeEffects } from '../config/schema'
import { resolveModel, mergeInto, pathsOf, Provenance, completeTyped } from '../config/resolve'
import { defaults }            from '../config/presets'
import { completeLayerOptions } from '../config/layer-options'
import { compileScales }       from '../config/scale'
import { LayerContext }        from '../view/layer'
import { Projection }          from '../projection/projection'
import { createProjection }    from '../projection'
import { N }                   from '../data/n'
import { Path }                from '../state/path'
import { computeWeights }      from '../data/weights'
import { orderChildren }       from '../data/children-order'
import { setZ }                from '../layout/layouts'
import { Layout, createLayout } from '../layout/layout-types'
import { keepTreeInView }      from '../interaction/view-bounds'
import { createTransformation } from '../navigation/transformation'
import { showNode, setOrigin }  from '../navigation/origin'
import { applyλBounds, findInitλ } from '../layout/fit'
import { settleMagic }         from '../filter/culling'
import { overview, OverviewOptions, OverviewView } from '../layout/overview'
import { πify }                from '../geometry/hyperbolic-math'
import { C }                   from '../geometry/hyperbolic-math'
import { CassignC }            from '../geometry/hyperbolic-math'
import { CaddC, CsubC, CmulR } from '../geometry/hyperbolic-math'
import { compose, shift }      from '../geometry/hyperbolic-math'
import { diskPos }             from '../geometry/cayley'
import { IUnitDisk, UnitDisk } from '../view/unitdisk'
import { measureLabels }       from '../layers/label-measure'
import { sizeCaptions, watchCaptionSize } from '../layers/caption-px'
import { Animation, Transition } from '../interaction/animation'
import * as selection          from '../state/selection'
import { Highlight }           from '../state/highlight'
import { HypertreeState, createState, MAGIC_START } from '../state/model-state'
import type { Hypertree, NamedOverlay } from '../hypertree'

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


// The layers' context of this tree for the functions of their defaults
// (config/layer-options.ts, e.g. a link's width per node): one plain object per tree. Its
// members are written when they change: bindLayerContext, called by configure, setModel
// and when the unit disk is built. At render time a function reads plain members, nothing
// is computed (until 2026-11-30 every member was a getter, a call per node and frame).
// model: another model than the one in use (defaultArgs, reconfigure's next model before
// it is taken over): a context of its own for it.
export function layerContext(ht:Hypertree, model?:HypertreeArgs) : LayerContext {
    if (model && model !== ht.args) return contextFor(ht, model)
    if (!ht.layerCtx) ht.layerCtx = contextFor(ht, ht.args)
    else bindLayerContext(ht)
    return ht.layerCtx
}
const contextFor = (ht:Hypertree, model:HypertreeArgs) : LayerContext => <LayerContext>{
    hypertree:  ht,
    parent:     undefined,
    model,
    unitdisk:   ht.unitdisk,
    layerstack: ht.unitdisk && ht.unitdisk.layerStack,
    cache:      ht.unitdisk && ht.unitdisk.cache,
    projection: ht.projection,
}
/** The tree's layer context brought up to date: the model, the unit disk, its layer stack and cache, the projection. */
export function bindLayerContext(ht:Hypertree) : void {
    const c = ht.layerCtx
    if (!c) return
    c.model = ht.args
    c.unitdisk = ht.unitdisk
    c.layerstack = ht.unitdisk && ht.unitdisk.layerStack
    c.cache = ht.unitdisk && ht.unitdisk.cache
    c.projection = ht.projection
}

/** Hypertree.defaultArgs (documented there). */
export function defaultArgs(ht:Hypertree) : HypertreeArgs {
    const model = defaults()
    completeLayerOptions(model, {}, ht.layerContext(model))
    return model
}

/** Hypertree.configure (documented there). */
export function configure(ht:Hypertree, overlay:ModelOverlay) : Effect {
    mergeInto(ht.args, overlay, 'configure', ht.provenance)
    completeTyped(ht.args, ht.provenance)          // a switched type: its defaults
    // the layers' defaults again (one may follow a changed option, e.g. the arcs' curvature)
    completeLayerOptions(ht.args, ht.provenance, ht.layerContext())
    compileScales(ht.args)                         // scale descriptions into their functions (config/scale.ts)
    const paths = pathsOf(overlay)
    const effect = ht.applyEffects(paths.map(effectOf))
    ht.settleFilter(paths, effect)
    // the labels in screen pixels: measured in the SVG (layers/caption-px.ts)
    if (ht.data && paths.some(p=> p === 'draw.label.fontSize' || p === 'draw.label.lineHeight')) sizeCaptions(ht, true)
    if (effect !== 'data') ht.validateView(paths)
    return effect
}

/** Hypertree.reconfigure (documented there). */
export function reconfigure(ht:Hypertree, model:ModelOverlay | NamedOverlay[]) : Effect {
    const stack:NamedOverlay[] = Array.isArray(model) ? model : [{ name: 'app', overlay: model }]
    const resolved = resolveModel(defaults(), stack.map(o=> ({ name: o.name, overlay: o.overlay })))
    const old = ht.args, next = resolved.model
    // the layers' options complete in the new model too, before the two are compared
    completeLayerOptions(next, resolved.provenance, ht.layerContext(next))
    // (the state, ht.state, stays as it is: the view, the selections, the weight
    // filter's magic; the zoom bounds are computed again by the effect)
    const paths = changedPaths(old, next)
    // the node in the center and where it is in the disk: put back there after the
    // update (a new λ, a new layout, another projection), as the wheel keeps the
    // node under the pointer
    const anchor:N = ht.data && ht.state.transformation.cache.centerNode
    const anchorAt:C = anchor && diskPos(anchor) ? { re: diskPos(anchor).re, im: diskPos(anchor).im } : null
    // in place: the unit disk and the layers hold this object
    for (const key of Object.keys(old)) delete (old as any)[key]
    Object.assign(old, next)
    ht.provenance = resolved.provenance
    // (again on the model in use: the defaults' functions read the live context)
    completeLayerOptions(ht.args, ht.provenance, ht.layerContext())
    const effect = ht.applyEffects(paths.map(effectOf))
    ht.settleFilter(paths, effect)
    if (anchor && anchorAt && effect !== 'data') ht.keepAt(anchor, anchorAt)
    // the labels in screen pixels: the line height (ht.state.labelHeight) follows
    // caption.size and caption.ratio of the new model (layers/caption-px.ts)
    if (ht.data) sizeCaptions(ht, paths.some(p=> p === 'draw.label.fontSize' || p === 'draw.label.lineHeight'))
    if (effect !== 'data') ht.validateView(paths)
    return effect
}

// A changed filter option (e.g. filter.weights.relatedness) can change how many nodes are
// visible without changing visibleNodes. The frame of the effect ran adjustMagic with
// the count from before (in the range: no step) and nothing followed: the tree stayed
// below visibleNodes.min until the next interaction. So magic settles at once (the
// steps without drawing, as settleMagic after a wheel burst), then one frame shows it.
// (A 'data' effect settles in its initialization.)
export function settleFilter(ht:Hypertree, paths:string[], effect:Effect) {
    if (!ht.data || !ht.unitdisk || effect === 'data' || !ht.args.filter.culling.count) return
    if (!paths.some(p=> p === 'filter' || p.startsWith('filter.'))) return
    settleMagic(ht.unitdisk, ht.unitdisk.cache, 50)
    ht.update.transformation()
}

// the effects of changed options with everything they imply (config/schema.ts
// implies), in effectOrder: 'data' initializes everything (asynchronously, the
// loaders); the others compute, and one frame at the end draws what changed ('layers'
// draws itself: the unit disk is built again). Returns the strongest of the given ones.
export function applyEffects(ht:Hypertree, effects:Effect[]) : Effect {
    const strongest = effectOrder.find(e=> effects.includes(e)) || 'none'
    const all = closeEffects(effects)
    if (all.includes('data')) { ht.applyEffect('data'); return 'data' }
    let dirty = false, drew = false
    for (const e of all) {
        if (e === 'none') continue
        if (e === 'style') { if (!dirty && !drew) ht.applyEffect('style'); continue }
        if (e === 'layers') { ht.applyEffect('layers'); dirty = false; drew = true; continue }
        ht.applyEffect(e)
        if (e !== 'start') dirty = true
    }
    if (dirty && ht.data) ht.update.data()
    return strongest
}

// a change of the geometry (effects tree, layout, bounds, layers) can leave the view
// where navigation.bounds.keepTreeInView would not let it go: made valid at once
// (from the frame just drawn), not by a jump at the next drag. After configure and
// reconfigure (there after keepAt).
export function validateView(ht:Hypertree, paths:string[]) {
    if (!ht.data || !ht.unitdisk) return
    const all = closeEffects(paths.map(effectOf))
    if (!all.some(e=> e === 'tree' || e === 'layout' || e === 'bounds' || e === 'layers')) return
    if (keepTreeInView(ht.unitdisk as any, true)) ht.update.transformation()
}

// node n back at the disk position at (the center node after a reconfigure): its path
// laid out for the current λ, then the translation that moves it there (as the
// wheel does, interaction-layer.ts)
export function keepAt(ht:Hypertree, n:N, at:C) {
    showNode(ht, n, at)
    // (the next frame's path search starts at the node kept in place)
    ht.state.transformation.cache.centerNode = n
    ht.update.transformation()
}

// the zoom bounds again (layout/fit.ts: zoom.minFill over zoom.min) and λ
// clamped to them
export function updateBounds(ht:Hypertree) {
    if (!ht.data) return
    applyλBounds(ht)
    const state = ht.state.transformation.state
    const λ = ht.clampλ(state.λ)
    if (λ !== state.λ) {
        state.λ = λ
        ht.layout.place(ht.data, λ)
    }
}

export function applyEffect(ht:Hypertree, effect:Effect) {
    if (!ht.data) return                      // not loaded yet: read at initialization
    // a tree, its records or its layout made anew start with the root as the origin: the
    // view they keep is taken in the root's coordinates (the picture stays)
    if (effect === 'data' || effect === 'tree' || effect === 'layout') setOrigin(ht, null)
    const state = ht.state.transformation.state
    switch (effect) {
        case 'data': {
            // the view stays (P, θ, λ clamped to the new bounds): the initialization
            // starts from a point (λ .001, for the start animation, which only the
            // constructor plays); without this the tree stayed a point
            const keep = { P: { ...state.P }, θ: { ...state.θ }, λ: state.λ }
            const restore = ()=> {
                const s = ht.state.transformation.state
                if (!ht.data) return
                s.P = { ...keep.P }; s.θ = { ...keep.θ }; s.λ = ht.clampλ(keep.λ)
                ht.growTo = null
                ht.layout.place(ht.data, s.λ)
                ht.update.data()
            }
            ht.api.setDataloader(restore, ()=> {}, ht.args.data.loader)
            ht.api.setLangloader(restore, ()=> {}, ht.args.lang.loader)
            break
        }
        case 'tree': {
            // the loaded tree initialized again, without loading (data.initBFS,
            // data.icons, layout.rootWedge); the view stays, λ within the new bounds
            const keep = { P: { ...state.P }, θ: { ...state.θ }, λ: state.λ }
            ht.initTree()
            const s = ht.state.transformation.state
            s.P = { ...keep.P }; s.θ = { ...keep.θ }; s.λ = ht.clampλ(keep.λ)
            ht.growTo = null
            ht.layout.place(ht.data, s.λ)
            break
        }
        case 'lang':
            // the language map loaded again and the labels again (the data stays);
            // the loader's callback measures and draws
            ht.api.setLangloader(()=> {}, ()=> {}, ht.args.lang.loader)
            break
        case 'layout':
            // a new instance: the per-node layout cache (culling.ts layoutNode) renews
            ht.layout = createLayout(ht.args.layout)
            computeWeights(ht.data, ht.args, ht.layout)
            orderChildren(ht.data, ht.args.layout.childOrder)
            ht.layout.place(ht.data, state.λ)
            break
        case 'bounds':
            ht.updateBounds()
            break
        case 'labels':
            measureLabels(ht)
            break
        case 'start':
            // the start view again at the next api.gotoStart (computed once per tree)
            ht.startView_ = null
            break
        case 'layers':
            ht.useTransformation()
            ht.projection = createProjection(ht.args.view.projection.type, ht.args.layout.rootWedge, ht.args.view.growth)
            ht.update.view.unitdisk()
            ht.unitdisk.args.data = ht.data
            ht.update.data()
            break
        case 'frame':
            break                                   // (applyEffects draws once at the end)
        case 'style':
            ht.update.pathes()
            break
    }
}
