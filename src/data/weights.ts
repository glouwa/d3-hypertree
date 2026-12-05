// The weights of the nodes, computed once per tree (precalc.*): the layout weight
// (layout.weight, summed over the subtree), what the layout type prepares (Bergé: the
// angle weight, fan-weight.ts, and the link lengths; layout/layout-types.ts), the
// culling weight (filter.culling.weightFilter.weight) and the weight scale of the drawing.

import { N }               from './n'
import { HypertreeArgs }   from '../config/schema'
import { Layout }          from '../layout/layout-types'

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
    root.each((n:N)=> { n.precalc.angleWeight = undefined; n.precalc.fanRun = undefined; n.precalc.linkFactor = undefined })
    layout.prepare(root)
    // without a weight filter every node weighs 1 (used for label sizes, not culling)
    sumUp(root, model.filter.culling.weightFilter ? model.filter.culling.weightFilter.weight : (n=> 1), 'cullingWeight')
    sumUp(root, model.layout.weight, 'visWeight')

    // for arc width and node radius in some cases, not flexible enough
    root.each((n:N)=> n.precalc.weightScale = (Math.log2(n.precalc.visWeight) || 1)
        / (Math.log2(root.precalc.visWeight || root.children.length) || 1))
}
