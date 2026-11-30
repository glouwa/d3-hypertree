// The stack format: a configuration as data, a list of entries applied in order
// (../d3-hypertree-playground/docs/PLAYGROUND-2.md). An entry names a preset (with options, and edits on top of
// it) or holds an overlay of its own, written as JSON (function options as modes,
// values.ts). buildStack turns the entries into the named overlays the Hypertree
// constructor takes. Part of the entry d3-hypertree/meta. (Until 2026-11-30 in
// test/config.js, with the application's presets in the global hytPresets.)
//
//   [{ "name": "infovis", "options": { ... } },            a preset: its factory(options)
//    { "name": "infovis", "patch": { ... } },              a preset with edits: the patch applied right after it
//    { "name": "mine", "own": true, "overlay": { ... } },  an own entry (any options)
//    { "name": "highlight.cell", "enabled": false }]       kept in the stack, not applied
import * as hyt from 'd3-hypertree'
import type { ModelOverlay, NamedOverlay } from 'd3-hypertree'
import { resolveNamed } from './values'
import type { Compile } from './values'
import { presetDocs } from './catalog'

export interface StackEntry {
    name:      string
    options?:  any            // a preset's options
    patch?:    any            // edits on top of a preset (UNSET takes a key out of it)
    own?:      boolean        // an own entry: overlay
    overlay?:  any
    enabled?:  boolean        // false: kept in the stack, not applied
}
export type PresetFactory = (options?:any)=> ModelOverlay

// the presets registered beside the library's (hyt.presets): an application's, a tool's
const registered : { [name:string]: { factory:PresetFactory, group:string } } = {}

/**
 * Registers presets beside the library's, by the names stack entries use; docs: Markdown
 * per preset (presetDocs). group: 'app' (default) or 'library' (listed with the library's).
 */
export function registerPresets(presets:{ [name:string]: PresetFactory }, o:{ docs?:{ [name:string]: string }, group?:string } = {}) : void {
    for (const [name, factory] of Object.entries(presets)) registered[name] = { factory, group: o.group || 'app' }
    Object.assign(presetDocs, o.docs || {})
}

/** The presets an entry can name: the library's (without defaults) and the registered ones, by group. */
export function presetNames() : { library:string[], app:string[] } {
    const of = (group:string)=> Object.keys(registered).filter(n=> registered[n].group === group)
    return { library: Object.keys(hyt.presets).filter(p=> p !== 'defaults').concat(of('library')), app: of('app') }
}

/** The factory of a preset by its name (defaults is not listed but accepted). */
export const presetFactory = (name:string) : PresetFactory | undefined =>
    (registered[name] && registered[name].factory) || hyt.presets[name]

/** The stack of a URL: the entries of every stack= parameter, in order. */
export function parseStack(q:URLSearchParams) : StackEntry[] {
    const stack:StackEntry[] = []
    for (const s of q.getAll('stack')) {
        const v = JSON.parse(s)
        for (const e of Array.isArray(v) ? v : [v]) if (e && e.name) stack.push(e)
    }
    return stack
}

/** The kind of an entry: a library or application preset, an own entry. */
export const entryKind = (e:StackEntry) : 'own' | 'app' | 'library' | 'unknown' =>
    e.own || e.overlay ? 'own'
    : !presetFactory(e.name) ? 'unknown'
    : registered[e.name] && registered[e.name].group === 'app' ? 'app' : 'library'

const isPlain = (v:any)=> v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype

/** Merges b into a (objects member by member, everything else replaced, undefined ignored); returns a. */
export function merge(a:any, b:any) : any {
    for (const [k, v] of Object.entries(b || {}))
        if (v !== undefined)
            a[k] = isPlain(v) && isPlain(a[k]) ? merge(a[k], v) : v
    return a
}

/** The mark in a preset's patch for "this entry does not set it". */
export const UNSET = '@unset'

/**
 * A preset's overlay and its patch with the UNSET marks applied: the marked keys taken
 * out of a copy of the overlay (objects copied along the way, the rest kept), the
 * marks taken out of a copy of the patch. Returns [overlay, patch].
 */
export function applyUnset(base:any, patch:any) : [any, any] {
    const walk = (b:any, p:any) : [any, any] => {
        const ob = isPlain(b) ? Object.assign({}, b) : b, op:any = {}
        for (const [k, v] of Object.entries(p)) {
            if (v === UNSET) { if (isPlain(ob)) delete ob[k]; continue }
            if (isPlain(v) && isPlain(ob) && isPlain(ob[k])) { const [nb, np] = walk(ob[k], v); ob[k] = nb; if (Object.keys(np).length) op[k] = np }
            else op[k] = v
        }
        return [ob, op]
    }
    return walk(base, patch)
}

/**
 * The named overlays of a stack's enabled entries, with functions: presets from their
 * factories (a patch applied right after: UNSET in it takes the key out of the preset's
 * overlay, so the earlier entries and the defaults decide; null would switch the option
 * off), the own entries' modes resolved (resolveNamed). compile: for function options
 * given as source text (values.ts Compile); without it such an entry throws.
 */
export function buildStack(stack:StackEntry[], o:{ compile?:Compile } = {}) : NamedOverlay[] {
    const out:NamedOverlay[] = []
    // the layer types by name, for the layer options of own entries (added layers)
    const types:{ [name:string]: string } = {}
    const collect = (ov:any)=> { for (const s of (ov && ov.layers && Array.isArray(ov.layers.stack) ? ov.layers.stack : [])) if (s && typeof s === 'object' && s.type) types[s.name || s.type] = s.type }
    const resolve = (ov:any)=> resolveNamed(ov, n=> types[n], o.compile)
    for (const e of stack) {
        if (e.enabled === false) continue
        const kind = entryKind(e)
        let overlay:any
        if (kind === 'library' || kind === 'app') {
            const base = presetFactory(e.name)!(e.options)
            if (!e.patch) overlay = base
            else { const [b, p] = applyUnset(base, e.patch); overlay = hyt.composeOverlays(b, resolve(p)) }
        }
        else if (kind === 'own') { collect(e.overlay); overlay = resolve(e.overlay || {}) }
        else throw new Error('unknown preset ' + e.name)
        collect(overlay)
        out.push({ name: e.name, overlay })
    }
    return out
}
