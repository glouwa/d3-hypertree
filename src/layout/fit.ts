// The zoom bounds and the start zoom of a tree: navigation.zoom.minFill / zoom.maxLinkLength
// (the λ bounds) and navigation.start (fit: its size, the first view), computed after loading.

import { N }                   from '../data/n'
import { HypertreeArgs, startTypes } from '../config/schema'
import { HypertreeState }      from '../state/model-state'
import { IUnitDisk }           from '../view/unitdisk'
import { sigmoid }             from '../geometry/hyperbolic-math'
import { cacheUpdate, settleMagic } from '../filter/culling'

/** What the fit needs of the hypertree. */
export interface FitHost {
    args:         HypertreeArgs
    state:        HypertreeState
    data:         N
    unitdisk:     IUnitDisk
    findingInitλ: boolean
    updateLayoutPath_(n:N): void
    clampλ(λ:number): number
}

// the farthest visible node (the filter decides what is visible at λ, with the root
// in the middle)
function reachAt(ht:FitHost, λ:number) : number {
    ht.state.transformation.state.λ = λ
    ht.updateLayoutPath_(ht.data)
    cacheUpdate(ht.unitdisk, ht.unitdisk.cache)
    const visible = ht.state.transformation.cache.unculledNodes || []
    return visible.reduce((m, n)=> Math.max(m, n.layout && n.layout.zp ? n.layout.zp.r : 0), 0)
}

/**
 * navigation.zoom.minFill: the lower λ bound at which the visible tree, with the root in
 * the middle, still reaches zoom.minFill of the disk radius (the radius grows with λ, so a
 * bisection). Zooming out further would leave the tree a small spot in the middle. A
 * tree that never reaches it gets zoom.bounds[1].
 * navigation.zoom.maxLinkLength: the upper bound. In layoutBergé a link whose parent is in
 * the middle is λ long (a normal link; leaves among many siblings get an extra length
 * L, staggered outward, and are not the measure: bounding those made the normal links
 * a third as long), so λ = zoom.maxLinkLength.
 */
export function applyλBounds(ht:FitHost) : void {
    if (!ht.data) return
    const maxLink = ht.args.navigation.zoom.maxLinkLength
    if (maxLink)
        ht.args.navigation.zoom.bounds = [ht.args.navigation.zoom.bounds[0], maxLink]
    const fill = ht.args.navigation.zoom.minFill
    if (!fill) {
        const [lo, hi] = ht.args.navigation.zoom.bounds
        if (lo > hi) ht.args.navigation.zoom.bounds = [hi, hi]
        return
    }
    const max = ht.args.navigation.zoom.bounds[1]
    const λstart = ht.state.transformation.state.λ
    let λ = max
    if (reachAt(ht, max) > fill) {
        let lo = 1e-5, hi = max
        for (let i = 0; i < 40; i++) {
            const mid = Math.sqrt(lo * hi)
            if (reachAt(ht, mid) >= fill) hi = mid; else lo = mid
        }
        λ = hi
    }
    // a new array: zoom.bounds may be shared with a preset
    ht.args.navigation.zoom.bounds = [λ, max]
    ht.state.transformation.state.λ = λstart
    ht.updateLayoutPath_(ht.data)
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
    // the start zoom obeys navigation.zoom.bounds like every other zoom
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
    if (ht.args.filter.culling.weightFilter)
        settleMagic(ht.unitdisk, ht.unitdisk.cache)
}
