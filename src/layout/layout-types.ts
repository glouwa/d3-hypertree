// The layout types (layout.type, a typed option: config/typed.ts): a class per type,
// its own options as members with their defaults next to them (static defaults), the
// options of every layout (weight, childOrder, rootWedge) in the base. The resolved
// layout.* is the instance's options; ht.layout the instance (created again when a
// layout option changes, so the per-node layout cache, culling.ts layoutNode, renews).
//
//   layout: { type: 'berge', fan: null, squeeze: null, rootLinkLength: .5, weight, childOrder, rootWedge }
//           (the core defaults set fan: { type: 'multirow' })
//   layout: { type: 'buchheim' }                 the other members kept in layout.inactive.berge
//   layout: { type: (n, λ, single)=> { ... } }   an own layout as a bare function (no members)
//   registerLayout(MyLayout)                     an own class: then layout: { type: 'mine', ... }

import { N }                   from '../data/n'
import { angleWeights, FAN_DEFAULTS } from '../data/fan-weight'
import { registerTypedFamily } from '../config/typed'
import { layoutBergé, bergéNode, bergéSlices, bergéChain, bergéPlace, layoutBuchheim, layoutSpiral, layoutUnitLines, layoutUnitVectors,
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

    /**
     * place() puts a node in the coordinates of its parent: it sets the link (layout.dir,
     * layout.t) and the turn of the node's own coordinates (layout.θre, θim) beside the
     * position (layouts.ts). Without it the filter takes the link from the positions.
     */
    readonly relative:boolean = false

    /**
     * The node at the center of the layout's coordinates (null: the root). Only a relative
     * layout can move it (setOrigin); the view is relative to it (navigation/origin.ts).
     */
    origin:N | null = null
    /** Another origin (null: the root): the positions are placed again when they are asked for. */
    setOrigin(n:N | null) : void {}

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
     * Optional: the position of n again from its parent's current one, when n was placed by
     * this instance at this λ and only its parent's position is another one (the layout's
     * origin moved). Everything else place() gave n holds. Without the method: place().
     */
    placeAgain?(n:N, λ:number) : void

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
    readonly relative = true
    static defaults = {
        // the leaf children of a node with many of them (a fan), a typed entry (fanTypes
        // below): 'multirow' in several rows (a staircase), the node the angle of its
        // columns; null: one row, every leaf its own angle (the core defaults,
        // config/schema.ts, turn 'multirow' on)
        fan:            null,
        // the link length of the root's children in λ (until 2026-11-29 rootChildLength; the
        // old rootLinkLength x is rootLinkLength x with rootLinkRamp)
        rootLinkLength: BERGE_DEFAULTS.rootLinkLength,
        // false: only the root's children get rootLinkLength, all other links whole; true:
        // the links grow linearly from rootLinkLength at the root's children to whole ones
        // at the leaves (by the place between root and leaves)
        rootLinkRamp:   false,
        // the link length × linkDecay per level (1: every link λ)
        linkDecay:      BERGE_DEFAULTS.linkDecay,
        // the squeeze compensation, a typed entry (squeezeTypes below): in proportion a big
        // child takes nearly all of the wedge and its small siblings are squeezed into
        // slivers; null: so, in proportion
        squeeze:        null,
    }
    prepare(root:N) {
        // the angle per node and the rows of the leaf children (data/fan-weight.ts)
        const f = this.options.fan
        angleWeights(root, this.options.weight, f && f.type === 'multirow' ? f : null)
        // the children's parts of their parent's wedge (precalc.angleShare): place() reads them
        const s = this.options.squeeze && this.options.squeeze.type ? this.options.squeeze : null
        root.each((n:N)=> angleShares(n, s))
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
    place(n:N, λ:number, single = false) {
        if (this.origin) this.placeChain(λ)
        // (one node, the filter's path: its children's slices stay open until a child asks)
        if (single) bergéNode(n, λ, this.options)
        else layoutBergé(n, λ, false, this.options)
    }
    // (the slice, the link and the children's slices depend on the tree and λ alone: after
    // another origin only the place, a Möbius map per node instead of the wedge of every
    // inner node)
    placeAgain(n:N, λ:number) {
        if (this.origin) this.placeChain(λ)
        bergéPlace(n)
    }

    // The origin's chain (the origin and its ancestors, marked layout.up): placed from the
    // origin upward, once per zoom and origin (layouts.ts bergéChain); place() leaves their
    // positions alone. Stamped as the filter stamps a node it placed (culling.ts layoutNode:
    // λ, the parent's position, this instance), so it takes them as placed.
    private chainλ:number = NaN
    private placeChain(λ:number) : void {
        if (this.chainλ === λ) return
        bergéChain(this.origin, λ, this.options)
        for (let a = this.origin; a; a = a.parent) {
            const L = <any>a.layout
            L.up = true
            L.λ = λ; L.type = this; L.basis = a.parent ? a.parent.layout.z : null
        }
        this.chainλ = λ
    }
    setOrigin(n:N | null) : void {
        if (n === this.origin) return
        // the old chain: placed from their parents again. (Every node placed from an old
        // position is placed again by itself: the chain's nodes get new position objects,
        // and a node is valid only for the position object of the node it was placed from)
        let root:N = null
        for (let a = this.origin; a; a = a.parent) { if (a.layout) (<any>a.layout).up = false; root = a }
        this.origin = n
        // the new chain: not valid for any zoom until it is placed (the root is the first
        // node every walk asks for)
        for (let a = n; a; a = a.parent) if (a.layout) { (<any>a.layout).up = true; (<any>a.layout).λ = NaN }
        this.chainλ = NaN
        // back at the root: at the center, not turned
        if (!n && root && root.layout) { const L = <any>root.layout; L.z = { re: 0, im: 0 }; L.θre = 1; L.θim = 0 }
    }
    linkRadius(n:N, λ:number) : number | undefined {
        // (the row of the staircase is in the slice the parent gives: written now if open)
        const p = n.parent
        if (!p) return undefined
        if (p.layout && (<any>p.layout).sliced === false) bergéSlices(p, this.options)
        const w = n.layout && n.layout.wedge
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

/**
 * Bergé's fan (layout.fan), a typed entry inside the layout's members: the types with the
 * defaults of their own members; min, from how many leaf children on a node has a fan, is
 * a base member. 'multirow': a staircase, every further row step link lengths further out,
 * k / ln k / runDivisor leaves per run (data/fan-weight.ts).
 */
export const fanTypes : { [type:string]: { [member:string]: any } } = {
    multirow: { step: FAN_DEFAULTS.step, runDivisor: FAN_DEFAULTS.runDivisor },
}
// (registered after 'layout': the resolver completes the layout's members first)
registerTypedFamily('layout.fan', {
    base:         ['min'],
    types:        ()=> fanTypes,
    isTypeValue:  v=> typeof v === 'string',
    baseDefaults: { min: FAN_DEFAULTS.min },
})

/**
 * Bergé's squeeze compensation (layout.squeeze), a typed entry inside the layout's members;
 * the type is with what the small children get their room. Base members: at, where
 * ('all': every node, each child, the fan as one child; 'dominant': only at a node where
 * one child outweighs all its siblings together, that child against the others as one
 * group, inside the group in proportion; (n)=> boolean: the nodes for the 'all' rule), and
 * exponent, how much (the parts by angle weight to this power; 1 none, .5 the square root).
 *   'angle': a wider part of the wedge
 *   'link':  the parts stay in proportion and the child's link grows by ln(gain)
 *            hyperbolic units instead, which widens the child's own wedge by the same gain
 *            (precalc.linkStretch)
 */
export const squeezeTypes : { [type:string]: { [member:string]: any } } = {
    angle: {},
    link:  {},
}
registerTypedFamily('layout.squeeze', {
    base:         ['at', 'exponent'],
    types:        ()=> squeezeTypes,
    isTypeValue:  v=> typeof v === 'string',
    baseDefaults: { at: 'all', exponent: .75 },
})
