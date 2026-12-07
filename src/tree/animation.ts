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
import { showNode, rootView, rootViewWith, originMoves } from '../navigation/origin'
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
    return { P: rootViewWith(ht, <N>found, λ), λ }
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

/**
 * The node in the middle of the disk for the current zoom (a new λ: a zoom around it): it
 * becomes the origin, or with a layout that keeps the root as its origin its chain is
 * placed and the view translated (navigation/origin.ts showNode).
 */
export function updateLayoutPath_(ht:Hypertree, preservingnode:N) : void {
    const t = ht.state.transformation
    console.assert(!!preservingnode)
    const t0 = performance.now()

    showNode(ht, preservingnode, { re: 0, im: 0 })
    // the next frame's path search starts here: the node the caller keeps in place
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

/**
 * Hypertree.animateTo (documented there). newP is where the root is shown at the end: the
 * root's view position goes there on a straight line, the root the origin while it runs
 * (the view is then P itself).
 */
export function animateTo(ht:Hypertree, resolve, reject, newP:C, newλ:number) : void {
    const state = ht.state.transformation.state
    const initP = rootView(ht), initλ = state.λ
    const way = CsubC(initP, newP)
    const zoom = newλ !== null && newλ !== undefined
    const targetλ = zoom ? ht.clampλ(newλ) : undefined
    const wayλ = zoom ? initλ - targetλ : 0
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
            // (the layout depends on λ: the frame's walk places what it shows)
            if (zoom) state.λ = targetλ + wayλ * waydone01
            showNode(ht, ht.data, CaddC(newP, CmulR(way, waydone01)))
            ht.frames.request('transform')
        }
    })
}

// A node shown within this radius of the disk goes to the middle by itself (animateToNode)
const NEAR_RADIUS = .99
// the root's view position is exact enough for an animation in the root's coordinates up to here
const ROOT_REACH = 1 - 1e-6

/**
 * api.gotoNode: animates n to the middle of the disk.
 *
 * A node in view (within NEAR_RADIUS) goes there on a straight line, at a constant
 * hyperbolic speed (the tree passes the middle evenly), and is the layout's origin while it
 * runs: exact however deep it is. A node far away is reached as animateTo does it, through
 * where the root is shown when n is in the middle, as long as the root is within reach at
 * both ends; else by the node's own way as well, from where the layout's bound puts it.
 */
export function animateToNode(ht:Hypertree, resolve, reject, n:N) : void {
    const t = ht.state.transformation, λ = t.state.λ
    ht.layoutChain(n, λ)
    const v0 = t.transformPoint(n.layout.z), r0 = Math.hypot(v0.re, v0.im)
    const own = originMoves(ht) && isFinite(r0)
    if (!own || r0 >= NEAR_RADIUS) {
        const P0 = rootView(ht), P1 = rootViewWith(ht, n, λ)
        if (!own || (Math.hypot(P0.re, P0.im) < ROOT_REACH && Math.hypot(P1.re, P1.im) < ROOT_REACH)) {
            animateTo(ht, resolve, reject, P1, null)
            return
        }
    }
    const way = Math.atanh(Math.min(r0, 1 - 1e-12))          // half its hyperbolic distance from the middle
    new Animation({
        name: 'animateToNode',
        resolve: resolve,
        reject: reject,
        done: ()=> ht.detailFrameAfterAnimation(),
        hypertree: ht,
        duration: ht.args.interaction.animation.duration,
        frame: (progress01)=> {
            const waydone01 = 1-ht.args.interaction.animation.easing(progress01)
            const f = r0 > 0 ? Math.tanh(way * waydone01) / r0 : 0
            showNode(ht, n, { re: v0.re * f, im: v0.im * f })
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
