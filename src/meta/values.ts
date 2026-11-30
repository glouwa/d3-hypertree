// The values of function options in an overlay written as JSON (a stack entry of a
// URL or a file): a constant, "@name" (a named value), a scale spec
// { "@scale": { value, scale, interpolator, opacity | range } }, or own source (a
// function expression as text). resolveNamed turns them into functions.
// Part of the entry d3-hypertree/meta. (Until 2026-11-30 in playground/options.js.)
import * as hyt from 'd3-hypertree'
import * as chromatic from 'd3-scale-chromatic'
import { optionInfo, layerOptionInfo } from './catalog'

// ---------------------------------------------------------------------------------
// named function values: what cannot be a constant or a scale, by path pattern
// ('*' matches one segment); the overlay holds "@name"

const palette = ['#e53935', '#43a047', '#1e88e5', '#fb8c00', '#8e24aa', '#00acc1']
const byDepth = n => palette[((n && n.depth) || 0) % palette.length]
const isLeaf = n => !n.children || !n.children.length
const libNodeRadius = () => hyt.coreDefaults().draw.node.radius
const named = {
    'layout.weight': {
        'uniform':     n => 1,
        'leaves':      n => (isLeaf(n) ? 1 : 0),
    },
    'filter.culling.weightFilter.weight': {
        'uniform':     n => 1,
        'height²':     n => (isLeaf(n) ? 1 : n.height * n.height),
    },
    'filter.labels.score': {
        'shallow first': n => 1 / (n.depth + 1),
        'data.value':    n => (n.data && typeof n.data.value === 'number' ? n.data.value : undefined),
    },
    'draw.node.radius': {
        // leaves a constant, inner nodes the library default
        'leaves 0.015':      (ud, n) => (isLeaf(n) ? .015 : libNodeRadius()(ud, n)),
        // inner nodes like the leaves (1.5 × the link width)
        'inner like leaves': (ud, n) => libNodeRadius()(ud, Object.assign({}, n, { children: null })),
    },
    'draw.link.width': {
        'thin':  d => .01 * d.distScale * d.precalc.weightScale,
        'by distance only': d => .025 * d.distScale,
    },
    'layers.options.*.fill':   { 'by depth': byDepth },
    'layers.options.*.stroke': { 'by depth': byDepth },
    'layers.options.*.color':  { 'by depth': byDepth },
    'layers.options.*.background': { 'root only': n => !n.parent, 'inner nodes': n => !isLeaf(n) },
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
// scale specs: { "@scale": { value, scale, interpolator, opacity } } (colors) or
// { "@scale": { value, scale, range } } (numbers) -> hyt.colorBy / hyt.sizeBy

const interpolators = ['Viridis', 'Inferno', 'Magma', 'Plasma', 'Cividis', 'Turbo', 'Warm', 'Cool', 'Rainbow', 'Sinebow',
    'Blues', 'Greens', 'Greys', 'Oranges', 'Purples', 'Reds', 'BuGn', 'BuPu', 'GnBu', 'OrRd', 'PuBu', 'PuRd', 'RdPu', 'YlGn', 'YlOrRd',
    'BrBG', 'PRGn', 'PiYG', 'PuOr', 'RdBu', 'RdYlBu', 'RdYlGn', 'Spectral']
const scaleTypes = ['linear', 'sqrt', 'log']
const valueNames = () => Object.keys(hyt.nodeValues)
/** The node value of a scale spec: a name of hyt.nodeValues or data.<key>. */
function nodeValue(name) {
    if (hyt.nodeValues[name]) return hyt.nodeValues[name]
    if (typeof name === 'string' && name.startsWith('data.')) {
        const key = name.slice(5)
        return n => (n && n.data && typeof n.data[key] === 'number' ? n.data[key] : NaN)
    }
    return hyt.nodeValues.weight
}
function scaleFunction(spec, returns, info) {
    const value = nodeValue(spec.value)
    const scale = scaleTypes.includes(spec.scale) ? spec.scale : 'sqrt'
    if (returns === 'color') {
        const interpolator = (chromatic as any)['interpolate' + (spec.interpolator || 'Viridis')] || (t => `rgb(${Math.round(t * 255)},80,${Math.round((1 - t) * 255)})`)
        return hyt.colorBy(value, interpolator, spec.opacity === undefined ? 1 : spec.opacity, scale)
    }
    const range = Array.isArray(spec.range) && spec.range.length === 2 ? spec.range
        : [info && info.min !== undefined ? info.min : 0, info && info.max !== undefined ? info.max : 1]
    return hyt.sizeBy(value, range, scale)
}
const isScaleSpec = v => v && typeof v === 'object' && !Array.isArray(v) && '@scale' in v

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
 * compile), a scale spec, a constant (a boolean stays one).
 */
function resolveValue(path, v, info, compile?:Compile) {
    if (v === null || v === undefined || typeof v === 'function') return v
    if (isSource(v)) return fromSource(v, compile)
    if (typeof v === 'string' && v.startsWith('@')) {
        const f = namedFor(path)[v.slice(1)]
        if (!f) console.warn(`d3-hypertree/meta: no named value ${v} for ${path}`)
        return f
    }
    if (isScaleSpec(v)) return scaleFunction(v['@scale'], info && info.returns, info)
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
    const walk = (node, path) => {
        if (!isPlain(node)) return node
        const out:any = {}
        for (const [k, v] of Object.entries(node)) {
            const p = path ? `${path}.${k}` : k
            if (p === 'layers.stack' && Array.isArray(v)) { out[k] = v.map(resolveSpec); continue }
            if (path === 'layers.options' && isPlain(v)) { out[k] = resolveLayerOptions(v, typeOf(k), p); continue }
            const info = optionInfo(p)
            out[k] = info && info.kind === 'function' ? resolveValue(p, v, info, compile)
                : info && info.kind === 'callback' && isSource(v) ? fromSource(v as string, compile)
                : isScaleSpec(v) ? resolveValue(p, v, info, compile)
                : walk(v, p)
        }
        return out
    }
    const resolveLayerOptions = (opts, type, path) => {
        const out:any = {}
        for (const [k, v] of Object.entries(opts)) {
            const info = layerOptionInfo(type, k)
            out[k] = (info && info.kind === 'function') || isScaleSpec(v) || (!info && typeof v === 'string' && (v.startsWith('@') || isSource(v)))
                ? resolveValue(`${path}.${k}`, v, info, compile) : v
        }
        return out
    }
    const resolveSpec = spec => typeof spec === 'string' || !isPlain(spec) ? spec
        : Object.assign({}, spec, spec.options ? { options: resolveLayerOptions(spec.options, spec.type, `layers.options.${spec.name || spec.type}`) } : {})
    return walk(overlay, '')
}
const defaultTypeOf = name => { const s = hyt.defaultLayers().find(s => s.name === name); return s && s.type }

export { named, namedFor, interpolators, scaleTypes, valueNames, isScaleSpec, isSource, resolveValue, resolveNamed, defaultTypeOf, palette }
