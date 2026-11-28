// The JSON Schema of the d3-hypertree configuration for the tree editor
// (../object-tree-editor), built from the descriptors (options.js; docs/dev/PLAYGROUND-2.md,
// section 4): the core options nested by their dotted paths, the layer options per
// layer by its type, the layer specs as a list of polymorphic values, function options
// as x-function with their named modes (x-modes), the descriptors' when / note as
// x-when / x-note.
//
//     hytSchema.build({ model, layer, defaultOf })
//
//   model()        the resolved model (x-when asks it: a preset alone is partial)
//   layer(name)    a layer's effective options (the layer options' when)
//   defaultOf(p)   the library's default at a path (the schema's default, for plain values)
//
// Needs the globals hyt (../dist/d3-hypertree.js) and hytOptions (options.js), loaded before.
(function () {
    'use strict'
    const O = hytOptions
    const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
    const plainDefault = v => v === null || ['number', 'string', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every(x => typeof x === 'number'))
        || (isPlain(v) && Object.values(v).every(x => typeof x === 'number'))

    function build(ctx = {}) {
        const model = ctx.model || (() => hyt.coreDefaults())
        const layerArgs = ctx.layer || (() => ({}))
        const defaultOf = ctx.defaultOf || (() => undefined)

        // the description: the doc, the unit, the values' docs
        const describe = info => {
            const parts = [info.doc]
            if (info.unit) parts.push(`(${info.unit})`)
            if (info.valueDocs) parts.push(Object.entries(info.valueDocs).map(([k, v]) => `${k}: ${v}`).join('; '))
            return parts.filter(Boolean).join(' ')
        }
        const nullable = (type, info) => info.nullable ? [type, 'null'] : type
        const bounds = info => {
            const s = {}
            if (info.min !== undefined) s.minimum = info.min
            if (info.max !== undefined) s.maximum = info.max
            if (info.step !== undefined) s.multipleOf = info.step
            return s
        }
        const number = (info, extra = {}) => Object.assign({ type: 'number' }, bounds(info), extra)

        // one descriptor as a schema (path: for the named modes and the default)
        function leaf(info, path, when) {
            let s
            switch (info.kind) {
                case 'number':   s = Object.assign({ type: nullable('number', info) }, bounds(info)); break
                case 'angle':    s = Object.assign({ type: nullable('number', info), 'x-unit': 'rad' }, bounds(info)); break
                case 'boolean':  s = { type: nullable('boolean', info) }; break
                case 'string':   s = { type: nullable('string', info) }; break
                case 'enum':     s = { enum: info.nullable ? [...info.values, null] : [...info.values] }; break
                // ranges as one value (the editor's format 'range': two thumbs on one track)
                case 'pair':     s = Object.assign({ type: nullable('array', info), format: 'range', items: { type: 'number' }, minItems: 2, maxItems: 2 }, bounds(info)); break
                case 'range':    s = Object.assign({ type: nullable('object', info), format: 'range', properties: { min: { type: 'number' }, max: { type: 'number' } }, required: ['min', 'max'] }, bounds(info)); break
                case 'point':    s = { type: nullable('object', info), properties: { re: number(info), im: number(info) }, required: ['re', 'im'] }; break
                case 'function':
                case 'callback': {
                    const modes = Object.keys(O.namedFor(path))
                    s = { 'x-function': { returns: info.returns || null } }
                    if (modes.length) s['x-modes'] = modes
                    if (info.kind === 'callback') s['x-callback'] = true
                    if (info.nullable) s.type = ['null']
                    break
                }
                case 'state':    s = { readOnly: true, 'x-state': true }; break
                case 'object':   s = { type: nullable('object', info), additionalProperties: true }; break
                default:         s = {}
            }
            const d = describe(info)
            if (d) s.description = d
            if (info.internal) s['x-internal'] = true
            if (when) { s['x-when'] = when; if (info.note) s['x-note'] = info.note }
            const dflt = defaultOf(path)
            if (dflt !== undefined && plainDefault(dflt) && info.kind !== 'state') s.default = dflt
            return s
        }

        // --- the layers ---------------------------------------------------------------
        const types = Object.keys(hyt.layerTypes)
        // the groups of related layers (as playground 1's layer panel): a display group
        const groupOf = name =>
            /-r(-|$)/.test(name) || name === 'λ' ? 'Indicators'
            : /^labels/.test(name) ? 'Labels'
            : /-arcs?$/.test(name) ? 'Links'
            : ['nodes', 'symbols', 'images', 'emoji-backgrounds', 'emojis'].includes(name) ? 'Nodes'
            : name === '(0,0)' || name === 'center-node' ? 'Root'
            : null
        // the options of a layer type (for a layer by name: its when sees its options)
        function layerSchema(type, name) {
            const props = {}
            for (const [k, info] of Object.entries(O.layerOptionInfos(type))) {
                if (k === 'data' || k === 'removed') continue
                const when = info.when ? () => info.when(model(), layerArgs(name), n => layerArgs(n)) : null
                props[k] = leaf(info, `geometry.layerOptions.${name || type}.${k}`, when)
            }
            return { type: 'object', title: type, description: O.layerDocs[type] || '', properties: props }
        }
        const layerOptionsSchema = () => {
            const props = {}
            for (const spec of hyt.defaultLayers()) {
                const s = layerSchema(spec.type, spec.name)
                s.title = `${spec.name} (${spec.type})`
                const g = groupOf(spec.name)
                if (g) s['x-group'] = g
                props[spec.name] = s
            }
            return {
                type: 'object', description: O.options['geometry.layerOptions'].doc, properties: props,
                // layers of an own stack: options of any type
                additionalProperties: { type: 'object', title: 'layer', additionalProperties: true },
            }
        }
        const layerSpecSchema = () => ({
            title: 'LayerSpec',
            oneOf: [
                { type: 'string', title: 'default layer', enum: hyt.defaultLayers().map(s => s.name), description: 'the name of a default layer (its spec)' },
                ...types.map(t => ({
                    type: 'object', title: t,
                    properties: {
                        type:    { const: t },
                        name:    { type: 'string' },
                        removed: { type: 'boolean' },
                        options: layerSchema(t, null),
                    },
                    required: ['type'],
                })),
            ],
            discriminator: { propertyName: 'type' },
        })

        // --- the core options, nested by path ------------------------------------------
        const root = { type: 'object', title: 'model', properties: {} }
        const entries = Object.entries(O.options).sort((a, b) => a[0].split('.').length - b[0].split('.').length)
        for (const [path, info] of entries) {
            const segs = path.split('.')
            let node = root
            for (let i = 0; i < segs.length - 1; i++) {
                node.properties = node.properties || {}
                if (!node.properties[segs[i]]) node.properties[segs[i]] = { type: 'object', properties: {} }
                node = node.properties[segs[i]]
                if (!node.properties) node.properties = {}
            }
            const key = segs[segs.length - 1]
            let s
            if (path === 'geometry.layerOptions') s = layerOptionsSchema()
            else if (path === 'geometry.layers') s = Object.assign({ type: 'array', description: describe(info), items: layerSpecSchema() })
            else s = leaf(info, path, info.when ? () => info.when(model(), n => layerArgs(n)) : null)
            // a described object with described members (e.g. filter.weightFilter)
            const existing = node.properties[key]
            node.properties[key] = existing && existing.properties ? Object.assign(s, { properties: Object.assign({}, existing.properties, s.properties || {}) }) : s
        }
        // members described later than their object (sorted by depth: objects first)
        return root
    }

    // the paths of a schema's leaves (for tests and checks)
    function leafPaths(schema, path = '', out = []) {
        if (schema.properties && Object.keys(schema.properties).length && !schema['x-function'])
            for (const [k, s] of Object.entries(schema.properties)) leafPaths(s, path ? `${path}.${k}` : k, out)
        if (path && (!schema.properties || !Object.keys(schema.properties).length || schema.additionalProperties)) out.push(path)
        return out
    }

    window.hytSchema = { build, leafPaths }
})()
