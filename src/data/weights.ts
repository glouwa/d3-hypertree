// The weights of the nodes, computed once per tree (precalc.*): the layout weight
// (layout.weight, summed over the subtree), what the layout type prepares (Bergé: the
// angle weight, fan-weight.ts, and the link lengths; layout/layout-types.ts), the
// subtree weight of the filters (filter.weights.branchWeight, summed: cullingWeight), the
// importance maximum (filter.weights.importance: the largest in the subtree, the culling's
// importance term) and the weight scale of the drawing.

import { N }               from './n'
import { HypertreeArgs, ScaledFilter } from '../config/schema'
import { Layout }          from '../layout/layout-types'
import { filterFunction, valueScale, power } from '../filter/terms'

function sumUp(root:N, value:(n:N)=> number, target:string) {
    (<any>root).eachAfter((node:N)=> {
        let sum = +value(node) || 0
        const children = node.children
        var i = children && children.length
        while (--i >= 0) sum += children[i].precalc[target]
        node.precalc[target] = sum
    })
}

export function computeWeights(root:N, model:HypertreeArgs, layout:Layout) : void {
    sumUp(root, model.layout.weight, 'layoutWeight')
    // what the layout type reads from the nodes, set anew (another type: none of the old)
    root.each((n:N)=> { n.precalc.angleWeight = undefined; n.precalc.fanRun = undefined; n.precalc.linkFactor = undefined; n.precalc.linkStretch = 0 })
    layout.prepare(root)
    // the filters' subtree weight, always (until 2026-12-05 every node weighed 1 with the
    // count filter off, and the labels' fallback and the angle culling lost their weights)
    sumUp(root, model.filter.weights.branchWeight, 'cullingWeight')
    // the importance maximum over the subtree: the culling must not grow downward (a
    // subtree is as important as its most important node); a value that is not a number
    // counts as nothing
    // (only when the culling's importance filter reads it: the importance is the application's
    // function, called once per node here; until 2026-12-05 also with the filter off)
    // (a function in their place reads the maximum when it asks for it: importanceMaximum)
    const own = model.filter.nodes.filters, filters = typeof own === 'function' ? OWN_NODES : own
    const ts = filterFunction(filters.branchWeight), ti = filterFunction(filters.importance)
    const importance = ti ? model.filter.weights.importance : null
    withMaxima.delete(root)
    if (importance) sumMaxima(root, importance)
    else root.each((n:N)=> { n.precalc.importanceMax = undefined })
    // the static part of the filters' products, once per node (filter/culling.ts eff,
    // filter/labels.ts labelScorer): what depends on the tree and the configuration only is
    // not computed per frame, however elaborate a filter's scale is
    // the labels' subtree filter (filter.labels.filters.branchWeight): its scale of the subtree
    // weight over the root's (the largest: 0 … 1), to the power of its weight; for a function
    // in place of the filters the value as it is
    const ownLabels = model.filter.labels.filters
    const sub = typeof ownLabels === 'function' ? AS_IS : ownLabels.branchWeight
    const tl = sub ? valueScale(sub.scale) : null
    const top = tl ? tl(root.precalc.cullingWeight || 1) : 1
    const pw = sub ? power(sub.weight) : null
    root.each((n:N)=> {
        const p = n.precalc
        p.cullBase = (ts ? ts(p.cullingWeight) : 1) * (ti ? ti(p.importanceMax === undefined ? 1 : p.importanceMax) : 1)
        if (!tl) p.labelBase = 1
        else {
            const s = tl(p.cullingWeight || 1) / top
            p.labelBase = pw ? pw(s) : s
        }
    })

    // for arc width and node radius in some cases, not flexible enough (until 2026-12-05 a
    // second sum of the layout weight, visWeight)
    root.each((n:N)=> n.precalc.weightScale = (Math.log2(n.precalc.layoutWeight) || 1)
        / (Math.log2(root.precalc.layoutWeight || root.children.length) || 1))
}

// the filters a function stands in for: the static part is the branch weight, as it is
const AS_IS:ScaledFilter = { weight: 1 }
const OWN_NODES = { branchWeight: AS_IS, importance: null }

// the trees whose precalc.importanceMax is that of their configuration
const withMaxima = new WeakSet<object>()
function sumMaxima(root:N, importance:(n:N)=> number) {
    ;(<any>root).eachAfter((n:N)=> {
        const own = importance(n)
        let m = typeof own === 'number' && !isNaN(own) ? own : -Infinity
        if (n.children) for (const c of n.children) { const v = c.precalc.importanceMax; if (v !== undefined && v > m) m = v }
        n.precalc.importanceMax = m === -Infinity ? undefined : m
    })
    withMaxima.add(root)
}
/** The largest importance in a node's subtree, summed up for the tree when first asked for (a function as filter.nodes.filters). */
export function importanceMaximum(root:N, importance:(n:N)=> number, n:N) : number {
    if (!withMaxima.has(root)) sumMaxima(root, importance)
    const m = n.precalc.importanceMax
    return m === undefined ? 1 : m
}
