// The terms of the culling and the scales of the label filters (filter.culling.terms, filter.labels.filters;
// config/schema.ts Term, docs/dev/filter/FILTER-CONCEPT.md §4): a term is a scale description of
// the slot's value, a function of the value, or null (off). The product of the terms that
// are on is the weight the culling compares with its threshold (the subtree weight, the
// importance maximum, the relatedness ρ) and the priority the labels are ranked by (the
// subtree weight, the importance, ρ, the distance from the center of the view).
//
// A scale without a domain and range maps the value as it is (pow: value^exponent, no
// normalization to the tree's range: the culling compares ratios, and a leaf of weight 1
// must stay above 0). The common cases run without d3: pow 1 is the value, pow 2 its
// square. The output is kept above a floor, so a term can never make a node weigh 0 (log
// of 1) or NaN.

import { ScaleSpec, isScaleSpec, scaleOf } from '../config/scale'
import type { Term }                       from '../config/schema'

const FLOOR = 1e-9

// the functions built from the specs, once per spec object (the resolved model keeps the
// same object until an overlay replaces it)
const built = new WeakMap<object, (x:number)=> number>()

/** The function of a term: null when the term is off. */
export function termFunction(t:Term) : ((x:number)=> number) | null {
    if (t === null || t === undefined) return null
    if (typeof t === 'function') return x=> above(t(x))
    if (!isScaleSpec(t)) return null
    let f = built.get(t)
    if (!f) built.set(t, f = build(t))
    return f
}

function build(spec:ScaleSpec) : (x:number)=> number {
    const plain = !spec.domain && !spec.range && !spec.clamp && !spec.nice
    if (plain && spec.scale === 'pow') {
        const e = spec.exponent === undefined ? 1 : spec.exponent
        if (e === 1) return identity
        if (e === 2) return x=> above(x * x)
        if (e === 0) return ()=> 1
        return x=> above(Math.pow(x, e))
    }
    if (plain && spec.scale === 'sqrt') return x=> above(Math.sqrt(x))
    // d3 (or the curve) over the value: without a domain the unit interval, so a pow or a
    // linear scale maps the value as it is and a log scale works on 1 … 10 as d3's does
    const d = spec.scale === 'log' ? [1, 10] : [0, 1]
    const sc = scaleOf(Object.assign({ domain: d, range: [0, 1] }, spec))
    return x=> above(+sc(x))
}

const above = (v:number)=> v > FLOOR ? v : FLOOR
// pow 1, the default of the subtree terms: the value as it is
const identity = (x:number)=> above(x)

// (The products: the terms of the tree's static values are multiplied once per node,
// data/weights.ts precalc.cullBase and labelBase; the filter and the label ranking multiply
// the per-frame terms onto them. Until 2026-12-05 a function termProduct built the whole
// product per frame and called a getter per slot and node.)
