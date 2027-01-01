// The types of the options that are a scale (docs/dev/config/SCALES.md, "The filters' value
// scales in the playground"): the catalog's kinds nodeScale and valueScale. A value of either
// is a scale description (config/scale.ts ScaleSpec) or a function; the type carries its data
// (the descriptor: what it puts out, its bounds, the value it reads) and its behavior: the
// modes a tool offers, the scale types, the start value of a mode, the samples of its value,
// and check: whether a value keeps the type's rules (a tool applies a value only without
// errors). Part of the entry d3-hypertree/meta. (Until 2026-12-15 a node scale was a
// function option with a flag scale: 'length' | 'factor' | 'color', a filter's scale a
// function option of the value.)
import * as hyt from 'd3-hypertree'

/** The descriptor of an option (catalog.ts OptionInfo; here only what the types read). */
interface Info { kind:string, output?:'length' | 'factor' | 'color', value?:string, min?:number, max?:number, step?:number, nullable?:boolean, doc?:string }

/**
 * The value a ValueScale reads: the value its filter has at a node. of(n, model): the value
 * at a node (model: the resolved configuration); range: the values it can have (without
 * one: those in the loaded tree); dynamic: it changes with the view.
 */
export interface ScaleValue { doc:string, dynamic?:boolean, range?:[number, number], of:(n:any, model?:any)=> number | undefined }

/** The values the filters' scales read, by name (a catalog descriptor names one: value). */
export const SCALE_VALUES : { [name:string]: ScaleValue } = {
    cullingWeight: { doc: 'the subtree\'s weight for the filters: `filter.weights.branchWeight` summed (`precalc.cullingWeight`)',
                     of: n=> n.precalc && n.precalc.cullingWeight },
    importanceMax: { doc: 'the largest `filter.weights.importance` in the subtree (`precalc.importanceMax`; only while this filter is on)',
                     of: n=> n.precalc && n.precalc.importanceMax },
    importance:    { doc: 'the node\'s own `filter.weights.importance`',
                     of: (n, m)=> m && typeof m.filter.weights.importance === 'function' ? m.filter.weights.importance(n) : undefined },
    relatedness:   { doc: 'the relatedness ρ to the middle of the view (`filter.weights.relatedness`), 0 … 1', dynamic: true, range: [0, 1],
                     of: n=> n.relatedness },
    angleValue:    { doc: 'the gap to the heavier sibling it lost to over `filter.weights.angle.minAngle`, 0 … 1; 1 if it lost to none', dynamic: true, range: [0, 1],
                     of: (n, m)=> {
                         if (n.angleSeen !== n.seen) return 1
                         const min = m && m.filter.weights.angle.minAngle, deg = typeof min === 'function' ? min(n.parent) : min
                         return deg > 0 ? Math.min(1, n.angleGap / deg) : undefined
                     } },
    centerDistance: { doc: '`filter.weights.centerDistance` at the node\'s distance from the center of the view (default `√(1 − r²)`: 1 in the middle, 0 at the rim)', dynamic: true, range: [0, 1],
                      of: (n, m)=> m && typeof m.filter.weights.centerDistance === 'function' ? m.filter.weights.centerDistance(hyt.SCALE_INPUTS.r.of(n)) : undefined },
}

/** What a value of a scale option is: none (null), a function (or its source, a named mode), a scale description, a curve. */
export type ScaleMode = 'none' | 'function' | 'scale' | 'curve'

/** An error of check: what is wrong, and at which values of the input (a tool marks them). */
export interface ScaleError { message:string, values:number[] }

/** What check may use: the loaded tree, the resolved configuration, and how source text becomes a function. */
export interface CheckContext { root?:any, model?:any, compile?:(source:string)=> Function }

const isPlain = (v:any)=> v !== null && typeof v === 'object' && !Array.isArray(v)
/** The scale description of a value: the description itself, or a built scale's (fn.scale); null for a function or none. */
export function scaleSpecOf(value:any) : any {
    if (isPlain(value) && typeof value.scale === 'string') return value
    if (typeof value === 'function' && isPlain(value.scale) && typeof value.scale.scale === 'string') return value.scale
    return null
}
const num = (x:number)=> Number.isFinite(x) ? String(+x.toPrecision(3)) : String(x)

/** A scale option's type: its descriptor and what a tool asks it. */
export abstract class ScaleType {
    abstract readonly kind:'nodeScale' | 'valueScale'
    constructor(readonly info:Info) {}
    /** The modes a tool offers for a value of it. */
    abstract modes() : ScaleMode[]
    /** The d3 scale types it offers (scale mode; the curve is a mode of its own). */
    abstract scaleTypes() : string[]
    /** The value a mode starts with (current: the value it replaces). */
    abstract start(mode:ScaleMode, current?:any) : any
    /** The errors of a value: empty when the value keeps the type's rules. */
    abstract check(value:any, ctx?:CheckContext) : ScaleError[]
    /** The description of a value (the spec itself, or a built function's fn.scale); null for a function or none. */
    specOf(value:any) : any { return scaleSpecOf(value) }
    /** The mode of a value. */
    modeOf(value:any) : ScaleMode {
        if (value === null || value === undefined) return this.modes().includes('none') ? 'none' : 'function'
        const spec = this.specOf(value)
        return !spec ? 'function' : spec.scale === 'curve' ? 'curve' : 'scale'
    }
}

/**
 * A NodeScale: maps a node to what is drawn (a length in disk units, a factor, a color); its
 * scale reads a value of the node chosen by input (SCALE_INPUTS, data.<field>). Its rules: a
 * description d3 can build (a function is not tried: it may need more than the node).
 */
export class NodeScale extends ScaleType {
    readonly kind = 'nodeScale' as const
    get output() { return this.info.output || 'length' }
    /** The values of a node its scale can take (besides data.<field>). */
    inputs() : string[] { return Object.keys(hyt.SCALE_INPUTS) }
    modes() : ScaleMode[] {
        const modes:ScaleMode[] = this.output === 'color' ? ['function', 'scale'] : ['function', 'scale', 'curve']
        return this.info.nullable ? ['none', ...modes] : modes
    }
    scaleTypes() : string[] {
        return this.output === 'color'
            ? ['sequential', 'sequentialSqrt', 'sequentialLog', 'sequentialPow', 'sequentialSymlog', 'diverging', 'ordinal', 'linear']
            : ['linear', 'sqrt', 'pow', 'log', 'symlog', 'ordinal']
    }
    start(mode:ScaleMode) : any {
        if (mode === 'none') return null
        const lo = this.info.min !== undefined ? this.info.min : 0, hi = this.info.max !== undefined ? this.info.max : 1
        if (mode === 'function') return this.output === 'color' ? '(n) => undefined' : `(n) => ${num((lo + hi) / 2)}`
        if (this.output === 'color') return { scale: 'sequential', input: 'depth', interpolator: 'Viridis' }
        if (mode === 'curve') return { scale: 'curve', input: 'distScale', curve: 'ease-in-out', domain: [0, 1], range: [lo, hi] }
        return { scale: 'linear', input: 'depth', range: [lo, hi] }
    }
    check(value:any) : ScaleError[] {
        const spec = this.specOf(value)
        if (!spec) return []
        try { hyt.scaleOf(Object.assign({ domain: [0, 1] }, spec)) }
        catch (e) { return [{ message: `d3 cannot build this scale: ${(<Error>e).message}`, values: [] }] }
        // a value of the frame without a range of its own: the tree's range at the first frame
        // would stay the domain while the value changes with every movement
        const input = hyt.SCALE_INPUTS[spec.input || 'depth']
        if (input && input.dynamic && !input.range && !spec.domain && spec.scale !== 'ordinal')
            return [{ message: `needs a domain: ${spec.input} changes with every movement and has no range of its own`, values: [] }]
        return []
    }
    /** What an input is: its doc, whether it changes with the view, its range and the option it needs (undefined for data.<field>). */
    inputInfo(name:string) : { doc:string, dynamic:boolean, range?:[number, number], needs?:string } | undefined {
        const i = hyt.SCALE_INPUTS[name]
        return i ? { doc: i.doc, dynamic: !!i.dynamic, range: i.range, needs: i.needs } : undefined
    }
}

/**
 * A ValueScale: maps the value of a filter (SCALE_VALUES, info.value) to a factor before
 * the filter's weight (filter/terms.ts). Its rules: a number above 0 for every value above
 * 0 (the library keeps it above 1e-9, so a 0 would make different values equal), and the
 * order of the value kept (the culling's walk relies on a filter that does not grow toward
 * the rim and downward).
 */
export class ValueScale extends ScaleType {
    readonly kind = 'valueScale' as const
    /** The name of the value it reads (SCALE_VALUES). */
    get valueName() : string { return this.info.value || '' }
    /** The value it reads. */
    get value() : ScaleValue | undefined { return SCALE_VALUES[this.valueName] }
    modes() : ScaleMode[] { return this.info.nullable ? ['none', 'function', 'scale', 'curve'] : ['function', 'scale', 'curve'] }
    scaleTypes() : string[] { return ['linear', 'sqrt', 'pow', 'log', 'symlog'] }
    start(mode:ScaleMode, current?:any) : any {
        if (mode === 'none') return null
        // (a function: the value as it is, the scale it replaces as a comment above it)
        if (mode === 'function') {
            const spec = this.specOf(current)
            return (spec ? `// was: ${JSON.stringify(spec)}\n` : '') + '(value) => value'
        }
        // (the value as it is; a curve over the value's own range)
        if (mode === 'curve') { const r = this.value && this.value.range || [0, 1]; return { scale: 'curve', curve: 'linear', domain: r.slice(), range: r.slice() } }
        return { scale: 'linear' }
    }
    /** The value at the nodes of a tree: the finite ones, sorted. */
    valuesIn(root:any, model?:any) : number[] {
        const v = this.value
        if (!v || !root) return []
        const out:number[] = []
        root.each((n:any)=> { const x = v.of(n, model); if (typeof x === 'number' && Number.isFinite(x)) out.push(x) })
        return out.sort((a, b)=> a - b)
    }
    /** The values check tries: over the value's range, or the loaded tree's values (at most 201, their quantiles). */
    samples(ctx:CheckContext = {}) : number[] {
        const v = this.value
        if (v && v.range) { const [a, b] = v.range; return Array.from({ length: 101 }, (_, i)=> a + (b - a) * i / 100) }
        const all = [...new Set(this.valuesIn(ctx.root, ctx.model))]
        if (all.length <= 201) return all
        return Array.from({ length: 201 }, (_, i)=> all[Math.round((all.length - 1) * i / 200)])
    }
    /** The function of a value: a function as it is, source text compiled, a description built raw (no floor). */
    functionOf(value:any, compile?:(s:string)=> Function) : (x:number)=> any {
        if (typeof value === 'function') return <any>value
        if (typeof value === 'string') {
            if (!compile) throw new Error('source text needs a compile function')
            return <any>compile(value)
        }
        return hyt.valueScaleOf(this.specOf(value))
    }
    check(value:any, ctx:CheckContext = {}) : ScaleError[] {
        if (value === null || value === undefined) return []
        let f:(x:number)=> any
        try { f = this.functionOf(value, ctx.compile) }
        catch (e) { return [{ message: `not a function: ${(<Error>e).message}`, values: [] }] }
        const xs = this.samples(ctx)
        const errors:ScaleError[] = []
        // per rule its first place (the message) and every value where it fails (a tool marks them)
        const fail = (key:string, message:()=> string, x:number)=> {
            let e = (<any>errors)[key]
            if (!e) { e = { message: message(), values: [] }; (<any>errors)[key] = e; errors.push(e) }
            e.values.push(x)
        }
        let prev:{ x:number, y:number } | null = null
        for (const x of xs) {
            let y:any
            try { y = f(x) }
            catch (e) { fail('throws', ()=> `throws at value ${num(x)}: ${(<Error>e).message}`, x); prev = null; continue }
            if (typeof y !== 'number') { fail('type', ()=> `returns ${y === null ? 'null' : typeof y} at value ${num(x)}, not a number`, x); prev = null; continue }
            if (Number.isNaN(y)) { fail('nan', ()=> `is not a number (NaN) at value ${num(x)}`, x); prev = null; continue }
            if (!Number.isFinite(y)) { fail('inf', ()=> `is infinite at value ${num(x)}`, x); prev = null; continue }
            if (x > 0 && y <= 0) fail('low', ()=> `is ${num(y)} at value ${num(x)}: must be above 0 for every value above 0`, x)
            if (prev && y < prev.y - 1e-12 * Math.max(1, Math.abs(prev.y)))
                { const p = prev; fail('falls', ()=> `falls from ${num(p.y)} at value ${num(p.x)} to ${num(y)} at value ${num(x)}: must keep the order of the value`, x) }
            prev = { x, y }
        }
        // (the ≤ 0 message with the range of the values where it is)
        const low = (<any>errors).low
        if (low && low.values.length > 1) low.message = `is 0 or less for values ${num(low.values[0])} … ${num(low.values[low.values.length - 1])}: must be above 0 for every value above 0`
        return errors.map(e=> ({ message: e.message, values: e.values }))
    }
}

/** The type of an option's descriptor: a NodeScale or a ValueScale; null for any other kind. */
export function scaleType(info:Info | undefined | null) : NodeScale | ValueScale | null {
    if (!info) return null
    if (info.kind === 'nodeScale') return new NodeScale(info)
    if (info.kind === 'valueScale') return new ValueScale(info)
    return null
}

/** Whether a descriptor's value may be a function (a function option or a scale type). */
export const takesFunction = (info:Info | undefined | null) : boolean =>
    !!info && (info.kind === 'function' || info.kind === 'nodeScale' || info.kind === 'valueScale')
