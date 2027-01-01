// The tree's animations: goto and zoom (the frames of interaction/animation.ts), the
// start animation and the start view, and laying out a node's path for a new zoom.
// Functions of the tree; the class Hypertree (../hypertree.ts) holds the members and delegates.
import { N }                   from '../data/n'
import { nodeAt }              from '../data/children-order'
import { showNode, showAt, setOrigin, rootView, rootViewWith, originMoves, originOf } from '../navigation/origin'
import { Mob, IDENTITY, alongPath, mobAt0, mobDir, mobDist, mobMul, stepMob, treePath, viewMob } from '../navigation/tree-path'
import { layoutNode }          from '../filter/culling'
import { C }                   from '../geometry/hyperbolic-math'
import { CaddC, CsubC, CmulR } from '../geometry/hyperbolic-math'
import { Animation, ContinuousZoom } from '../interaction/animation'
import type { Hypertree }     from '../hypertree'

/** A view as the tuple (node, P) with its zoom: the node shown at P (no node: the root). */
export interface StartView { node:N | undefined, P:C, λ:number }

/**
 * The view, serializable (api.view(), api.goto): the node at path (child indices from the
 * root in the data's order, [] the root) shown at the disk position P, at the zoom λ.
 */
export interface TreeView { path:number[], P:C, λ:number }

/** What api.goto takes besides a P of the root: a node (or its path) shown at P (default the middle), a zoom (default: kept). */
export interface ViewTarget { node?:N, path?:ArrayLike<number>, P?:C, λ?:number | null }

/** Hypertree.startView (documented there). */
export function startView(ht:Hypertree) : StartView {
    if (ht.startView_) return ht.startView_
    const s = ht.args.navigation.start
    let v:{ node?:N, P:C, λ:number }
    if (s.type === 'overview') v = ht.api.overview()
    else if (s.type === 'view') {
        // (a path that names no node, e.g. a link to another version of the data: the overview)
        const node = s.path && s.path.length ? nodeAt(ht.data, s.path) : ht.data
        v = node ? { node: node === ht.data ? undefined : node, P: s.P, λ: s.λ } : ht.api.overview()
    }
    else if (s.type === 'node') v = nodeView(ht, s.find, s.λ, s.P)
    else v = { P: (s.type === 'fit' && s.position) || { re: 0, im: 0 }, λ: ht.initλ }
    return ht.startView_ = { node: v.node, P: { re: v.P.re, im: v.P.im }, λ: ht.clampλ(v.λ) }
}

// navigation.start 'node': the first node find accepts, at P (default the middle) at λ; none: the overview
function nodeView(ht:Hypertree, find:((n:N)=> boolean) | null, λ:number, P:C | undefined) : { node?:N, P:C, λ:number } {
    let found:N | null = null
    if (find && ht.data) ht.data.each((n:N)=> { if (!found && find(n)) found = n })
    if (!found) return ht.api.overview()
    return { node: found, P: P ? { re: P.re, im: P.im } : { re: 0, im: 0 }, λ }
}

/** Whether the start zooms up from a point and moves to its view (navigation.start; not 'fit', not animate false). */
export function startAnimates(ht:Hypertree) : boolean {
    const s = ht.args.navigation.start
    return s.type !== 'fit' && (<any>s).animate !== false
}

// navigation.start with animate false: the start view at once, as the next frame draws it
function showStart(ht:Hypertree) : void {
    const v = ht.startView(), s = ht.state.transformation.state
    ht.growTo = null
    s.λ = v.λ
    showNode(ht, v.node || ht.data, v.P)                 // (no node: the root at P)
    ht.update.transformation()
}

/** Animates to a start view (startView(), api.gotoStart): the node at P, or the root at P. */
export function animateToStart(ht:Hypertree, resolve, reject, v:StartView, λ:number | null) : void {
    if (v.node) animateToView(ht, resolve, reject, v.node, v.P, λ)
    else ht.animateTo(resolve, reject, v.P, λ)
}

// navigation.start overview, view or node: the start animation, zoomed up to its λ, then moved to its P
/**
 * After the start waited (api.startAfter), before the tree is shown: the tree as the
 * start animation begins, a point (λ .001, the sizes grown with it), so its first visible
 * frame is not the full tree.
 */
export function showStartPoint(ht:Hypertree) : void {
    if (ht.args.navigation.start.type === 'fit' || !ht.data) return
    // (animate false: the start view itself is the first visible frame)
    if (!startAnimates(ht)) { showStart(ht); return }
    ht.growTo = ht.clampλ(ht.startView().λ)
    ht.state.transformation.state.λ = .001
    ht.update.transformation()
}

export function playStart(ht:Hypertree) : Promise<void> {
    if (ht.args.navigation.start.type === 'fit' || !ht.data) return Promise.resolve()
    if (!startAnimates(ht)) { showStart(ht); return Promise.resolve() }
    const v = ht.startView()
    ht.state.transformation.state.λ = v.λ
    return new Promise<void>((ok, err)=> ht.animateUp(ok, err))
        .then(()=> new Promise<void>((ok, err)=> animateToStart(ht, ok, err, v, null)))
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

// A node shown within this radius of the disk is in view: it goes to its target by itself
const NEAR_RADIUS = .99
const NEAR_DIST = 2 * Math.atanh(NEAR_RADIUS)            // the same as a distance from the middle
// the root's coordinates are exact enough for an animation in them up to this radius (animateTo)
const ROOT_REACH = 1 - 1e-6
const ROOT_REACH_DIST = 2 * Math.atanh(ROOT_REACH)
// the geodesic way moves the view by at most this per step (hyperbolic units); between the
// steps the origin follows, so the nodes in view stay near it
const GEODESIC_STEP = 4
const ZERO:C = { re: 0, im: 0 }

/**
 * Hypertree.animateTo (documented there). newP is where the root is shown at the end: the
 * root's view position goes there on a straight line, the root the origin while it runs
 * (the view is then P itself). A root beyond the reach of its coordinates at either end (a
 * layout with a moving origin, deep in the tree): animateToView with the root as the target.
 */
export function animateTo(ht:Hypertree, resolve, reject, newP:C, newλ:number) : void {
    if (originMoves(ht) && (Math.hypot(newP.re, newP.im) >= ROOT_REACH || mobDist(shownMob(ht, ht.data)) >= ROOT_REACH_DIST)) {
        animateToView(ht, resolve, reject, ht.data, newP, newλ)
        return
    }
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
        // (the view moves by the distance of the root's two places: a translation)
        duration: durationOf(ht, hdist(initP, newP), zoom && targetλ !== initλ),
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

// the map from n's own coordinates to the disk (the view after the tree path from the
// origin to n, its links placed for the view's zoom): where n is shown, exact at any distance
function shownMob(ht:Hypertree, n:N) : Mob {
    const s = ht.state.transformation.state, o = originOf(ht)
    ht.layoutChain(o, s.λ)
    ht.layoutChain(n, s.λ)
    return alongPath(viewMob(s.P, s.θ), treePath(o, n))
}

// the point at the share k (0..1) of the geodesic from a to b (both in the disk)
function geodesicAt(a:C, b:C, k:number) : C {
    if (k <= 0) return { re: a.re, im: a.im }
    if (k >= 1) return { re: b.re, im: b.im }
    // u = T(−a)(b) = (b − a) / (1 − ā·b): b seen from a
    const nr = b.re - a.re, ni = b.im - a.im
    const dr = 1 - (a.re * b.re + a.im * b.im), di = -(a.re * b.im - a.im * b.re)
    const d2 = dr * dr + di * di
    const ur = (nr * dr + ni * di) / d2, ui = (ni * dr - nr * di) / d2
    const r = Math.hypot(ur, ui)
    if (!(r > 0)) return { re: a.re, im: a.im }
    // the point at the share k of its hyperbolic distance, then back: T(a)(w) = (w + a) / (1 + ā·w)
    const f = Math.tanh(k * Math.atanh(Math.min(r, 1 - 1e-16))) / r
    const wr = ur * f, wi = ui * f
    const er = 1 + a.re * wr + a.im * wi, ei = a.re * wi - a.im * wr
    const e2 = er * er + ei * ei, or = wr + a.re, oi = wi + a.im
    return { re: (or * er + oi * ei) / e2, im: (oi * er - or * ei) / e2 }
}

/** api.gotoNode: animates n to the middle of the disk (animateToView). */
export function animateToNode(ht:Hypertree, resolve, reject, n:N) : void {
    animateToView(ht, resolve, reject, n, ZERO, null)
}

/**
 * An animation to the view that shows the node n at the disk position P at the zoom newλ
 * (null: kept): the view (node, P) of api.goto and api.view().
 *
 * n in view (within NEAR_RADIUS): it goes there by itself on the geodesic, eased
 * (interaction.animation.easing) over its hyperbolic way, and is the layout's origin while it
 * runs: exact however deep it is, the same pace wherever the root is. Out of view: as
 * interaction.animation.far says, 'stages' (default) along the tree path from the origin to
 * n: a node of the path in view goes to the middle, then the next one from there, the last
 * one (n) to P; 'geodesic': the middle of the view moves on the geodesic toward n, the
 * origin following it, until n is in view, then n goes to P by itself. λ goes to newλ over
 * the whole way. A layout that keeps the root as its origin: through where the root is
 * shown at the end (animateTo, within the reach of the root's coordinates).
 */
export function animateToView(ht:Hypertree, resolve, reject, n:N, P:C, newλ:number | null) : void {
    const s = ht.state.transformation.state
    const λ0 = s.λ, λ1 = newλ !== null && newλ !== undefined ? ht.clampλ(newλ) : λ0
    if (!originMoves(ht)) {
        animateTo(ht, resolve, reject, n === ht.data ? P : rootViewWith(ht, n, λ1, P), newλ)
        return
    }
    const λAt = (E:number)=> λ1 === λ0 ? λ0 : λ0 + (λ1 - λ0) * E
    const zoom = λ1 !== λ0
    const o = originOf(ht), path = treePath(o, n), M = shownMob(ht, n), d = mobDist(M)
    // (the way's length: how far the middle of the view moves, hyperbolic units)
    if (path.length === 1 || d < NEAR_DIST) {
        byStages(ht, resolve, reject, [n], [1], P, λAt, false, durationOf(ht, hdist(mobAt0(M), P), zoom))
        return
    }
    const f = ht.args.interaction.animation.far
    if ((typeof f === 'function' ? f(o, n) : f) === 'geodesic') {
        byGeodesic(ht, resolve, reject, n, P, λAt, durationOf(ht, d + hdist(ZERO, P), zoom))
        return
    }
    const { ways, lengths } = stagesOf(ht, path, Math.max(λ0, λ1))
    byStages(ht, resolve, reject, ways, lengths, P, λAt, true, durationOf(ht, lengths.reduce((a, l)=> a + l, 0), zoom))
}

// the hyperbolic distance of two points of the disk
function hdist(a:C, b:C) : number {
    const nr = b.re - a.re, ni = b.im - a.im
    const dr = 1 - (a.re * b.re + a.im * b.im), di = -(a.re * b.im - a.im * b.re)
    const r = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
    return 2 * Math.atanh(Math.min(r, 1 - 1e-16))
}

// An animation's duration for a way of this length (hyperbolic units): at
// interaction.animation.speed, at least duration when it also zooms (a zoom has no way);
// speed null: duration. Duration 0: no animations.
function durationOf(ht:Hypertree, way:number, zoom:boolean) : number {
    const a = ht.args.interaction.animation
    if (!(a.duration > 0)) return 0
    if (a.speed === null || a.speed === undefined || !(a.speed > 0)) return a.duration
    const t = 1000 * way / a.speed
    return zoom ? Math.max(t, a.duration) : t
}

// The stages of a tree path (path[0] the origin) at the zoom λ: from the middle of the view
// the farthest node of the path still in view (within NEAR_DIST), from it the next one, and
// so on to the end; each stage's length its hyperbolic way.
function stagesOf(ht:Hypertree, path:N[], λ:number) : { ways:N[], lengths:number[] } {
    const s = ht.state.transformation.state
    ht.layoutChain(path[0], λ)
    ht.layoutChain(path[path.length - 1], λ)
    const ways:N[] = [], lengths:number[] = []
    let seed = viewMob(s.P, s.θ), j = 0
    while (j < path.length - 1) {
        let M = seed, best = j + 1, way = 0
        for (let k = j + 1; k < path.length; k++) {
            M = mobMul(M, stepMob(path, k))
            const d = mobDist(M)
            if (k > j + 1 && d >= NEAR_DIST) break
            best = k; way = d
        }
        ways.push(path[best]); lengths.push(way)
        j = best
        seed = IDENTITY                                    // (from now on seen from the stage's node, then in the middle)
    }
    return { ways, lengths }
}

// The nodes ways[i] go to the middle one after the other, the last one to P, each on the
// geodesic from where it is when its stage begins; the time shared by the stages' lengths,
// the easing over the whole way. far: the walk starts at the moving node (it is in view).
function byStages(ht:Hypertree, resolve, reject, ways:N[], lengths:number[], P:C, λAt:(E:number)=> number, far:boolean, duration:number) : void {
    const t = ht.state.transformation, s = t.state
    const total = lengths.reduce((a, l)=> a + l, 0)
    const ends:number[] = []
    let acc = 0
    for (const l of lengths) { acc += l; ends.push(total > 0 ? acc / total : 1) }
    ends[ends.length - 1] = 1
    let i = 0, from:C | null = null
    new Animation({
        name: 'animateToView',
        resolve: resolve,
        reject: reject,
        done: ()=> ht.detailFrameAfterAnimation(),
        hypertree: ht,
        duration: duration,
        frame: (progress01)=> {
            const E = ht.args.interaction.animation.easing(progress01)
            s.λ = λAt(E)
            // the stages the time has passed: their node in the middle; the next one starts
            // from where it is then
            while (i < ways.length - 1 && E >= ends[i]) { showNode(ht, ways[i], ZERO); i++; from = null }
            if (!from) from = mobAt0(shownMob(ht, ways[i]))
            const begin = i ? ends[i - 1] : 0, span = ends[i] - begin
            const k = span > 0 ? Math.min(1, Math.max(0, (E - begin) / span)) : 1
            showNode(ht, ways[i], geodesicAt(from, i === ways.length - 1 ? P : ZERO, k))
            if (far) t.cache.centerNode = ways[i]
            ht.frames.request('transform')
        }
    })
}

// The middle of the view moves on the geodesic toward n (a drag by program, in steps of at
// most GEODESIC_STEP; after each the origin is the node of the tree path nearest to the
// middle), n's distance from the middle shrinking with the eased time; once n is in view it
// goes to P by itself (the rest of the time).
function byGeodesic(ht:Hypertree, resolve, reject, n:N, P:C, λAt:(E:number)=> number, duration:number) : void {
    const t = ht.state.transformation, s = t.state
    let Eprev = 0, Ein = 0, from:C | null = null
    new Animation({
        name: 'animateToView',
        resolve: resolve,
        reject: reject,
        done: ()=> ht.detailFrameAfterAnimation(),
        hypertree: ht,
        duration: duration,
        frame: (progress01)=> {
            const E = ht.args.interaction.animation.easing(progress01)
            s.λ = λAt(E)
            if (!from) {
                let M = shownMob(ht, n), d = mobDist(M)
                // n's distance after this frame: its distance now times the share of the
                // rest of the way that is left
                const r = E < 1 && Eprev < 1 ? d * (1 - E) / (1 - Eprev) : 0
                Eprev = E
                if (r < NEAR_DIST) {
                    // in view: from here n moves by itself, from where it is to be now
                    const ρ = Math.tanh(r / 2), φ = mobDir(M)
                    from = { re: ρ * Math.cos(φ), im: ρ * Math.sin(φ) }
                    Ein = E
                }
                else for (let step = 0; d - r > 1e-9 && step < 1000; step++) {
                    dragToward(ht, mobDir(M), Math.min(d - r, GEODESIC_STEP))
                    followPath(ht, n)
                    M = shownMob(ht, n); d = mobDist(M)
                }
            }
            if (from) {
                const k = Ein < 1 ? Math.min(1, Math.max(0, (E - Ein) / (1 - Ein))) : 1
                showNode(ht, n, geodesicAt(from, P, k))
                t.cache.centerNode = n
            }
            ht.frames.request('transform')
        }
    })
}

// the view moved by the distance δ toward the direction φ (seen from the middle): the layout
// point shown there goes to the middle, as a drag takes it (the rotation's rule kept)
function dragToward(ht:Hypertree, φ:number, δ:number) : void {
    const s = ht.state.transformation.state, ρ = Math.tanh(δ / 2)
    const cr = ρ * Math.cos(φ), ci = ρ * Math.sin(φ)
    // g = θ̄·(c − P) / (1 − P̄·c): the layout point the view shows at c
    const nr = cr - s.P.re, ni = ci - s.P.im
    const dr = 1 - (s.P.re * cr + s.P.im * ci), di = -(s.P.re * ci - s.P.im * cr)
    const d2 = dr * dr + di * di
    const qr = (nr * dr + ni * di) / d2, qi = (ni * dr - nr * di) / d2
    showAt(ht, { re: s.θ.re * qr + s.θ.im * qi, im: s.θ.re * qi - s.θ.im * qr }, ZERO)
}

// the origin: the node of the tree path from the origin to n that is nearest to the middle
// of the view (the picture stays); the next frame's walk starts there
function followPath(ht:Hypertree, n:N) : void {
    const s = ht.state.transformation.state, path = treePath(originOf(ht), n)
    let M = viewMob(s.P, s.θ), best = 0, bestD = mobDist(M)
    for (let k = 1; k < path.length; k++) {
        M = mobMul(M, stepMob(path, k))
        const d = mobDist(M)
        if (d < bestD) { best = k; bestD = d }
    }
    if (best > 0) setOrigin(ht, path[best])
    ht.state.transformation.cache.centerNode = path[best]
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
