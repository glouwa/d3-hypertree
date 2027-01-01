// The filters of the culling and of the label score (filter.nodes.filters,
// filter.labels.filters; config/schema.ts Filter, docs/dev/filter/FILTER-CONCEPT.md §4): a
// filter is `{ weight, scale? }` or null (off): its slot's value, through the scale where it
// has one (a scale description or a function of the value), to the power of its weight. The
// product of the filters that are on is the weight the culling compares with its threshold
// (the branch weight, the importance maximum, the relatedness ρ, the distance from the
// center, the angle to a heavier sibling) and the score the labels are ranked by (the subtree weight, the importance, ρ, the
// distance from the center of the view). (Until 2026-12-12 the culling's filters were terms,
// a scale or null, and the label filters had `on`.)
//
// A scale without a domain and range maps the value as it is (pow: value^exponent, no
// normalization to the tree's range: the culling compares ratios, and a leaf of weight 1
// must stay above 0). The common cases run without d3: no scale is the value, weight 2 its
// square. The output is kept above a floor, so a filter can never make a node weigh 0 (log
// of 1) or NaN.

import { isScaleSpec, valueScaleOf }           from '../config/scale'
import type { Filter, ScaledFilter, ValueScale, FilterValues } from '../config/schema'
import type { N }                              from '../data/n'

const FLOOR = 1e-9
type Fn = (x:number)=> number

// the functions built from the specs, once per spec object and content: an overlay merges
// into the existing spec object (config/resolve.ts mergeInto, e.g. only a new exponent), so
// the object alone is no key (until 2026-12-12 a changed term kept its old function)
const built = new WeakMap<object, { sig:string, f:Fn }>()

/** The function of a filter: its value to the power of its weight, through its scale first; null when the filter is off. */
export function filterFunction(f:Filter | ScaledFilter | null | undefined) : Fn | null {
    if (!f) return null
    const s = valueScale((<ScaledFilter>f).scale), p = power(f.weight)
    return p ? x=> p(s(x)) : s
}

/** A filter's weight as a function of its value: null for weight 1 (the value as it is). */
export const power = (w:number) : Fn | null => w === 1 ? null : w === 2 ? x=> above(x * x) : w === 0 ? ()=> 1 : x=> above(Math.pow(x, w))

/** The function of a filter's scale: the value as it is without one. */
export function valueScale(t:ValueScale | null | undefined) : Fn {
    if (t === null || t === undefined) return identity
    if (typeof t === 'function') return x=> above(t(x))
    if (!isScaleSpec(t)) return identity
    const sig = JSON.stringify(t)
    let b = built.get(t)
    if (!b || b.sig !== sig) built.set(t, b = { sig, f: valueScaleOf(t, FLOOR) })
    return b.f
}

export const above = (v:number)=> v > FLOOR ? v : FLOOR
// no scale, the default of the subtree filters: the value as it is
const identity = (x:number)=> above(x)

// (The products: the filters of the tree's static values are multiplied once per node,
// data/weights.ts precalc.cullBase and labelBase; the culling and the label ranking multiply
// the per-frame filters onto them. Until 2026-12-05 a function termProduct built the whole
// product per frame and called a getter per slot and node.)

/**
 * What a function in place of the filters gets (filter.nodes.filters, filter.labels.filters;
 * 2026-12-25): one object per frame, its plain numbers set for every node before the call. The
 * importance alone is a getter: the application's function, called only when the filter reads it.
 */
export class Values implements FilterValues {
    branchWeight = 1
    relatedness = 1
    centerDistance = 1
    angle = 1
    node:N = <any>undefined
    constructor(private importanceOf:((n:N)=> number) | null) {}
    get importance() { return this.importanceOf ? this.importanceOf(this.node) : 1 }
}
