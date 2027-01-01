// The values of function options in an overlay written as JSON (a stack entry of a
// URL or a file): a constant, "@name" (a named value), a scale (the library's description,
// { scale, input, domain, range, … }, docs/dev/config/SCALES.md: it stays as it is, the library
// builds its function), or own source (a function expression as text). resolveNamed turns
// the others into functions.
// Part of the entry d3-hypertree/meta. (Until 2026-11-30 in playground/options.js; until
// 2026-12-01 its own scales { "@scale": { value, scale, interpolator, opacity | range } }.)
import * as hyt from 'd3-hypertree'
import * as chromatic from 'd3-scale-chromatic'
import { options as catalogOptions, optionInfo, layerOptionInfo } from './catalog'
import { takesFunction } from './scales'

// ---------------------------------------------------------------------------------
// named function values: what cannot be a constant or a scale, by path pattern
// ('*' matches one segment); the overlay holds "@name"

// the named values, by path pattern ('*' matches one segment): what cannot be a
// constant or a scale; the overlay holds "@name". The library has none of its own: a
// tool or an examples module registers them (registerNamedValues).
const named : { [pattern:string]: { [name:string]: Function } } = {}
/** Registers named values: { '<path pattern>': { '<name>': function } }; a later one with the same name replaces. */
function registerNamedValues(values:{ [pattern:string]: { [name:string]: Function } }) : void {
    for (const [pattern, byName] of Object.entries(values || {})) named[pattern] = Object.assign(named[pattern] || {}, byName)
}
const matches = (pattern, path) => {
    const a = pattern.split('.'), b = path.split('.')
    return a.length === b.length && a.every((s, i) => s === '*' || s === b[i])
}
/** The named values of a path: name → function (empty if none). */
function namedFor(path) {
    const out = {}
    for (const [pattern, values] of Object.entries(named))
        if (matches(pattern, path)) Object.assign(out, values)
    return out
}

// ---------------------------------------------------------------------------------
// scales: the library's descriptions (hyt.isScaleSpec), kept as they are; the names a tool
// offers for them

// the color interpolators (d3-scale-chromatic) of sequential and diverging scales
const interpolators = ['Viridis', 'Inferno', 'Magma', 'Plasma', 'Cividis', 'Turbo', 'Warm', 'Cool', 'Rainbow', 'Sinebow',
    'Blues', 'Greens', 'Greys', 'Oranges', 'Purples', 'Reds', 'BuGn', 'BuPu', 'GnBu', 'OrRd', 'PuBu', 'PuRd', 'RdPu', 'YlGn', 'YlOrRd',
    'BrBG', 'PRGn', 'PiYG', 'PuOr', 'RdBu', 'RdYlBu', 'RdYlGn', 'Spectral']
// the diverging ones among them (a middle color)
const divergingInterpolators = ['BrBG', 'PRGn', 'PiYG', 'PuOr', 'RdBu', 'RdYlBu', 'RdYlGn', 'Spectral']
// the categorical schemes of ordinal scales
const schemes = ['Category10', 'Accent', 'Dark2', 'Paired', 'Pastel1', 'Pastel2', 'Set1', 'Set2', 'Set3', 'Tableau10']
const scaleTypes = hyt.SCALE_TYPES
const valueNames = () => Object.keys(hyt.SCALE_INPUTS)
const isScaleSpec = (v:any) => hyt.isScaleSpec(v)

// own source: a string that is a function expression (an arrow function or
// function ...). A color constant ("#e53935") is not one.
const isSource = v => typeof v === 'string' && /^\s*(async\s+)?(function\b|\(?\s*[\w$]*(\s*,\s*[\w$]+)*\s*\)?\s*=>)/.test(v)

/**
 * Turns a function's source text into the function: the caller's decision and code,
 * e.g. src => new Function(`return (${src})`)(). This module contains no eval: source
 * text (from a URL, a file) only runs when the caller passes a Compile, and so decides
 * what it trusts. Without one a source text is an error.
 */
export type Compile = (source:string)=> Function
function fromSource(src:string, compile?:Compile) : Function {
    if (!compile) throw new Error(`d3-hypertree/meta: a function given as source text needs a compile function: ${src.slice(0, 80)}`)
    return compile(src)
}

/**
 * The function of a function option from its mode in the overlay: a function as
 * is, "@name" from the registry, own source (a function expression as text; needs
 * compile), a constant (a boolean stays one). A scale stays its description: the library
 * builds its function (config/scale.ts).
 */
function resolveValue(path, v, info, compile?:Compile) {
    if (v === null || v === undefined || typeof v === 'function') return v
    if (isScaleSpec(v)) return v
    if (isSource(v)) return fromSource(v, compile)
    if (typeof v === 'string' && v.startsWith('@')) {
        const f = namedFor(path)[v.slice(1)]
        if (!f) console.warn(`d3-hypertree/meta: no named value ${v} for ${path}`)
        return f
    }
    if (typeof v === 'boolean' && info && info.returns === 'boolean') return v
    return () => v
}

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype

/**
 * A copy of an overlay with the modes of its function options resolved to
 * functions (resolveValue); the layer options by the layer's type
 * (layerTypeOf(name)) and the specs of layers.stack by their own type. compile: for
 * own source (Compile); without it an overlay with source text throws.
 */
function resolveNamed(overlay, layerTypeOf:(name:string)=> string | undefined = () => undefined, compile?:Compile) {
    const typeOf = name => layerTypeOf(name) || defaultTypeOf(name)
    // the type an overlay gives a typed option (its member type), e.g. layout.type
    const typeAt = (family:string) => {
        let o = overlay
        for (const k of family.split('.')) o = isPlain(o) ? o[k] : undefined
        return isPlain(o) && typeof o.type === 'string' ? o.type : undefined
    }
    // the descriptor of a typed option's member ('layout@berge.squeeze.at' for layout.squeeze.at):
    // by the type the overlay gives, else the one type that has the member
    const typedInfo = (p:string) => {
        const segs = p.split('.')
        for (let i = segs.length - 1; i >= 1; i--) {
            const family = segs.slice(0, i).join('.'), rest = segs.slice(i).join('.'), t = typeAt(family)
            if (t) { if (catalogOptions[`${family}@${t}.${rest}`]) return catalogOptions[`${family}@${t}.${rest}`]; continue }
            const keys = Object.keys(catalogOptions).filter(k => k.startsWith(family + '@') && k.endsWith('.' + rest) && !k.slice(family.length + 1, -rest.length - 1).includes('.'))
            if (keys.length === 1) return catalogOptions[keys[0]]
        }
        return undefined
    }
    const walk = (node, path) => {
        if (!isPlain(node)) return node
        const out:any = {}
        for (const [k, v] of Object.entries(node)) {
            const p = path ? `${path}.${k}` : k
            if (p === 'layers.stack' && Array.isArray(v)) { out[k] = v.map(resolveSpec); continue }
            if (path === 'layers.options' && isPlain(v)) { out[k] = resolveLayerOptions(v, typeOf(k), p); continue }
            const info = typedInfo(p) || optionInfo(p)
            out[k] = takesFunction(info) ? resolveValue(p, v, info, compile)
                : info && (info.kind === 'callback' || (info.kind === 'enum' && !!info.returns)) && isSource(v) ? fromSource(v as string, compile)
                : isScaleSpec(v) ? resolveValue(p, v, info, compile)
                : walk(v, p)
        }
        return out
    }
    const resolveLayerOptions = (opts, type, path) => {
        // (the layer's option type over the type given: the label layer's placement)
        const t = type ? hyt.layerTypeName(<any>{ type }, opts) : type
        // an object with described members (the labels' style): each member by its descriptor
        // (an enum with returns takes a function too, catalog.ts: its source compiled)
        const resolve = (v, info, p) =>
            takesFunction(info) || isScaleSpec(v) || (!info && typeof v === 'string' && (v.startsWith('@') || isSource(v))) ? resolveValue(p, v, info, compile)
            : info && info.kind === 'enum' && info.returns && isSource(v) ? fromSource(v, compile)
            : info && info.kind === 'object' && info.members && isPlain(v) ? Object.fromEntries(Object.entries(v).map(([m, x]) => [m, resolve(x, info.members[m], `${p}.${m}`)]))
            : v
        const out:any = {}
        for (const [k, v] of Object.entries(opts)) out[k] = resolve(v, layerOptionInfo(t, k), `${path}.${k}`)
        return out
    }
    const resolveSpec = spec => typeof spec === 'string' || !isPlain(spec) ? spec
        : Object.assign({}, spec, spec.options ? { options: resolveLayerOptions(spec.options, spec.type, `layers.options.${spec.name || spec.type}`) } : {})
    return walk(overlay, '')
}
const defaultTypeOf = name => { const s = hyt.defaultLayers().find(s => s.name === name); return s && s.type }

/** A d3 color interpolator by its name (interpolators), e.g. 'Viridis'. */
const interpolator = (name:string) : ((t:number)=> string) | undefined => (chromatic as any)['interpolate' + name]

export { named, namedFor, registerNamedValues, interpolator, interpolators, divergingInterpolators, schemes, scaleTypes, valueNames, isScaleSpec, isSource, resolveValue, resolveNamed, defaultTypeOf }
