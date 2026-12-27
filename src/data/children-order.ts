import { hierarchy } from 'd3'
import { N } from './n'
import { fanChildren, angleWeights, leafWeight, FAN_DEFAULTS, FanOptions } from './fan-weight'
import type { ChildOrder } from '../config/schema'

// layout.childOrder 'balanced': the children of every node ordered so that the tree
// looks like a spruce.
//
// The layouts give each child a part of its parent's wedge in proportion to its
// weight, in the order of n.children. A child points in its parent's direction when
// the children left of it weigh as much as the ones right of it. So:
//   - the heaviest child (most leaves) goes in the middle: the heaviest path runs
//     straight on, from the root to the rim;
//   - the others, heaviest first, each go to the side that weighs less so far:
//     similar children alternate left and right, after a heavy one several lighter
//     ones follow on the other side;
//   - heavier children next to the middle one, lighter ones outside;
//   - the sides rarely weigh the same (two big children: the lighter one on one side,
//     nothing on the other), so the heaviest child turns a little to the lighter side.
//     The turns along a trunk (the path of the heaviest children) are summed up (the
//     lean: the weight left minus right of the heaviest child, in parts of the
//     children's weight); where the next turn would lean the trunk further, the sides
//     are swapped, so it turns back: the trunk stays near its first direction instead
//     of bending away (a beetle tree leaned 15-30° to one side). The lean is never
//     larger than the largest single turn on the way. A side branch starts its own
//     trunk (lean 0: it keeps its direction, it is not bent towards the parent's);
//   - without a lean (the start of a trunk, or sides of equal weight) the first goes
//     left on even depths, right on odd depths (the branches alternate from level to
//     level).

// The order the data gave (after data.initBFS), per node: every childOrder starts from
// it, so changing the option (configure) never stacks one order on another.
const dataOrder = new WeakMap<N, N[]>()

/**
 * Orders the children of every node by layout.childOrder: 'data' as given, 'balanced'
 * (balanceChildren), 'alternating' as given on odd heights, reversed on even heights
 * (n.height: the distance to the deepest leaf; the old rule of the Tree of Life, whose
 * branches then alternate from level to level). Called after data.initBFS and when the
 * option changes.
 */
export function orderChildren(root:N, mode:'data' | 'balanced' | 'balanced-leaves-outside' | 'balanced-leaves-inside' | 'alternating') {
    root.each((n:N)=> {
        if (!n.children || n.children.length < 2) return
        let order = dataOrder.get(n)
        if (!order) dataOrder.set(n, order = n.children.slice())
        const next = mode === 'alternating' && n.height % 2 === 0 ? order.slice().reverse() : order
        n.children.splice(0, n.children.length, ...next)
    })
    if (mode === 'balanced') balanceChildren(root)
    if (mode === 'balanced-leaves-outside') balanceChildren(root, 'outside')
    if (mode === 'balanced-leaves-inside') balanceChildren(root, 'inside')
}

/**
 * The order layout.childOrder gives the children of every node of a tree, computed as the
 * library computes it when it loads the tree, but without a hypertree: for a tool that writes
 * the order into the data, which layout.childOrder 'data' then draws (one order on several
 * pages, whatever part of the tree each shows). The weights as the library's: layout.weight
 * (a function of the node, as in the configuration; default a leaf 1) summed over the subtree,
 * and with layout.fan (Bergé's typed entry 'multirow', default; null: none) the angle weights.
 * data: a tree of objects with children (not changed). Returns every node with at least two
 * children (its object) and its children's objects in that order.
 */
export function childOrderOf<D extends { children?:D[] }>(data:D, childOrder:ChildOrder,
        o:{ weight?:(n:N)=> number, fan?:({ type:'multirow' } & Partial<FanOptions>) | null } = {}) : Map<D, D[]> {
    const root = <N><any>hierarchy(data, d=> d.children)
    const weight = o.weight || leafWeight
    const fan = o.fan === undefined ? FAN_DEFAULTS : o.fan && o.fan.type === 'multirow' ? { ...FAN_DEFAULTS, ...o.fan } : null
    root.each((n:N)=> { n.precalc = <any>{} })
    ;(<any>root).eachAfter((n:N)=> {
        let sum = +weight(n) || 0
        if (n.children) for (const c of n.children) sum += c.precalc.layoutWeight
        n.precalc.layoutWeight = sum
    })
    angleWeights(root, weight, fan)
    orderChildren(root, childOrder)
    const order = new Map<D, D[]>()
    root.each((n:N)=> { if (n.children && n.children.length > 1) order.set(n.data, n.children.map(c=> c.data)) })
    return order
}

/** n's children in the order the data gave (after data.initBFS), whatever layout.childOrder made of them. */
export function dataChildren(n:N) : N[] | undefined {
    return dataOrder.get(n) || n.children
}

/**
 * The path of child indices from the root to n, in the order the data gave ([]: the root).
 * It names the same node after any change of layout.childOrder: a serializable address.
 */
export function pathOf(n:N) : number[] {
    const path:number[] = []
    for (let a = n; a && a.parent; a = a.parent) path.push(dataChildren(a.parent).indexOf(a))
    return path.reverse()
}

/** The node at the path of child indices from root (pathOf); null when there is none. */
export function nodeAt(root:N, path:ArrayLike<number>) : N | null {
    let n = root
    for (let i = 0; n && i < path.length; i++) {
        const cs = dataChildren(n), k = path[i]
        n = cs && Number.isInteger(k) && k >= 0 && k < cs.length ? cs[k] : null
    }
    return n || null
}

const weight = (c:N)=> (c.precalc.angleWeight !== undefined ? c.precalc.angleWeight : c.precalc.layoutWeight) || 0

/** Orders the children of every node of the tree (weights: precalc.angleWeight, the
 *  part of the wedge; precalc.layoutWeight without it). */
export function balanceChildren(root:N, leaves:'outside' | 'inside' | null = null) {
    const lean = new Map<N, number>()
    const todo:N[] = [root]
    while (todo.length) {
        const n = todo.pop()
        if (!n.children || !n.children.length) continue
        if (n.children.length > 1) {
            const s = balancedSides(n.children, n.depth % 2 === 0, leaves)
            const before = lean.get(n) || 0
            const turn = (l:N[], r:N[])=> (l.reduce((a, c)=> a + weight(c), 0) - r.reduce((a, c)=> a + weight(c), 0)) / s.total
            // this order would lean the trunk further: the sides swapped
            const t = turn(s.left, s.right)
            const swap = before * t > 0
            const left = swap ? s.right : s.left, right = swap ? s.left : s.right
            n.children = [...[...left].reverse(), s.heaviest, ...right]
            if (s.total) lean.set(s.heaviest, before + (swap ? -t : t))
        }
        else lean.set(n.children[0], lean.get(n) || 0)       // one child: the trunk goes on
        for (const c of n.children) todo.push(c)
    }
}

/** The balanced order of a list of children (exported for the tests). */
export function balanced(children:N[], firstLeft:boolean) : N[] {
    const s = balancedSides(children, firstLeft)
    return [...[...s.left].reverse(), s.heaviest, ...s.right]
}

/**
 * The heaviest child and the others on its sides, each side from the middle out.
 * leaves: where the fan goes (fan-weight.ts fanChildren: the leaf children, and many tiny
 * subtrees), the other children balanced as above:
 *   'outside' ('balanced-leaves-outside'): on the outer ends, half on each side (the
 *             lighter side first)
 *   'inside'  ('balanced-leaves-inside'): between the heaviest and the second heaviest
 *             other child, so the two biggest branches flank the fan; with only one, half
 *             on each side of it
 * so a fan does not push the branches to one side.
 */
function balancedSides(children:N[], firstLeft:boolean, leaves:'outside' | 'inside' | null = null) {
    // heaviest first; equal weights keep their order
    const sorted = children.map((c, i)=> ({ c, i })).sort((a, b)=> (weight(b.c) - weight(a.c)) || (a.i - b.i)).map(x=> x.c)
    const fanSet = leaves ? fanChildren(sorted, weight) : new Set<N>()
    const inner = leaves ? sorted.filter(c=> !fanSet.has(c)) : sorted
    const fan = leaves ? sorted.filter(c=> fanSet.has(c)) : []
    const heaviest = inner.length ? inner[0] : fan.shift()
    const left:N[] = [], right:N[] = []
    let wl = 0, wr = 0
    for (const c of (inner.length ? inner.slice(1) : [])) {
        if (wl < wr || (wl === wr && firstLeft)) { left.push(c); wl += weight(c) }
        else { right.push(c); wr += weight(c) }
    }
    if (leaves === 'inside' && fan.length && inner.length >= 2) {
        // next to the heaviest on the side of the second heaviest (its first element)
        const second = inner[1]
        const side = right[0] === second ? right : left
        side.unshift(...fan)
        const w = fan.reduce((a, c)=> a + weight(c), 0)
        if (side === left) wl += w; else wr += w
    }
    else if (leaves === 'inside' && fan.length) {
        // one branch only: the fan half on each side of it, next to it
        const l:N[] = [], r:N[] = []
        fan.forEach((c, i)=> (i % 2 === (firstLeft ? 0 : 1) ? l : r).push(c))
        left.unshift(...l); right.unshift(...r)
        wl += l.reduce((a, c)=> a + weight(c), 0); wr += r.reduce((a, c)=> a + weight(c), 0)
    }
    else if (leaves === 'outside') {
        let toLeft = wl < wr || (wl === wr && firstLeft)
        for (const c of fan) {
            if (toLeft) { left.push(c); wl += weight(c) } else { right.push(c); wr += weight(c) }
            toLeft = !toLeft
        }
    }
    return { heaviest, left, right, total: wl + wr + weight(heaviest) }
}
