import { N } from '../data/n'

// filter.nodes.keep as a function of the node (or a scale): the factor of every node, read once
// per tree and function into an array by n.mergeId. The walk looks at thousands of nodes per
// frame and reads the array where it tests a node: no call per node and frame.
//
// A node counts with the largest factor in its subtree: it is drawn only while its ancestors
// are, so a node that is held long holds its ancestors as long. A factor below 1 (or no number)
// counts as 1: no preference.

export interface NodeKeeps {
    of:  Float64Array       // the factor by n.mergeId
    max: number             // the largest factor of the tree
}

// by the root's precalc: a new object whenever the tree is initialized again (what the function
// reads of a node, e.g. its icon, is set then)
const cached = new WeakMap<object, { keep:Function, keeps:NodeKeeps }>()

/** The factors of the tree's nodes; null for a number (the same factor for every node). */
export function nodeKeeps(root:N, keep:number | ((n:N)=> number) | object) : NodeKeeps | null {
    if (typeof keep !== 'function' || !root) return null
    const c = cached.get(root.precalc)
    if (c && c.keep === keep) return c.keeps
    let count = 0
    root.each((n:N)=> { if (n.mergeId > count) count = n.mergeId })
    const of = new Float64Array(count + 1)
    let max = 1
    ;(<any>root).eachAfter((n:N)=> {
        let k = +keep(n)
        if (!(k >= 1)) k = 1
        const cs = n.children
        if (cs) for (let i = 0; i < cs.length; i++) { const below = of[cs[i].mergeId]; if (below > k) k = below }
        of[n.mergeId] = k
        if (k > max) max = k
    })
    const keeps = { of, max }
    cached.set(root.precalc, { keep, keeps })
    return keeps
}

/**
 * After a change of what the nodes are (the labels initialized, lang.initBFS: it may set what
 * the function reads; api.refreshNodeFlags while the tree runs): the factors are read again.
 */
export function forgetNodeKeeps(root:N) : void {
    if (root) cached.delete(root.precalc)
}
