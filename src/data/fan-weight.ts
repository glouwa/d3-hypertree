import { N } from './n'

// layout.fan { type: 'multirow' } (Bergé): the leaf children of a node with many of them
// (a high-degree node, a fan) in several rows, and the angle the fan needs.
//
// The layout gives each child a part of its parent's wedge in proportion to its
// weight. The leaf children of a node are drawn as a staircase: each leaf a step
// further out than the one before, after a run of fanRun(k) leaves back to the
// first row (layoutBergé). Leaves in the same row of different runs lie at the
// same distance from their parent, a whole run apart: the fan needs the angle of
// its number of runs (columns), not of its number of leaves.
//
// 'multirow' (default): the leaf children of a node weigh together as many as the runs
// of their staircase; inner children weigh what their own subtree needs. Nodes
// with fewer than min leaf children are laid out in one row.
// null: one row, every leaf its own angle (the weight: the leaves of the subtree).
// precalc.layoutWeight (and the culling and label weights) always count the leaves.

/**
 * The staircase's options (Bergé's typed member layout.fan of type 'multirow'; their
 * defaults here, layout-types.ts fanTypes takes them): from min leaf children on a
 * staircase, k / ln k / runDivisor leaves per run, every further row step link lengths out.
 */
export interface FanOptions { min:number, runDivisor:number, step:number }

/** layout.weight's default: a leaf weighs 1, an inner node 0 (summed: the leaves below a node). */
export const leafWeight = (n:{ children?:unknown[] })=> (!n.children || !n.children.length ? 1 : 0)
export const FAN_DEFAULTS : FanOptions = { min: 3, runDivisor: 2, step: .15 }

/**
 * The fan among a node's children, for layout.squeeze and the childOrder variants
 * 'balanced-leaves-*': the leaf children, and the inner children lighter than FAN_RATIO of
 * the heaviest child when there are at least FAN_MIN_COUNT of them (many tiny subtrees
 * beside the big branches act like leaves; one or two small siblings stay branches of
 * their own).
 */
export const FAN_RATIO = .01, FAN_MIN_COUNT = 5
export function fanChildren<T extends { children?:T[] }>(cl:T[], w:(c:T)=> number) : Set<T> {
    let max = 0
    for (const c of cl) max = Math.max(max, w(c) || 0)
    const fan = new Set<T>(), light:T[] = []
    for (const c of cl) {
        if (!c.children || !c.children.length) fan.add(c)
        else if ((w(c) || 0) < max * FAN_RATIO) light.push(c)
    }
    if (light.length >= FAN_MIN_COUNT) for (const c of light) fan.add(c)
    return fan
}

/** Leaves per run of the staircase of k leaf children (fewer than fan.min: no
 *  compression, each its own angle; the layout as until v1). */
export function fanRun(k:number, fan:FanOptions = FAN_DEFAULTS) : number {
    return k < Math.max(2, fan.min) ? 1 : Math.max(1, Math.ceil(k / Math.log(k) / fan.runDivisor))
}

/** The number of runs (columns) of the staircase of k leaf children. */
export function fanColumns(k:number, fan:FanOptions = FAN_DEFAULTS) : number {
    return k ? Math.ceil(k / fanRun(k, fan)) : 0
}

/**
 * precalc.angleWeight and precalc.fanRun of every node, bottom-up.
 * fan (layout.fan 'multirow'): the weight of the leaf children compressed to the columns
 * of their staircase, fanRun the leaves per run (undefined below fan.min leaves: one row).
 * null: the subtree's layout weight and fanRun 1: one row.
 */
export function angleWeights(root:N, ownWeight:(n:N)=> number, fan:FanOptions | null = FAN_DEFAULTS) {
    ;(root as any).eachAfter((n:N)=> {      // d3 hierarchy: children before their parent
        const children = n.children
        if (!fan) {
            n.precalc.angleWeight = n.precalc.layoutWeight
            n.precalc.fanRun = children && children.length ? 1 : undefined
            return
        }
        const own = +ownWeight(n) || 0
        if (!children || !children.length) {
            n.precalc.angleWeight = own
            n.precalc.fanRun = undefined
            return
        }
        let inner = 0, leaves = 0, k = 0
        for (const c of children) {
            if (c.children && c.children.length) inner += c.precalc.angleWeight
            else { leaves += c.precalc.angleWeight; k++ }
        }
        n.precalc.fanRun = k >= Math.max(2, fan.min) ? fanRun(k, fan) : undefined
        n.precalc.angleWeight = own + inner + (k ? leaves * fanColumns(k, fan) / k : 0)
    })
}
