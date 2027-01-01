// The zoom bounds and the start zoom of a tree: navigation.zoom.min / max with minFill
// over min (the λ bounds) and navigation.start (fit: its size, the first view), computed after loading.

import { N }                   from '../data/n'
import { HypertreeArgs } from '../config/schema'
import { HypertreeState, startMagic } from '../state/model-state'
import { IUnitDisk }           from '../view/unitdisk'
import { sigmoid }             from '../geometry/hyperbolic-math'
import { cacheUpdate, settleMagic } from '../filter/culling'
import { saveView, restoreView } from '../navigation/origin'

/** What the fit needs of the hypertree. */
export interface FitHost {
    args:         HypertreeArgs
    state:        HypertreeState
    data:         N
    unitdisk:     IUnitDisk
    layout:       { relative:boolean, origin:N | null, setOrigin(n:N | null): void }
    updateLayoutPath_(n:N): void
    clampλ(λ:number): number
    originChanged?(H:any): void
}

// the farthest visible node in view coordinates (the filter decides what is visible at λ,
// with the root in the middle; the projection maps the disk position to where it is
// drawn). settled: the weight filter's magic settles (at most BOUNDS_SETTLE_STEPS steps),
// the visible set the view at λ shows at rest.
// Why view coordinates, not disk: minFill means how much of the picture the tree fills.
// The Poincaré disk (view.projection 'poincare') maps disk to view by the identity, so
// measuring in the disk is the same as measuring in the view; other projections are not.
// The ball (equal-area, radial f(r) = 2r / √(1+3r²)) magnifies the center 2× linearly,
// so the drawn reach is larger than the disk reach — a tree that fills 95 % of the disk
// already fills 99 % of the ball, and the zoom would stop too early if measured in the
// disk. The rectangle (Schwarz–Christoffel) maps the disk to a rectangle, and rim()
// normalizes against it, so minFill means "fills that share of the rectangle".
const BOUNDS_SETTLE_STEPS = 200
const ZOOM_OUT_STEP = 1.3   // applyλBounds: λ ÷ this per measured zoom
function reachAt(ht:FitHost, λ:number, settled = false) : number {
    ht.state.transformation.state.λ = λ
    ht.updateLayoutPath_(ht.data)
    if (settled && ht.args.filter.nodes.count) settleMagic(ht.unitdisk, ht.unitdisk.cache, BOUNDS_SETTLE_STEPS)
    else cacheUpdate(ht.unitdisk, ht.unitdisk.cache)
    const visible = ht.state.transformation.cache.unculledNodes || []
    const projection = ht.unitdisk.args.projection
    // (the radius from the position: layout.zp, its polar form, is gone since 2026-12-05)
    let reach = 0
    for (const n of visible) {
        const z = n.layout && n.layout.z
        if (!z) continue
        const v = projection.toView(z)
        // rim(view): 0 at the center … 1 at the rim (the unit circle for the disk and
        // the ball, the rectangle's longer side for the rect view)
        const r = projection.rim({ re: v.re, im: v.im })
        if (r > reach) reach = r
    }
    return reach
}

/**
 * navigation.zoom.minFill: the lower λ bound at which the visible tree, with the root in
 * the middle, still reaches zoom.minFill of the picture's rim — the unit circle in the
 * disk and the ball, the longer edge in the rectangle (the radius grows with λ, so a
 * bisection). Zooming out further would leave the tree a small spot in the middle. A
 * tree that never reaches it (small, or bounded by zoom.max) must reach minFill of
 * its largest reach (at the upper bound) instead, so the zoom keeps a range.
 * The upper bound is zoom.max as configured: in layoutBergé a link whose parent is in
 * the middle is λ long (a normal link; leaves among many siblings get an extra length
 * L, staggered outward, and are not the measure: bounding those made the normal links
 * a third as long), so zoom.max is the longest normal link in the middle. (Until
 * 2026-11-29 also zoom.maxLinkLength, which only replaced the upper bound.)
 * The view stays: the measuring shows the root in the middle, then the view goes back to
 * where it was (until 2026-12-12 it was left there: a change of the layout, the filter
 * weights or the zoom bounds at runtime put the root in the middle).
 */
export function applyλBounds(ht:FitHost) : void {
    if (!ht.data) return
    // always from the configured values (ht.args): the result goes into the state, so a
    // later computation (another layout, minFill off) never starts from an earlier result
    const zoom = ht.args.navigation.zoom
    const configured:[number, number] = [zoom.min, zoom.max]
    const fill = zoom.minFill
    if (!fill) {
        const [lo, hi] = configured
        ht.state.zoomBounds = lo > hi ? [hi, hi] : configured
        return
    }
    const max = configured[1]
    const λstart = ht.state.transformation.state.λ, view = saveView(ht)
    // the reach is measured with the visible set the view at that zoom shows at rest: the
    // weight filter settles at each measured zoom, from the start factor (startMagic) at the
    // upper bound, then from the last measured zoom's. The bounds depend on the configuration
    // and the tree only, not on how the filter adapted since (a live change gives the bounds
    // of a fresh tree). Until 2026-12-14 each measured zoom took one step of the count
    // controller (or a jump) from where the last one left it: zoomed out, a filter that
    // weighs the middle strongly showed far too many at first, the jump down hid the outer
    // nodes, and the lower bound rose (Spermatophyta λ .037 → .131); settled, the tree
    // reaches minFill there (r .956 at λ .037)
    const magic = ht.state.magic
    ht.state.magic = startMagic(ht.data)
    // a tree that never reaches minFill (small, or bounded by zoom.max) must fill
    // minFill of its largest reach instead: before, its lower bound became the upper one
    // and the zoom was frozen (lo = hi)
    const reachMax = reachAt(ht, max, true)
    const target = reachMax >= fill ? fill : fill * reachMax
    let λ = max
    if (reachMax > target) {
        // zoomed out step by step from the upper bound, as a user would: each zoom settles
        // from the last one's magic, a few filter passes. (A bisection from λ 1e-5 settled
        // there first: nearly the whole tree in the disk, each pass over most of its nodes.)
        let hi = max, lo = max
        while (true) {
            lo = hi / ZOOM_OUT_STEP
            if (lo < 1e-5 || reachAt(ht, lo, true) < target) break
            hi = lo
        }
        // between the last zoom that reached the target and the first that did not
        // (6 halvings: within 0.4 % of λ)
        if (lo >= 1e-5) for (let i = 0; i < 6; i++) {
            const mid = Math.sqrt(lo * hi)
            if (reachAt(ht, mid, true) >= target) hi = mid; else lo = mid
        }
        λ = hi
    }
    ht.state.zoomBounds = [λ, max]
    ht.state.magic = magic
    ht.state.transformation.state.λ = λstart
    restoreView(ht, view)
}

/**
 * The start zoom: the largest λ at which the outermost visible node stays within
 * the size of start fit of the picture's rim (within the λ bounds; a start view zooms up
 * to this before its animation: fit's default size), the start position (start fit's
 * position), and the filter settled for the first frame. Each measured zoom with the visible
 * set the view shows there at rest (the weight filter settles, from the last measured zoom's
 * magic), as the zoom bounds (applyλBounds). Until 2026-12-14 each measured zoom took one plain
 * step of the count controller (no jumps): magic climbed by alpha per measurement and the
 * start depended on alpha (primates λ .293 with 1.05, .228 with 1.2; with 1.05 the search saw
 * 27–55 of the 192 nodes the start view then shows).
 * Only for start fit: the other start types (overview, view, node) zoom up to their own view
 * (playStart, from the λ of startView), the search's result went unused (2026-12-14: in the
 * application, whose pages start with overview, view or node, the settled search took up to
 * 280 ms at load, 1949 ms with the CPU 4× slower); they keep the current zoom, within the bounds.
 */
export function findInitλ(ht:FitHost) : void {
    const s = ht.args.navigation.start
    if (s.type === 'fit') {
        let fitting:number = undefined, tooLarge:number = undefined
        for (let i=0; i<50; i++) {
            const λ = .02 + sigmoid(i/50) * .75
            if (reachAt(ht, λ, true) > s.size) { tooLarge = λ; break }
            fitting = λ
        }
        // the coarse steps used to stop at the first λ beyond the size: refine
        // between the last fitting and the first too large step (bisection)
        if (fitting !== undefined && tooLarge !== undefined) {
            let lo = fitting, hi = tooLarge
            for (let i=0; i<12; i++) {
                const mid = (lo + hi) / 2
                if (reachAt(ht, mid, true) <= s.size) lo = mid; else hi = mid
            }
            reachAt(ht, lo, true)
        }
    }
    // the start zoom obeys navigation.zoom.min / max like every other zoom
    const fitλ = ht.state.transformation.state.λ
    const startλ = ht.clampλ(fitλ)
    if (startλ !== fitλ || s.type !== 'fit') {
        ht.state.transformation.state.λ = startλ
        ht.updateLayoutPath_(ht.data)
        cacheUpdate(ht.unitdisk, ht.unitdisk.cache)
    }
    // start fit's position: the initial translation
    const start = s.type === 'fit' ? s.position : null
    if (start) {
        ht.state.transformation.state.P = { re: start.re, im: start.im }
        cacheUpdate(ht.unitdisk, ht.unitdisk.cache)
    }
    // the filter's magic settles now, so the first frame shows the final visible set
    if (ht.args.filter.nodes.count)
        settleMagic(ht.unitdisk, ht.unitdisk.cache)
}
