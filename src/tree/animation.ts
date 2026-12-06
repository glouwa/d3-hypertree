// The tree's animations: goto and zoom (the frames of interaction/animation.ts), the
// start animation and the start view, and laying out a node's path for a new zoom.
// Functions of the tree; the class Hypertree (../hypertree.ts) holds the members and delegates.
import * as d3                 from 'd3'
import { HTML }                from '../util/ducd'
import { clone }               from '../util/ducd'
import { HypertreeArgs, ModelOverlay, Effect, effectOf, effectOrder, closeEffects } from '../config/schema'
import { resolveModel, mergeInto, pathsOf, Provenance, completeTyped } from '../config/resolve'
import { defaults }            from '../config/presets'
import { completeLayerOptions } from '../config/layer-options'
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
import { applyλBounds, findInitλ } from '../layout/fit'
import { settleMagic, layoutNode } from '../filter/culling'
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
import { Animation, Transition, ContinuousZoom } from '../interaction/animation'
import * as selection          from '../state/selection'
import { Highlight }           from '../state/highlight'
import { HypertreeState, createState, MAGIC_START } from '../state/model-state'
import type { Hypertree, NamedOverlay } from '../hypertree'

/** Hypertree.startView (documented there). */
export function startView(ht:Hypertree) : { P:C, λ:number } {
    if (ht.startView_) return ht.startView_
    const s = ht.args.navigation.start
    const v = s.type === 'overview' ? ht.api.overview()
            : s.type === 'view' ? { P: s.P, λ: s.λ }
            : s.type === 'node' ? nodeView(ht, s.find, ht.clampλ(s.λ))
            : { P: (s.type === 'fit' && s.position) || { re: 0, im: 0 }, λ: ht.initλ }
    return ht.startView_ = { P: { re: v.P.re, im: v.P.im }, λ: ht.clampλ(v.λ) }
}

// navigation.start 'node': the first node find accepts in the middle at λ (its chain laid
// out for λ, the translation that takes it to the center, as updateLayoutPath_); none: the
// overview
function nodeView(ht:Hypertree, find:((n:N)=> boolean) | null, λ:number) : { P:C, λ:number } {
    let found:N | null = null
    if (find && ht.data) ht.data.each((n:N)=> { if (!found && find(n)) found = n })
    if (!found) return ht.api.overview()
    layoutChain(ht, found, λ)
    const z = (<N>found).layout.z
    return { P: { re: -z.re, im: -z.im }, λ }
}

// navigation.start overview, view or node: the start animation, zoomed up to its λ, then moved to its P
/**
 * After the start waited (api.startAfter), before the tree is shown: the tree as the
 * start animation begins, a point (λ .001, the sizes grown with it), so its first visible
 * frame is not the full tree.
 */
export function showStartPoint(ht:Hypertree) : void {
    if (ht.args.navigation.start.type === 'fit' || !ht.data) return
    ht.growTo = ht.clampλ(ht.startView().λ)
    ht.state.transformation.state.λ = .001
    ht.update.transformation()
}

export function playStart(ht:Hypertree) : Promise<void> {
    if (ht.args.navigation.start.type === 'fit' || !ht.data) return Promise.resolve()
    const v = ht.startView()
    ht.state.transformation.state.λ = v.λ
    return new Promise<void>((ok, err)=> ht.animateUp(ok, err))
        .then(()=> ht.api.goto(v.P, null))
        .then(()=> {})
}

/**
 * The chain from the root down to n laid out for λ (top-down, each node from its parent;
 * what updateLayoutPath_ does for the preserved node, without touching P): the pinch's
 * anchors (interaction-layer.ts, docs/dev/interaction/PINCH.md).
 */
export function layoutChain(ht:Hypertree, n:N, λ:number) : void {
    const chain:N[] = []
    for (let a = n; a; a = a.parent) chain.push(a)
    // (layoutNode: placed only where the stored layout is not valid for λ, and marked as
    // laid out for it, so the frame's walk does not place the chain again)
    for (let i = chain.length - 1; i >= 0; i--) layoutNode(ht, chain[i], λ)
}

export function updateLayoutPath_(ht:Hypertree, preservingnode:N) : void {
    const t = ht.state.transformation
    console.assert(!!preservingnode)
    const t0 = performance.now()

    // (layoutNode, not layout.place: the layout's marks are set, the frame's walk finds the
    // chain laid out for this λ; until 2026-12-05 it placed every node of it a second time)
    const λ = t.state.λ
    for (let a = preservingnode.ancestors(), i = a.length - 1; i >= 0; i--) layoutNode(ht, a[i], λ)
    t.state.P = CmulR(preservingnode.layout.z, -1) // set preserving node back to .... zero? no, orig pos?
    // the next frame's path search starts here: the one node whose chain was just
    // laid out for the new λ and that the caller keeps in place (wheel, pinch)
    t.cache.centerNode = preservingnode

    ht.layoutMeta = { Δ: performance.now()-t0 }
}

// An animation (goto, gotoλ, animateUp, gotoStart, ...) ended at its target: its
// frames had the low detail; a detail frame, unless the next animation started
// right away (a chain like animateUp, then goto: only after the last one) or the
// user took over. Until v2 every application drew it itself (.then(drawDetailFrame)).
export function detailFrameAfterAnimation(ht:Hypertree) {
    ht.frames.beforeFrame(()=> {
        if (!ht.transition && !ht.isAnimationRunning()) ht.frames.request('data')
    })
}

/** Hypertree.animateUp (documented there). */
export function animateUp(ht:Hypertree, ok, err) : void {
    const newλ = ht.state.transformation.state.λ
    ht.state.transformation.state.λ = .001
    // the tree grows from a point: what has a size of its own (labels, emojis, the
    // highlight marker) grows with it (growth); they were full size on a tree that
    // was a dot
    ht.growTo = ht.clampλ(newλ)
    const grown = (f)=> (...a)=> { ht.growTo = null; f(...a) }
    ht.animateToλ(grown(ok), grown(err), newλ)
}

/** Hypertree.animateToλ (documented there). */
export function animateToλ(ht:Hypertree, ok, err, newλ) : void {
    newλ = ht.clampλ(newλ)
    const initλ = ht.state.transformation.state.λ
    const way = initλ - newλ
    new Animation({
        name: 'animateToλ',
        hypertree: ht,
        duration: ht.args.interaction.animation.duration,
        resolve: ok,
        reject: err,
        done: ()=> ht.detailFrameAfterAnimation(),
        frame: (progress01)=> {
            const waydone01 = 1-ht.args.interaction.animation.easing(progress01)
            console.assert(waydone01 >= 0 && waydone01 <= 1)
            const waydone = way * waydone01
            const λ = newλ + waydone
            ht.state.transformation.state.λ = λ
            ht.updateLayoutPath_(ht.state.transformation.cache.centerNode)
            ht.frames.request('transform')
        }
    })
}

/** api.zoomStart (documented there): λ × rate per second, around the center, until zoomStop or a bound. */
export function zoomStart(ht:Hypertree, rate:number) : void {
    const running = ht.transition
    if (running instanceof ContinuousZoom && !running.cancelled) { running.rate = rate; running.stopAt = Infinity; return }
    new ContinuousZoom(ht, rate, (r, dt)=> {
        const s = ht.state.transformation.state
        const λ = ht.clampλ(s.λ * Math.pow(r, dt / 1000))
        if (λ !== s.λ) {
            s.λ = λ
            ht.updateLayoutPath_(ht.state.transformation.cache.centerNode)
            ht.frames.request('transform')
        }
        const [min, max] = ht.zoomBounds
        return !(r > 1 ? λ >= max : λ <= min)
    }, ()=> ht.detailFrameAfterAnimation())
}

/** api.zoomStop (documented there): the zoom of zoomStart ends now or afterMs later. */
export function zoomStop(ht:Hypertree, afterMs = 0) : void {
    const running = ht.transition
    if (running instanceof ContinuousZoom) running.stopAt = performance.now() + Math.max(0, afterMs)
}

/** Hypertree.animateTo (documented there). */
export function animateTo(ht:Hypertree, resolve, reject, newP:C, newλ:number) : void {
    const state = ht.state.transformation.state
    const initTS = clone(state)
    const way = CsubC(initTS.P, newP)
    const zoom = newλ !== null && newλ !== undefined
    const targetλ = zoom ? ht.clampλ(newλ) : undefined
    const wayλ = zoom ? initTS.λ - targetλ : 0
    new Animation({
        name: 'animateTo',
        resolve: resolve,
        reject: reject,
        done: ()=> ht.detailFrameAfterAnimation(),
        hypertree: ht,
        duration: ht.args.interaction.animation.duration,
        frame: (progress01)=> {
            const waydone01 = 1-ht.args.interaction.animation.easing(progress01)
            console.assert(waydone01 >= 0 && waydone01 <= 1)
            if (zoom) {
                // as animateToλ: the layout depends on λ. updateLayoutPath_ also
                // recenters the center node, so the translation is set afterwards.
                state.λ = targetλ + wayλ * waydone01
                ht.updateLayoutPath_(ht.state.transformation.cache.centerNode)
            }
            const waydone = CmulR(way, waydone01)
            const animP = CaddC(newP, waydone)
            state.P = { re: state.P.re, im: state.P.im }   // updateLayoutPath_ may have replaced it
            CassignC(state.P, animP)
            ht.frames.request('transform')
        }
    })
}

/** Hypertree.stopAnimation (documented there). */
export function stopAnimation(ht:Hypertree) : void {
    if (ht.transition) {
        ht.transition.cancel()
        ht.transition = undefined
    }
}

/** Hypertree.isAnimationRunning (documented there). */
export function isAnimationRunning(ht:Hypertree) : boolean {
    const view = ht.unitdisk && ht.unitdisk.isDraging
    const wheel = ht.unitdisk && ht.unitdisk.isWheeling
    const lowdetail = ht.transition?ht.transition.lowdetail:false
    return view || wheel || lowdetail
}
