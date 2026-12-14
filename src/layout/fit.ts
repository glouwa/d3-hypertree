// The zoom bounds and the start zoom of a tree: navigation.zoom.min / max with minFill
// over min (the λ bounds) and navigation.start (fit: its size, the first view), computed after loading.

import { N }                   from '../data/n'
import { HypertreeArgs, startTypes } from '../config/schema'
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
    findingInitλ: boolean
    updateLayoutPath_(n:N): void
    clampλ(λ:number): number
    originChanged?(H:any): void
}

// the farthest visible node (the filter decides what is visible at λ, with the root
// in the middle)
function reachAt(ht:FitHost, λ:number) : number {
    ht.state.transformation.state.λ = λ
    ht.updateLayoutPath_(ht.data)
    cacheUpdate(ht.unitdisk, ht.unitdisk.cache)
    const visible = ht.state.transformation.cache.unculledNodes || []
    // (the radius from the position: layout.zp, its polar form, is gone since 2026-12-05)
    let reach2 = 0
    for (const n of visible) {
        const z = n.layout && n.layout.z
        if (z) reach2 = Math.max(reach2, z.re * z.re + z.im * z.im)
    }
    return Math.sqrt(reach2)
}

/**
 * navigation.zoom.minFill: the lower λ bound at which the visible tree, with the root in
 * the middle, still reaches zoom.minFill of the disk radius (the radius grows with λ, so a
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
    // the reach is measured with the weight filter's start factor, as when a tree is
    // loaded: the bounds then depend on the configuration and the tree only, not on how
    // the filter adapted since (a live change gives the bounds of a fresh tree)
    const magic = ht.state.magic
    ht.state.magic = startMagic(ht.data)
    // a tree that never reaches minFill (small, or bounded by zoom.max) must fill
    // minFill of its largest reach instead: before, its lower bound became the upper one
    // and the zoom was frozen (lo = hi)
    const reachMax = reachAt(ht, max)
    const target = reachMax >= fill ? fill : fill * reachMax
    let λ = max
    if (reachMax > target) {
        let lo = 1e-5, hi = max
        for (let i = 0; i < 40; i++) {
            const mid = Math.sqrt(lo * hi)
            if (reachAt(ht, mid) >= target) hi = mid; else lo = mid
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
 * the size of start fit of the disk radius (within the λ bounds; a start view zooms up
 * to this before its animation: fit's default size), the start position (start fit's
 * position), and the filter settled for the first frame.
 */
export function findInitλ(ht:FitHost) : void {
    const s = ht.args.navigation.start
    const initSize = s.type === 'fit' ? s.size : startTypes.fit.size
    let fitting:number = undefined, tooLarge:number = undefined
    // the filter takes plain steps meanwhile (culling.ts: no jumps over equal
    // weights, no further updates): the start zoom as before
    ht.findingInitλ = true
    for (let i=0; i<50; i++) {
        const λ = .02 + sigmoid(i/50) * .75
        if (reachAt(ht, λ) > initSize) { tooLarge = λ; break }
        fitting = λ
    }
    // the coarse steps used to stop at the first λ beyond initSize: refine
    // between the last fitting and the first too large step (bisection)
    if (fitting !== undefined && tooLarge !== undefined) {
        let lo = fitting, hi = tooLarge
        for (let i=0; i<12; i++) {
            const mid = (lo + hi) / 2
            if (reachAt(ht, mid) <= initSize) lo = mid; else hi = mid
        }
        reachAt(ht, lo)
    }
    ht.findingInitλ = false
    // the start zoom obeys navigation.zoom.min / max like every other zoom
    const fitλ = ht.state.transformation.state.λ
    const startλ = ht.clampλ(fitλ)
    if (startλ !== fitλ) {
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
