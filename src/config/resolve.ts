// Merging the configuration: the defaults and the overlays (presets, the application,
// configure() at runtime) into one complete model, with the provenance of every value.
//
// Merge rules (ModelOverlay):
//   - plain objects merge, key by key
//   - arrays, functions and class instances (a Transformation, a Projection) replace
//   - null replaces: the option is off / unset (e.g. filter.culling.count: null)
//   - undefined is ignored: the value so far stays
//   - a typed entry ({ type, ...members }, config/typed.ts): a switch of the type keeps
//     the members of the type before in inactive[<type>] and brings the new type's back;
//     a name alone stands for { type: name }
// (Until v2 mergeDeep merged arrays by index and class instances key by key, and
// could not express null.)

import { HypertreeArgs, ModelOverlay } from './schema'
import { typedFamilies, TypedFamily, typeKey, membersOf } from './typed'
import { isScaleFunction, compileScales } from './scale'

const isPlain = (v:any)=> v !== null && typeof v === 'object' && !Array.isArray(v)
    && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

export type Provenance = { [path:string]: string }

/**
 * Merges overlay into target (in place) and records in prov, per option path, the
 * name of the overlay that set it.
 */
export function mergeInto(target:any, overlay:any, source = 'overlay', prov?:Provenance, path = '') : any {
    if (!isPlain(overlay)) return target
    for (const key of Object.keys(overlay)) {
        let v = overlay[key]
        if (v === undefined) continue
        const p = path ? `${path}.${key}` : key
        const family = typedFamilies[p]
        if (family && v !== null && family.isTypeValue(v)) v = { type: v }
        if (family && isPlain(v)) {
            target[key] = mergeTyped(isPlain(target[key]) ? target[key] : {}, v, family, source, prov, p)
            continue
        }
        if (isPlain(v) && isPlain(target[key])) {
            mergeInto(target[key], v, source, prov, p)
            continue
        }
        // a scale built before (scale.ts): an object merges into its description (e.g.
        // only a new range); compileScales builds it again
        if (isPlain(v) && isScaleFunction(target[key])) {
            target[key] = mergeInto(JSON.parse(JSON.stringify(target[key].scale)), v, source, prov, p)
            continue
        }
        target[key] = isPlain(v) ? mergeInto({}, v, source, prov, p) : v
        if (prov) prov[p] = source
    }
    return target
}

// moves the recorded sources of the members from one path prefix to another
function moveProvenance(prov:Provenance | undefined, from:string, to:string, keys:string[]) {
    if (!prov) return
    for (const k of keys) for (const p of Object.keys(prov)) {
        if (p === `${from}.${k}` || p.startsWith(`${from}.${k}.`)) { prov[to + p.slice(from.length)] = prov[p]; delete prov[p] }
    }
}

// a typed entry: the type switched (the members kept and brought back), then the
// overlay's members merged; its inactive into inactive (its active type's part into
// the members, where the overlay does not set them itself)
function mergeTyped(t:any, o:any, family:TypedFamily, source:string, prov:Provenance | undefined, path:string) : any {
    const oldType = t.type, newType = o.type !== undefined ? o.type : oldType
    if (oldType !== undefined && newType !== oldType) {
        const own = Object.keys(t).filter(k=> k !== 'type' && k !== 'inactive' && !family.base.includes(k))
        const from = typeKey(oldType)
        if (own.length && from !== null) {
            t.inactive = t.inactive || {}
            t.inactive[from] = t.inactive[from] || {}
            for (const k of own) t.inactive[from][k] = t[k]
            moveProvenance(prov, path, `${path}.inactive.${from}`, own)
        }
        for (const k of own) delete t[k]
        const to = typeKey(newType)
        const kept = to !== null && t.inactive && t.inactive[to]
        if (kept) {
            Object.assign(t, kept)
            moveProvenance(prov, `${path}.inactive.${to}`, path, Object.keys(kept))
            delete t.inactive[to]
            if (!Object.keys(t.inactive).length) delete t.inactive
        }
    }
    if (o.type !== undefined) { t.type = o.type; if (prov) prov[`${path}.type`] = source }
    const rest:any = {}
    for (const k of Object.keys(o)) if (k !== 'type' && k !== 'inactive') rest[k] = o[k]
    mergeInto(t, rest, source, prov, path)
    if (isPlain(o.inactive)) {
        const active = typeKey(t.type)
        for (const ty of Object.keys(o.inactive)) {
            const vals = o.inactive[ty]
            if (!isPlain(vals)) continue
            if (ty === active) {
                const own:any = {}
                for (const k of Object.keys(vals)) if (o[k] === undefined) own[k] = vals[k]
                mergeInto(t, own, source, prov, path)
            }
            else {
                t.inactive = t.inactive || {}
                t.inactive[ty] = mergeInto(isPlain(t.inactive[ty]) ? t.inactive[ty] : {}, vals, source, prov, `${path}.inactive.${ty}`)
            }
        }
    }
    return t
}

const getAt = (o:any, path:string)=> path.split('.').reduce((v, k)=> v == null ? undefined : v[k], o)
const cloneDefault = (v:any) : any => Array.isArray(v) ? v.map(cloneDefault) : isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x])=> [k, cloneDefault(x)])) : v

/**
 * The typed entries of a merged model completed: the defaults of the type in effect
 * fill what is not set ('defaults' in the provenance); a member the type does not
 * know, or an unknown type, is reported. Returns the reports (also on the console).
 */
export function completeTyped(model:any, prov?:Provenance) : string[] {
    const reports:string[] = []
    for (const path of Object.keys(typedFamilies)) {
        const e = getAt(model, path), family = typedFamilies[path]
        if (!isPlain(e)) continue
        const k = typeKey(e.type)
        const defaults = k !== null ? family.types()[k] : {}
        if (defaults === undefined) { reports.push(`${path}.type: unknown type '${k}' (known: ${Object.keys(family.types()).join(', ')})`); continue }
        const all = { ...(family.baseDefaults || {}), ...defaults }
        for (const m of Object.keys(all)) {
            if (e[m] === undefined) {
                e[m] = cloneDefault(all[m])
                if (prov) prov[`${path}.${m}`] = 'defaults'
            }
            // a typed entry inside this one (e.g. Bergé's fan) set without a type: the type
            // of its default (an overlay may give only a member of it)
            else if (typedFamilies[`${path}.${m}`] && isPlain(e[m]) && e[m].type === undefined && isPlain(all[m]) && all[m].type !== undefined) {
                e[m].type = all[m].type
                if (prov) prov[`${path}.${m}.type`] = 'defaults'
            }
        }
        if (e.type === undefined) reports.push(`${path}.type: not set (the entry has no effect)`)
        const known = new Set(['type', 'inactive', ...family.base, ...membersOf(family, e.type)])
        for (const m of Object.keys(e)) if (!known.has(m))
            reports.push(`${path}.${m}: not a member of the ${k !== null ? `type '${k}'` : 'own type'} (it has no effect)`)
        // the kept members of the other types: only what their types know (a renamed or
        // removed option goes; the namespaces cannot grow beyond the types' members)
        if (isPlain(e.inactive)) {
            for (const ty of Object.keys(e.inactive)) {
                const mine = family.types()[ty], vals = e.inactive[ty]
                if (!mine || !isPlain(vals)) { delete e.inactive[ty]; reports.push(`${path}.inactive.${ty}: unknown type, dropped`); continue }
                for (const m of Object.keys(vals)) if (!(m in mine)) { delete vals[m]; reports.push(`${path}.inactive.${ty}.${m}: not a member of '${ty}', dropped`) }
                if (!Object.keys(vals).length) delete e.inactive[ty]
            }
            if (!Object.keys(e.inactive).length) delete e.inactive
        }
    }
    for (const r of reports) console.warn('d3-hypertree configuration:', r)
    return reports
}

export interface ResolvedModel {
    model:       HypertreeArgs
    provenance:  Provenance
}

/**
 * The complete model: the defaults with the overlays applied in order. Each overlay
 * is { name, overlay }; the name goes into the provenance ('defaults' for the
 * defaults themselves).
 */
export function resolveModel(defaults:HypertreeArgs, overlays:{ name:string, overlay:ModelOverlay }[]) : ResolvedModel {
    const provenance:Provenance = {}
    const model = mergeInto({}, defaults, 'defaults', provenance)
    for (const o of overlays)
        if (o && o.overlay) mergeInto(model, o.overlay, o.name, provenance)
    completeTyped(model, provenance)
    compileScales(model)                       // scale descriptions into their functions (scale.ts)
    return { model, provenance }
}

/** Where an option's value comes from (the longest recorded path prefix). */
export function whence(provenance:Provenance, path:string) : string | undefined {
    let p = path
    while (p) {
        if (provenance[p]) return provenance[p]
        const i = p.lastIndexOf('.')
        p = i < 0 ? '' : p.slice(0, i)
    }
    return undefined
}

/** The option paths an overlay sets (leaves of its plain objects). */
export function pathsOf(overlay:any, path = '', out:string[] = []) : string[] {
    if (!isPlain(overlay)) { if (path) out.push(path); return out }
    for (const key of Object.keys(overlay)) {
        if (overlay[key] === undefined) continue
        pathsOf(overlay[key], path ? `${path}.${key}` : key, out)
    }
    return out
}

/** Several overlays as one (for presets built from parts; the later ones win). */
export function composeOverlays(...overlays:ModelOverlay[]) : ModelOverlay {
    const out = {}
    for (const o of overlays) if (o) mergeInto(out, o)
    return out
}
