// Playground 2 (docs/dev/PLAYGROUND-2.md): the configuration as one tree in the tree
// editor (../object-tree-editor). The first level: the stack's entries (presets and own
// entries) with what each sets, then Result, the resolved model (read-only). Changes
// without reloading: ht.reconfigure for the stack (the data, the view and the center
// node stay), setModel only for a new data source.
//
// Phase 4: ribbon, one panel, the preset tree, the result node. Phase 5: the override
// rule, patches of library and app presets, own entries, function values by modes or
// own source, the URL of all of it (stack=).

import { createTreeEditor, monacoCodeEditor } from 'object-tree-editor'
import 'object-tree-editor/src/style.css'
import './style.css'
import * as monaco from 'monaco-editor'
// (the workers by their file: through the alias the dependency optimizer took them for plain modules)
import EditorWorker from '../../object-tree-editor/node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker'
import TsWorker from '../../object-tree-editor/node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js?worker'
import CssWorker from '../../object-tree-editor/node_modules/monaco-editor/esm/vs/language/css/css.worker.js?worker'
self.MonacoEnvironment = { getWorker: (_, label) =>
    label === 'typescript' || label === 'javascript' ? new TsWorker()
    : label === 'css' || label === 'scss' || label === 'less' ? new CssWorker()     // the CSS editor (the CSS button)
    : new EditorWorker() }

// an application's presets, data and start (vite.config.mjs: HYT_PLAYGROUND_APP; without
// it {}): the library knows no application. A PlaygroundApp:
//   name        its name: the group of its data sources in the Data card
//   presets     { name: (options)=> overlay }: its presets, by their names in stack entries
//   presetDocs  { name: markdown }: what each preset is for (the details panel)
//   startStack  the stack's levels at the start (as SOURCES' third member: a list of
//               alternatives per level, { group, of }, enabled: false off at first)
//   sources     [[value, label, levels?, { nodes, doc }?]]: its data (value 'file:<url>',
//               its files under /app/), shown as the group name
//   start       { file, labels, … }: the data parameters at the start (default: the n-ary tree)
//   init        ()=> void | Promise: called first (e.g. the CSS custom properties its presets use)
import APP from 'virtual:hyt-playground-app'

const CFG = window.hypertreeConfig, O = window.hytOptions
const $ = id => document.getElementById(id)
if (APP.init) await APP.init()
if (APP.presets) window.hytPresets = Object.assign(window.hytPresets || {}, APP.presets)
if (APP.presetDocs) window.hytPresetDocs = Object.assign(window.hytPresetDocs || {}, APP.presetDocs)
for (const [value, label, ...rest] of APP.sources || []) CFG.SOURCES.push([value, `${APP.name}: ${label}`, ...rest])

// --- the state: the URL's parameters (data and stack) -------------------------------------
const params = new URLSearchParams(location.search)
const START_DATA = APP.start || { gen: 'nTree', depth: '8', childs: '2', labels: '1' }
if (!params.has('gen') && !params.has('file')) for (const [k, v] of Object.entries(START_DATA)) params.set(k, String(v))
// the start: the application's start stack (e.g. the presets hypertree-of-life composes a
// branch page of), else the library's highlight presets; each alternative its own entry
// A stack's levels: each a list of alternatives, one of them at a time (a level without a
// list has one; test/config.js SOURCES). In the tree every alternative is an entry: the
// chosen one on, the others off, all with the level's group (the dot segments their
// names share, the last of them: highlight.cell | highlight.marker → 'highlight',
// an application's app.view.rect | disk | ball → 'view'); switching one on switches the others of
// its group off (entryActions)
// (a level { group, of }: its alternatives with the group's name, else the derived one)
const levelsOf = raw => (raw || []).map(l => Array.isArray(l) ? l : l && Array.isArray(l.of) ? Object.assign([...l.of], { group: l.group }) : [l])
const groupOf = level => {
    if (level.length < 2) return null
    if (level.group) return level.group
    const parts = level.map(e => e.name.split('.'))
    let k = 0
    while (k < parts[0].length - 1 && parts.every(p => p.length > k + 1 && p[k] === parts[0][k])) k++
    return k ? parts[0][k - 1] : 'one of'
}
// the stack entries of levels: per level the chosen alternative on (by name: chosen, else
// the first, which stays off when the source has it off: the phone), the others off. A
// level without a choice (chosen given, none of it) is left out, unless it is off at
// first anyway (the phone presets: then in the stack, off)
const expandLevels = (levels, chosen) => levels.flatMap(level => {
    const offAtFirst = level.every(e => e.enabled === false)
    const pick = chosen ? level.find(e => chosen.has(e.name)) : level[0]
    if (!pick && !offAtFirst) return []
    const group = groupOf(level)
    return level.map(e => {
        const o = JSON.parse(JSON.stringify(e))
        delete o.enabled
        if (group) o.group = group
        const on = e === pick && !(e.enabled === false && !chosen)
        if (!on) o.enabled = false
        return o
    })
})
const START_STACK = expandLevels(levelsOf(APP.startStack || [[{ name: 'highlight.cell' }, { name: 'highlight.marker' }]]))
// the stack a data source brings (test/config.js SOURCES, the third member: e.g. the
// preset tree's on-click links): it replaces the stack, on the start and when the source
// is chosen in the Data card (its presets ticked)
const sourceValue = ()=> params.get('file') ? 'file:' + params.get('file') : 'gen:' + (params.get('gen') || 'nTree')
const sourceLevels = value => levelsOf((CFG.SOURCES.find(s => s[0] === value) || [])[2])
const sourceStack = value => expandLevels(sourceLevels(value))
if (!params.has('stack')) params.set('stack', JSON.stringify(sourceStack(sourceValue()).length ? sourceStack(sourceValue()) : START_STACK))
const entries = ()=> CFG.parseStack(params)
const saveEntries = list => {
    const out = list.map(e => {
        const o = { name: e.name }
        if (e.options) o.options = e.options
        if (e.enabled === false) o.enabled = false
        if (e.group) o.group = e.group                                     // one of its group at a time
        if (CFG.entryKind(e) === 'own') { o.own = true; o.overlay = e.overlay || {} }
        if (e.patch && Object.keys(e.patch).length) o.patch = e.patch      // the edits of a preset
        return o
    })
    params.set('stack', JSON.stringify(out))
    history.replaceState(null, '', '?' + params.toString())
}
// the callbacks of the tree into the log (the stack's last entry 'harness'). A callback an
// entry sets (e.g. an application's click lambda) runs too: the log wraps it, and the
// wrapper shows its source (Result shows the entry's lambda, not the log's). Until
// 2026-11-30 the log replaced it: a preset's onClick never ran in the playground.
const nodeName = n => n ? (n.precalc && n.precalc.label) || (n.data && (n.data.name || n.data.id)) || `#${n.mergeId}` : '—'
const logged = {
    'click.onClick':      n => log('onNodeClick', nodeName(n)),
    'onCenterNodeChange': n => { log('onCenterNodeChange', nodeName(n)); status() },
    'selection.onChange': (n, s) => log('onNodeSelect', `${nodeName(n)} ${s ? 'selected' : 'deselected'}`),
    'hold.onHold':        n => log('onNodeHold', nodeName(n)),
}
const stack = ()=> {
    const list = CFG.buildStack(params, { fileBase: '../test/' })
    const set = hyt.composeOverlays(...list.map(e => e.overlay)).interaction || {}
    const interaction = {}
    for (const [path, write] of Object.entries(logged)) {
        const keys = path.split('.'), own = keys.reduce((o, k) => o && o[k], set)
        const f = typeof own === 'function' ? Object.assign((...a) => { own(...a); write(...a) }, { toString: () => own.toString() }) : write
        keys.slice(0, -1).reduce((o, k) => o[k] = o[k] || {}, interaction)[keys[keys.length - 1]] = f
    }
    list.push({ name: 'harness', overlay: { interaction } })
    return list
}

// --- the tree ----------------------------------------------------------------------
let ht = null
function createTree() {
    $('tree').innerHTML = ''
    ht = new hyt.Hypertree({ parent: $('tree') }, stack())
    window.ht = ht
    ht.initPromise.then(()=> { refresh(); status() }, e => { $('status').textContent = 'failed: ' + e.message })
}
// the stack changed (an entry on / off, moved, removed, added)
function applyStack(what = 'stack') {
    const t0 = performance.now()
    const effect = ht.reconfigure(stack())
    const ms = performance.now() - t0
    scheduleRefresh()
    log('reconfigure', `${what} → ${effect} (${ms.toFixed(0)} ms)`)
    status(`reconfigure → ${effect}`)
}

// --- the editor: the schema and the value of the preset tree -----------------------
const modelSchema = hytSchema.build({
    model: ()=> ht ? ht.args : hyt.defaults(),
    layer: name => (ht && ht.unitdisk && ht.unitdisk.layerStack && ht.unitdisk.layerStack.layers[name] || {}).args || {},
    defaultOf: path => path.split('.').reduce((v, k)=> v == null ? undefined : v[k], hyt.defaults()),
})
const kindOf = e => CFG.entryKind(e)
const isPreset = e => kindOf(e) === 'library' || kindOf(e) === 'app'
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
// a value as stored (URL, download): JSON, function values as their source text
const serial = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'function' ? x.toString() : x))
const same = (a, b) => JSON.stringify(serial(a)) === JSON.stringify(serial(b))
// b over a (objects merge, the rest replaces), without changing either
const mergeOver = (a, b) => {
    const out = Object.assign({}, a)
    for (const [k, v] of Object.entries(b || {})) out[k] = isPlain(v) && isPlain(out[k]) ? mergeOver(out[k], v) : v
    return out
}
// the overlay that turns base into a: a removed member as CFG.UNSET (the entry then does
// not set it: the earlier entries and the defaults decide; an option switched off is a
// value, null, and stays one)
const diff = (a, base) => {
    if (isPlain(a) && isPlain(base)) {
        const out = {}
        for (const [k, v] of Object.entries(a)) { const d = diff(v, base[k]); if (d !== undefined) out[k] = d }
        for (const k of Object.keys(base)) if (!(k in a)) out[k] = CFG.UNSET
        return Object.keys(out).length ? out : undefined
    }
    return same(a, base) ? undefined : serial(a)
}
const presetOverlay = e => CFG.presetFactory(e.name)(e.options)
// an entry's overlay as the editor shows it: a preset from its factory with its patch
// (the edits; UNSET takes a key out, test/config.js applyUnset), an own entry as stored
const overlayOf = e => {
    if (!isPreset(e)) return e.overlay || {}
    if (!e.patch) return presetOverlay(e)
    const [b, p] = CFG.applyUnset(presetOverlay(e), e.patch)
    return mergeOver(b, p)
}

// the override rule: a value can be edited where no later enabled entry sets its path
// (or an ancestor of it to something else than an object). ctx: the entries and their
// overlays at the last refresh (the editor asks per row).
let ctx = { list: [], overlays: new Map() }
const readCtx = ()=> { const list = entries(); ctx = { list, overlays: new Map(list.map(e => [e.name, overlayOf(e)])) } }
// what an entry sets at a path: { value, at } (at: the path where it is set, a shorter
// one when an ancestor is set to something else than an object, e.g. null), or null
function setIn(name, path) {
    let v = ctx.overlays.get(name)
    for (let j = 0; j < path.length; j++) {
        if (v === undefined) return null
        if (!isPlain(v)) return { value: v, at: path.slice(0, j) }
        v = v[path[j]]
    }
    return v === undefined ? null : { value: v, at: path }
}
// the model schema at a path (properties, else additionalProperties)
// a typed option (a oneOf with a discriminator, schema.js): the members of all its variants
// (each path has one meaning in any variant: the base members, the types' own, inactive)
const typedMembers = new WeakMap()
const isTyped = s => !!s && !!s.oneOf && !!s.discriminator
const propertiesOf = s => s.properties || (isTyped(s) ? (typedMembers.get(s) || (typedMembers.set(s, Object.assign({}, ...s.oneOf.map(v => v.properties || {}))), typedMembers.get(s))) : null)
const schemaAt = path => path.reduce((s, k) => !s ? null : propertiesOf(s) && propertiesOf(s)[k] ? propertiesOf(s)[k]
    : typeof s.additionalProperties === 'object' ? s.additionalProperties : null, modelSchema)
// a path whose objects have members (not a value that is an object, as a range { min, max });
// a typed option too: its members merge like an object's
const containerSchema = s => !!s && s.format !== 'range' && !s['x-function'] && !!(s.properties || s.additionalProperties || isTyped(s))
// two settings of a path override each other unless both are objects of a container (they merge)
const clash = (a, b, path) => !(isPlain(a) && isPlain(b) && containerSchema(schemaAt(path)))
const enabledIndex = name => { const i = ctx.list.findIndex(e => e.name === name); return i < 0 || ctx.list[i].enabled === false ? -1 : i }
// the enabled entries before (dir −1) or after (+1) an entry that override its value at path
function clashes(name, path, dir) {
    const i = enabledIndex(name), mine = setIn(name, path)
    if (i < 0 || !mine) return []
    const others = dir < 0 ? ctx.list.slice(0, i) : ctx.list.slice(i + 1)
    return others.filter(e => e.enabled !== false)
        .map(e => ({ name: e.name, set: setIn(e.name, path) }))
        .filter(o => o.set && clash(mine.value, o.set.value, path))
}
// the last later entry that overrides the value (the one that wins), or null
function overriddenBy(name, path) {
    const later = clashes(name, path, 1)
    return later.length ? { name: later[later.length - 1].name, value: later[later.length - 1].set.value } : null
}
const at = (o, path) => path.reduce((v, k) => v === undefined || v === null ? undefined : v[k], o)
// (an overridden value stays editable: the edit goes into the entry, the tree uses it when
// nothing later sets it; the chain in the details shows that it does not count now)
const isContainer = node => isPlain(node.value) && containerSchema(node.schema)
// where a value of Result comes from (asked for values, not containers): the last
// enabled entry that sets it, else the
// library's provenance (defaults; the data source and the test harness are entries of
// the stack the editor does not show)
function sourceOf(path) {
    for (let i = ctx.list.length - 1; i >= 0; i--) {
        const e = ctx.list[i]
        if (e.enabled === false) continue
        const s = setIn(e.name, path)
        if (s) return { name: e.name, at: s.at }
    }
    const w = ht && ht.provenance ? hyt.whence(ht.provenance, path.join('.')) : undefined
    return w && w !== 'configure' ? { name: w } : null
}

// the resolved model for Result (the configuration only: the state is ht.state)
function resultValue() {
    if (!ht || !ht.args) return {}
    const copy = v => isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v
    return copy(ht.args)
}

function treeSchemaAndValue() {
    readCtx()
    const list = ctx.list
    const properties = {}, value = {}
    // the library's defaults first, like an entry at the bottom of the stack (read-only):
    // the core defaults and every default layer's options (its type's defaults with
    // the spec's options)
    properties.defaults = Object.assign({}, modelSchema, { title: 'defaults', readOnly: true, 'x-icon': { text: '⚛', kind: 'defaults', title: 'the library\'s defaults' },
                                                          description: 'the library\'s defaults: what the stack starts from' })
    value.defaults = defaultsValue()
    for (const e of list) {
        // the entries of the stack: their own, strongly highlighted sign (style.css)
        const icon = kindOf(e) === 'own' ? { text: '✎', kind: 'preset', title: 'own entry' } : { text: '❖', kind: 'preset', title: `preset (${kindOf(e)})` }
        properties[e.name] = Object.assign({}, modelSchema, { title: e.name, 'x-entry': true, 'x-icon': icon, description: entryDoc(e) })
        value[e.name] = ctx.overlays.get(e.name)
    }
    properties.Result = Object.assign({}, modelSchema, { title: 'Result', readOnly: true, 'x-icon': { text: '→', kind: 'result', title: 'the resolved model' }, description: 'the resolved model: the defaults with every enabled entry, in order' })
    value.Result = resultValue()
    // every entry but defaults and Result can be removed (the − of the row)
    return { schema: { type: 'object', properties, required: ['defaults', 'Result'] }, value }
}
// what an entry is for: a preset's doc (the library's and the playground's in
// playground/options.js presetDocs, the application's in APP.presetDocs: hytPresetDocs),
// an own entry's
function entryDoc(e) {
    if (kindOf(e) === 'own') return 'An own entry: options that no preset sets, over the entries before it (+ adds them).'
    const doc = (O.presetDocs && O.presetDocs[e.name]) || (window.hytPresetDocs && window.hytPresetDocs[e.name])
    return (doc || `The preset ${e.name}.`) + (e.patch ? '\n\nWith your edits: ↺ drops them.' : '')
}
// a doc (the editor's small Markdown: paragraphs, "- " lists, `code`, **bold**) as one
// line of plain text, for a tooltip
const plainDoc = md => String(md).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
    .replace(/\n\s*\n- /g, ': ').replace(/\n- /g, '; ').replace(/\n\s*\n/g, ' ').replace(/\s*\n\s*/g, ' ')
// the defaults as an overlay: the complete defaults (hyt.defaults: the core options and
// the default layer stack; hyt.coreDefaults leaves the stack empty) and every default
// layer's options
function defaultsValue() {
    const d = hyt.defaults()
    const layerOptions = {}
    const lctx = ht && ht.unitdisk ? { model: ht.args, hypertree: ht, unitdisk: ht.unitdisk, cache: ht.unitdisk.cache, projection: ht.projection } : null
    for (const spec of hyt.defaultLayers()) {
        const type = hyt.layerTypes[spec.type]
        let o = {}
        try { o = Object.assign({}, type && lctx ? type.defaults(lctx) : {}, spec.options || {}) } catch { o = Object.assign({}, spec.options || {}) }
        delete o.data
        layerOptions[spec.name] = o
    }
    d.layers = Object.assign({}, d.layers, { options: layerOptions })
    return d
}

// a layer's row (…layers.options.<name>): visible and hide on drag, editable in
// an entry (they set invisible / hideOnDrag): what the entry sets, in Result what the
// layer does
function layerActions(node, ed) {
    const [entry, , , name] = node.path
    const layer = ht && ht.unitdisk && ht.unitdisk.layerStack && ht.unitdisk.layerStack.layers[name]
    const effective = layer ? layer.args : {}
    const value = node.value || {}
    const get = k => entry === 'Result' || value[k] === undefined ? effective[k] : value[k]
    const box = (label, checked, onchange) => {
        const l = document.createElement('label'), c = document.createElement('input')
        c.type = 'checkbox'; c.checked = !!checked; c.disabled = node.readOnly
        c.setAttribute('aria-label', label)
        c.onchange = ()=> onchange(c.checked)
        if (node.readOnly) l.title = `${label}: read-only here (${entry === 'Result' ? 'Result shows the resolved value' : entry === 'defaults' ? 'the library\'s defaults' : 'set by a later entry'}); change it in an entry`
        l.append(c, ' ' + label)
        return l
    }
    return [
        box('visible', !get('invisible'), on => ed.set([...node.path, 'invisible'], !on)),
        box('hide on drag', get('hideOnDrag'), on => ed.set([...node.path, 'hideOnDrag'], on)),
    ]
}

// the polymorphic area of a row: an entry's (enabled, up, down, remove), a layer's
function entryActions(node, ed) {
    if (node.path.length === 4 && node.path[1] === 'layers' && node.path[2] === 'options') return layerActions(node, ed)
    if (node.depth !== 0 || node.key === 'Result') return null
    const list = entries(), i = list.findIndex(e => e.name === node.key), e = list[i]
    if (!e) return null
    // (off: the reason in the tooltip, offButton)
    const btn = (text, title, fn, off, why) => { const b = document.createElement('button'); b.className = 'p2-btn'; b.textContent = text; b.title = title; b.onclick = fn; return offButton(b, !!off, why) }
    // (an entry of a group: a radio button, one of the group at a time, the browser groups
    // them by name; else a checkbox)
    const on = document.createElement('input'); on.type = e.group ? 'radio' : 'checkbox'; on.checked = e.enabled !== false
    if (e.group) on.name = 'p2-group-' + e.group
    on.title = e.group ? `applied (one of the group ${e.group})` : 'applied'
    on.setAttribute('aria-label', 'applied')
    // (the stack read again at the click, by the name: a click before the redraw found old
    // positions; switched on, the others of its group go off: one of them at a time)
    on.onchange = ()=> {
        const l = entries(), x = l.find(x => x.name === node.key); if (!x) return
        x.enabled = on.checked ? undefined : false
        const off = on.checked && x.group ? l.filter(y => y !== x && y.group === x.group && y.enabled !== false) : []
        off.forEach(y => { y.enabled = false })
        saveEntries(l); applyStack(off.length ? `${x.name} instead of ${off.map(y => y.name).join(', ')}` : undefined)
    }
    // its group (one of them at a time) as a small badge left of the checkbox
    // (a label: the whole pill is the radio button's click area)
    const group = e.group ? Object.assign(document.createElement('label'), { className: 'p2-entry-group', textContent: e.group,
        title: `group ${e.group}: one of ${list.filter(y => y.group === e.group).map(y => y.name).join(', ')} at a time` }) : null
    const move = d => ()=> {
        const l = entries(), a = l.findIndex(x => x.name === node.key), b = a + d
        if (a < 0 || b < 0 || b > l.length - 1) return
        ;[l[a], l[b]] = [l[b], l[a]]; saveEntries(l); applyStack(`${d < 0 ? '↑' : '↓'} ${node.key}`)
    }
    // (removing: the row's −, as every other member)
    // (a group: the radio button inside the right end of its tag, a pill whose round end
    // runs around the radio at a constant gap; style.css .p2-entry-group)
    if (group) group.append(on)
    const out = [group || on,
        btn('↑', 'up: earlier in the stack (later entries win)', move(-1), i === 0, 'up: not possible, the first entry of the stack'),
        btn('↓', 'down: later in the stack (it wins over the earlier ones)', move(1), i >= list.length - 1, 'down: not possible, the last entry of the stack')]
    // (the reset ↺ of a preset with edits: beside the +, entryLeadActions)
    return out
}
// left, in the column after the +: the reset of a preset with edits (↺ drops them)
function entryLeadActions(node) {
    if (node.depth !== 0 || node.key === 'Result') return null
    const e = entries().find(e => e.name === node.key)
    if (!e || !isPreset(e) || !e.patch) return null
    const b = document.createElement('button'); b.className = 'p2-btn p2-reset'; b.textContent = '↺'; b.title = 'reset: drop the edits of this preset'
    b.onclick = ()=> { const l = entries(), x = l.find(x => x.name === node.key); if (x) { delete x.patch; saveEntries(l); applyStack(`reset ${x.name}`) } }
    return [b]
}
// a badge that links to the row of an entry (the value it names there)
const linkBadge = (text, kind, title, path) => ({ text, kind, title, onClick: ()=> editor && editor.reveal(path) })
// a clickable line of the details (a chain's level, a value of the list) reachable by the
// keyboard: Tab focuses it (the tree's focus outline, style.css), Enter or Space acts as
// its click. key names the line across redraws: a click redraws the details (the
// selection moves), the line with the same key in the new details gets the focus back
// (with the tree's focus frame, as a clicked tree row)
let focusAgain = null
function focusable(el, key) {
    el.tabIndex = 0
    el.addEventListener('keydown', ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === el) { ev.preventDefault(); el.click() } })
    if (key) {
        el.addEventListener('pointerdown', ()=> { focusAgain = key }, true)
        el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') focusAgain = key }, true)
        if (focusAgain === key) setTimeout(()=> { if (el.isConnected && focusAgain === key) { el.focus({ preventScroll: true }); focusAgain = null } }, 60)
    }
    return el
}
// beside a row: an entry's kind; in an entry, per value, whom it overrides (earlier
// entries) and by whom it is overridden (later ones; the last wins), as links; in
// Result where each value comes from
const entryBadge = node => {
    const [name, ...path] = node.path
    // (the kind of an entry, library / application / own, shows in its name and icon: no badge)
    if (name === 'defaults') return node.depth === 0 ? 'read-only' : null
    // (who overrides whom and where Result's value comes from: the details panel, chainPath)
    if (name === 'Result') return node.depth === 0 ? 'read-only' : null
    // (changed: a superscript * at the name, changedMark; overridden: the colors of the
    // chain in the details, the row read-only)
    return null
}
// a * beside the name of a preset with edits and of every node on the path to an edited
// value (its patch holds the path); an own entry has nothing to differ from
// In Result: a * at every value the edits change (and the path to it). The override rule
// decides: the stack resolved with the presets' edits against without them, so an edit a
// later entry overrides changes nothing there, and a removed value (the earlier entries or
// the defaults decide again) does.
const changedMark = node => {
    const [name, ...path] = node.path
    if (name === 'Result') return changedInResult(path) ? '*' : null
    return changedInEntry(name, path) ? '*' : null
}
const changedInEntry = (name, path) => {
    const e = ctx.list.find(e => e.name === name)
    if (!e || !isPreset(e) || !e.patch) return false
    return path.length === 0 || at(e.patch, path) !== undefined
}
const changedInResult = path => {
    const keys = resultChanges()
    return path.length === 0 ? keys.size > 0 : keys.has(path.join('.'))
}
// the paths (and their ancestors) where Result differs from the stack without the edits;
// once per refresh (ctx)
function resultChanges() {
    if (ctx.resultChanges) return ctx.resultChanges
    const keys = new Set()
    const live = ctx.list.filter(e => e.enabled !== false)
    if (live.some(e => isPreset(e) && e.patch)) {
        const d = defaultsValue()
        const edited = live.reduce((v, e) => mergeOver(v, ctx.overlays.get(e.name)), d)
        const plain = live.reduce((v, e) => mergeOver(v, isPreset(e) ? presetOverlay(e) : ctx.overlays.get(e.name)), d)
        const walk = (a, b, path) => {
            if (isPlain(a) && isPlain(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], [...path, k]); return }
            if (same(a, b)) return
            for (let i = 1; i <= path.length; i++) keys.add(path.slice(0, i).join('.'))
        }
        walk(edited, plain, [])
    }
    return ctx.resultChanges = keys
}

// the status of an entry's value at a leaf path, as in the chain: 'wins' (its value is
// used), 'overridden' (a later entry wins), 'defaults' (the defaults, overridden), 'off'
// (the entry is switched off)
function statusAt(who, path) {
    const setters = ctx.list.filter(e => e.enabled !== false && setIn(e.name, path))
    const winner = setters.length ? setters[setters.length - 1].name : 'defaults'
    if (who !== 'defaults' && ctx.list.find(e => e.name === who && e.enabled === false)) return 'off'
    return who === winner ? 'wins' : who === 'defaults' ? 'defaults' : 'overridden'
}
// the statuses of an entry's values below a container path (its leaves: the values that
// are no container; the defaults' leaves from their overlay): { set, counts }
function statusesBelow(who, path) {
    const counts = new Map()
    const root = who === 'defaults' ? at(defaultsValue(), path) : (setIn(who, path) || {}).value
    const walk = (v, p) => {
        if (isPlain(v) && containerSchema(schemaAt(p)) && Object.keys(v).length) { for (const [k, x] of Object.entries(v)) if (x !== undefined) walk(x, [...p, k]); return }
        const s = statusAt(who, p)
        counts.set(s, (counts.get(s) || 0) + 1)
    }
    if (root !== undefined) walk(root, path)
    return { set: new Set(counts.keys()), counts }
}
// a badge in the colors of its statuses: one color plain, several as a diagonal hatching
// of all of them (the colors of the short chain's badges)
const STATUS_BG = { wins: 'rgba(46, 125, 50, .28)', overridden: 'rgba(239, 108, 0, .32)', defaults: '#ffe6a8', off: 'rgba(120, 120, 120, .22)' }
const STATUS_FG = { wins: '#2e7d32', overridden: '#c25e00', defaults: '#8a5a00', off: '#777' }
function hatch(badge, st) {
    const list = ['wins', 'overridden', 'defaults', 'off'].filter(k => st.set.has(k))
    if (!list.length) return badge
    badge.style.color = STATUS_FG[list[0]]
    badge.style.background = list.length === 1 ? STATUS_BG[list[0]]
        : `repeating-linear-gradient(135deg, ${list.map((k, i) => `${STATUS_BG[k]} ${i * 5}px ${(i + 1) * 5}px`).join(', ')})`
    badge.title += ' (' + list.map(k => ({ wins: 'used', overridden: 'overridden', defaults: 'defaults overridden', off: 'switched off' })[k]).join(', ') + ' below)'
    return badge
}
// the override chain in one line (the details, right after the description): who sets
// the value, in order, as links; the one whose value is used marked, overridden ones
// struck through, switched off ones dimmed, this row's entry underlined. A container:
// the entries that set something below it.
function chainPath(node) {
    if (!ht || node.depth < 1) return null
    const [name, ...path] = node.path
    const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; for (const k of kids) if (k != null) x.append(k); return x }
    // (the badges' own classes: the same font, size and shape as the badges in the rows)
    const link = (entry, target, cls, title) => { const b = el('button', 'ote-badge ote-badge-link p2-path-step ' + cls, entry); b.type = 'button'; b.title = title; b.onclick = () => editor.reveal([entry, ...target]); return b }
    const box = el('div', 'p2-path')
    if (isContainer(node)) {
        // (it starts with the defaults too: they set every member); each entry hatched
        // with the colors its values below have (statusesBelow)
        // (switched-off entries left out, also the selected row's own entry, as in the
        // "set by" line; the override chain still lists them)
        const setters = ctx.list.filter(e => setIn(e.name, path) && e.enabled !== false)
        box.append(el('span', 'p2-path-label', 'set below by '), hatch(link('defaults', path, '', 'the library\'s defaults'), statusesBelow('defaults', path)))
        for (const e of setters) { box.append(el('span', 'p2-path-sep', ' → ')); box.append(hatch(link(e.name, setIn(e.name, path).at, '', `${e.name} sets something below`), statusesBelow(e.name, path))) }
        return box
    }
    const steps = [{ who: 'defaults', at: path, off: false }]
    for (const e of ctx.list) { const s = setIn(e.name, path); if (s) steps.push({ who: e.name, at: s.at, off: e.enabled === false }) }
    const live = steps.filter(s => !s.off), winner = live[live.length - 1]
    // (switched-off entries left out here, also the selected row's own entry; the
    // override chain below still lists them)
    steps.filter(s => !s.off).forEach((s, i) => {
        if (i) box.append(el('span', 'p2-path-sep', ' → '))
        const cls = (s.off ? 'off' : s === winner ? 'wins' : s.who === 'defaults' ? 'defaults' : 'overridden') + (s.who === name ? ' here' : '')
        const title = s.off ? `${s.who}: switched off` : s === winner ? `${s.who}: its value is used` : `${s.who}: overridden by a later entry`
        box.append(link(s.who, s.at, cls, title))
    })
    return box
}

// a value as a short text: numbers with three decimals, a function by its source, the rest as JSON
const shortValue = v => {
    if (v === undefined) return '—'
    if (typeof v === 'function') { const s = v.toString().replace(/\s+/g, ' '); return s.length > 80 ? s.slice(0, 80) + '…' : s }
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(3)
    if (typeof v === 'string') return v.length > 80 ? JSON.stringify(v.slice(0, 80)) + '…' : JSON.stringify(v)
    let s
    try { s = JSON.stringify(v, (k, x) => typeof x === 'function' ? 'ƒ' : typeof x === 'number' && !Number.isInteger(x) ? +x.toFixed(3) : x) } catch { s = String(v) }
    return s && s.length > 120 ? s.slice(0, 120) + '…' : s
}
// the override chain in detail (the details panel, below the short chain): every level,
// the library's default and every entry of the stack in order, in two columns: the entry
// (a badge with a light grey frame, a link to its row) with its value, then its button
// (chainButton: Move here, Merge). A level that does not set the value is transparent; the
// one whose value is used bold, a switched off one noted. A container: what each level
// sets below it.
// An entry of the stack (its row, depth 0): every value it sets, as a list (path, value),
// before the type's structure; a click on a line goes to that value. Presets with their
// edits, own entries as stored.
// A node with children (a group in an entry, defaults or Result) too: the values below it,
// their paths from the node on.
function entryValuesView(node) {
    // (defaults and Result too: their values as the editor shows them)
    const [name, ...base] = node.path
    const entry = ctx.list.find(x => x.name === name)
    const e = entry || (name === 'defaults' || name === 'Result' ? { name } : null)
    if (!e) return null
    const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; for (const k of kids) if (k != null) x.append(k); return x }
    const lines = []
    const walk = (v, path) => {
        if (isPlain(v) && Object.keys(v).length) { for (const [k, x] of Object.entries(v)) if (x !== undefined) walk(x, [...path, k]); return }
        if (path.length) lines.push([path, v])
    }
    walk(entry ? at(overlayOf(entry), base) : node.value || {}, [])
    // the values a typed option keeps for its other types (…inactive.<type>…: no effect):
    // shown with "show inactive" (the same switch as above the tree), greyed
    const isKept = full => full.some((k, i) => k === 'inactive' && hyt.typedFamilies[full.slice(0, i).join('.')])
    const kept = lines.filter(([path]) => isKept([...base, ...path])).length
    const shown = editor.showInactive ? lines : lines.filter(([path]) => !isKept([...base, ...path]))
    const box = el('div', 'p2-chain p2-entry-values')
    const head = el('div', 'ote-tt-label p2-values-head', `values (${shown.length - (editor.showInactive ? kept : 0)}${kept ? ` · ${kept} inactive` : ''})`)
    if (kept) {
        const c = Object.assign(document.createElement('input'), { type: 'checkbox', checked: editor.showInactive })
        c.onchange = () => setShowInactive(c.checked)
        const l = el('label', 'p2-values-inactive', c, ' show inactive')
        l.title = 'the values this entry keeps for the other types of a typed option (a type switch keeps them; no effect)'
        head.append(l)
    }
    box.append(head)
    if (!shown.length) box.append(el('div', 'p2-entry-value', el('span', 'p2-chain-value', 'none')))
    // (an entry: the values a merge into another entry would overwrite, orange, with the
    // entries they conflict with; a range's min / max count with the range)
    const conflictWith = new Map()
    if (entry) for (const x of ctx.list) {
        if (x === entry) continue
        for (const p of compareEntries(entry, x).conflicts) { const k = p.join('.'); conflictWith.set(k, [...(conflictWith.get(k) || []), x.name]) }
    }
    const conflictsOf = path => { const k = path.join('.'); return [...conflictWith].filter(([c]) => k === c || k.startsWith(c + '.') || c.startsWith(k + '.')).flatMap(([, w]) => w) }
    for (const [path, v] of shown) {
        const full = [...base, ...path]
        const valueEl = el('span', 'p2-chain-value', shortValue(v))
        // (a break possible after every dot: a long path wraps at its parts, not inside a word)
        // (the type sign before it, the same as the leaf's in the tree)
        const icon = editor.icon([e.name, ...full]) || el('span')
        // (changed: the * as at the name in the tree; in Result by the override rule)
        const changed = name === 'Result' ? changedInResult(full) : changedInEntry(name, full)
        const pathEl = el('span', 'p2-entry-path', path.join('.​'), changed ? el('sup', 'ote-mark', '*') : null)
        const line = el('div', 'p2-entry-value', icon, pathEl)
        const cw = [...new Set(conflictsOf(full))]
        line.title = `show ${e.name}.${full.join('.')} in the tree (opened, it pulses)` + (cw.length ? ` (a merge conflict with ${cw.join(', ')}: both set it differently)` : '')
        if (cw.length) {
            line.classList.add('p2-conflict')
            // the entries it conflicts with, as badges before the value (a click goes to theirs)
            const badges = el('span', 'p2-entry-conflicts')
            for (const w of cw) {
                const b = el('button', 'ote-badge ote-badge-link p2-path-step overridden', w); b.type = 'button'
                b.title = `go to ${w}.${full.join('.')}: it sets it differently`
                b.onclick = ev => { ev.stopPropagation(); editor.reveal([w, ...full]) }
                badges.append(b)
            }
            line.append(badges)
        } else line.append(el('span'))                        // (the badges' column, empty)
        line.append(valueEl)
        if (isKept(full)) { line.classList.add('p2-kept'); line.title = 'kept for a switch back to its type (no effect): ' + line.title }
        // (a kept value: the tree shows the kept ones too, so the row can be revealed)
        line.onclick = () => { if (isKept(full) && !editor.showInactive) setShowInactive(true); editor.reveal([e.name, ...full], { select: false }) }   // the path opened, the row pulsing; the selection stays
        focusable(line, 'value:' + JSON.stringify([e.name, ...full]))
        box.append(line)
    }
    return box
}
// The legend at the end of the details: the badges' colors (the same classes as in the
// chains), the hatching, a level that does not set it, a merge conflict, the selection bar.
function legendView() {
    const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; for (const k of kids) if (k != null) x.append(k); return x }
    const badge = (cls, text) => el('span', 'ote-badge p2-path-step ' + cls, text)
    const box = el('div', 'p2-chain p2-legend')
    box.append(el('div', 'ote-tt-label', 'legend'))
    const line = (sign, text) => box.append(el('div', 'p2-legend-line', el('span', 'p2-legend-sign', sign), el('span', 'p2-legend-text', text)))
    line(badge('wins', 'entry'), 'its value applies (used)')
    line(badge('overridden', 'entry'), 'a later entry overrides it')
    line(badge('defaults', 'defaults'), 'the library\'s default')
    line(badge('off', 'entry'), 'switched off (the entry is not applied)')
    line(hatch(badge('', 'entry'), { set: new Set(['wins', 'overridden']) }), 'a group or entry whose values below have several of these (the colors of all, hatched)')
    line(badge('unset', 'entry'), 'this level does not set it (only Move here, Create here)')
    const conflict = el('span', 'p2-chain-btn p2-off p2-conflict', '1 conflict')
    line(conflict, 'a merge would overwrite a value set differently (the value orange in the list, with the entry it conflicts with)')
    line(el('span', 'p2-legend-bar'), 'the selected row, its level in the chains')
    line(el('span', 'p2-legend-pulse'), 'a row shown in the tree (a click in a values list or the chain): three purple pulses')
    return box
}

// --- the entries' chain (an entry selected, below its values) ------------------------------
// the leaves of an overlay: [path, value] (objects walked unless a value of their own, as a
// range { min, max }; lists and functions values)
function overlayLeaves(o) {
    const out = []
    const walk = (v, path) => {
        const s = path.length ? schemaAt(path) : null
        if (isPlain(v) && Object.keys(v).length && (!path.length || !s || containerSchema(s))) { for (const [k, x] of Object.entries(v)) if (x !== undefined) walk(x, [...path, k]); return }
        if (path.length) out.push([path, v])
    }
    walk(o, [])
    return out
}
// what two entries both set: shared (leaves both set), equal, conflicts (both set, differently)
function compareEntries(a, b) {
    const ob = overlayOf(b), shared = [], equal = [], conflicts = []
    for (const [path, v] of overlayLeaves(overlayOf(a))) {
        const w = at(ob, path)
        if (w === undefined) continue
        shared.push(path); (same(v, w) ? equal : conflicts).push(path)
    }
    return { shared, equal, conflicts }
}
// the values of an entry that have no effect: overridden (a later enabled entry sets the path
// or an ancestor), redundant (equal to what the defaults and the earlier enabled entries give)
function ineffective(e) {
    const i = ctx.list.indexOf(e)
    const later = ctx.list.slice(i + 1).filter(x => x.enabled !== false)
    let below = defaultsValue()
    for (const x of ctx.list.slice(0, i)) if (x.enabled !== false) below = mergeOver(below, overlayOf(x))
    const overridden = [], redundant = []
    for (const [path, v] of overlayLeaves(overlayOf(e))) {
        if (later.some(x => setIn(x.name, path))) overridden.push(path)
        else if (same(at(below, path), v)) redundant.push(path)
    }
    return { overridden, redundant }
}
// the selected entry's values at these paths taken out (a preset: UNSET marks)
function removeValues(name, paths, what) {
    const list = entries(), e = list.find(x => x.name === name)
    if (!e || !paths.length) return
    const next = cloneTree(overlayOf(e))
    for (const p of paths) deleteAt(next, p)
    storeOverlay(e, next)
    saveEntries(list)
    applyStack(`${what}: ${paths.length} values of ${name}`)
}
// the selected entry before / after another in the stack
function moveEntry(name, other, after) {
    const list = entries(), e = list.find(x => x.name === name)
    if (!e) return
    list.splice(list.indexOf(e), 1)
    const j = list.findIndex(x => x.name === other)
    list.splice(after ? j + 1 : j, 0, e)
    saveEntries(list)
    applyStack(`${name} ${after ? 'after' : 'before'} ${other}`)
}
// the selected entry merged into another (only what it does not set: nothing overwritten),
// then out of the stack
function mergeEntryInto(name, other) {
    const list = entries(), e = list.find(x => x.name === name), t = list.find(x => x.name === other)
    if (!e || !t) return
    storeOverlay(t, serialTree(mergeKeep(overlayOf(t), overlayOf(e))))
    list.splice(list.indexOf(e), 1)
    saveEntries(list)
    applyStack(`${name} merged into ${other}`)
    setTimeout(()=> editor.reveal([other]), 200)
}
// (function values as their source text, as the URL keeps them)
const serialTree = v => isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, serialTree(x)])) : serial(v)
// defaults or Result selected: every entry with what it sets compared (no buttons: neither
// is an entry); defaults: how many of its values equal the defaults, how many differ;
// Result: how many of them are used, how many a later entry overrides
function baseChainView(node) {
    const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; for (const k of kids) if (k != null) x.append(k); return x }
    const box = el('div', 'p2-chain p2-entry-chain')
    box.append(el('div', 'ote-tt-label', 'entries'))
    const dv = defaultsValue()
    for (const x of ctx.list) {
        const leaves = overlayLeaves(overlayOf(x))
        let value
        if (node.key === 'defaults') {
            const eq = leaves.filter(([p, v]) => same(at(dv, p), v)).length
            value = `${leaves.length} value${leaves.length === 1 ? '' : 's'} · ${eq} equal to the defaults · ${leaves.length - eq} differ`
        } else {
            const i = ctx.list.indexOf(x), later = ctx.list.slice(i + 1).filter(y => y.enabled !== false)
            const over = x.enabled === false ? leaves.length : leaves.filter(([p]) => later.some(y => setIn(y.name, p))).length
            value = `${leaves.length} value${leaves.length === 1 ? '' : 's'} · ${leaves.length - over} used · ${over} overridden`
        }
        const badge = el('button', 'ote-badge ote-badge-link p2-path-step', x.name); badge.type = 'button'; badge.title = `go to ${x.name}`
        badge.onclick = () => editor.reveal([x.name])
        hatch(badge, statusesBelow(x.name, []))     // the colors of its values (used, overridden, …), as the other chains
        const r = el('div', `p2-chain-step${x.enabled === false ? ' off' : ''}`,
            el('span', 'p2-chain-main', el('span', 'p2-chain-who', badge), el('span', 'p2-entry-compare', value), x.enabled === false ? el('span', 'p2-chain-note', 'switched off') : null),
            el('span', 'p2-chain-act'))
        r.onclick = ev => { if (!ev.target.closest('button')) badge.click() }; focusable(r, 'entry:' + x.name)
        box.append(r)
    }
    return box
}
function entryChainView(node) {
    if (node.key === 'defaults' || node.key === 'Result') return baseChainView(node)
    const e = ctx.list.find(x => x.name === node.key)
    if (!e) return null
    const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; for (const k of kids) if (k != null) x.append(k); return x }
    const btn = (text, title, onclick, off, why) => { const b = el('button', 'p2-chain-btn', text); b.type = 'button'; b.title = title; b.onclick = onclick; return offButton(b, off, why) }
    const box = el('div', 'p2-chain p2-entry-chain')
    box.append(el('div', 'ote-tt-label', 'entries'))
    // 7, 8: what has no effect, to clean up
    const ie = ineffective(e)
    const list = paths => paths.slice(0, 12).map(p => p.join('.')).join(', ') + (paths.length > 12 ? ', …' : '')
    // (an empty first cell: the buttons stand in the button columns of the rows below)
    box.append(el('div', 'p2-entry-clean', el('span'),
        btn(`Remove overridden (${ie.overridden.length})`, ie.overridden.length ? `remove the values a later entry overrides anyway: ${list(ie.overridden)}` : '',
            ()=> removeValues(e.name, ie.overridden, 'removed overridden'), !ie.overridden.length, 'nothing to remove: no value of it is overridden by a later entry'),
        btn(`Remove redundant (${ie.redundant.length})`, ie.redundant.length ? `remove the values equal to what applies below anyway: ${list(ie.redundant)}` : '',
            ()=> removeValues(e.name, ie.redundant, 'removed redundant'), !ie.redundant.length, 'nothing to remove: no value of it equals what applies below')))
    // every level: the comparison (6), Move before / after (3), Merge into (1)
    const mine = ctx.list.indexOf(e)
    const levels = [{ name: 'defaults', defaults: true }, ...ctx.list]
    for (const x of levels) {
        const self = x === e
        const badge = el('button', 'ote-badge ote-badge-link p2-path-step' + (self ? ' here' : ''), x.name); badge.type = 'button'; badge.title = `go to ${x.name}`
        badge.onclick = () => editor.reveal([x.name])
        hatch(badge, statusesBelow(x.name, []))     // the colors of its values (used, overridden, …), as the other chains
        let value = '', act = null
        if (x.defaults) {
            const eq = overlayLeaves(overlayOf(e)).filter(([p, v]) => same(at(defaultsValue(), p), v)).length
            value = `${eq} equal to the defaults`
        } else if (!self) {
            const c = compareEntries(e, x)
            value = c.shared.length ? `${c.shared.length} shared · ${c.equal.length} equal · ${c.conflicts.length} conflict${c.conflicts.length === 1 ? '' : 's'}` : 'nothing shared'
            const after = ctx.list.indexOf(x) > mine
            const move = btn(after ? 'Move after' : 'Move before', `${e.name} ${after ? 'after' : 'before'} ${x.name} in the stack (${after ? 'it then overrides' : 'it is then overridden by'} ${x.name})`,
                ()=> moveEntry(e.name, x.name, after))
            const merge = btn(c.conflicts.length ? `${c.conflicts.length} conflict${c.conflicts.length === 1 ? '' : 's'}` : 'Merge into',
                `${e.name}'s values added to ${x.name} where it has none (nothing overwritten), then ${e.name} leaves the stack`, ()=> mergeEntryInto(e.name, x.name),
                c.conflicts.length > 0, `not possible: a merge would overwrite what ${x.name} sets: ${list(c.conflicts)}`)
            if (c.conflicts.length) merge.classList.add('p2-conflict')
            act = el('span', 'p2-chain-btns', move, merge)
        }
        const r = el('div', `p2-chain-step${self ? ' here' : ''}${x.enabled === false ? ' off' : ''}`,
            el('span', 'p2-chain-main', el('span', 'p2-chain-who', badge), el('span', 'p2-entry-compare', value), x.enabled === false ? el('span', 'p2-chain-note', 'switched off') : null),
            el('span', 'p2-chain-act', act))
        r.onclick = ev => { if (!ev.target.closest('button')) badge.click() }; focusable(r, 'entry:' + x.name)
        box.append(r)
    }
    return box
}
function chainView(node) {
    if (ht && node.depth === 0) {
        // (the chain of the entries first, then the entry's values)
        const v = entryValuesView(node), c = entryChainView(node)
        if (!v && !c) return null
        const box = document.createElement('div'); if (c) box.append(c); if (v) box.append(v); return box
    }
    if (!ht || node.depth < 1) return null
    const [name, ...path] = node.path
    const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e }
    const box = el('div', 'p2-chain')
    box.append(el('div', 'ote-tt-label', 'override chain'))
    // (the badges of the short chain: the same classes and colors; a container's hatched
    // with the colors of its values below; a level that does not set it only framed)
    const link = (entry, at_, cls = '') => { const b = el('button', 'ote-badge ote-badge-link p2-path-step ' + cls, entry); b.type = 'button'; b.title = `go to ${entry}`; b.onclick = () => editor.reveal([entry, ...at_]); return b }
    // (no buttons inside a list: its items have no path of their own in an entry)
    const actions = !path.some(k => typeof k === 'number')
    const source = actions ? chainSource(name, path) : null
    // (the whole row goes to the level, as its badge does; its buttons do their own)
    const row = (who, badge, state, value, note) => {
        const r = el('div', `p2-chain-step ${state}${who === source ? ' source' : ''}${who === name ? ' here' : ''}`,
            el('span', 'p2-chain-main', el('span', 'p2-chain-who', badge), el('span', 'p2-chain-value', value), note ? el('span', 'p2-chain-note', note) : null),
            el('span', 'p2-chain-act', actions ? chainButton(who, source, path) : null))
        // (a level that does not set it has no node to go to: only its buttons act)
        if (state !== 'unset') { r.title = badge.title; r.onclick = e => { if (!e.target.closest('button')) badge.click() }; focusable(r, 'level:' + who) }
        box.append(r)
    }
    // the badge of a level that does not set it: not a link (no node there)
    const plain = who => el('span', 'ote-badge p2-path-step unset', who)
    const levels = ['defaults', ...ctx.list.map(e => e.name)]
    if (isContainer(node)) {
        for (const who of levels) {
            const s = who === 'defaults' ? { at: path } : setIn(who, path)
            if (!s) { row(who, plain(who), 'unset', ''); continue }
            const st = statusesBelow(who, path)
            const counts = [...st.counts].map(([k, n]) => `${n} ${{ wins: 'used', overridden: 'overridden', defaults: 'overridden', off: 'switched off' }[k]}`).join(', ')
            const e = ctx.list.find(x => x.name === who)
            row(who, hatch(link(who, s.at), st), e && e.enabled === false ? 'off' : 'sets', counts || '—', e && e.enabled === false ? 'switched off' : null)
        }
        // (a node with children: this chain first, then the values below it, then the
        // effect of a change of its path)
        const values = entryValuesView(node), fx = effectView(path)
        if (!values && !fx) return box
        const both = document.createElement('div'); both.append(box); if (values) both.append(values); if (fx) both.append(fx); return both
    }
    const dflt = at(hyt.defaults(), path)
    const schemaDefault = schemaAt(path) && schemaAt(path).default
    const steps = [{ who: 'defaults', at: path, value: dflt !== undefined ? dflt : schemaDefault, off: false, sets: true }]
    for (const e of ctx.list) {
        const s = setIn(e.name, path)
        steps.push(s ? { who: e.name, at: s.at, value: s.at.length === path.length ? s.value : `(${s.at.join('.')} set to ${shortValue(s.value)})`, off: e.enabled === false, sets: true }
                     : { who: e.name, at: [], sets: false })
    }
    const live = steps.filter(s => s.sets && !s.off)
    const winner = live[live.length - 1]
    for (const s of steps) {
        if (!s.sets) { row(s.who, plain(s.who), 'unset', ''); continue }
        const state = s.off ? 'off' : s === winner ? 'wins' : 'overridden'
        const badge = s.off ? 'off' : s === winner ? 'wins' : s.who === 'defaults' ? 'defaults' : 'overridden'
        row(s.who, link(s.who, s.at, badge + (name === s.who ? ' here' : '')), state,
            typeof s.value === 'string' && s.value.startsWith('(') ? s.value : shortValue(s.value), s.off ? 'switched off' : null)
    }
    const fx = effectView(path)
    if (!fx) return box
    const both = document.createElement('div'); both.append(box, fx); return both
}
// what a change of the option brings about in the running tree (hyt.effectsOf: its
// effect and the effects it implies, in the order they are applied; config/schema.ts)
function effectView(path) {
    if (!path.length || typeof hyt.effectsOf !== 'function' || path.some(k => typeof k === 'number')) return null
    const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e }
    const fx = hyt.effectsOf(path.join('.'))
    const box = el('div', 'p2-chain p2-effects')
    box.append(el('div', 'ote-tt-label', 'effect of a change'))
    const chain = el('div', 'p2-effect-chain')
    fx.forEach((e, i) => {
        if (i) chain.append(el('span', 'p2-effect-arrow', '→'))
        const b = el('span', 'p2-effect ' + e, e); b.title = hyt.effectDocs[e]
        chain.append(b)
    })
    box.append(chain)
    // the first one's meaning in words (the others as the badges' tooltips)
    box.append(el('div', 'p2-effect-doc', hyt.effectDocs[fx[0]]))
    return box
}

let editor = null
// --- Data: the tree's structure analysed (below the preset tree) ---------------------------
// The degree of a node: its number of children (a leaf 0). Basic numbers (nodes, leaves,
// inner nodes, depth, max degree; mean, median, variance over all nodes and over the inner
// nodes: over all nodes the mean is (n − 1) / n in every tree) and a histogram of the
// degrees in bins (0, 1 … 5, 6–10, 11–20, 21–50, 51–100, 101–1000, > 1000), log scale (the
// counts span orders of magnitude), one hue, a tooltip per bar. Computed once per tree.
let statsFor = null
const DEGREE_BINS = [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 10], [11, 20], [21, 50], [51, 100], [101, 1000], [1001, Infinity]]
// mean, median and (population) variance of a list of numbers
const describe = ds => {
    if (!ds.length) return { mean: 0, median: 0, variance: 0 }
    const s = [...ds].sort((a, b) => a - b), mean = s.reduce((a, b) => a + b, 0) / s.length
    const median = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
    return { mean, median, variance: s.reduce((a, d) => a + (d - mean) * (d - mean), 0) / s.length }
}
function degreeStats(root) {
    const degrees = []
    let depth = 0
    root.each(n => { degrees.push(n.children ? n.children.length : 0); if (n.depth > depth) depth = n.depth })
    const inner = degrees.filter(d => d > 0), max = Math.max(...degrees)
    // the bins up to the one holding the largest degree (no empty tail)
    const bins = DEGREE_BINS.filter(([lo]) => lo <= max).map(([lo, hi]) => ({ lo, hi, count: degrees.filter(d => d >= lo && d <= hi).length }))
    return { nodes: degrees.length, leaves: degrees.length - inner.length, inner: inner.length, depth, max, all: describe(degrees), innerStats: describe(inner), bins, members: memberStats(root) }
}
// the unique member names of the nodes' data objects (n.data), with the number of nodes
// that carry each and the value types seen, and for numbers mean / median / variance over
// the nodes that carry a finite number there; sorted by that number, then by name
function memberStats(root) {
    const m = new Map()
    root.each(n => {
        if (!n.data || typeof n.data !== 'object') return
        for (const [k, v] of Object.entries(n.data)) {
            const e = m.get(k) || m.set(k, { count: 0, types: new Set(), numbers: [] }).get(k)
            e.count++
            e.types.add(v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
            if (typeof v === 'number' && Number.isFinite(v)) e.numbers.push(v)
        }
    })
    return [...m].map(([name, e]) => ({ name, count: e.count, types: [...e.types].sort(),
            num: e.numbers.length ? describe(e.numbers) : null, hist: e.numbers.length ? miniHist(e.numbers) : null }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}
// a small histogram of numbers: 16 equal bins over min..max; over log(1 + v) when the
// values are not negative and span more than two orders of magnitude (counts, sizes)
const MINI_BINS = 16
function miniHist(vs) {
    let min = Infinity, max = -Infinity
    for (const v of vs) { if (v < min) min = v; if (v > max) max = v }
    const log = min >= 0 && max > 100 * Math.max(1, min)
    const f = log ? v => Math.log10(1 + v) : v => v
    const lo = f(min), span = f(max) - lo
    const bins = new Array(MINI_BINS).fill(0)
    for (const v of vs) bins[span ? Math.min(MINI_BINS - 1, Math.floor((f(v) - lo) / span * MINI_BINS)) : 0]++
    return { bins, min, max, log }
}
const binLabel = b => {
    const k = v => v >= 1000 ? (v / 1000) + 'k' : String(v)
    return b.lo === b.hi ? String(b.lo) : b.hi === Infinity ? `>${k(b.lo - 1)}` : `${b.lo}–${k(b.hi)}`
}
let statsWidth = 0
const statsResize = new ResizeObserver(entries => {
    const w = Math.round(entries[0].contentRect.width)
    if (w && Math.abs(w - statsWidth) > 4) { statsFor = null; renderDataStats() }
})
function renderDataStats() {
    let box = $('data-stats')
    if (!box) {
        box = Object.assign(document.createElement('details'), { id: 'data-stats', open: false })
        box.append(Object.assign(document.createElement('summary'), { textContent: 'Data' }), Object.assign(document.createElement('div'), { className: 'p2-stats-body' }))
        // the splitter above it: drags the border between the tree and the statistics
        const split = Object.assign(document.createElement('div'), { id: 'splitter-stats', tabIndex: 0 })
        split.setAttribute('role', 'separator'); split.setAttribute('aria-orientation', 'horizontal'); split.setAttribute('aria-label', 'resize the statistics')
        const edBox = $('editor')
        const setStats = h => {
            const H = edBox.getBoundingClientRect().height
            edBox.style.setProperty('--stats-h', `${Math.round(Math.max(60, Math.min(H - 80, h)))}px`)
        }
        split.addEventListener('pointerdown', e => {
            e.preventDefault(); split.setPointerCapture(e.pointerId)
            const y0 = e.clientY, h0 = box.getBoundingClientRect().height
            if (!box.open) box.open = true
            const move = m => setStats(h0 - (m.clientY - y0))
            const up = ()=> { split.removeEventListener('pointermove', move); split.removeEventListener('pointerup', up) }
            split.addEventListener('pointermove', move); split.addEventListener('pointerup', up)
        })
        split.addEventListener('keydown', e => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { setStats(box.getBoundingClientRect().height + (e.key === 'ArrowUp' ? 20 : -20)); e.preventDefault() }
        })
        // a double click: back to the golden section (the CSS default)
        split.addEventListener('dblclick', ()=> edBox.style.removeProperty('--stats-h'))
        edBox.append(split, box)
        statsResize.observe(box.querySelector('.p2-stats-body'))
    }
    if (!ht || !ht.data || statsFor === ht.data) return
    const body = box.querySelector('.p2-stats-body')
    statsWidth = body.clientWidth - 24
    if (statsWidth <= 0) return   // collapsed: rendered when it opens (the observer)
    statsFor = ht.data
    const s = degreeStats(ht.data)
    const fmt = v => Number.isInteger(v) ? v.toLocaleString('en') : v.toLocaleString('en', { maximumFractionDigits: 2 })
    const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; for (const k of kids) if (k != null) x.append(k); return x }
    body.innerHTML = ''
    // the basic numbers: tiles, then mean / median / variance for all and the inner nodes
    const tiles = el('div', 'p2-stats-tiles')
    for (const [label, v] of [['nodes', s.nodes], ['leaves', s.leaves], ['inner nodes', s.inner], ['max depth', s.depth], ['max degree', s.max]])
        tiles.append(el('div', 'p2-stat', el('span', 'p2-stat-value', fmt(v)), el('span', 'p2-stat-label', label)))
    body.append(tiles, el('hr', 'p2-sep'))
    const table = el('table', 'p2-stats-table')
    table.append(el('tr', null, el('th'), el('th', null, 'all nodes'), el('th', null, 'inner nodes')))
    for (const [label, k] of [['mean degree', 'mean'], ['median degree', 'median'], ['degree variance', 'variance']])
        table.append(el('tr', null, el('td', null, label), el('td', null, fmt(s.all[k])), el('td', null, fmt(s.innerStats[k]))))
    body.append(table, el('hr', 'p2-sep'))
    // the histogram: a bar per bin, its height log(1 + count), a tooltip per bar
    const W = statsWidth, H = 140, padL = 30, padB = 22, padT = 6, n = s.bins.length, bw = (W - padL) / n
    const maxLog = Math.log10(1 + Math.max(...s.bins.map(b => b.count)))
    const y = c => H - padB - (maxLog ? Math.log10(1 + c) / maxLog : 0) * (H - padB - padT)
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'p2-hist'); svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', 'histogram of the node degrees (log scale): ' + s.bins.map(b => `${binLabel(b)}: ${b.count}`).join(', '))
    const add = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; svg.append(e); return e }
    // the recessive grid at the powers of ten, labeled at the left
    for (let v = 1; Math.log10(1 + v) <= maxLog + 1e-9; v *= 10) {
        const yv = y(v)
        add('line', { x1: padL, x2: W, y1: yv, y2: yv, class: 'p2-hist-grid' })
        add('text', { x: padL - 4, y: yv + 3, class: 'p2-hist-axis', 'text-anchor': 'end' }, v >= 1000 ? (v / 1000) + 'k' : String(v))
    }
    add('line', { x1: padL, x2: W, y1: H - padB, y2: H - padB, class: 'p2-hist-base' })
    const tip = el('div', 'p2-hist-tip'); tip.hidden = true
    s.bins.forEach((b, i) => {
        const label = binLabel(b)
        const x = padL + i * bw + 1, w = Math.max(1, bw - 2), top = y(b.count), h = H - padB - top
        // the bar, rounded at its data end (top), anchored to the baseline
        if (b.count) add('path', { d: `M${x},${H - padB} V${top + Math.min(3, h)} Q${x},${top} ${x + Math.min(3, w / 2)},${top} H${x + w - Math.min(3, w / 2)} Q${x + w},${top} ${x + w},${top + Math.min(3, h)} V${H - padB} Z`, class: b.hi === 0 ? 'p2-hist-bar leaves' : 'p2-hist-bar' })
        add('text', { x: x + w / 2, y: H - padB + 12, class: 'p2-hist-axis', 'text-anchor': 'middle' }, label)
        // the hit target: the whole column, larger than the bar
        const hit = add('rect', { x: padL + i * bw, y: padT, width: bw, height: H - padB - padT + 14, class: 'p2-hist-hit' })
        hit.addEventListener('pointerenter', ()=> {
            tip.textContent = `degree ${label}${b.hi === 0 ? ' (leaves)' : ''}:${b.count.toLocaleString('en')} node${b.count === 1 ? '' : 's'} (${(100 * b.count / s.nodes).toFixed(1)} %)`
            tip.hidden = false
            const r = hit.getBoundingClientRect(), br = body.getBoundingClientRect()
            tip.style.left = `${Math.min(br.width - 170, Math.max(0, r.left - br.left + r.width / 2 - 85))}px`
            tip.style.top = `${r.top - br.top - 26}px`
        })
        hit.addEventListener('pointerleave', ()=> { tip.hidden = true })
    })
    body.append(el('div', 'p2-hist-title', 'degrees (number of children), log scale'), svg, tip)
    // the members: the unique names in the nodes' data objects
    const members = el('table', 'p2-members')
    // numbers: from 100 on whole, below with 2 decimals (3 significant below 1), from 100k
    // compact (1.2M); the exact value in the tooltip
    const num = v => {
        const a = Math.abs(v)
        const t = el('td', null, a >= 1e5 ? v.toLocaleString('en', { notation: 'compact', maximumSignificantDigits: 3 })
            : a >= 100 ? v.toLocaleString('en', { maximumFractionDigits: 0 })
            : a >= 1 || a === 0 ? v.toLocaleString('en', { maximumFractionDigits: 2 })
            : v.toLocaleString('en', { maximumSignificantDigits: 3 }))
        t.title = String(v)
        return t
    }
    // the small histogram: no labels, the bar heights log(1 + count) like the big one; the
    // range and the scale in the tooltip
    const mini = h => {
        const td = el('td', 'p2-mini-cell'), w = 64, hh = 16, bw = w / h.bins.length
        const svgM = document.createElementNS(NS, 'svg')
        svgM.setAttribute('viewBox', `0 0 ${w} ${hh}`); svgM.setAttribute('class', 'p2-mini'); svgM.setAttribute('aria-hidden', 'true')
        const top = Math.log10(1 + Math.max(...h.bins))
        h.bins.forEach((c, i) => {
            if (!c) return
            const bh = Math.max(1, Math.log10(1 + c) / top * hh)
            const r = document.createElementNS(NS, 'rect')
            for (const [k, v] of Object.entries({ x: i * bw + .5, y: hh - bh, width: Math.max(.5, bw - 1), height: bh })) r.setAttribute(k, v)
            svgM.append(r)
        })
        td.title = `${h.min.toLocaleString('en')} – ${h.max.toLocaleString('en')}, bins ${h.log ? 'over log(1 + value)' : 'linear'}, heights log(1 + count)`
        // the mark: how the values are binned (the heights are log in every histogram)
        td.append(el('span', 'p2-mini-row', svgM, el('span', 'p2-mini-mark', h.log ? 'log' : 'lin')))
        return td
    }
    members.append(el('tr', null, ...['member', 'nodes', 'type', 'mean', 'median', 'variance', ''].map(h => el('th', null, h))))
    for (const mb of s.members)
        members.append(el('tr', null, el('td', null, mb.name), el('td', null, `${fmt(mb.count)} (${(100 * mb.count / s.nodes).toFixed(mb.count === s.nodes ? 0 : 1)} %)`), el('td', 'p2-members-types', mb.types.join(', ')),
            ...(mb.num ? [num(mb.num.mean), num(mb.num.median), num(mb.num.variance), mini(mb.hist)] : [el('td'), el('td'), el('td'), el('td')])))
    body.append(el('div', 'p2-members-title',`members of the node data (${s.members.length} unique)`), members)
}

function refresh() {
    const { schema, value } = treeSchemaAndValue()
    if (!editor) {
        editor = createTreeEditor($('editor'), {
            schema, value,
            actions: entryActions,
            leadActions: entryLeadActions,
            badge: entryBadge,
            nameMark: changedMark,
            open: n => n.depth < 0,                   // (every entry closed at the start)
            codeEditor: monacoCodeEditor(monaco),
            onChange: onEdit,
            // focus + context: the selected row's details beside the editor, with the
            // override chain of its value (the default the details' chain shows: no
            // default badge in the rows)
            detailsPanel: $('details'),
            detailsSummary: chainPath,
            // the option's path without the entry (interaction.highlight.node); an entry its name
            // (a break possible after every dot: a long path wraps at its parts)
            detailsTitle: n => n.path.length > 1 ? n.path.slice(1).join('.​') : String(n.key),
            // New / Move to, then the override chain
            details: chainView,
            // the colors explained, at the very end of every row's details
            detailsFooter: legendView,
            defaultBadge: false,
        })
        window.editor = editor
        filterSection()
    }
    else editor.setSchema(schema, value)
    renderDataStats()                             // (below the tree; computed again for a new tree only)
}
// "show inactive" (above the tree and in the details' values): one switch for both; the
// editor draws again, with it the details
function setShowInactive(on) {
    const c = $('show-inactive')
    if (c) c.checked = on
    editor.setShowInactive(on)
}
// above the tree: a filter by name (the object-tree-editor's setFilter): the matches with
// their parents, or with the checkbox only the matches, each named by its path
function filterSection() {
    const input = Object.assign(document.createElement('input'), { type: 'search', placeholder: 'filter by name', spellcheck: false })
    input.setAttribute('aria-label', 'filter the tree by name')
    const flat = Object.assign(document.createElement('input'), { type: 'checkbox' })
    const apply = ()=> editor.setFilter(input.value, { flat: flat.checked })
    input.addEventListener('input', apply)
    input.addEventListener('keydown', e => { if (e.key === 'Escape' && input.value) { input.value = ''; apply(); e.stopPropagation() } })
    flat.addEventListener('change', apply)
    const label = Object.assign(document.createElement('label'), { title: 'only the matching nodes, each named by its path (a.b.c), without their parents' })
    label.append(flat, ' only matches')
    // the values a typed option keeps for its other types (layout.inactive, ...: a type
    // switch keeps them; no effect): shown greyed, editable
    const inactive = Object.assign(document.createElement('input'), { type: 'checkbox', id: 'show-inactive' })
    inactive.addEventListener('change', ()=> setShowInactive(inactive.checked))
    const kept = Object.assign(document.createElement('label'), { title: 'the values a typed option (layout, start, projection, click action, ...) keeps for its other types: a type switch keeps them, switching back brings them back; they have no effect' })
    kept.append(inactive, ' show inactive')
    // every option an entry could set, also those it does not set (muted; a value set
    // there goes into the entry)
    const unset = Object.assign(document.createElement('input'), { type: 'checkbox', id: 'show-options' })
    unset.addEventListener('change', ()=> editor.setShowUnset(unset.checked))
    const options = Object.assign(document.createElement('label'), { title: 'every option an entry could set, also those it does not set (muted rows with the default); a value set there goes into the entry' })
    options.append(unset, ' show options')
    // below the field, on the left: every node opened / closed
    const tool = (text, title, fn) => { const b = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-tree-tool', textContent: text, title }); b.onclick = fn; return b }
    const tools = Object.assign(document.createElement('div'), { className: 'p2-tree-tools' })
    // (defaults and Result stay as they are: closed unless opened by hand)
    const skip = p => p.length === 1 && (p[0] === 'defaults' || p[0] === 'Result')
    tools.append(tool('Expand all', 'open every node of the entries (their groups and values); defaults and Result stay closed', ()=> editor.expandAll({ skip })),
                 tool('Expand objects', 'open the entries and their objects, without the values: every node opened, then the values hidden; defaults and Result stay closed', ()=> { editor.expandAll({ skip }); editor.collapseLeaves() }),
                 tool('Expand to leaves', 'every value an entry sets shown, with the path to it: only the nodes with a value below them opened; defaults and Result stay closed', ()=> editor.expandToLeaves({ skip })),
                 tool('Collapse all', 'close every node: only the entries remain', ()=> editor.collapseAll()),
                 tool('Collapse leaves', 'close the nodes that hold only values: the values go, the groups above them stay open', ()=> editor.collapseLeaves()))
    const box = Object.assign(document.createElement('div'), { id: 'tree-filter' })
    // (the second line: Expand / Collapse all on the left, show inactive / show options right-aligned)
    // (show inactive / show options together, right-aligned, also when the line wraps)
    const switches = Object.assign(document.createElement('span'), { className: 'p2-tree-switches' })
    switches.append(kept, options)
    tools.append(switches)
    box.append(input, label, tools)
    $('editor').prepend(box)
}
// an edit of an entry: a preset keeps it as its patch (the difference to the preset), an
// own entry as its overlay; all in the URL. A value replaced or added in
// an enabled entry (and not overridden) goes in by configure, the rest by reconfigure
// (docs/dev/PLAYGROUND-2.md, 6.1)
function onEdit(patch) {
    const [name, ...path] = patch.path
    if (name === 'Result' || name === 'defaults') return
    const list = entries(), i = list.findIndex(x => x.name === name), e = list[i]
    if (!e) return
    const what = `${patch.op} ${patch.path.join('.')}`
    if (!path.length) {                                       // the entry itself: the row's −
        if (patch.op !== 'remove') return
        list.splice(i, 1)
        saveEntries(list); applyStack(`− ${name}`); presetMenu()
        return
    }
    const v = editor.value[name]
    if (isPreset(e)) { const d = diff(v, presetOverlay(e)); if (d) e.patch = d; else delete e.patch }
    else e.overlay = serial(v)
    saveEntries(list)
    const direct = (patch.op === 'replace' || patch.op === 'add') && e.enabled !== false
        && !path.some(k => typeof k === 'number') && !overriddenBy(name, path)
    if (direct) applyValue(path, patch.value, what)
    else applyStack(what)
}
// A button that cannot act now: aria-disabled instead of disabled (a disabled button gets
// no mouse events in some browsers, so its tooltip with the reason never showed), looks
// off (.p2-off), a click does nothing; the reason stays its title.
function offButton(b, off, why) {
    if (!off) return b
    b.setAttribute('aria-disabled', 'true')
    b.classList.add('p2-off')
    b.onclick = e => { e.preventDefault(); e.stopPropagation() }
    if (why) b.title = why
    return b
}

// --- Move here / Merge: an option from one entry into another (the override chain) ----------
// The override chain lists every level (the defaults, every entry of the stack); its second
// column has the buttons. The source: the entry of the selected row when it sets the
// option, else (defaults, Result, an entry that does not set it) the entry whose value is
// used, else the default (copied, nothing taken out). A level that does not set it:
// Move here (into it, out of the source). A level that sets it: Merge (the source's values
// added where it has none, then out of the source); a merge never overwrites: a value both
// set differently is a conflict, and then Merge is not possible (its tooltip names them).
const cloneTree = v => isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneTree(x)])) : v
const setAt = (o, path, v) => { let t = o; for (const k of path.slice(0, -1)) t = isPlain(t[k]) ? t[k] : (t[k] = {}); t[path[path.length - 1]] = v; return o }
const deleteAt = (o, path) => {
    const stack = [o]
    for (const k of path.slice(0, -1)) { const t = stack[stack.length - 1][k]; if (!isPlain(t)) return o; stack.push(t) }
    delete stack[stack.length - 1][path[path.length - 1]]
    for (let i = stack.length - 1; i > 0; i--) if (!Object.keys(stack[i]).length) delete stack[i - 1][path[i - 1]]   // empty parents go too
    return o
}
// an entry's overlay replaced by next: a preset keeps the difference as its patch (a key
// taken out: UNSET), an own entry the overlay itself
function storeOverlay(e, next) {
    if (isPreset(e)) { const d = diff(next, presetOverlay(e)); if (d) e.patch = d; else delete e.patch }
    else e.overlay = serial(next)
}
// the entry sets the path itself (its overlay has a value there)
const setsIt = (e, path) => !!e && at(overlayOf(e), path) !== undefined
// the paths where a merge of source into target would overwrite: both set a value there,
// differently (two objects are merged member by member)
function mergeConflicts(target, source, path = []) {
    if (isPlain(target) && isPlain(source))
        return Object.keys(source).flatMap(k => k in target ? mergeConflicts(target[k], source[k], [...path, k]) : [])
    return same(target, source) ? [] : [path]
}
// source added to target where target has nothing (target's values stay)
const mergeKeep = (target, source) => {
    if (!isPlain(target) || !isPlain(source)) return target
    const out = Object.assign({}, target)
    for (const [k, v] of Object.entries(source)) out[k] = k in out ? mergeKeep(out[k], v) : v
    return out
}
// the option's value out of the source entry: it no longer sets it (an own entry: gone; a
// preset: its edit gone, its own value marked UNSET, test/config.js applyUnset)
function takeOut(e, path) { storeOverlay(e, deleteAt(cloneTree(overlayOf(e)), path)) }
// into target: the value (Move here) or merged (Merge); out of the source unless it is the default
function moveInto(sourceName, targetName, path, merge) {
    const list = entries()
    const from = list.find(x => x.name === sourceName), to = list.find(x => x.name === targetName)
    if (!to) return
    const value = from ? at(overlayOf(from), path) : at(hyt.defaults(), path)
    if (value === undefined) return
    const next = cloneTree(overlayOf(to))
    if (merge) {
        const old = at(next, path)
        if (mergeConflicts(old, value).length) return                  // (the button is off then)
        setAt(next, path, serial(mergeKeep(old, value)))
    } else setAt(next, path, serial(value))
    storeOverlay(to, next)
    if (from) takeOut(from, path)
    saveEntries(list)
    applyStack(`${merge ? 'merge' : 'move'} ${sourceName}.${path.join('.')} → ${targetName}`)
    setTimeout(()=> editor.reveal([targetName, ...path]), 200)
}
// a copy into target (Create here): the source's value (or the default), the source unchanged
function createIn(sourceName, targetName, path) {
    const list = entries()
    const from = sourceName && list.find(x => x.name === sourceName), to = list.find(x => x.name === targetName)
    if (!to) return
    const value = from ? at(overlayOf(from), path) : at(hyt.defaults(), path)
    if (value === undefined) return
    storeOverlay(to, setAt(cloneTree(overlayOf(to)), path, serial(value)))
    saveEntries(list)
    applyStack(`create ${targetName}.${path.join('.')}`)
    setTimeout(()=> editor.reveal([targetName, ...path]), 200)
}
// the source of the chain's buttons (see above): an entry's name, or 'defaults'
function chainSource(name, path) {
    const own = ctx.list.find(e => e.name === name)
    if (setsIt(own, path)) return name
    const setters = ctx.list.filter(e => e.enabled !== false && setsIt(e, path))
    return setters.length ? setters[setters.length - 1].name : 'defaults'
}
// the button of a level in the chain (second column): none for the defaults and the source
// itself; Move here where the level does not set it; Merge where it does (off with the
// conflicts as the reason)
function chainButton(who, source, path) {
    if (who === 'defaults' || who === source) return null
    const e = ctx.list.find(x => x.name === who)
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-chain-btn' })
    const from = source === 'defaults' ? 'the default' : source
    if (!setsIt(e, path) && !setIn(who, path)) {
        // Create here: a copy (the source keeps it); Move here: out of the source (the
        // default: copied, so Move here only when an entry is the source)
        const create = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-chain-btn', textContent: 'Create here',
            title: `${path.join('.')} copied into ${who} with ${from}'s value (${from} keeps it)` })
        create.onclick = ()=> createIn(source === 'defaults' ? null : source, who, path)
        const wrap = document.createElement('span'); wrap.className = 'p2-chain-btns'
        if (source !== 'defaults') {
            b.textContent = 'Move here'
            b.title = `${path.join('.')} into ${who}, out of ${from}`
            b.onclick = ()=> moveInto(source, who, path, false)
            wrap.append(b)
        }
        wrap.append(create)
        return wrap
    }
    b.textContent = 'Merge'
    const sv = source === 'defaults' ? at(hyt.defaults(), path) : at(overlayOf(ctx.list.find(x => x.name === source)), path)
    const tv = at(overlayOf(e), path)
    const conflicts = tv === undefined ? [[]] : mergeConflicts(tv, sv)
    // (off: the button says how many conflicts, its tooltip which)
    if (conflicts.length) { b.textContent = `${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'}`; b.classList.add('p2-conflict') }
    if (conflicts.length) return offButton(b, true, tv === undefined
        ? `not possible: ${who} sets ${setIn(who, path).at.join('.')} (on the way to ${path.join('.')}); a merge would overwrite it`
        : `not possible: a merge would overwrite what ${who} sets: ${conflicts.map(c => [...path, ...c].join('.')).join(', ')}`)
    b.title = `${from}'s ${path.join('.')} added to ${who}'s where it has none (nothing overwritten), then out of ${from}`
    b.onclick = ()=> moveInto(source === 'defaults' ? null : source, who, path, true)
    return b
}

// one value by configure: its overlay with the modes resolved (playground/options.js)
function applyValue(path, value, what) {
    const o = {}
    let t = o
    for (const k of path.slice(0, -1)) t = t[k] = {}
    t[path[path.length - 1]] = value
    const t0 = performance.now()
    const effect = ht.configure(O.resolveNamed(o))
    const ms = performance.now() - t0
    log('configure', `${what} → ${effect} (${ms.toFixed(0)} ms)`)
    status(`configure → ${effect}`)
    scheduleRefresh()
}
// the editor drawn again (Result, the badges) once the pointer is up: a redraw while a
// slider is dragged would end the drag
let refreshTimer = null, pointerDown = false, refreshPending = false
// only a slider holds the redraw back: a pointerdown on a select (its native list) or a
// button often has no pointerup at the document, and the editor stayed stale (the
// entries' buttons with old positions)
document.addEventListener('pointerdown', e => { pointerDown = !!(e.target && e.target.matches && e.target.matches('input[type=range]')) }, true)
const pointerEnd = ()=> { if (!pointerDown) return; pointerDown = false; if (refreshPending) scheduleRefresh() }
for (const t of ['pointerup', 'pointercancel', 'change']) document.addEventListener(t, pointerEnd, true)
window.addEventListener('blur', pointerEnd)
function scheduleRefresh() {
    refreshPending = true
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(()=> { if (pointerDown) return; refreshPending = false; refresh() }, 150)
}

// --- ribbon: the data -------------------------------------------------------------
const saveParams = ()=> history.replaceState(null, '', '?' + params.toString())
// new data (the source, its parameters, the initialization): setModel, a new tree
function reloadData(what) {
    saveParams()
    const t0 = performance.now()
    ht.api.setModel(stack()).then(()=> { refresh(); log('setModel', `${what} (${(performance.now() - t0).toFixed(0)} ms)`); status(what) })
}
// the Data card: the sources as a list, grouped by their label's prefix (the generators, the
// files, an application's data under its name; the label shown without it), the one in use
// marked; below it the generator's parameters and what the source loads along
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SOURCE_GROUPS = [['generators', /^Generator:\s*/], ['files', /^File:\s*/],
    ...(APP.name && APP.sources ? [[APP.name, new RegExp('^' + escapeRe(APP.name) + ':\\s*')]] : [])]
const sourceLabel = value => { const s = CFG.SOURCES.find(s => s[0] === value); return s ? SOURCE_GROUPS.reduce((l, [, re]) => l.replace(re, ''), s[1]) : value }
// (SOURCES' fourth member: { nodes, doc }; a file's node count, what it is as the tooltip)
const sourceInfo = value => ((CFG.SOURCES.find(s => s[0] === value) || [])[3]) || {}
// a generator's node count from its parameters (test/config.js: the generators' shapes)
const genNodes = (gen, p) => {
    const n = k => Number(p[k])
    switch (gen) {
        case 'nTree':    { let s = 0; for (let i = 0; i <= n('depth'); i++) s += Math.pow(n('childs'), i); return s }
        case 'star':     return n('n')
        case 'path':     return n('n')
        case 'deepStar': return n('arms') * (n('depth') + 1) + 1
        case 'fan':      return 2 + n('n') + Math.pow(2, n('depth') + 1) - 1
    }
}
const genDefaults = gen => Object.fromEntries((GEN_PARAMS[gen] || []).map(([key, , , , dflt]) => [key, dflt]))
// the node count shown beside a source: a file's from SOURCES, a generator's from the
// parameters (the chosen one's, else its defaults)
function sourceNodes(value) {
    const gen = genOf(value)
    if (!gen) return sourceInfo(value).nodes
    const p = Object.assign(genDefaults(gen), pending && pending.value === value ? pending.params : {})
    return genNodes(gen, p)
}
const fmtNodes = n => n === undefined ? '' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
const sourceList = $('source-list')
for (const [group, re] of SOURCE_GROUPS) {
    const items = CFG.SOURCES.filter(([, label]) => re.test(label))
    if (!items.length) continue
    sourceList.append(Object.assign(document.createElement('div'), { className: 'p2-source-group', textContent: group }))
    for (const [value] of items) {
        // the name on the left, the node count right-aligned
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-source', title: sourceInfo(value).doc || '' })
        b.append(Object.assign(document.createElement('span'), { className: 'p2-source-name', textContent: sourceLabel(value) }),
                 Object.assign(document.createElement('span'), { className: 'p2-source-nodes' }))
        b.dataset.value = value
        sourceList.append(b)
    }
}
// the parameters of a generator (playground 1's data section)
const GEN_PARAMS = {
    nTree:    [['depth', 'depth', 1, 14, 10], ['childs', 'children', 1, 8, 2]],   // (the defaults: test/config.js's)
    star:     [['n', 'nodes', 2, 5000, 250]],
    path:     [['n', 'nodes', 2, 2000, 50]],
    deepStar: [['arms', 'arms', 1, 12, 4], ['depth', 'arm depth', 1, 200, 30]],
    fan:      [['n', 'fan', 2, 2000, 100], ['depth', 'binary depth', 1, 12, 3]],
}
const GEN_KEYS = ['depth', 'childs', 'n', 'arms']
// the choice in the card, applied by OK: the source, a generator's parameters, the
// presets of the source (SOURCES' third member) ticked to be loaded along
let pending = null
const genOf = value => value.startsWith('gen:') ? value.slice(4) : null
// the presets of a source ticked at first: per level the alternative the stack has (the
// source in use: e.g. the ball view chosen), else its first
// (the source in use: the stack's entries that are on; another source: per level the first
// alternative, a level whose first is off at first (the phone) none)
const alongOf = value => {
    const inUse = value === sourceValue()
    const on = new Set(inUse ? entries().filter(e => e.enabled !== false).map(e => e.name) : [])
    return new Set(sourceLevels(value).map(l => inUse ? (l.find(e => on.has(e.name)) || {}).name : l[0].enabled === false ? undefined : l[0].name).filter(Boolean))
}
function resetPending() {
    const value = sourceValue()
    pending = { value, params: Object.fromEntries(GEN_KEYS.filter(k => params.has(k)).map(k => [k, params.get(k)])),
                along: alongOf(value) }
}
function choosePending(value) {
    if (pending.value === value) return
    pending = { value, params: value === sourceValue() ? Object.fromEntries(GEN_KEYS.filter(k => params.has(k)).map(k => [k, params.get(k)])) : {},
                along: alongOf(value) }
    renderDataCard()
}
// the Data button names the source in use
function dataButton() {
    const label = sourceLabel(sourceValue())
    $('data-btn').textContent = `Data: ${label.replace(/\s*\(.*$/, '')} ▾`
    $('data-btn').title = label
}
// the list marks the choice (and the source in use); below the line the choice's
// parameters or presets, OK at the bottom right
function renderDataCard() {
    for (const b of sourceList.querySelectorAll('.p2-source')) {
        b.classList.toggle('active', b.dataset.value === pending.value)
        b.classList.toggle('in-use', b.dataset.value === sourceValue())
        b.querySelector('.p2-source-nodes').textContent = fmtNodes(sourceNodes(b.dataset.value))
    }
    const box = $('source-params'); box.innerHTML = ''
    for (const [key, label, min, max, dflt] of GEN_PARAMS[genOf(pending.value)] || []) {
        if (pending.params[key] === undefined) pending.params[key] = String(dflt)
        const input = Object.assign(document.createElement('input'), { type: 'number', min, max, value: pending.params[key] })
        input.oninput = ()=> {
            pending.params[key] = input.value
            // (the node count in the list follows the parameters)
            const b = sourceList.querySelector(`.p2-source[data-value="${CSS.escape(pending.value)}"] .p2-source-nodes`)
            if (b) b.textContent = fmtNodes(sourceNodes(pending.value))
        }
        input.onkeydown = e => { if (e.key === 'Enter') applyPending() }
        const l = document.createElement('label'); l.append(label + ' ', input); box.append(l)
    }
    const levels = sourceLevels(pending.value), along = levels.flat()
    if (along.length) {
        box.append(Object.assign(document.createElement('div'), { className: 'p2-source-note', textContent: 'presets of this data:' }))
        // a line per level; its alternatives side by side: ticking one takes the others of
        // the level off (one at a time), ticking it off leaves the level out
        for (const level of levels) {
            const line = Object.assign(document.createElement('div'), { className: 'p2-source-level' })
            // (the first alternative by its full name, the others without the dot segments
            // they share with it: highlight.cell | marker, app.view.rect | disk | ball)
            const shared = level.length < 2 ? 0 : (()=> {
                const parts = level.map(e => e.name.split('.'))
                let k = 0
                while (k < parts[0].length - 1 && parts.every(p => p.length > k + 1 && p[k] === parts[0][k])) k++
                return k
            })()
            const shown = (e, i)=> i === 0 || !shared ? e.name : e.name.split('.').slice(shared).join('.')
            const boxes = level.map((e, i) => {
                // (a level of alternatives: radio buttons, one at a time; a single preset: a checkbox)
                const c = Object.assign(document.createElement('input'), { type: level.length > 1 ? 'radio' : 'checkbox', checked: pending.along.has(e.name) })
                if (level.length > 1) c.name = 'p2-source-level-' + levels.indexOf(level)
                c.onchange = ()=> {
                    if (c.checked) for (const o of level) if (o !== e) pending.along.delete(o.name)
                    c.checked ? pending.along.add(e.name) : pending.along.delete(e.name)
                    boxes.forEach((b, i)=> { b.checked = pending.along.has(level[i].name) })
                    dataActions(along)
                }
                const l = Object.assign(document.createElement('label'), { className: 'p2-source-preset', title: JSON.stringify(e) + (level.length > 1 ? ' (one of ' + level.map(o => o.name).join(', ') + ')' : '') })
                l.append(c, ' ' + shown(e, i))
                line.append(l)
                return c
            })
            box.append(line)
        }
    } else if (!genOf(pending.value)) box.append(Object.assign(document.createElement('div'), { className: 'p2-source-note', textContent: 'no presets with this data' }))
    dataActions(along)
}
// the card's buttons: with presets ticked Show with current presets (the stack as it is),
// Add to / Replace current presets; with presets but none ticked Keep current presets;
// without presets OK
function dataActions(along) {
    const ticked = along.some(e => pending.along.has(e.name))
    $('data-ok').hidden = ticked
    $('data-ok').textContent = along.length ? 'Keep current presets' : 'OK'
    $('data-add').hidden = $('data-replace').hidden = $('data-current').hidden = !ticked
}
// OK / Replace / Add: the choice applied (a new tree only when something changed), the
// card closed. mode 'replace': the ticked presets of the source replace the stack;
// 'add': they join it (an entry of the same name is replaced in place, the others are
// appended). None ticked (or none with the source): the stack stays, without the
// presets of the source before.
function applyPending(mode = 'replace') {
    const before = sourceValue(), value = pending.value
    const kind = value.slice(0, value.indexOf(':')), v = value.slice(kind.length + 1)
    const sameParams = GEN_KEYS.every(k => (params.get(k) || undefined) === pending.params[k])
    const list = entries()
    // per level with a ticked alternative: all its alternatives as entries, the ticked one
    // on, the others off (one group); a level without one left out; in the source's order.
    // Dropped: every alternative of the source before
    const ticked = expandLevels(sourceLevels(value), pending.along)
    const drop = new Set(sourceLevels(before).flat().map(e => e.name))
    // add: a level's entries take the place of the stack's entries of that level (the
    // first of them; the ball view chosen: rect, disk and ball where the rectangle was),
    // the others are appended
    const added = () => {
        const out = [], placed = new Set()
        for (const e of list) {
            const t = ticked.find(t => t.name === e.name)
            if (!t) { out.push(e); continue }
            const level = sourceLevels(value).find(l => l.some(x => x.name === e.name))
            const block = ticked.filter(x => level.some(y => y.name === x.name))
            if (!block.some(x => placed.has(x.name))) { out.push(...block); block.forEach(x => placed.add(x.name)) }
        }
        return out.concat(ticked.filter(t => !placed.has(t.name)))
    }
    // ('current': the data with the stack exactly as it is, the source's presets ignored)
    const next = mode === 'current' ? list : !ticked.length ? list.filter(e => !drop.has(e.name)) : mode === 'add' ? added() : ticked
    const sameStack = JSON.stringify(next) === JSON.stringify(list)
    $('data-card').hidden = true
    if (value === before && sameParams && sameStack) return
    for (const k of ['gen', 'file', ...GEN_KEYS]) params.delete(k)
    params.set(kind, v)
    for (const [k, x] of Object.entries(pending.params)) if (GEN_PARAMS[genOf(value)]) params.set(k, x)
    if (value !== before) params.set('labels', kind === 'gen' && v !== 'fan' ? '1' : 'name')
    if (!sameStack) saveEntries(next)
    dataButton()
    reloadData(sourceLabel(value) + (kind === 'gen' ? ' ' + Object.entries(pending.params).map(([k, x]) => `${k} ${x}`).join(', ') : ''))
}
$('data-ok').onclick = ()=> applyPending('replace')
$('data-replace').onclick = ()=> applyPending('replace')
$('data-add').onclick = ()=> applyPending('add')
$('data-current').onclick = ()=> applyPending('current')
// opening the card starts from the source in use (before the cards' own handler opens it)
$('data-btn').addEventListener('click', ()=> { if ($('data-card').hidden) { resetPending(); renderDataCard() } })
for (const b of sourceList.querySelectorAll('.p2-source')) b.onclick = ()=> choosePending(b.dataset.value)
dataButton()

// the cards of the ribbon (Init, API): one open at a time, closed by a press outside
for (const b of document.querySelectorAll('#ribbon [data-card]')) b.addEventListener('click', e => {
    const card = $(b.dataset.card), open = card.hidden
    for (const c of document.querySelectorAll('#ribbon .card')) c.hidden = true
    card.hidden = !open
    e.stopPropagation()
})
document.addEventListener('pointerdown', e => { if (!e.target.closest('#ribbon .menu')) for (const c of document.querySelectorAll('#ribbon .card')) c.hidden = true })

// the initialization callbacks of the data parameters into the running tree (configure:
// the effects tree and lang, docs/dev/LIVE-UPDATES.md): the same data, the view stays.
// (reconfigure would not see them: closures over the parameters with the same source
// text count as unchanged.) Without a callback the library's default comes back.
function reinitData(what) {
    saveParams()
    const d = CFG.dataOverlay(params, '../test/'), lib = hyt.coreDefaults()
    const t0 = performance.now()
    const effect = ht.configure({
        data: { initBFS: (d.data && d.data.initBFS) || lib.data.initBFS },
        lang: { initBFS: (d.lang && d.lang.initBFS) || lib.lang.initBFS },
    })
    log('configure', `${what} → ${effect} (${(performance.now() - t0).toFixed(0)} ms)`)
    status(`configure → ${effect}`)
    scheduleRefresh()
}
// Init: what the initialization callbacks give the nodes (data parameters)
function initCard() {
    const card = $('init-card'); card.innerHTML = '<h3>Initialization</h3><p>What dataInitBFS and langInitBFS give the nodes (into the running tree: the view stays).</p>'
    const check = (key, label, on, off, value = '1') => {
        const c = Object.assign(document.createElement('input'), { type: 'checkbox', checked: params.get(key) === value || (key === 'labels' && params.get('labels') === 'name') })
        c.onchange = ()=> { c.checked ? params.set(key, on) : off ? params.set(key, off) : params.delete(key); reinitData(`${label} ${c.checked ? 'on' : 'off'}`) }
        const l = document.createElement('label'); l.append(c, ' ' + label); card.append(l)
    }
    check('labels', 'labels', params.get('file') || params.get('gen') === 'fan' ? 'name' : '1')
    check('multiline', 'multi-line labels', '1')
    check('values', 'example values (n.data.value 1..100)', '1')
    const icons = Object.assign(document.createElement('input'), { type: 'range', min: 0, max: 100, step: 5,
        value: params.get('icons') === '1' ? (params.get('iconPercent') || '100') : '0' })
    icons.onchange = ()=> {
        const v = +icons.value
        if (v === 0) { params.delete('icons'); params.delete('iconPercent') } else { params.set('icons', '1'); v === 100 ? params.delete('iconPercent') : params.set('iconPercent', String(v)) }
        reinitData(`icons ${v} %`)
    }
    const l = document.createElement('label'); l.append('icons for ', icons, ' % of the nodes'); card.append(l)
}
initCard()

// Add preset: the library's, the application's (APP.presets), or a new own entry
// (empty; + adds the options it sets), at the end of the stack (it wins)
const NEW_OWN = '\u0000own'
// the application's presets in its groups (APP.presetGroups: [[label, name => boolean]],
// the first that takes a name); a preset in none of them under "application"
const APP_GROUPS = (APP.presetGroups || []).map(([label, f]) => ['application: ' + label, f])
const appGroups = names => {
    const out = APP_GROUPS.map(([label])=> [label, []]), rest = []
    for (const n of names) { const i = APP_GROUPS.findIndex(([, f])=> f(n)); (i < 0 ? rest : out[i][1]).push(n) }
    return [...out, ['application', rest]]
}
// a card like Data: the presets as a list in groups (a preset already in the stack
// dimmed), a click adds it and closes the card; the doc of a preset as its tooltip
function presetMenu() {
    const box = $('preset-list'); box.innerHTML = ''
    const names = CFG.presetNames(), taken = new Set(entries().map(e => e.name))
    const item = (value, text, title, disabled) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-source', textContent: text, title })
        b.onclick = ()=> addPreset(value)
        offButton(b, disabled, title)
        box.append(b)
    }
    item(NEW_OWN, 'new own entry', 'an empty entry of your own after the selected entry, or at the end of the stack (+ adds the options it sets)', false)
    for (const [label, list] of [['library', names.library], ...appGroups(names.app)]) {
        if (!list.length) continue
        box.append(Object.assign(document.createElement('div'), { className: 'p2-source-group', textContent: label }))
        for (const n of list) item(n, n, taken.has(n) ? `not available: ${n} is already in the stack (a preset can be in it once; edit it there, or add a new own entry)` : plainDoc(entryDoc({ name: n })), taken.has(n))
    }
}
function addPreset(name) {
    const list = entries()
    let e = { name }
    if (name === NEW_OWN) {
        let k = 1
        while (list.some(x => x.name === `own ${k}`)) k++
        name = `own ${k}`
        e = { name, own: true, overlay: {} }
    }
    // after the entry of the selected row (any row of it); none selected (or defaults,
    // Result): at the end of the stack
    const sel = editor && editor.selected, at = sel ? list.findIndex(x => x.name === sel[0]) : -1
    if (at < 0) list.push(e)
    else list.splice(at + 1, 0, e)
    saveEntries(list)
    $('preset-card').hidden = true
    applyStack(`+ ${name}` + (at < 0 ? '' : ` after ${list[at].name}`))
    presetMenu()
    setTimeout(()=> editor.reveal([name], { select: true }), 200)    // selected: the next one goes after it
}
// (rebuilt when the card opens: what the stack holds now)
$('preset-btn').addEventListener('click', ()=> { if ($('preset-card').hidden) presetMenu() })
presetMenu()

// API: the calls of ht.api; a call with parameters gets a tree editor for them (their
// schema: kinds, bounds, defaults), the button calls it with the values there
const findNode = key => ht.data && ht.data.descendants().find(n =>
    (n.precalc && n.precalc.label === key) || (n.data && (n.data.name === key || String(n.data.id) === key)) || `#${n.mergeId}` === key)
const nodeParam = { type: 'object', properties: { node: { type: 'string', default: 'Node 5', description: 'a node by its label, its name, or #mergeId' } }, required: ['node'] }
const withNode = fn => v => { const n = findNode(v.node); if (!n) throw new Error(`no node "${v.node}"`); return fn(n) }
const API = [
    { name: 'gotoHome' },
    { name: 'gotoStart' },
    { name: 'gotoOverview', call: v => ht.api.gotoOverview(v), params: { type: 'object', properties: {
        nodes:  { type: 'integer', minimum: 10, maximum: 2000, default: 300, description: 'the heaviest inner nodes the view is fitted to' },
        fill:   { type: 'number', minimum: .5, maximum: 1, multipleOf: .01, default: .95, description: 'the radius the branches reach' },
        rounds: { type: 'integer', minimum: 1, maximum: 12, default: 6, description: 'alternations of P and λ' },
    }, required: ['nodes', 'fill', 'rounds'] } },
    { name: 'goto', call: v => ht.api.goto(v.P, v.λ), params: { type: 'object', properties: {
        P: { type: 'object', properties: { re: { type: 'number', minimum: -.99, maximum: .99, multipleOf: .01 }, im: { type: 'number', minimum: -.99, maximum: .99, multipleOf: .01 } }, required: ['re', 'im'], description: 'the translation' },
        λ: { type: ['number', 'null'], minimum: .01, maximum: 1, multipleOf: .01, description: 'the zoom; off: as it is' },
    }, required: ['P', 'λ'] } },
    { name: 'gotoλ', call: v => ht.api.gotoλ(v.λ), params: { type: 'object', properties: {
        λ: { type: 'number', minimum: .01, maximum: 1, multipleOf: .01, default: .25 } }, required: ['λ'] } },
    { name: 'gotoNode',        call: withNode(n => ht.api.gotoNode(n)),        params: nodeParam },
    { name: 'select',          call: withNode(n => ht.api.select(n)),          params: nodeParam },
    { name: 'deselect',        call: withNode(n => ht.api.deselect(n)),        params: nodeParam },
    { name: 'toggleSelection', call: withNode(n => ht.api.toggleSelection(n)), params: nodeParam },
    { name: 'clearSelection' },
    { name: 'selectQuery', call: v => ht.api.selectQuery(v.query, v.prop), params: { type: 'object', properties: {
        query: { type: 'string', default: 'Node 1', description: 'the text to find' },
        prop:  { enum: ['name', 'label'], default: 'name' },
    }, required: ['query', 'prop'] } },
]
function apiCard() {
    const card = $('api-card'); card.innerHTML = '<h3>API</h3>'
    for (const f of API) {
        // one framed box per call: a blue row with the call's button, right-aligned, then
        // its parameters (a tree editor)
        const box = document.createElement('div'); box.className = 'api-call'
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'api-run', title: 'run this call' })
        const run = document.createElement('div'); run.className = 'api-run-row'; run.append(b)
        let params = null
        if (f.params) {
            const host = document.createElement('div'); host.className = 'api-params'
            const initial = { P: { re: 0, im: 0 }, λ: null }
            const value = {}
            for (const [k, s] of Object.entries(f.params.properties)) value[k] = s.default !== undefined ? s.default : initial[k]
            params = createTreeEditor(host, { schema: f.params, value, open: ()=> true, onChange: ()=> { b.textContent = label() } })
            box.append(run, host)
        }
        else box.append(run)
        // the button shows the call with its current arguments
        function label() { return `${f.name}(${params ? Object.values(params.value).map(v => JSON.stringify(v)).join(', ') : ''})` }
        b.textContent = label()
        b.onclick = ()=> {
            const text = label()
            b.textContent = text
            try {
                log('api', text)
                Promise.resolve(f.call ? f.call(params ? params.value : undefined) : ht.api[f.name]()).then(()=> status(text), e => log('api error', e.message))
            } catch (e) { log('api error', e.message) }
        }
        card.append(box)
    }
}
apiCard()
$('test-btn').onclick = ()=> window.open('../test/harness.html?' + params.toString(), '_blank')
// Reset: what the URL keeps dropped (the stack with its edits, the data and its settings),
// the start again (START_DATA, START_STACK: the application's if it gives them), in the running page:
// no reload, the tree loads the start data (setModel), the panels stay. The stack lives
// only in the URL, so it asks first. (Until 2026-11-29 a reload: location.search = '')
$('reset-btn').onclick = ()=> {
    if (!confirm('Reset the playground? The stack, its edits and the data settings are dropped (copy the link first to keep them).')) return
    for (const k of [...params.keys()]) params.delete(k)
    for (const [k, v] of Object.entries(START_DATA)) params.set(k, String(v))
    params.set('stack', JSON.stringify(START_STACK))
    reloadData('reset')
    history.replaceState(null, '', location.pathname)      // the URL without the dropped state
    resetPending(); dataButton()
    log('reset', 'the start data and stack')
}

// --- the log -------------------------------------------------------------------------
const logEl = $('log')
let logCount = 0
function log(kind, text) {
    const li = document.createElement('li')
    li.innerHTML = `<time>${new Date().toLocaleTimeString()}</time> <b></b> <span></span>`
    li.querySelector('b').textContent = kind
    li.querySelector('span').textContent = text
    logEl.prepend(li)
    while (logEl.children.length > 200) logEl.lastChild.remove()
    $('log-count').textContent = `(${++logCount})`
}
$('log-clear').onclick = e => { e.preventDefault(); logEl.innerHTML = ''; logCount = 0; $('log-count').textContent = '' }
const themeBtn = $('theme-btn')
function setTheme(t) {
    document.documentElement.dataset.theme = t
    $('theme').setAttribute('href', `../dist/d3-hypertree-${t}.css`)
    themeBtn.textContent = t === 'dark' ? 'Light' : 'Dark'
    monaco.editor.setTheme(t === 'dark' ? 'vs-dark' : 'vs')
    applyCss()
    if (cssEditor) loadCss()
}

// CSS: the theme's CSS (dist/d3-hypertree-<theme>.css) in a Monaco editor in place of
// the tree; every change applies at once (a <style> instead of the theme's link). The
// edits per theme, for this page (a reload starts from the files again). The button
// says Vis while the CSS is shown: back to the tree.
const cssEdits = { light: null, dark: null }
const cssStyle = document.createElement('style'); cssStyle.id = 'css-edit'; document.head.append(cssStyle)
let cssEditor = null, cssShown = false
const themeName = ()=> document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
function applyCss() {
    const edit = cssEdits[themeName()]
    $('theme').disabled = edit !== null
    cssStyle.textContent = edit !== null ? edit : ''
}
async function loadCss() {
    const t = themeName()
    const text = cssEdits[t] !== null ? cssEdits[t] : await fetch(`../dist/d3-hypertree-${t}.css`).then(r => r.text())
    // (loading is no edit: the theme's file stays in use until the text is changed)
    if (themeName() === t && cssEditor.getValue() !== text) { loadingCss = true; cssEditor.setValue(text); loadingCss = false }
}
let loadingCss = false
$('css-btn').onclick = async ()=> {
    cssShown = !cssShown
    $('css-btn').textContent = cssShown ? 'Vis' : 'CSS'
    $('css-btn').title = cssShown ? 'back to the tree' : 'edit the theme\'s CSS in place of the tree (back: Vis)'
    $('tree').hidden = cssShown
    $('css-pane').hidden = !cssShown
    if (cssShown && !cssEditor) {
        cssEditor = monaco.editor.create($('css-pane'), { value: '', language: 'css', automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false })
        cssEditor.onDidChangeModelContent(()=> { if (loadingCss) return; cssEdits[themeName()] = cssEditor.getValue(); applyCss() })
        window.cssEditor = cssEditor
        await loadCss()
    }
    // back to the tree: its size may have changed meanwhile (a frame for the layers)
    if (!cssShown && ht) ht.update.data()
}
themeBtn.onclick = ()=> setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
setTheme(params.get('theme') === 'dark' ? 'dark' : 'light')
$('link-btn').onclick = ()=> navigator.clipboard.writeText(location.href).then(()=> status('link copied'))
// Download: what the editor edits, as one JSON file: every entry of the stack in order
// with its overlay as it applies (a preset with its edits), function values as their
// source text; Result is left out (docs/dev/PLAYGROUND-2.md, section 9)
$('download-btn').onclick = ()=> {
    const stack = entries().map(e => {
        const o = { name: e.name, kind: kindOf(e) }
        if (e.enabled === false) o.enabled = false
        if (e.options) o.options = e.options
        o.overlay = serial(overlayOf(e))
        if (isPreset(e) && e.patch) o.edits = e.patch
        return o
    })
    const blob = new Blob([JSON.stringify({ format: 'd3-hypertree-stack', version: 1, stack }, null, 2)], { type: 'application/json' })
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'hypertree-presets.json' })
    a.click(); setTimeout(()=> URL.revokeObjectURL(a.href), 1000)
    log('download', `${stack.length} entries`)
}

const panel = $('panel'), splitter = $('splitter')
const setWidth = w => { panel.style.width = `${Math.max(520, Math.min(window.innerWidth - 240, Math.round(w)))}px`; try { localStorage.setItem('p2-width-details', String(panel.style.width)) } catch {} }
// (the width with the details panel: a key of its own, the old one was without it)
try { const w = localStorage.getItem('p2-width-details'); if (w) panel.style.width = w } catch {}
// Each splitter sizes the panel to its left; what lies right of it moves along:
// the left one (editor | details) the editor, the details keep their width and move
// with it, the tree gets narrower; the right one (details | tree) the details.
const details = $('details'), splitterDetails = $('splitter-details')
const setDetailsWidth = w => { details.style.width = `${Math.max(200, Math.round(w))}px`; try { localStorage.setItem('p2-details-width', details.style.width) } catch {} }
try { const w = localStorage.getItem('p2-details-width'); if (w) details.style.width = w } catch {}
const widths = ()=> ({ panel: panel.getBoundingClientRect().width, details: details.getBoundingClientRect().width })
const EDITOR_MIN = 320, DETAILS_MIN = 200, TREE_MIN = 240
// the editor by dx (the panel grows with it, the details keep their width)
const resizeEditor = (w0, dx)=> {
    const editor0 = w0.panel - w0.details
    const d = Math.max(EDITOR_MIN - editor0, Math.min(window.innerWidth - TREE_MIN - w0.panel, dx))
    setWidth(w0.panel + d)
}
// the details by dx (the panel grows with them, the editor keeps its width)
const resizeDetails = (w0, dx)=> {
    const d = Math.max(DETAILS_MIN - w0.details, Math.min(window.innerWidth - TREE_MIN - w0.panel, dx))
    setDetailsWidth(w0.details + d); setWidth(w0.panel + d)
}
const drag = (el, resize)=> el.addEventListener('pointerdown', e => {
    e.preventDefault(); el.setPointerCapture(e.pointerId)
    const x0 = e.clientX, w0 = widths()
    const move = m => resize(w0, m.clientX - x0)
    const up = ()=> { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up)
})
const keys = (el, resize)=> el.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { resize(widths(), e.key === 'ArrowLeft' ? -20 : 20); e.preventDefault() }
})
drag(splitterDetails, resizeEditor); keys(splitterDetails, resizeEditor)
drag(splitter, resizeDetails); keys(splitter, resizeDetails)
// a double click: the editor back to 580 px, the details back to 320 px
splitterDetails.addEventListener('dblclick', ()=> { const w0 = widths(); resizeEditor(w0, 580 - (w0.panel - w0.details)) })
splitter.addEventListener('dblclick', ()=> resizeDetails(widths(), 320 - widths().details))

// the statistics: nodes, visible, λ, P, the center node, the last frame's layer time
let lastMsg = ''
function status(msg) {
    if (msg) lastMsg = msg
    const c = ht && ht.unitdisk && ht.unitdisk.cache
    if (!c || !ht.data) { $('status').textContent = lastMsg; return }
    const s = ht.state.transformation.state
    const meta = ht.unitdisk.layerStack && ht.unitdisk.layerStack.d3meta
    const layerMs = meta ? meta.Δ.reduce((a, b) => a + b, 0) : 0
    $('status').textContent = [
        `${ht.data.descendants().length} nodes`, `${(c.unculledNodes || []).length} visible`,
        `λ ${s.λ.toFixed(3)}`, `P ${s.P.re.toFixed(3)}, ${s.P.im.toFixed(3)}`,
        `center ${nodeName(c.centerNode)}`, `layers ${layerMs.toFixed(1)} ms`, lastMsg,
    ].filter(Boolean).join(' · ')
}
setInterval(()=> status(), 500)

createTree()
