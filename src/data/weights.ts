// The weights of the nodes, computed once per tree (precalc.*): the layout weight
// (layout.weight, summed over the subtree), what the layout type prepares (Bergé: the
// angle weight, fan-weight.ts, and the link lengths; layout/layout-types.ts), the
// subtree weight of the filters (filter.weights.branchWeight, summed: cullingWeight), the
// importance maximum (filter.weights.importance: the largest in the subtree, the culling's
// importance term) and the weight scale of the drawing.

import { N }               from './n'
import { HypertreeArgs }   from '../config/schema'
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
    const filters = model.filter.nodes.filters
    const ts = filterFunction(filters.branchWeight), ti = filterFunction(filters.importance)
    const importance = ti ? model.filter.weights.importance : null
    ;(<any>root).eachAfter((n:N)=> {
        if (!importance) { n.precalc.importanceMax = undefined; return }
        const own = importance(n)
        let m = typeof own === 'number' && !isNaN(own) ? own : -Infinity
        if (n.children) for (const c of n.children) { const v = c.precalc.importanceMax; if (v !== undefined && v > m) m = v }
        n.precalc.importanceMax = m === -Infinity ? undefined : m
    })
    // the static part of the filters' products, once per node (filter/culling.ts eff,
    // filter/labels.ts labelScorer): what depends on the tree and the configuration only is
    // not computed per frame, however elaborate a filter's scale is
    // the labels' subtree filter (filter.labels.filters.branchWeight): its scale of the subtree
    // weight over the root's (the largest: 0 … 1), to the power of its weight; with an own
    // combine function the value alone (the function gets the weights)
    const sub = model.filter.labels.filters.branchWeight
    const tl = sub ? valueScale(sub.scale) : null
    const top = tl ? tl(root.precalc.cullingWeight || 1) : 1
    const pw = sub && typeof model.filter.labels.combine !== 'function' ? power(sub.weight) : null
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
