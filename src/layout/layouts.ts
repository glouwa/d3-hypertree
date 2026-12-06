import { tree }                from 'd3'
import { N }                   from '../data/n'
import { T, makeT, one }       from '../geometry/hyperbolic-math'
import { C, CktoCp, CptoCk }   from '../geometry/hyperbolic-math'
import { Cneg, CmulR }         from '../geometry/hyperbolic-math'
import { Clog, Cpow }          from '../geometry/hyperbolic-math'
import { h2e, h2eInto }        from '../geometry/hyperbolic-math'
import { πify, dfs, dfsFlat }  from '../geometry/hyperbolic-math' 
import { maxR }                from '../geometry/hyperbolic-math' 


const π = Math.PI    
const unitVectors = [{ re:1, im:0 }, { re:0, im:1 }, { re:-1, im:0 }, { re:0, im:-1 }]

export function setZ(container, z) {
    console.assert(z, "set Z to null!")
    if (!z) return 
    z = maxR(z, .99999999)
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

// the translation by P (no rotation) for the layout's Möbius maps, and scratch points: the
// layout places every visited node again whenever λ changes (wheel, pinch, the start
// animation), so it runs without allocating and without the polar division (h2eInto, since
// 2026-12-02; before: h2e with two atan2, cos, sin and square roots per point, and six
// objects)
const SHIFT:T = { P: one, θ: one, λ: null }
const S1:C = { re: 0, im: 0 }, S2:C = { re: 0, im: 0 }
const shiftBy = (P:C)=> { SHIFT.P = P; return SHIFT }

function wedgeTranslate(w, P)
{
    const t = shiftBy(P)
    S1.re = Math.cos(w.α); S1.im = Math.sin(w.α)
    S2.re = Math.cos(w.Ω); S2.im = Math.sin(w.Ω)
    const a = h2eInto(t, S1, S1), b = h2eInto(t, S2, S2)
    w.α = Math.atan2(a.im, a.re)
    w.Ω = Math.atan2(b.im, b.re)
}

function r2g(r) {
    return r/π * 360
}

/**
 * Bergé's own options (the members of layout type 'berge'; their defaults here,
 * layout-types.ts BergeLayout takes them):
 *   rootLinkLength:  the link length of the root's children in λ (with layout.rootLinkRamp
 *                    the ramp's start: precalc.linkFactor, layout-types.ts)
 *   linkDecay:       the link length × linkDecay per level (1: every link λ)
 *   fanStep:         the rows of a staircase of leaf children (layout.multirow): every
 *                    further row this many link lengths further out
 */
export interface BergeOptions { rootLinkLength:number, linkDecay:number, fanStep:number }
export const BERGE_DEFAULTS : BergeOptions = { rootLinkLength: .5, linkDecay: 1, fanStep: .15 }

/**
 * The children's parts of their parent's wedge: precalc.angleShare, the child's angle
 * weight (precalc.angleWeight, layout.multirow; else its layoutWeight) over the sum of
 * its siblings' (all equal when the sum is 0). They depend on the tree and the weights
 * only: computed once (layout-types.ts BergeLayout.prepare), not per placed parent (until
 * 2026-12-05 the sum and the quotient per parent and placement: with every λ change two
 * calls per child, 7 ms of a phone's pinch frame on the Tree of Life).
 */
export function angleShares(n:N) : void {
    const cl = n.children
    if (!cl || !cl.length) return
    let sum = 0
    for (let i = 0; i < cl.length; i++) {
        const p = cl[i].precalc
        sum += p.angleWeight !== undefined ? p.angleWeight : p.layoutWeight
    }
    for (let i = 0; i < cl.length; i++) {
        const p = cl[i].precalc
        p.angleShare = sum ? (p.angleWeight !== undefined ? p.angleWeight : p.layoutWeight) / sum : 1 / cl.length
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
    return Math.min(.999, λ*decay*(deflen+L||1))
}

export function layoutBergé(n:N, λ:number, noRecursion=false, o:BergeOptions = BERGE_DEFAULTS)
{
    const FAN_STEP = o.fanStep
    let count = 0
    function layoutNode(n:N)
    { 
        const wedge = { Ω:n.layout.wedge.Ω, α:n.layout.wedge.α }
        const L = n.layout.wedge.L
        if (n.parent)
        {
            const angleWidth = πify(wedge.Ω - wedge.α)
            const bisectionAngle = wedge.α + (angleWidth / 2.0)
            
            const r = bergéLinkRadius(n, L, λ, o)
            S1.re = r * Math.cos(bisectionAngle); S1.im = r * Math.sin(bisectionAngle)
            setZ(n, h2eInto(shiftBy(n.parent.layout.z), S1, { re: 0, im: 0 }))

            // the translated wedge is only used to place the children: skip it for
            // leaves (most nodes; 4 Möbius transformations each)
            if (n.children && n.children.length) {
                wedgeTranslate(wedge, n.parent.layout.z)
                wedgeTranslate(wedge, Cneg(n.layout.z))
            }
        }
        if (!n.children || !n.children.length) {
            count++
            return
        }

        let angleWidth = πify(wedge.Ω - wedge.α)

        let currentAngle = wedge.α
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
            let L:number
            if (fanRun !== undefined) {
                const isLeaf = !cn.children || !cn.children.length
                L = isLeaf ? FAN_STEP * (leafIndex++ % fanRun) : 0
            }
            else {
                L = liner
                linecount++
                if (cn.height === 0)
                    liner += .1
                if (linecount >= rowcount)
                {
                    linecount = 0
                    liner = 0
                }
            }
            // (the child's wedge object kept: no object per child and placement)
            const cw = cn.layout && cn.layout.wedge
            if (cw) { cw.α = α; cw.Ω = Ω; cw.L = L }
            else if (cn.layout) cn.layout.wedge = { α, Ω, L }
            else cn.layout = { wedge: { α, Ω, L } }
        }

        if (!noRecursion)
            for (let cn of n.children || [])        
                layoutNode(cn)

        count++
    }
    
    layoutNode(n)    
    //console.log('layouted nodes ', count, λ)
}

