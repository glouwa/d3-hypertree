// The origin: the node at the center of the layout's coordinates, and the view relative to it
// (docs/dev/layout/FOCUS-ROOTED-LAYOUT.md).
//
// A layout that places every node in its parent's coordinates (Layout.relative) can take any
// node as the center of its coordinates: the origin (Layout.origin; the root otherwise and at
// the start). The view { P, θ } maps the layout's coordinates to the disk, w -> T(P)(θ·w) with
// T(a)(w) = (w + a) / (1 + ā·w): P is where the origin is shown, θ how the picture is turned
// around it. Only the nodes near the view are ever computed, and they are near the origin,
// so their positions are exact at any depth of the tree.
//
// The rotation is not free: a view never turns the picture at the root (ht.state.rotation,
// 1 unless the application set one). Seen from the root's coordinates every view is a
// translation, and far from the root the direction to it stays where it is on the screen
// while the view moves. viewAt and rotationAt keep that for any origin.
//
// Three ways to set a view:
//   showNode(n, at)    the node n shown at the disk position at; n becomes the origin
//   showAt(g, to)      the layout point g (the origin's coordinates) shown at to
//   setOrigin(n)       another origin, the picture stays as it is
// and back to a view saved before (saveView, restoreView), after a computation that moved
// the view to measure something (layout/fit.ts).
import { N }                        from '../data/n'
import { C, T, translationTo }      from '../geometry/hyperbolic-math'
import { IDENTITY, alongPath, mobAt0, treePath } from './tree-path'

/** What the origin's functions need of the hypertree. */
export interface OriginHost {
    data:   N
    args:   { navigation: { origin: 'center' | 'root' | ((center:N, origin:N)=> N | null) } }
    layout: { relative:boolean, origin:N | null, setOrigin(n:N | null): void }
    state:  { rotation:C, transformation: { state:T, cache:{ centerNode:N } } }
    // the chain from the root to n placed for λ (tree/animation.ts)
    layoutChain(n:N, λ:number): void
    // the layout's coordinates are others now, for who keeps positions of his own. H: the
    // new origin's position and turn in the old coordinates (the map from the new ones to
    // the old ones); null: not known
    originChanged?(H:{ P:C, θ:C } | null): void
    transition?:    any
    isInitializing: boolean
}

// While the view moves (a drag, a glide, a pinch) the origin stays until it is this far from
// the middle of the disk: the nodes in view are then still far inside the layout's bound.
const MOVING_RADIUS = .99

/** The node at the center of the layout's coordinates. */
export function originOf(ht:OriginHost) : N {
    return (ht.layout && ht.layout.origin) || ht.data
}

/** Whether the origin may be another node than the root (the layout can, navigation.origin lets it). */
export function originMoves(ht:OriginHost) : boolean {
    return !!ht.layout && ht.layout.relative && ht.args.navigation.origin !== 'root'
}

// the root's place in the origin's coordinates for the zoom λ: its position q and its turn,
// from the map along the tree path (tree-path.ts: exact also where the root is farther than
// positions hold; then q is a point at the rim in the root's direction, which is what the
// rotation's rule needs of it)
function rootPlace(ht:OriginHost, λ:number) : { z:C, θre:number, θim:number } {
    const o = originOf(ht)
    ht.layoutChain(o, λ)
    // the root's own coordinates -> the origin's: w -> (a·w + b) / (b̄·w + ā) = T(q)(θ·w),
    // q = b / ā, θ = a / ā
    const M = alongPath(IDENTITY, treePath(o, ht.data))
    const a2 = M.ar * M.ar + M.ai * M.ai
    // (far away |q| rounds to 1 or beyond: kept inside the disk, in its direction)
    const z = mobAt0(M), r = Math.hypot(z.re, z.im)
    if (r > ROOT_RIM) { z.re *= ROOT_RIM / r; z.im *= ROOT_RIM / r }
    return { z, θre: (M.ar * M.ar - M.ai * M.ai) / a2, θim: 2 * M.ar * M.ai / a2 }
}
const ROOT_RIM = 1 - 1e-12

/**
 * The rotation of the view that shows the origin at c: θ = ρ̄·(ρ − c·q̄) / conj(ρ − c·q̄),
 * ρ = rotation·conj(θ_root), q the root's position (the view after the map from the root's
 * own coordinates into the layout's is a translation turned by ht.state.rotation). λ: the
 * zoom the layout is placed for (default: the view's).
 */
export function rotationAt(ht:OriginHost, c:C, λ = ht.state.transformation.state.λ) : C {
    const s = ht.state.transformation.state
    if (originOf(ht) === ht.data) return s.θ
    const R = rootPlace(ht,λ), q = R.z, u = ht.state.rotation
    const ρr = u.re * R.θre + u.im * R.θim, ρi = u.im * R.θre - u.re * R.θim        // rotation·conj(θ_root)
    const wr = ρr - (c.re * q.re + c.im * q.im), wi = ρi - (c.im * q.re - c.re * q.im)   // ρ − c·q̄
    const n2 = wr * wr + wi * wi
    if (!(n2 > 0)) return s.θ
    const pr = (wr * wr - wi * wi) / n2, pi = 2 * wr * wi / n2                       // w / conj(w)
    return { re: ρr * pr + ρi * pi, im: ρr * pi - ρi * pr }                         // ρ̄·…
}

/**
 * The view { P, θ } that shows the layout point g (the origin's coordinates) at the disk
 * position to: T(to)∘Rot(ω)∘T(−g) with ω = ρ·w / conj(w), w = 1 − ḡ·q − ρ̄·to·(q̄ − ḡ)
 * (ρ and q as in rotationAt). With the root as the origin: the translation that keeps θ.
 * λ: the zoom the layout is placed for (default: the view's).
 */
export function viewAt(ht:OriginHost, g:C, to:C, λ = ht.state.transformation.state.λ) : { P:C, θ:C } {
    const s = ht.state.transformation.state
    if (originOf(ht) === ht.data) return { P: translationTo(s.θ, g, to), θ: s.θ }
    const R = rootPlace(ht,λ), q = R.z, u = ht.state.rotation
    const ρr = u.re * R.θre + u.im * R.θim, ρi = u.im * R.θre - u.re * R.θim
    const gqr = g.re * q.re + g.im * q.im, gqi = g.re * q.im - g.im * q.re          // ḡ·q
    const dr = q.re - g.re, di = g.im - q.im                                         // q̄ − ḡ
    const tr = to.re * dr - to.im * di, ti = to.re * di + to.im * dr                 // to·(q̄ − ḡ)
    const wr = 1 - gqr - (ρr * tr + ρi * ti), wi = -gqi - (ρr * ti - ρi * tr)        // 1 − ḡ·q − ρ̄·to·(q̄ − ḡ)
    const n2 = wr * wr + wi * wi
    if (!(n2 > 0)) return { P: translationTo(s.θ, g, to), θ: s.θ }
    const pr = (wr * wr - wi * wi) / n2, pi = 2 * wr * wi / n2
    const ωr = ρr * pr - ρi * pi, ωi = ρr * pi + ρi * pr                             // ω
    const xr = ωr * g.re - ωi * g.im, xi = ωr * g.im + ωi * g.re                     // ω·g
    const Dr = 1 - (to.re * xr + to.im * xi), Di = to.im * xr - to.re * xi           // 1 − conj(to)·ω·g
    const d2 = Dr * Dr + Di * Di
    const nr = to.re - xr, ni = to.im - xi
    const cr = (Dr * Dr - Di * Di) / d2, ci = -2 * Dr * Di / d2                      // conj(D) / D
    return { P: { re: (nr * Dr + ni * Di) / d2, im: (ni * Dr - nr * Di) / d2 },
             θ: { re: ωr * cr - ωi * ci, im: ωr * ci + ωi * cr } }
}

/** The view set so that the layout point g (the origin's coordinates) is shown at to. */
export function showAt(ht:OriginHost, g:C, to:C) : void {
    const s = ht.state.transformation.state, v = viewAt(ht, g, to)
    s.P = v.P
    s.θ = v.θ
}

/**
 * The view set so that the node n is shown at the disk position at. With a layout that can
 * move its origin n becomes the origin (nothing of the old coordinates is needed: exact
 * however far n is); else n's chain is placed and the view translated.
 */
export function showNode(ht:OriginHost, n:N, at:C) : void {
    const s = ht.state.transformation.state, layout = ht.layout
    const root = ht.data, old = originOf(ht)
    if (!layout.relative || (n !== old && !originMoves(ht))) {
        // (the origin stays: the node's place in its coordinates, and the view that shows it at `at`)
        ht.layoutChain(n, s.λ)
        showAt(ht, n.layout.z, at)
        return
    }
    if (n !== old) {
        // (the picture's turn at the root is the view's own rotation while the root is the origin)
        if (old === root) ht.state.rotation = { re: s.θ.re, im: s.θ.im }
        layout.setOrigin(n === root ? null : n)
        if (ht.originChanged) ht.originChanged(null)
        s.θ = { re: ht.state.rotation.re, im: ht.state.rotation.im }       // (the root: its own turn; else below)
    }
    s.P = { re: at.re, im: at.im }
    if (n !== root) s.θ = rotationAt(ht, s.P)
}

/**
 * Another origin (null: the root), the picture as it is: with the new origin at z, turned by
 * θ_n, in the old coordinates, P' = T(P)(θ·z) and θ' = θ·θ_n·u,
 * u = conj(1 + P̄·θ·z) / (1 + P̄·θ·z). Returns whether the origin changed.
 */
export function setOrigin(ht:OriginHost, n:N | null) : boolean {
    const layout = ht.layout, root = ht.data
    if (!root || !layout || !layout.relative) return false
    const to = n || root, old = originOf(ht)
    if (to === old || !old.layout || !old.layout.z) return false
    const s = ht.state.transformation.state
    ht.layoutChain(to, s.λ)                               // the new origin in the old coordinates
    const L = <any>to.layout, z = L.z
    if (old === root) ht.state.rotation = { re: s.θ.re, im: s.θ.im }
    const wr = s.θ.re * z.re - s.θ.im * z.im, wi = s.θ.re * z.im + s.θ.im * z.re    // θ·z
    const Dr = 1 + s.P.re * wr + s.P.im * wi, Di = s.P.re * wi - s.P.im * wr         // 1 + P̄·θ·z
    const d2 = Dr * Dr + Di * Di
    const nr = wr + s.P.re, ni = wi + s.P.im
    const P = { re: (nr * Dr + ni * Di) / d2, im: (ni * Dr - nr * Di) / d2 }
    const cr = (Dr * Dr - Di * Di) / d2, ci = -2 * Dr * Di / d2
    const ar = s.θ.re * L.θre - s.θ.im * L.θim, ai = s.θ.re * L.θim + s.θ.im * L.θre // θ·θ_n
    const θ = { re: ar * cr - ai * ci, im: ar * ci + ai * cr }
    if (!isFinite(P.re) || !isFinite(P.im) || !isFinite(θ.re) || !isFinite(θ.im)) return false
    const H = { P: { re: z.re, im: z.im }, θ: { re: <number>L.θre, im: <number>L.θim } }
    layout.setOrigin(to === root ? null : to)
    if (ht.originChanged) ht.originChanged(H)
    s.P = P
    s.θ = θ
    return true
}

/** A view as it was: its translation and turn, the origin they are relative to, the turn at the root, the center node. */
export interface SavedView { P:C, θ:C, origin:N | null, rotation:C, centerNode:N }

/** The view as it is, to go back to with restoreView. */
export function saveView(ht:Pick<OriginHost, 'layout' | 'state'>) : SavedView {
    const t = ht.state.transformation, s = t.state, u = ht.state.rotation
    return { P: { re: s.P.re, im: s.P.im }, θ: { re: s.θ.re, im: s.θ.im }, origin: ht.layout ? ht.layout.origin : null,
             rotation: { re: u.re, im: u.im }, centerNode: t.cache.centerNode }
}

/**
 * Back to a view saved by saveView, at the zoom it was saved at: its origin again (the
 * positions are placed again when they are asked for), its translation and turn, and the
 * center node the next frame's search starts at.
 */
export function restoreView(ht:Pick<OriginHost, 'layout' | 'state' | 'originChanged'>, v:SavedView) : void {
    const layout = ht.layout, t = ht.state.transformation
    if (layout && layout.origin !== v.origin) {
        layout.setOrigin(v.origin)
        if (ht.originChanged) ht.originChanged(null)
    }
    t.state.P = { re: v.P.re, im: v.P.im }
    t.state.θ = { re: v.θ.re, im: v.θ.im }
    ht.state.rotation = { re: v.rotation.re, im: v.rotation.im }
    t.cache.centerNode = v.centerNode
}

// the view v applied to the layout point w: T(P)(θ·w)
function apply(v:{ P:C, θ:C }, w:C) : C {
    const wr = v.θ.re * w.re - v.θ.im * w.im, wi = v.θ.re * w.im + v.θ.im * w.re
    const Dr = 1 + v.P.re * wr + v.P.im * wi, Di = v.P.re * wi - v.P.im * wr
    const d2 = Dr * Dr + Di * Di, nr = wr + v.P.re, ni = wi + v.P.im
    return { re: (nr * Dr + ni * Di) / d2, im: (ni * Dr - nr * Di) / d2 }
}

/**
 * Where the root is shown: the view as the translation of the root's coordinates it is
 * (what P is while the root is the origin). Near the rim when the root is far away.
 */
export function rootView(ht:OriginHost) : C {
    const s = ht.state.transformation.state
    if (!ht.data || originOf(ht) === ht.data) return { re: s.P.re, im: s.P.im }
    return apply(s, rootPlace(ht,s.λ).z)
}

/**
 * Where the root is shown by the view that has the node n at the disk position at (default:
 * the middle) at the zoom λ. The view itself stays. Within the reach of the root's
 * coordinates only (a layout that keeps the root as its origin).
 */
export function rootViewWith(ht:OriginHost, n:N, λ:number, at:C = { re: 0, im: 0 }) : C {
    ht.layoutChain(n, λ)
    const v = viewAt(ht, n.layout.z, at, λ)
    return apply(v, rootPlace(ht, λ).z)
}

/**
 * With a frame: the origin follows the center node (the node nearest to the middle of the
 * disk, the last frame's). At rest whenever the two differ, after the frame is drawn; while
 * the view moves (moving: a drag, a glide, a pinch, a wheel burst) before the frame, and only
 * when the origin is far from the middle. Not while an animation runs (it sets the origin
 * itself) or the tree is initialized. (view/unitdisk.ts frame)
 */
export function followCenter(ht:OriginHost, moving:boolean) : boolean {
    if (!ht.data || !ht.layout || !ht.layout.relative || ht.isInitializing) return false
    const rule = ht.args.navigation.origin, origin = originOf(ht)
    // navigation.origin 'root' (also set while the tree runs): back to the root, at once
    if (rule === 'root') return origin !== ht.data && setOrigin(ht, null)
    if (ht.transition) return false
    const center = ht.state.transformation.cache.centerNode
    if (!center || !center.layout) return false
    if (moving) {
        const P = ht.state.transformation.state.P
        if (P.re * P.re + P.im * P.im < MOVING_RADIUS * MOVING_RADIUS) return false
    }
    const to = typeof rule === 'function' ? (rule(center, origin) || ht.data) : center
    return to !== origin && setOrigin(ht, to)
}
