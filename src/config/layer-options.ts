// The layers' options complete in the resolved model: model.layers.options[name] holds
// every option of every layer of the stack with the value in effect, as the core
// options do, and the provenance says where it comes from ('defaults': the layer type's
// default or the stack's spec; else the entry that set it).
//
// Until 2026-11-30 the model held only what an overlay had set; the complete options
// existed only inside each layer (layer.args), so whoever wanted the value in effect
// (a tool, a test) had to reach into the layer stack.
//
// A layer type's defaults need a context (view/layer.ts LayerContext): some read the
// model (the links' curvature), most are functions that use it when they are called.
// The context given here is the hypertree's late one (hypertree.ts layerContext): its
// members are read when used, so the functions stay valid when the unit disk is built
// again.
import { HypertreeArgs, LayerSpec }  from './schema'
import { Provenance }                from './resolve'
import { LayerContext }              from '../view/layer'
import { layerTypes, defaultLayers, layerTypeName } from '../layers'

const isPlain = (v:any)=> v !== null && typeof v === 'object' && !Array.isArray(v)
    && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const copy = (v:any) : any => isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x])=> [k, copy(x)])) : v

/** The source recorded for an option nobody set. */
export const DEFAULTS = 'defaults'

/**
 * Fills model.layers.options with the defaults of every layer of model.layers.stack
 * (the type's defaults, then the spec's data and options) wherever no overlay set a
 * value, and records them in prov as 'defaults'. Run again after the model changed: a
 * default from before is replaced by the one of now (e.g. the arcs' curvature follows
 * draw.link.curvature), a value an entry set stays.
 */
export function completeLayerOptions(model:HypertreeArgs, prov:Provenance, ctx:LayerContext) : void {
    const layers:any = model.layers
    if (!layers || !Array.isArray(layers.stack)) return
    if (!isPlain(layers.options)) layers.options = {}
    // the paths an entry set, with their prefixes (an option partly set is merged leaf by leaf)
    const set = new Set<string>()
    for (const [p, source] of Object.entries(prov)) {
        if (source === DEFAULTS || !p.startsWith('layers.options.')) continue
        for (let q = p; q.length > 'layers.options'.length; q = q.slice(0, q.lastIndexOf('.'))) set.add(q)
    }
    const fill = (target:any, fresh:any, path:string)=> {
        for (const k of Object.keys(fresh)) {
            const p = `${path}.${k}`, v = fresh[k]
            if (v === undefined) continue
            if (isPlain(v) && isPlain(target[k]) && set.has(p)) { fill(target[k], v, p); continue }
            if (set.has(p)) continue                       // an entry's value
            target[k] = copy(v)
            prov[p] = DEFAULTS
        }
    }
    for (let spec of layers.stack as (LayerSpec | string | Function)[]) {
        if (typeof spec === 'string') { const name = spec; spec = defaultLayers().find(s=> s.name === name)! }
        if (!spec || typeof spec === 'function') continue        // (an own layer made by a function has no declared options)
        const s = spec as LayerSpec
        const name = s.name || s.type
        // (the layer's option type over the spec's: layers/index.ts layerTypeName)
        const type = layerTypes[layerTypeName(s, isPlain(layers.options[name]) ? layers.options[name] : undefined)]
        if (!type) continue
        const fresh:any = Object.assign({}, type.defaults(ctx))
        if (s.data !== undefined) fresh.data = s.data
        for (const [k, v] of Object.entries(s.options || {})) if (v !== undefined) fresh[k] = isPlain(v) && isPlain(fresh[k]) ? Object.assign(copy(fresh[k]), copy(v)) : v
        if (!isPlain(layers.options[name])) {
            // (null or another non-object: an entry's value, left as it is)
            if (layers.options[name] !== undefined) continue
            layers.options[name] = {}
        }
        // the layer's type changed (its option type): the defaults only the type before had go
        const target = layers.options[name], path = `layers.options.${name}`
        for (const k of Object.keys(target))
            if (!(k in fresh) && prov[`${path}.${k}`] === DEFAULTS) { delete target[k]; delete prov[`${path}.${k}`] }
        fill(target, fresh, path)
    }
}
