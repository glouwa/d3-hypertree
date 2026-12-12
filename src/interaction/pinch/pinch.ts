import { N }                  from '../../data/n'
import { C, CsubC, CaddC, CmulR } from '../../geometry/hyperbolic-math'
import { diskPos }            from '../../geometry/cayley'
import { Hypertree }          from '../../hypertree'
import { Transformation }     from '../../navigation/transformation'
import { PinchOptions }       from '../../config/schema'

// The pinch variants (interaction.pinch.mode, docs/dev/interaction/PINCH.md): one file each in this
// folder, created by createPinch (index.ts) when the second finger touches. The
// interaction layer keeps the fingers' traces and hands the two latest points to the
// variant on every move; the variant changes the transformation's λ and P.

/** What a pinch variant works with; the interaction layer gives it at the second finger's touch. */
export interface PinchContext {
    hypertree:      Hypertree
    transformation: Transformation<N>
    unculledNodes:  N[]               // the visible nodes of the frame at the touch
    pointerRadius:  number            // navigation.bounds.pointerRadius: finger points are clamped to it
    options:        PinchOptions      // interaction.pinch
}

/** A running pinch: both fingers on the disk. */
export interface Pinch {
    /** Both fingers moved to the disk points m1, m2 (not yet clamped): set λ and P. */
    move(m1:C, m2:C) : void
    /** The fingers' midpoint as the variant tracks it (unitdisk.pinchcenter, the zoom layers' center). */
    readonly center : C
    /**
     * The highlighted node while pinching: the one whose cell the fingers' midpoint hits at
     * the start (in mode ratio also the node that keeps its place).
     */
    readonly anchor : N
}

/**
 * Starts a variant at the second finger's touch (m1 the first finger, m2 the second, disk
 * points). null: the variant cannot start here (createPinch falls back to ratio).
 */
export type PinchFactory = (ctx:PinchContext, m1:C, m2:C)=> Pinch | null

export const dist = (a:C, b:C)=> { const d = CsubC(a, b); return Math.sqrt(d.re * d.re + d.im * d.im) }
export const midpoint = (a:C, b:C)=> CmulR(CaddC(a, b), .5)

/** The k visible nodes nearest to the disk point m, nearest first (what the voronoi cell under m would give, for k = 1). */
export function nearestUnculled(nodes:N[], m:C, k:number) : N[] {
    const best:{ n:N, d:number }[] = []
    for (const n of nodes) {
        const z = diskPos(n), dx = z.re - m.re, dy = z.im - m.im, d = dx * dx + dy * dy
        if (best.length < k || d < best[best.length - 1].d) {
            best.push({ n, d }); best.sort((a, b)=> a.d - b.d)
            if (best.length > k) best.pop()
        }
    }
    return best.map(b=> b.n)
}
