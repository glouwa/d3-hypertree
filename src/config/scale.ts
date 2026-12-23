// Scales (docs/dev/config/SCALES.md): an option that maps a node to a value (a radius, a width, a
// factor, a color) can be a plain object instead of a function, a d3 scale of a value of the
// node:
//
//     draw.node.r: { scale: 'sqrt', input: 'leaves', domain: [1, 500], range: [.004, .02], clamp: true }
//
// After every resolve and configure (compileScales) such an object becomes the function the
// layers call, built with d3-scale itself (so it computes what d3 computes); the function
// keeps its description (fn.scale), so a later overlay that sets a part of it (only the
// range) merges into the description (resolve.ts mergeInto), and tools show and edit it.
// Besides d3's scales one of ours: 'curve', a CSS easing curve over the domain.

import * as d3 from 'd3'
import type { N } from '../data/n'

/** The description of a scale (JSON). */
export interface ScaleSpec {
    scale:         string                     // 'linear' | 'log' | 'pow' | 'sqrt' | 'symlog' | 'sequential' | 'diverging' | 'ordinal' | 'curve'
    input?:        string                     // the value of the node: SCALE_INPUTS or 'data.<field>' (default 'depth')
    domain?:       any[]
    range?:        any[]
    clamp?:        boolean
    nice?:         boolean
    exponent?:     number                     // pow
    base?:         number                     // log
    constant?:     number                     // symlog
    interpolator?: string                     // sequential / diverging: a d3-scale-chromatic name (Viridis, Blues, RdBu, ...)
    scheme?:       string                     // ordinal: a d3-scale-chromatic scheme (Category10, Tableau10, ...)
    curve?:        string                     // curve: linear, ease, ease-in, ease-out, ease-in-out, cubic-bezier(x1, y1, x2, y2)
    unknown?:      any                        // the value for an input outside what the scale takes (a log of 0, an unknown category)
    opacity?:      number                     // colors: their opacity (ours, beside d3's)
}

/** The scale types: d3's (scaleLinear …, the sequential ones with their transforms) and the curve. */
export const SCALE_TYPES = ['linear', 'log', 'pow', 'sqrt', 'symlog', 'sequential', 'sequentialLog', 'sequentialSqrt', 'sequentialPow', 'sequentialSymlog',
                            'diverging', 'ordinal', 'curve']

/**
 * The values of a node a scale can take as its input (docs/dev/config/SCALES.md). dynamic: it
 * changes with the view (computed per frame for the nodes the filter visits: the drawn ones);
 * range: the values it can have, the domain of a scale without one (not the tree's range at the
 * first call, which a dynamic value does not have); needs: the option it is computed only with
 * (without it undefined: the scale's unknown).
 */
export const SCALE_INPUTS : { [name:string]: { doc:string, type:'integer' | 'number', dynamic?:boolean, range?:[number, number], needs?:string, of:(n:N)=> number } } = {
    depth:         { doc: 'the node\'s depth, the root 0', type: 'integer', of: n=> n.depth },
    height:        { doc: 'the height of its subtree, a leaf 0', type: 'integer', of: n=> n.height },
    children:      { doc: 'the number of its children', type: 'integer', of: n=> n.children ? n.children.length : 0 },
    leaves:        { doc: 'the number of leaves in its subtree (a leaf 1)', type: 'integer', of: leavesOf },
    layoutWeight:  { doc: 'its subtree\'s layout weight (layout.weight summed)', type: 'number', of: n=> n.precalc && n.precalc.layoutWeight },
    cullingWeight: { doc: 'its subtree\'s weight for the filters (filter.weights.branchWeight summed)', type: 'number', of: n=> n.precalc && n.precalc.cullingWeight },
    weightScale:   { doc: 'log of its subtree weight relative to the root\'s, 1 at the root, 0..1', type: 'number', of: n=> n.precalc && n.precalc.weightScale },
    distScale:     { doc: 'how far from the rim it is now: 1 in the middle, 0 at the rim (changes with every movement)', type: 'number', dynamic: true, range: [0, 1], of: n=> n.distScale },
    r:             { doc: 'its distance from the center of the disk now, before the projection: 0 in the middle, 1 at the rim (changes with every movement)', type: 'number', dynamic: true, range: [0, 1], of: diskRadius },
    relatedness:   { doc: 'the relatedness ρ to the middle of the view (filter.weights.relatedness): 1 the reference\'s path, less the farther the relation; with a boost above 1 in the middle (changes with every movement)', type: 'number', dynamic: true, range: [0, 1], needs: 'filter.weights.relatedness', of: n=> (<any>n).relatedness },
    value:         { doc: 'the number in its data\'s field value (data.value)', type: 'number', of: n=> n.data && typeof (<any>n.data).value === 'number' ? (<any>n.data).value : NaN },
    // the layout's preparation (once per tree and layout; Bergé)
    angleWeight:   { doc: 'the weight by which it gets a part of its parent\'s wedge (layout.fan, the Bergé layout; undefined in the others)', type: 'number', of: n=> n.precalc && (<any>n.precalc).angleWeight },
    angleShare:    { doc: 'its angle weight over the sum of its siblings\', 0..1 (the Bergé layout)', type: 'number', range: [0, 1], of: n=> n.precalc && (<any>n.precalc).angleShare },
    fanRun:        { doc: 'leaves per run of the staircase of its leaf children (layout.fan \'multirow\', the Bergé layout; 1: one row)', type: 'number', of: n=> n.precalc && (<any>n.precalc).fanRun },
    linkFactor:    { doc: 'the length of the link to its parent in λ (layout.rootLinkRamp, the Bergé layout)', type: 'number', of: n=> n.precalc && (<any>n.precalc).linkFactor },
    linkStretch:   { doc: 'hyperbolic units added to the link to its parent (layout.squeeze type link, the Bergé layout); 0: none', type: 'number', of: n=> n.precalc && (<any>n.precalc).linkStretch },
    // the weights (once per tree and configuration)
    importanceMax: { doc: 'the largest filter.weights.importance in its subtree (the culling\'s importance filter reads it); undefined without an importance', type: 'number', needs: 'filter.weights.importance', of: n=> n.precalc && (<any>n.precalc).importanceMax },
    cullBase:      { doc: 'the static part of its culling weight: the product of the branch weight and importance filters of filter.nodes.filters', type: 'number', of: n=> n.precalc && (<any>n.precalc).cullBase },
    labelBase:     { doc: 'the static part of its label score: the branch weight filter of filter.labels.filters', type: 'number', of: n=> n.precalc && (<any>n.precalc).labelBase },
    // the frame's filter (the nodes the filter visits: the drawn ones)
    eff:           { doc: 'its culling weight in this frame: the product of filter.nodes.filters, after the angle culling\'s loss (changes with every movement)', type: 'number', dynamic: true, of: n=> n.eff },
    minWeight:     { doc: 'the threshold its culling weight is compared with in this frame: 1 / magic, lower by filter.nodes.keep for a node shown in the last frame; 0 without a count (changes with every movement)', type: 'number', dynamic: true, needs: 'filter.nodes.count', of: n=> n.minWeight },
    aboveThreshold:{ doc: 'its culling weight over the threshold (eff / minWeight): above 1 it is drawn, the higher the safer; undefined without a count (changes with every movement)', type: 'number', dynamic: true, needs: 'filter.nodes.count', of: n=> n.minWeight > 0 ? n.eff / n.minWeight : undefined },
    angleGap:      { doc: 'the angle in degrees by which it lost to a heavier sibling in the angle culling (filter.nodes.filters.angle, the smallest one); undefined if it lost to none (changes with every movement)', type: 'number', dynamic: true, needs: 'filter.nodes.filters.angle', of: n=> n.angleSeen === n.seen ? n.angleGap : undefined },
    angleFactor:   { doc: 'the part of its culling weight it kept after losing to a sibling in the angle culling (filter.nodes.filters.angle), 0..1; undefined if it lost to none (changes with every movement)', type: 'number', dynamic: true, range: [0, 1], needs: 'filter.nodes.filters.angle', of: n=> n.angleSeen === n.seen ? n.angleFactor : undefined },
    labelScore:    { doc: 'its score in the label choice of this frame (filter.labels.filters combined); undefined for a node without a label (changes with every movement)', type: 'number', dynamic: true, of: n=> n.labelSeen === n.seen ? n.labelScore : undefined },
}

// the node's radius in the disk (cacheDisk: its place there after a projection moved n.cache)
export function diskRadius(n:N) : number {
    const z = n.cacheDisk || n.cache
    return z ? Math.sqrt(z.re * z.re + z.im * z.im) : NaN
}

// the number of leaves below a node, counted once per node
function leavesOf(n:N) : number {
    const c = <any>n
    if (c.__leaves === undefined) c.__leaves = n.children && n.children.length ? n.children.reduce((s:number, k:N)=> s + leavesOf(k), 0) : 1
    return c.__leaves
}

/** The input of a spec as a function of the node. */
export function inputOf(spec:ScaleSpec) : (n:N)=> any {
    const name = spec.input || 'depth'
    if (name.startsWith('data.')) { const f = name.slice(5); return n=> n.data ? (<any>n.data)[f] : undefined }
    const i = SCALE_INPUTS[name]
    return i ? i.of : (n:N)=> (<any>n)[name]
}

/** Whether a value is a scale's description: a plain object whose scale is a scale type. */
export const isScaleSpec = (v:any) : v is ScaleSpec =>
    v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.scale === 'string' && SCALE_TYPES.includes(v.scale)

/** A function built from a spec (compileScales): it keeps its spec. */
export const isScaleFunction = (v:any) : boolean => typeof v === 'function' && isScaleSpec(v.scale)

// the CSS easing curves as cubic Béziers (the CSS spec's keywords)
const CURVES:{ [name:string]: [number, number, number, number] } = {
    'linear': [0, 0, 1, 1], 'ease': [.25, .1, .25, 1], 'ease-in': [.42, 0, 1, 1], 'ease-out': [0, 0, .58, 1], 'ease-in-out': [.42, 0, .58, 1],
}
/** A CSS easing curve as a function of [0, 1] onto [0, 1] (a keyword or cubic-bezier(x1, y1, x2, y2)). */
export function cssCurve(curve:string = 'linear') : (t:number)=> number {
    const m = /^cubic-bezier\(\s*([-\d.e]+)\s*,\s*([-\d.e]+)\s*,\s*([-\d.e]+)\s*,\s*([-\d.e]+)\s*\)$/.exec(curve.trim())
    const [x1, y1, x2, y2] = m ? [+m[1], +m[2], +m[3], +m[4]] : CURVES[curve] || CURVES.linear
    const bez = (a:number, b:number, t:number)=> 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t
    return t=> {
        if (t <= 0) return 0
        if (t >= 1) return 1
        // the parameter where x(s) = t: bisection (x is monotonous for x1, x2 in [0, 1])
        let lo = 0, hi = 1
        for (let i = 0; i < 30; i++) { const s = (lo + hi) / 2; if (bez(x1, x2, s) < t) lo = s; else hi = s }
        return bez(y1, y2, (lo + hi) / 2)
    }
}

/** The d3 scale (or the curve) of a spec: a function of the input value. */
export function scaleOf(spec:ScaleSpec) : (x:any)=> any {
    const s:any = spec
    const chroma = (name:string | undefined, prefix:string)=> name ? (<any>d3)[prefix + name] : undefined
    let sc:any
    switch (spec.scale) {
        case 'log':     sc = d3.scaleLog().base(s.base || 10); break
        case 'pow':     sc = d3.scalePow().exponent(s.exponent === undefined ? 1 : s.exponent); break
        case 'sqrt':    sc = d3.scaleSqrt(); break
        case 'symlog':  sc = d3.scaleSymlog().constant(s.constant === undefined ? 1 : s.constant); break
        case 'sequential': case 'sequentialLog': case 'sequentialSqrt': case 'sequentialPow': case 'sequentialSymlog': {
            const ip = chroma(s.interpolator, 'interpolate') || (s.range && s.range.length >= 2 ? d3.interpolateRgb(s.range[0], s.range[s.range.length - 1]) : d3.interpolateViridis)
            sc = (<any>d3)['scale' + spec.scale[0].toUpperCase() + spec.scale.slice(1)](ip)
            if (spec.scale === 'sequentialPow' && s.exponent !== undefined) sc.exponent(s.exponent)
            if (spec.scale === 'sequentialLog' && s.base !== undefined) sc.base(s.base)
            if (spec.scale === 'sequentialSymlog' && s.constant !== undefined) sc.constant(s.constant)
            if (s.domain) sc.domain(s.domain)
            if (s.clamp) sc.clamp(true)
            return withUnknown(sc, s)
        }
        case 'diverging': {
            const ip = chroma(s.interpolator, 'interpolate') || (s.range && s.range.length >= 3 ? d3.piecewise(d3.interpolateRgb, s.range) : d3.interpolateRdBu)
            sc = d3.scaleDiverging(ip)
            if (s.domain) sc.domain(s.domain)
            if (s.clamp) sc.clamp(true)
            return withUnknown(sc, s)
        }
        case 'ordinal': {
            sc = d3.scaleOrdinal(chroma(s.scheme, 'scheme') || s.range || d3.schemeCategory10)
            if (s.domain) sc.domain(s.domain)
            if (s.unknown !== undefined) sc.unknown(s.unknown)
            return sc
        }
        case 'curve': {
            const dom = s.domain || [0, 1], rng = s.range || [0, 1], c = cssCurve(s.curve)
            const t = d3.scaleLinear().domain([dom[0], dom[dom.length - 1]]).range([0, 1]).clamp(true)
            const out = d3.interpolate(rng[0], rng[rng.length - 1])
            return x=> { const v = +x; return Number.isFinite(v) ? out(c(t(v))) : s.unknown }
        }
        default:        sc = d3.scaleLinear()
    }
    if (s.domain) sc.domain(s.domain)
    if (s.range) sc.range(s.range)
    if (s.clamp) sc.clamp(true)
    if (s.nice) sc.nice()
    return withUnknown(sc, s)
}
// d3's scales give NaN or undefined for an input they cannot take: the spec's unknown then
const withUnknown = (sc:any, s:any)=> {
    if (s.unknown !== undefined && typeof sc.unknown === 'function') sc.unknown(s.unknown)
    return sc
}

/**
 * The function of a value scale (a filter's scale, schema.ts ValueScale): the spec over the
 * value, without an input. Without a domain the unit interval (a log scale 1 … 10, as d3's),
 * without a range the unit interval: a pow or a linear scale maps the value as it is (no
 * normalization to the tree's range: the culling compares ratios). pow and sqrt without a
 * domain, range, clamp or nice run without d3. floor: the output kept above it (NaN too);
 * without one the raw output (the meta entry's check: it must see a 0 or a NaN). (Until
 * 2026-12-15 in filter/terms.ts build.)
 */
export function valueScaleOf(spec:ScaleSpec, floor?:number) : (x:number)=> number {
    const raw = rawValueScale(spec)
    if (floor === undefined) return raw
    return x=> { const v = raw(x); return v > floor ? v : floor }
}
function rawValueScale(spec:ScaleSpec) : (x:number)=> number {
    const plain = !spec.domain && !spec.range && !spec.clamp && !spec.nice
    if (plain && spec.scale === 'pow') {
        const e = spec.exponent === undefined ? 1 : spec.exponent
        if (e === 1) return x=> x
        if (e === 2) return x=> x * x
        if (e === 0) return ()=> 1
        return x=> Math.pow(x, e)
    }
    if (plain && spec.scale === 'sqrt') return x=> Math.sqrt(x)
    // linear over an ascending domain with as many range values, clamped: what d3 computes
    // ((x − a) / (b − a), then r0·(1 − t) + r1·t, to the last digit), without its closures (a
    // filter's scale runs per looked-at node: the center distance filter, 2026-12-16)
    const D = spec.domain, R = spec.range
    if (spec.scale === 'linear' && spec.clamp && !spec.nice && spec.unknown === undefined && D && R
        && D.length === R.length && D.length >= 2
        && D.every((v, i)=> typeof v === 'number' && typeof R[i] === 'number' && (i === 0 || v > D[i - 1]))) {
        const dd = Float64Array.from(D), rr = Float64Array.from(R), last = dd.length - 1
        return x=> {
            if (x <= dd[0]) return rr[0]
            if (x >= dd[last]) return rr[last]
            let i = 1
            while (x >= dd[i]) i++                      // the segment [dd[i − 1], dd[i]): d3's bisect right
            const t = (x - dd[i - 1]) / (dd[i] - dd[i - 1])
            return rr[i - 1] * (1 - t) + rr[i] * t
        }
    }
    const d = spec.scale === 'log' ? [1, 10] : [0, 1]
    const sc = scaleOf(Object.assign({ domain: d, range: [0, 1] }, spec))
    return x=> +sc(x)
}

/**
 * The function of an option from a spec: its node is the first argument that is a node
 * (a cell's options get the cell: its data is the node; draw.node.r the unit disk
 * first, then the node). It keeps its spec (fn.scale), its source is the spec as JSON.
 */
export function scaleFunction(spec:ScaleSpec) : Function {
    const input = inputOf(spec)
    const nodeOf = (args:any[])=> {
        for (const a of args) {
            if (a && a.precalc) return a
            if (a && a.data && a.data.precalc) return a.data
        }
        return undefined
    }
    // the colors with the spec's opacity
    const fade = spec.opacity !== undefined && spec.opacity < 1
        ? (c:any)=> { const k = typeof c === 'string' ? d3.color(c) : null; if (!k) return c; k.opacity = spec.opacity!; return k.formatRgb() }
        : (c:any)=> c
    // without a domain: the input's own range (a dynamic value), else its range in the tree
    // (domainOf), once per tree
    const own = !spec.domain && spec.scale !== 'ordinal' && spec.input && SCALE_INPUTS[spec.input] && SCALE_INPUTS[spec.input].dynamic && SCALE_INPUTS[spec.input].range
    const needsDomain = !spec.domain && spec.scale !== 'ordinal' && !own
    const fixed = needsDomain ? null : scaleOf(own ? Object.assign({}, spec, { domain: spec.scale === 'diverging' ? [own[0], (own[0] + own[1]) / 2, own[1]] : own.slice() }) : spec)
    const perRoot = new WeakMap<N, (x:any)=> any>()
    const scaleFor = (n:N)=> {
        if (fixed) return fixed
        let root = n
        while (root.parent) root = root.parent
        let sc = perRoot.get(root)
        if (!sc) perRoot.set(root, sc = scaleOf(Object.assign({}, spec, { domain: domainOf(spec, input, root) })))
        return sc
    }
    const f = (...args:any[])=> { const n = nodeOf(args); return n ? fade(scaleFor(n)(input(n))) : undefined }
    return Object.assign(f, { scale: spec, toString: ()=> JSON.stringify(spec) })
}

/**
 * The input's range in a tree: [min, max] of the finite values (a log scale: the positive
 * ones), a diverging scale [min, middle, max]; one value or none: a range around it.
 */
export function domainOf(spec:ScaleSpec, input:(n:N)=> any, root:N) : number[] {
    const log = /log/i.test(spec.scale)
    let lo = Infinity, hi = -Infinity
    root.each((d:N)=> { const v = +input(d); if (Number.isFinite(v) && (!log || v > 0)) { if (v < lo) lo = v; if (v > hi) hi = v } })
    if (lo === Infinity) { lo = log ? 1 : 0; hi = log ? 10 : 1 }
    if (lo === hi) hi = lo === 0 ? 1 : lo * 2
    return spec.scale === 'diverging' ? [lo, (lo + hi) / 2, hi] : [lo, hi]
}

/**
 * Every scale description in the model replaced by its function (after a resolve and a
 * configure). The kept values of typed options (inactive) stay as they are.
 */
export function compileScales(model:any) : void {
    const walk = (o:any, depth:number)=> {
        if (depth > 12) return
        for (const k of Object.keys(o)) {
            // (the node and label filters' scales are scales of a value, not of a
            // node: filter/terms.ts builds them)
            if (k === 'inactive' || k === 'filters') continue
            const v = o[k]
            if (isScaleSpec(v)) o[k] = scaleFunction(v)
            else if (v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) walk(v, depth + 1)
        }
    }
    walk(model, 0)
}
