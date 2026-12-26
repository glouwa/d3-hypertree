import { tree }                from 'd3'
import { N, NodeLayout }       from '../data/n'
import { makeT, one }          from '../geometry/hyperbolic-math'
import { Cneg, CmulR }         from '../geometry/hyperbolic-math'
import { Clog, Cpow }          from '../geometry/hyperbolic-math'
import { h2e }                 from '../geometry/hyperbolic-math'
import { πify, dfs, dfsFlat }  from '../geometry/hyperbolic-math'
import { maxR }                from '../geometry/hyperbolic-math'
import { fanChildren }         from '../data/fan-weight'
import type { SqueezeAt, SqueezeExponent, SqueezeType } from '../config/schema'


const π = Math.PI
const unitVectors = [{ re:1, im:0 }, { re:0, im:1 }, { re:-1, im:0 }, { re:0, im:-1 }]
// the largest radius of a position (inside the disk)
const MAX_R = .99999999

export function setZ(container, z) {
    console.assert(z, "set Z to null!")
    if (!z) return
    z = maxR(z, MAX_R)
    container.layout = container.layout || {}    
    container.layout.z = z
    // (until 2026-12-05 also layout.zp, the polar form: an atan2, a root and an object per
    // placed node, read in one place, layout/fit.ts, which needs the radius only)
}

export function layoutUnitVectors(root) {
    const some = [{ re:0, im:0 }].concat(unitVectors)
    let i=0
    dfs(root, n=> {
        const a = i%some.length
        setZ(n, { 
            re:some[a].re*.99, 
            im:some[a].im*.99 
        })
        i++
    })
    return root
}

export function layoutUnitLines(root:N, λ:number, noRecursion=false) {
    setZ(root, { re:0, im:0 })
    if (root.children)
        for (let i=0; i<root.children.length; i++)
            layoutPath(root.children[i], unitVectors[i], root.children[i].height)

    function layoutPath(pathBegin, target, depth=30)
    {
        let i = 0
        const pa = 1/depth
        const rt = r=> pa + r * (1-pa)
        dfs(pathBegin, n=> {
            const r = i/depth
            setZ(n, { 
                re:rt(r) * target.re, 
                im:rt(r) * target.im 
            })
            i++
        })
    }
    return root
}

/**
 * The spiral's own options (the members of layout type 'spiral'; defaults here):
 *   nodesPerTurn: how many nodes make one turn
 *   zoom:         the spiral follows λ: node i at the hyperbolic radius λ√i (about the
 *                 same area per node); false: a fixed spiral, r = 2^(i/n) − 1
 */
export interface SpiralOptions { nodesPerTurn:number, zoom:boolean }
export const SPIRAL_DEFAULTS : SpiralOptions = { nodesPerTurn: 24, zoom: false }

export function layoutSpiral(root, λ = .3, o:SpiralOptions = SPIRAL_DEFAULTS)
{
    const flatNodes = dfsFlat(root)
    const nrN = flatNodes.length
    const nrRounds = Math.floor(nrN / Math.max(1, o.nodesPerTurn))

    for (let i=0; i < nrN; i++)
    {
        const a = i/nrN * 2*Math.PI * (nrRounds+1)
        const r = o.zoom ? Math.tanh(λ * Math.sqrt(i)) : Math.pow(2, i/nrN)-1
        setZ(flatNodes[i], { 
            re: r*Math.cos(a), 
            im: r*Math.sin(a) 
        })
    }
    return root
}

// The tidy tree of Buchheim, Jünger and Leipert ("Improving Walker's Algorithm to Run
// in Linear Time", Graph Drawing 2002, LNCS 2528, 344–353; Reingold–Tilford for
// n-ary trees in O(n), as d3.tree implements it), radial and hyperbolic
// (docs/dev/layout/MORE-LAYOUT.md):
//
// - the tidy algorithm gives every node its angle (layout.tidyθ): the leaves in their
//   order around the root wedge (layout.rootWedge), every parent centered over its
//   children, neighboring subtrees as close as their contours allow (siblings 1,
//   cousins 2, divided by the depth: the radial variant of d3's documentation);
// - the distance from the root follows λ: depth d at the hyperbolic distance
//   d · 2 artanh λ, the disk radius tanh(d · artanh λ). The root's children are λ
//   from the center, as a link at the center in layoutBergé.
//
// Like every layout function it lays out one node with noRecursion (the filter and
// the zoom lay out node by node: filter/culling.ts layoutNode, hypertree.ts
// updateLayoutPath_), the subtree without. Until v2 it ran d3.tree on the node's own
// subtree on every call: with noRecursion the node became a root at the center (the
// tree fell apart as soon as the filter or the wheel laid out a node); it ignored λ
// (zooming did nothing) and the root wedge.
/**
 * Buchheim's own options (the members of layout type 'buchheim'; defaults here):
 *   cousinSeparation: the gap between neighboring subtrees of different parents, in
 *                     siblings' gaps (siblings 1)
 *   depthDivides:     the gaps divided by the depth (the radial variant)
 */
export interface BuchheimOptions { cousinSeparation:number, depthDivides:boolean }
export const BUCHHEIM_DEFAULTS : BuchheimOptions = { cousinSeparation: 2, depthDivides: true }

export function layoutBuchheim(n:N, λ:number, noRecursion=false, o:BuchheimOptions = BUCHHEIM_DEFAULTS) {
    const root = <N>n.ancestors().pop()
    if (!noRecursion || !n.layout || (<any>n.layout).tidyθ === undefined) tidyAngles(root, o)
    const a = Math.atanh(Math.min(Math.max(λ, 1e-9), .999999))
    const place = (m:N)=> {
        const θ = (<any>m.layout).tidyθ, r = Math.tanh(m.depth * a)
        setZ(m, { re: r * Math.cos(θ), im: r * Math.sin(θ) })
    }
    if (noRecursion) place(n)
    else n.each(place)
    return n
}

// the angles of the tidy tree in the root wedge (root.layout.wedge, set from
// layout.rootWedge when the data is initialized; the whole circle without one)
function tidyAngles(root:N, o:BuchheimOptions) {
    const w = root.layout && root.layout.wedge
    const α = w ? w.α : -π
    const width = w ? (((w.Ω - w.α) % (2 * π)) + 2 * π) % (2 * π) || 2 * π : 2 * π
    // d3.tree writes x (0..1 across the leaves, half a separation free at both ends:
    // the first and the last leaf don't meet on a whole circle) and y
    tree<N>().size([1, 1]).separation((p, q)=> (p.parent === q.parent ? 1 : o.cousinSeparation) / (o.depthDivides ? Math.max(1, p.depth) : 1))(<any>root)
    root.each(m=> {
        m.layout = m.layout || <any>{}
        ;(<any>m.layout).tidyθ = α + (<any>m).x * width
    })
}

export function layoutLamping(n, wedge = { p:{ re:0, im:0 }, m:{ re:0, im:1 }, α:Math.PI }) {


    setZ(n, wedge.p)

    if (n.children) {
        for (let i=0; i < n.children.length; i++) {

            const cα = wedge.α / n.children.length * (i+1)
            console.assert(isFinite(cα))

            const s = .1
            const it = ((1-s*s) * Math.sin(cα)) / (2*s);
            const d = (Math.sqrt(Math.pow(it,2)+1) - it) * .5
            
            console.assert(isFinite(d))

            const p1 = makeT(wedge.p, one)
            const np = h2e(p1, CmulR(wedge.m, d));

            const npp1 = makeT(Cneg(np), one)
            const nd1 = makeT({ re:-d, im:0 }, one)
            const nm = h2e(npp1, h2e(p1, wedge.m));
            const nα = Clog(h2e(nd1, Cpow(cα))).im;                   console.assert(isFinite(nα))

            layoutLamping(n.children[i], { p:np, m:nm, α:nα })
        }
    }
    return n
}

// How Bergé places a node (docs/dev/layout/FOCUS-ROOTED-LAYOUT.md).
//
// Every node has coordinates of its own: the node at their center, turned as its parent's
// coordinates moved along the link (no rotation on the way). In them the node's children
// share a wedge of the circle around the node; a child sits on the bisector of its slice, at
// the link's length. What a node keeps (layout, a NodeLayout):
//
//   wedge.α, wedge.w   its slice, in its parent's coordinates: from the angle α, w wide (Ω
//                      its end)
//   dir, t             the link to it in its parent's coordinates: the direction of the
//                      bisector and the link's radius tanh(length / 2); s = t·e^(i·dir)
//                      (sre, sim)
//   z, θ               its place in the coordinates of the layout: where the node is, and
//                      how its own coordinates are turned there (its turn: θre, θim, a unit
//                      number)
//
// The slice, the link and the own wedge depend on the tree and λ only. The own wedge, seen
// from the node, has the same bisector as the slice and is wider: moving the center along
// the bisector by the link's length d maps the rim point at the angle h beside the bisector
// to the one at h' with tan(h'/2) = e^d · tan(h/2), and e^d = (1 + t) / (1 − t).
//
// The place follows from the parent's: the position z = T(z_p)(θ_p·s), with T(a)(w) =
// (w + a) / (1 + ā·w) the translation that takes the center to a; the turn θ = θ_p·u,
// u = (1 + a·s̄') / (1 + ā·s') with a = z_p and s' = θ_p·s (two translations compose to a
// translation and this rotation). The same step runs from a child c to its parent, with
// −s_c seen from the child: z_p = T(z_c)(−θ_c·s_c), θ_p = θ_c·u. So any node can be the
// center of the layout's coordinates (the origin, layout-types.ts): its ancestors are placed
// from it upward (up), everything else from its parent as always.

/**
 * A node's layout record with every field Bergé and the filter write (one object shape):
 * the slice (from α, w wide, Ω its end; L the row of a staircase), the rest unset.
 */
export function newLayout(α:number, Ω:number, L?:number, w?:number) : NodeLayout {
    return <any>{ wedge: { α, Ω, L, w }, z: undefined, sre: 0, sim: 0, θre: 1, θim: 0, up: false,
                  λ: undefined, basis: undefined, type: undefined, dir: 0, t: undefined,
                  a0: NaN, aw: NaN, sliced: true }       // (sliced true: no children's slices open)
}

/**
 * The root's layout record: at the center of the layout's coordinates, not turned, its wedge
 * angle wide around orientation (layout.rootWedge; the whole circle at most).
 */
export function rootLayout(orientation:number, angle:number) : NodeLayout {
    const w = Math.min(Math.max(angle, 0), 2 * π)
    const L = newLayout(πify(orientation - w / 2), πify(orientation + w / 2), undefined, w)
    L.z = { re: 0, im: 0 }
    return L
}

/**
 * Bergé's own options (the members of layout type 'berge'; their defaults here,
 * layout-types.ts BergeLayout takes them):
 *   rootLinkLength:  the link length of the root's children in λ (with layout.rootLinkRamp
 *                    the ramp's start: precalc.linkFactor, layout-types.ts)
 *   linkDecay:       the link length × linkDecay per level (1: every link λ)
 *   fan:             the fan of leaf children (layout.fan, a typed entry): with type
 *                    'multirow' a staircase, every further row step link lengths further
 *                    out; null: one row
 */
export interface BergeOptions { rootLinkLength:number, linkDecay:number, fan:{ type:string, step?:number } | null }
export const BERGE_DEFAULTS : BergeOptions = { rootLinkLength: .5, linkDecay: 1, fan: null }

/**
 * The children's parts of their parent's wedge: precalc.angleShare, the child's angle
 * weight (precalc.angleWeight, layout.fan; else its layoutWeight) over the sum of
 * its siblings' (all equal when the sum is 0). They depend on the tree and the weights
 * only: computed once (layout-types.ts BergeLayout.prepare), not per placed parent.
 * squeeze (layout.squeeze, a typed entry): null in proportion; else the parts with its
 * exponent where its at applies, given to the small children as more angle (type 'angle')
 * or as a longer link (type 'link').
 */
export function angleShares(n:N, squeeze:{ type:SqueezeType, at:SqueezeAt, exponent:SqueezeExponent } | null = null) : void {
    const cl = n.children
    if (!cl || !cl.length) return
    for (let i = 0; i < cl.length; i++) cl[i].precalc.linkStretch = 0
    // (a function: this node's, once per prepare; not a number: none)
    const e = squeeze ? squeeze.exponent : 1
    const exponent = typeof e === 'function' ? (+e(n) || 1) : e
    squeezedShares(n, exponent, squeeze ? squeeze.at : 'all')
    if (!squeeze || squeeze.type !== 'link' || exponent === 1) return
    // layout.squeeze type 'link': the parts in proportion, and a child whose part
    // the exponent widened by the gain g gets a link longer by ln g (hyperbolic units):
    // bergéRule widens a child's own wedge by (1 + r) / (1 − r) = e^d, so its children get
    // the same room (only children with children: a leaf has nothing to spread)
    const raw = (p:any)=> p.angleWeight !== undefined ? p.angleWeight : p.layoutWeight
    let sum = 0
    for (let i = 0; i < cl.length; i++) sum += raw(cl[i].precalc) || 0
    for (let i = 0; i < cl.length; i++) {
        const p = cl[i].precalc, own = sum ? (raw(p) || 0) / sum : 1 / cl.length
        const c = cl[i]
        if (c.children && c.children.length && own > 0 && p.angleShare > own) p.linkStretch = Math.log(p.angleShare / own)
        p.angleShare = own
    }
}

// the parts of the wedge with layout.squeeze's exponent where layout.squeeze.at applies
function squeezedShares(n:N, exponent:number, at:SqueezeAt) : void {
    const cl = n.children
    const raw = (p:any)=> p.angleWeight !== undefined ? p.angleWeight : p.layoutWeight
    if (exponent !== 1 && at === 'dominant') {
        // layout.squeeze.at 'dominant': only at a node where one child weighs more than
        // all its siblings together; that child and the group of the others share the wedge
        // by their weights to the power, inside the group in proportion. Elsewhere in proportion.
        let sum = 0, top = 0, ti = -1
        for (let i = 0; i < cl.length; i++) {
            const x = raw(cl[i].precalc) || 0
            sum += x
            if (x > top) { top = x; ti = i }
        }
        const rest = sum - top
        if (cl.length > 1 && rest > 0 && top > rest) {
            const a = Math.pow(top, exponent), b = Math.pow(rest, exponent)
            for (let i = 0; i < cl.length; i++)
                cl[i].precalc.angleShare = i === ti ? a / (a + b) : b / (a + b) * (raw(cl[i].precalc) || 0) / rest
            return
        }
        exponent = 1
    }
    else if (exponent !== 1 && typeof at === 'function' && !at(n)) exponent = 1
    if (exponent === 1) {
        let sum = 0
        for (let i = 0; i < cl.length; i++) sum += raw(cl[i].precalc)
        for (let i = 0; i < cl.length; i++) cl[i].precalc.angleShare = sum ? raw(cl[i].precalc) / sum : 1 / cl.length
        return
    }
    // layout.squeeze.exponent below 1: each child weighs its weight to this power (the small
    // siblings of a big child get more than their size); the fan (fan-weight.ts
    // fanChildren: the leaves, and many tiny subtrees) counts together as one such child,
    // else it would grow with every member; its part split among them by their weights
    const fanSet = fanChildren(cl, (c:N)=> raw(c.precalc) || 0)
    let others = 0, fanSum = 0
    for (let i = 0; i < cl.length; i++) {
        const c = cl[i], x = raw(c.precalc) || 0
        if (fanSet.has(c)) fanSum += x
        else others += Math.pow(x, exponent)
    }
    const fan = fanSum ? Math.pow(fanSum, exponent) : 0
    const sum = others + fan
    for (let i = 0; i < cl.length; i++) {
        const c = cl[i], x = raw(c.precalc) || 0
        const w = fanSet.has(c) ? (fanSum ? fan * x / fanSum : 0) : Math.pow(x, exponent)
        c.precalc.angleShare = sum ? w / sum : 1 / cl.length
    }
}

/**
 * The radius at which Bergé puts n seen from its parent (the parent at the origin): the
 * link's length as tanh(length / 2), from λ and what the node keeps (precalc.linkFactor,
 * its depth, the row of its staircase L in its wedge), without placing it.
 */
export function bergéLinkRadius(n:N, L:number, λ:number, o:BergeOptions) : number {
    // the link length in λ: precalc.linkFactor (layout.rootLinkRamp (Bergé)), else the
    // root's children rootLinkLength, all others 1; × linkDecay per level below
    // the root's children (kept inside the disk)
    let deflen = n.precalc.linkFactor !== undefined ? n.precalc.linkFactor : 1
    if (n.precalc.linkFactor === undefined && !n.parent.parent) deflen = o.rootLinkLength
    const decay = o.linkDecay === 1 ? 1 : Math.pow(o.linkDecay, n.depth - 1)
    const r = Math.min(.999, λ*decay*(deflen+L||1))
    // layout.squeeze type 'link': the link longer by precalc.linkStretch hyperbolic
    // units (added to the length, not a factor on λ: the gain stays the same at every zoom)
    const s = n.precalc.linkStretch
    return s ? Math.min(.999, Math.tanh(Math.atanh(r) + s / 2)) : r
}

/**
 * The place of a node from the place of the node it is seen from (its parent; on the
 * origin's chain its child): the position T(z_b)(θ_b·s) and the turn θ_b·u,
 * u = (1 + a·s̄') / (1 + ā·s') with a = z_b, s' = θ_b·s. L: the node's layout record, B: the
 * base's, (sre, sim): s, where the node is in the base's own coordinates.
 */
function placeFrom(L:any, B:any, sre:number, sim:number) : void {
    const a = B.z
    // (a base another layout placed has no turn: 1)
    const tr = B.θre === undefined ? 1 : B.θre, ti = B.θre === undefined ? 0 : B.θim
    const wr = tr * sre - ti * sim, wi = tr * sim + ti * sre         // s' = θ_b·s
    const ur = 1 + a.re * wr + a.im * wi, ui = a.re * wi - a.im * wr  // 1 + ā·s'
    const den = ur * ur + ui * ui
    const or = wr + a.re, oi = wi + a.im
    let zr = (or * ur + oi * ui) / den, zi = (oi * ur - or * ui) / den
    // (inside the disk: setZ's bound, without its objects)
    const r2 = zr * zr + zi * zi
    if (r2 > MAX_R * MAX_R) { const f = MAX_R / Math.sqrt(r2); zr *= f; zi *= f }
    L.z = { re: zr, im: zi }
    // u = conj(1 + ā·s')² / |1 + ā·s'|²
    const cr = (ur * ur - ui * ui) / den, ci = -2 * ur * ui / den
    L.θre = tr * cr - ti * ci; L.θim = tr * ci + ti * cr
}

/**
 * What a node gets from the slice its parent gave it, for the zoom λ: its link (dir, t, s)
 * and its own wedge (the comment above). No position. Its children's slices are left open
 * (layout.sliced false): bergéSlices writes them when the first child asks, its rule or its
 * link radius (BergeLayout.linkRadius). A node the filter places and then drops never needs
 * them: a pinch placed 4 475 nodes per frame on Coleoptera and kept 1 217, each with a loop
 * over all its children (until 2026-12-16).
 */
function bergéRule(n:N, λ:number, o:BergeOptions) : void
{
    // the slice n got from its parent: written now if the parent's children are still open
    // (before reading n.layout: the parent's loop creates it)
    const p = n.parent
    if (p && p.layout && (<any>p.layout).sliced === false) bergéSlices(p, o)
    const L = <any>n.layout, slice = L.wedge
    const inner = !!(n.children && n.children.length)
    // the node's own wedge in its own coordinates: from the angle a0, aw wide
    let a0 = slice.α, aw = slice.w !== undefined ? slice.w : πify(slice.Ω - slice.α)
    if (n.parent)
    {
        // the link: on the bisector of the slice, in the parent's coordinates
        const dir = a0 + aw / 2
        const r = bergéLinkRadius(n, slice.L, λ, o)
        L.dir = dir; L.t = r; L.sre = r * Math.cos(dir); L.sim = r * Math.sin(dir)

        if (!inner) return
        // the slice seen from the node: the same bisector, wider
        const h = 2 * Math.atan((1 + r) / (1 - r) * Math.tan(aw / 4))
        a0 = dir - h; aw = 2 * h
        // (kept within one turn: the angles of a deep chain would add up)
        if (a0 > π) a0 -= 2 * π; else if (a0 <= -π) a0 += 2 * π
    }
    if (!inner) return
    L.a0 = a0; L.aw = aw; L.sliced = false
}

/**
 * The slices of n's children from n's own wedge (layout.a0, aw: bergéRule), for the zoom
 * n's rule ran with; the child's record is created here. Called by the first child that
 * needs its slice (its rule, BergeLayout.linkRadius), or for a node placed on its own.
 */
export function bergéSlices(n:N, o:BergeOptions) : void
{
    const FAN_STEP = o.fan && o.fan.step !== undefined ? o.fan.step : 0
    const L = <any>n.layout
    L.sliced = true
    const angleWidth = L.aw
    let currentAngle = L.a0
    const cl = n.children
    const cllen = cl.length
    let linecount = 0
    let liner = 0

    // the part of the wedge: precalc.angleShare, the child's angle weight over the sum
    // of its siblings' (once per tree: BergeLayout.prepare; here only for a tree placed
    // without it, the function called on its own)
    if (cl[0].precalc.angleShare === undefined) angleShares(n)
    const rowcount = cllen / Math.log(cllen) / 2   // the same for every child
    // fanRun (fan-weight.ts): the staircase runs over the leaf children only
    // (fanRun leaves per run, 1: one row), the inner children keep their place;
    // undefined (fewer than 3 leaf children): as until v1
    const fanRun = n.precalc.fanRun
    let leafIndex = 0
    for (let i = 0; i < cllen; i++)
    {
        const cn = cl[i]
        // the shares of the children sum up to 1: angleWidth is the whole wedge
        const angleOffset = angleWidth * cn.precalc.angleShare

        // current angle iterated through wegde borders (as hyperbolic angle)
        const α  = currentAngle
        currentAngle += angleOffset
        const Ω  = πify(currentAngle)

        // the row of the child's staircase (in link lengths further out)
        let row:number
        if (fanRun !== undefined) {
            const isLeaf = !cn.children || !cn.children.length
            row = isLeaf ? FAN_STEP * (leafIndex++ % fanRun) : 0
        }
        else {
            row = liner
            linecount++
            if (cn.height === 0)
                liner += .1
            if (linecount >= rowcount)
            {
                linecount = 0
                liner = 0
            }
        }
        // (the child's record kept: no object per child and placement; its width beside
        // its ends: the difference of two angles cannot tell a full circle from none)
        const cw = cn.layout && cn.layout.wedge
        if (cw) { cw.α = α; cw.Ω = Ω; cw.L = row; cw.w = angleOffset }
        else if (cn.layout) cn.layout.wedge = { α, Ω, L: row, w: angleOffset }
        else cn.layout = newLayout(α, Ω, row, angleOffset)
    }
}

/**
 * Bergé's layout of n for the zoom λ (noRecursion: n alone, its parent placed; else its
 * subtree): the rule per node, then its place from its parent's. A node of the origin's
 * chain (layout.up) keeps the place bergéChain gave it.
 */
export function layoutBergé(n:N, λ:number, noRecursion=false, o:BergeOptions = BERGE_DEFAULTS)
{
    bergéNode(n, λ, o)
    // (called for one node: its children's slices as always)
    if (noRecursion) { if ((<any>n.layout).sliced === false) bergéSlices(n, o); return }
    if (n.children) for (const cn of n.children) layoutBergé(cn, λ, false, o)
}

/**
 * One node for the zoom λ: its rule, then its place from its parent's; its children's slices
 * stay open (the filter's path: BergeLayout.place with single).
 */
export function bergéNode(n:N, λ:number, o:BergeOptions) : void
{
    bergéRule(n, λ, o)
    const L = <any>n.layout
    if (n.parent && !L.up) placeFrom(L, n.parent.layout, L.sre, L.sim)
}

/**
 * The place of n again from its parent's current place: its link (layout.sre, sim) as the
 * rule left it. Not for a node of the origin's chain (layout.up: placed from below).
 */
export function bergéPlace(n:N) : void
{
    const L = <any>n.layout
    if (n.parent && !L.up) placeFrom(L, n.parent.layout, L.sre, L.sim)
}

/**
 * The origin's chain placed for the zoom λ: the nodes from the root down to the origin get
 * their links and wedges (each from its parent's), then their places from the origin
 * upward: the origin at the center of the layout's coordinates, not turned.
 */
export function bergéChain(origin:N, λ:number, o:BergeOptions = BERGE_DEFAULTS) : void
{
    const chain:N[] = []
    for (let a = origin; a; a = a.parent) chain.push(a)
    for (let i = chain.length - 1; i >= 0; i--) bergéRule(chain[i], λ, o)
    const O = <any>origin.layout
    O.z = { re: 0, im: 0 }; O.θre = 1; O.θim = 0
    for (let i = 1; i < chain.length; i++) {
        // the parent seen from its child: −s (the link has the same direction in the
        // coordinates of both)
        const C = <any>chain[i - 1].layout
        placeFrom(chain[i].layout, C, -C.sre, -C.sim)
    }
}

