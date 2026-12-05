// The layout types (layout.type, a typed option: config/typed.ts): a class per type,
// its own options as members with their defaults next to them (static defaults), the
// options of every layout (weight, childOrder, rootWedge) in the base. The resolved
// layout.* is the instance's options; ht.layout the instance (created again when a
// layout option changes, so the per-node layout cache, culling.ts layoutNode, renews).
//
//   layout: { type: 'berge', multirow: true, rootLinkLength: .5, rootLinkRamp: false, weight, childOrder, rootWedge }
//   layout: { type: 'buchheim' }                 the other members kept in layout.inactive.berge
//   layout: { type: (n, λ, single)=> { ... } }   an own layout as a bare function (no members)
//   registerLayout(MyLayout)                     an own class: then layout: { type: 'mine', ... }

import { N }                   from '../data/n'
import { angleWeights, FAN_DEFAULTS } from '../data/fan-weight'
import { registerTypedFamily } from '../config/typed'
import { layoutBergé, layoutBuchheim, layoutSpiral, layoutUnitLines, layoutUnitVectors,
         angleShares, bergéLinkRadius,
         BERGE_DEFAULTS, BUCHHEIM_DEFAULTS, SPIRAL_DEFAULTS } from './layouts'

/** An own layout as a function: positions n (and with single false its subtree) at the zoom λ. */
export type LayoutFunction = (root:N, λ?:number, single?:boolean) => void

export abstract class Layout {
    /** the name in layout.type (registerLayout) */
    static type:     string
    /** the defaults of the type's own members (not the base's: config/schema.ts) */
    static defaults: { [member:string]: any } = {}

    /**
     * Spreads the tree in wedges from the root (layout.rootWedge): the rules of
     * navigation.bounds.keepTreeInView hold (the tree's tip, the root's gap). A layout
     * that puts nodes elsewhere (around the root, on a spiral) gets no bound instead of
     * a wrong one (interaction/view-bounds.ts).
     */
    readonly spreadsInWedges:boolean = false

    /** options: the resolved layout.* (the base's and the type's members) */
    constructor(readonly options:any) {}

    /**
     * Once per tree and when a layout option changes (data/weights.ts, after the layout
     * weights): what place() reads from the nodes (n.precalc).
     */
    prepare(root:N) : void {}

    /** Positions n at the zoom λ; single: n alone (its parent placed), else its subtree. */
    abstract place(n:N, λ:number, single?:boolean) : void

    /**
     * Optional: how far place() would put n from its parent at the zoom λ, without placing
     * it: the link's length as its radius seen from the parent, tanh(length / 2) (the parent
     * placed; undefined: not known). The filter bounds a node's place in the view with it
     * and places only the nodes it does not drop (filter/culling.ts, the walk's pre-test);
     * without the method it places every node it looks at.
     */
    linkRadius?(n:N, λ:number) : number | undefined
}

/**
 * Bergé: each child gets a part of its parent's wedge by its weight, links of one λ;
 * many leaf children in rows (a staircase), links near the root shorter.
 */
export class BergeLayout extends Layout {
    static type = 'berge'
    readonly spreadsInWedges = true
    static defaults = {
        // the leaf children of a node with many of them in several rows (a staircase), the
        // node the angle of its columns (true); false: one row, every leaf its own angle
        multirow:       true,
        // the link length of the root's children in λ (until 2026-11-29 rootChildLength; the
        // old rootLinkLength x is rootLinkLength x with rootLinkRamp)
        rootLinkLength: BERGE_DEFAULTS.rootLinkLength,
        // false: only the root's children get rootLinkLength, all other links whole; true:
        // the links grow linearly from rootLinkLength at the root's children to whole ones
        // at the leaves (by the place between root and leaves)
        rootLinkRamp:   false,
        // the link length × linkDecay per level (1: every link λ)
        linkDecay:      BERGE_DEFAULTS.linkDecay,
        // the staircase (multirow): every further row fanStep link lengths further out,
        // from fanMin leaf children on, k / ln k / fanRunDivisor leaves per run
        fanStep:        BERGE_DEFAULTS.fanStep,
        fanMin:         FAN_DEFAULTS.min,
        fanRunDivisor:  FAN_DEFAULTS.divisor,
    }
    prepare(root:N) {
        // the angle per node and the rows of the leaf children (data/fan-weight.ts)
        angleWeights(root, this.options.weight, this.options.multirow !== false,
                     { min: this.options.fanMin, divisor: this.options.fanRunDivisor })
        // the children's parts of their parent's wedge (precalc.angleShare): place() reads them
        root.each((n:N)=> angleShares(n))
        // the link lengths with rootLinkRamp: from rootLinkLength at the root's children to
        // 1 at the leaves (without: layoutBergé gives the root's children rootLinkLength)
        if (!this.options.rootLinkRamp) return
        const f0 = this.options.rootLinkLength
        root.each((n:N)=> {
            if (!n.parent) return
            const t = n.depth - 1 + n.height > 0 ? (n.depth - 1) / (n.depth - 1 + n.height) : 1
            n.precalc.linkFactor = f0 + (1 - f0) * t
        })
    }
    place(n:N, λ:number, single = false) { layoutBergé(n, λ, single, this.options) }
    linkRadius(n:N, λ:number) : number | undefined {
        // (the row of the staircase is in the wedge the parent gave when it was placed)
        const w = n.parent && n.layout && n.layout.wedge
        return w ? bergéLinkRadius(n, w.L, λ, this.options) : undefined
    }
}

/** The tidy tree (Buchheim, d3.tree) in the root wedge: rings of depth × λ. */
export class BuchheimLayout extends Layout {
    static type = 'buchheim'
    static defaults = {
        // the gap between neighboring subtrees of different parents, in siblings' gaps
        cousinSeparation: BUCHHEIM_DEFAULTS.cousinSeparation,
        // the gaps divided by the depth (the radial variant)
        depthDivides:     BUCHHEIM_DEFAULTS.depthDivides,
    }
    readonly spreadsInWedges = true
    place(n:N, λ:number, single = false) { layoutBuchheim(n, λ, single, this.options) }
}
/**
 * A spiral: fixed, or following the zoom (member zoom). It places the whole tree at
 * once: a single node is placed with the tree when λ changed, else it stays.
 */
export class SpiralLayout extends Layout {
    static type = 'spiral'
    static defaults = {
        nodesPerTurn: SPIRAL_DEFAULTS.nodesPerTurn,   // nodes per turn
        zoom:         SPIRAL_DEFAULTS.zoom,           // follows λ (the hyperbolic radius λ√i)
    }
    private placedAt:number | null = null
    place(n:N, λ:number, single = false) {
        if (single && this.placedAt === λ && n.layout && n.layout.z) return
        layoutSpiral(n.ancestors().pop(), λ, this.options)
        this.placedAt = λ
    }
}
/** Unit lines. */
export class UnitLinesLayout extends Layout {
    static type = 'unitLines'
    place(n:N, λ:number, single = false) { layoutUnitLines(n, λ, single) }
}
/** Unit vectors. */
export class UnitVectorsLayout extends Layout {
    static type = 'unitVectors'
    place(n:N) { layoutUnitVectors(n) }
}
/** An own layout given as a bare function in layout.type. */
export class FunctionLayout extends Layout {
    constructor(options:any, readonly fn:LayoutFunction) { super(options) }
    place(n:N, λ:number, single = false) { this.fn(n, λ, single) }
}

/** The registry of layout.type: name -> class. */
export const layoutTypes : { [name:string]: { new(options:any): Layout, type:string, defaults:{ [m:string]:any } } } = {
    berge:       BergeLayout,
    buchheim:    BuchheimLayout,
    spiral:      SpiralLayout,
    unitLines:   UnitLinesLayout,
    unitVectors: UnitVectorsLayout,
}

/** An own layout class: layout.type its static type, its members its static defaults. */
export function registerLayout(cls:{ new(options:any): Layout, type:string, defaults:{ [m:string]:any } }) {
    layoutTypes[cls.type] = cls
}

/** The instance of a resolved layout.* (an unknown name: Bergé, reported by the resolver). */
export function createLayout(options:any) : Layout {
    const t = options.type
    if (typeof t === 'function') return new FunctionLayout(options, t)
    return new (layoutTypes[t] || BergeLayout)(options)
}

registerTypedFamily('layout', {
    base:        ['weight', 'childOrder', 'rootWedge'],
    types:       ()=> Object.fromEntries(Object.entries(layoutTypes).map(([k, C])=> [k, C.defaults])),
    isTypeValue: v=> typeof v === 'string' || typeof v === 'function',
})
