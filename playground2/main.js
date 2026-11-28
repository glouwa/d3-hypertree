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

const CFG = window.hypertreeConfig, O = window.hytOptions
const $ = id => document.getElementById(id)

// --- the state: the URL's parameters (data and stack) -------------------------------------
const params = new URLSearchParams(location.search)
if (!params.has('gen') && !params.has('file')) { params.set('gen', 'nTree'); params.set('depth', '8'); params.set('childs', '2'); params.set('labels', '1') }
// the start: the presets the app composes a branch page in the rectangle view of
// (hypertree-of-life treeOfLife.page on a desktop: highlightCell, base, branch, the view,
// the label size of settings.labelPx for Latin scripts, 13 px), each its own entry
const START_STACK = [{ name: 'highlightCell' }, { name: 'treeOfLife.base' }, { name: 'treeOfLife.branch' }, { name: 'treeOfLife.view.rect' },
    { name: 'captionPx', own: true, overlay: { draw: { caption: { px: 13 } } } }]
// the entries a data source brings along (test/config.js SOURCES, the third member: e.g.
// the preset tree's links), at the end of the stack: on the start and when the source is
// chosen; the entries of the source before are dropped then
const sourceValue = ()=> params.get('file') ? 'file:' + params.get('file') : 'gen:' + (params.get('gen') || 'nTree')
const sourceStack = value => ((CFG.SOURCES.find(s => s[0] === value) || [])[2]) || []
const withSourceStack = (list, value, before)=> {
    const add = sourceStack(value), drop = new Set([...sourceStack(before), ...add].map(e => e.name))
    return [...list.filter(e => !drop.has(e.name)), ...add.map(e => JSON.parse(JSON.stringify(e)))]
}
if (!params.has('stack')) params.set('stack', JSON.stringify(withSourceStack(START_STACK, sourceValue())))
const entries = ()=> CFG.parseStack(params)
const saveEntries = list => {
    const out = list.map(e => {
        const o = { name: e.name }
        if (e.options) o.options = e.options
        if (e.enabled === false) o.enabled = false
        if (CFG.entryKind(e) === 'own') { o.own = true; o.overlay = e.overlay || {} }
        if (e.patch && Object.keys(e.patch).length) o.patch = e.patch      // the edits of a preset
        return o
    })
    params.set('stack', JSON.stringify(out))
    history.replaceState(null, '', '?' + params.toString())
}
// the callbacks of the tree into the log (the stack's last entry 'harness')
const nodeName = n => n ? (n.precalc && n.precalc.label) || (n.data && (n.data.name || n.data.id)) || `#${n.mergeId}` : '—'
const callbacks = {
    click:              { onClick: n => log('onNodeClick', nodeName(n)) },
    onCenterNodeChange: n => { log('onCenterNodeChange', nodeName(n)); status() },
    selection: { onChange: (n, s) => log('onNodeSelect', `${nodeName(n)} ${s ? 'selected' : 'deselected'}`) },
    hold: { onHold: n => log('onNodeHold', nodeName(n)) },
}
const stack = ()=> CFG.buildStack(params, { fileBase: '../test/', interaction: callbacks })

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
// the overlay that turns base into a (a removed member: null, the option off)
const diff = (a, base) => {
    if (isPlain(a) && isPlain(base)) {
        const out = {}
        for (const [k, v] of Object.entries(a)) { const d = diff(v, base[k]); if (d !== undefined) out[k] = d }
        for (const k of Object.keys(base)) if (!(k in a)) out[k] = null
        return Object.keys(out).length ? out : undefined
    }
    return same(a, base) ? undefined : serial(a)
}
const presetOverlay = e => CFG.presetFactory(e.name)(e.options)
// an entry's overlay as the editor shows it: a preset from its factory with its patch
// (the edits), an own entry as stored
const overlayOf = e => isPreset(e) ? mergeOver(presetOverlay(e), e.patch) : (e.overlay || {})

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
const schemaAt = path => path.reduce((s, k) => !s ? null : s.properties && s.properties[k] ? s.properties[k]
    : typeof s.additionalProperties === 'object' ? s.additionalProperties : null, modelSchema)
// a path whose objects have members (not a value that is an object, as a range { min, max })
const containerSchema = s => !!s && s.format !== 'range' && !s['x-function'] && !!(s.properties || s.additionalProperties)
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
// playground/options.js presetDocs, the application's in app-presets.js hytPresetDocs),
// an own entry's
function entryDoc(e) {
    if (kindOf(e) === 'own') return 'an own entry: options that no preset sets, over the entries before it (+ adds them)'
    const doc = (O.presetDocs && O.presetDocs[e.name]) || (window.hytPresetDocs && window.hytPresetDocs[e.name])
    return (doc || `the preset ${e.name}`) + (e.patch ? ' (with your edits: ↺ drops them)' : '')
}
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
    const btn = (text, title, fn, disabled) => { const b = document.createElement('button'); b.className = 'p2-btn'; b.textContent = text; b.title = title; b.disabled = !!disabled; b.onclick = fn; return b }
    const on = document.createElement('input'); on.type = 'checkbox'; on.checked = e.enabled !== false; on.title = 'applied'
    on.setAttribute('aria-label', 'applied')
    // (the stack read again at the click, by the name: a click before the redraw found old positions)
    on.onchange = ()=> { const l = entries(), x = l.find(x => x.name === node.key); if (!x) return; x.enabled = on.checked ? undefined : false; saveEntries(l); applyStack() }
    const move = d => ()=> {
        const l = entries(), a = l.findIndex(x => x.name === node.key), b = a + d
        if (a < 0 || b < 0 || b > l.length - 1) return
        ;[l[a], l[b]] = [l[b], l[a]]; saveEntries(l); applyStack(`${d < 0 ? '↑' : '↓'} ${node.key}`)
    }
    // (removing: the row's −, as every other member)
    const out = [on,
        btn('↑', 'up', move(-1), i === 0),
        btn('↓', 'down', move(1), i >= list.length - 1)]
    if (isPreset(e) && e.patch) out.push(btn('↺', 'reset: drop the edits of this preset', ()=> { const l = entries(), x = l.find(x => x.name === node.key); if (x) { delete x.patch; saveEntries(l); applyStack(`reset ${x.name}`) } }))
    return out
}
// a badge that links to the row of an entry (the value it names there)
const linkBadge = (text, kind, title, path) => ({ text, kind, title, onClick: ()=> editor && editor.reveal(path) })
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
const changedMark = node => {
    const [name, ...path] = node.path
    const e = ctx.list.find(e => e.name === name)
    if (!e || !isPreset(e) || !e.patch) return null
    return path.length === 0 || at(e.patch, path) !== undefined ? '*' : null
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
        const setters = ctx.list.filter(e => setIn(e.name, path))
        box.append(el('span', 'p2-path-label', 'set below by '), hatch(link('defaults', path, '', 'the library\'s defaults'), statusesBelow('defaults', path)))
        for (const e of setters) { box.append(el('span', 'p2-path-sep', ' → ')); box.append(hatch(link(e.name, setIn(e.name, path).at, '', `${e.name} sets something below`), statusesBelow(e.name, path))) }
        return box
    }
    const steps = [{ who: 'defaults', at: path, off: false }]
    for (const e of ctx.list) { const s = setIn(e.name, path); if (s) steps.push({ who: e.name, at: s.at, off: e.enabled === false }) }
    const live = steps.filter(s => !s.off), winner = live[live.length - 1]
    steps.forEach((s, i) => {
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
// the override chain in detail (the details panel, below the short chain): each level's
// value as text, from the library's default through every entry of the stack that sets
// it, in order; the entry as the short chain's badge (green counts, orange overridden,
// switched off dimmed), a link to its row. A container lists the entries that set
// something below it.
function chainView(node) {
    if (!ht || node.depth < 1) return null
    const [name, ...path] = node.path
    const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e }
    const box = el('div', 'p2-chain')
    box.append(el('div', 'ote-tt-label', 'override chain'))
    // (the names as the badges of the short chain: the same classes and colors)
    const link = (entry, at, cls = '') => { const b = el('button', 'ote-badge ote-badge-link p2-path-step ' + cls, entry); b.type = 'button'; b.title = `go to ${entry}`; b.onclick = () => editor.reveal([entry, ...at]); return b }
    if (isContainer(node)) {
        // each entry hatched with the colors of its values below, and how many of them it sets
        const setters = ctx.list.filter(e => setIn(e.name, path))
        for (const who of ['defaults', ...setters.map(e => e.name)]) {
            const st = statusesBelow(who, path), at_ = who === 'defaults' ? path : setIn(who, path).at
            const counts = [...st.counts].map(([k, n]) => `${n} ${{ wins: 'used', overridden: 'overridden', defaults: 'overridden', off: 'switched off' }[k]}`).join(', ')
            box.append(el('div', 'p2-chain-step', el('span', 'p2-chain-who', hatch(link(who, at_), st)), el('span', 'p2-chain-value', counts || '—')))
        }
        return box
    }
    const steps = []
    const dflt = at(hyt.defaults(), path)
    const schemaDefault = schemaAt(path) && schemaAt(path).default
    steps.push({ who: 'defaults', value: dflt !== undefined ? dflt : schemaDefault, off: false })
    for (const e of ctx.list) {
        const s = setIn(e.name, path)
        if (!s) continue
        steps.push({ who: e.name, at: s.at, value: s.at.length === path.length ? s.value : `(${s.at.join('.')} set to ${shortValue(s.value)})`, off: e.enabled === false })
    }
    const live = steps.filter(s => !s.off)
    const winner = live[live.length - 1]
    for (const s of steps) {
        const cls = 'p2-chain-step' + (s.off ? ' off' : s === winner ? ' wins' : ' overridden') + (name === s.who ? ' here' : '')
        const badge = s.off ? 'off' : s === winner ? 'wins' : s.who === 'defaults' ? 'defaults' : 'overridden'
        const who = link(s.who, s.who === 'defaults' ? path : s.at, badge + (name === s.who ? ' here' : ''))
        // (used / overridden: the badge's color says it, the green one counts; only a
        // switched off entry gets a note)
        box.append(el('div', cls, el('span', 'p2-chain-who', who), el('span', 'p2-chain-value', typeof s.value === 'string' && s.value.startsWith('(') ? s.value : shortValue(s.value)),
            s.off ? el('span', 'p2-chain-note', 'switched off') : null))
    }
    return box
}

let editor = null
function refresh() {
    const { schema, value } = treeSchemaAndValue()
    if (!editor) {
        editor = createTreeEditor($('editor'), {
            schema, value,
            actions: entryActions,
            badge: entryBadge,
            nameMark: changedMark,
            open: n => n.depth < 0 || (n.depth === 0 && n.key !== 'Result' && n.key !== 'defaults'),
            codeEditor: monacoCodeEditor(monaco),
            onChange: onEdit,
            // focus + context: the selected row's details beside the editor, with the
            // override chain of its value (the default the details' chain shows: no
            // default badge in the rows)
            detailsPanel: $('details'),
            detailsSummary: chainPath,
            // the option's path without the entry (interaction.highlight.node); an entry its name
            detailsTitle: n => n.path.length > 1 ? n.path.slice(1).join('.') : String(n.key),
            details: chainView,
            defaultBadge: false,
        })
        window.editor = editor
    }
    else editor.setSchema(schema, value)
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
// the Data card: the sources as a list, grouped (the generators, the files: by the value's
// prefix gen: / file:; the label without its "Generator: " / "File: "), the one in use
// marked; below it the generator's parameters and what the source loads along
const SOURCE_GROUPS = [['generators', 'gen:', /^Generator:\s*/], ['files', 'file:', /^File:\s*/]]
const sourceLabel = value => { const s = CFG.SOURCES.find(s => s[0] === value); return s ? s[1].replace(/^(Generator|File):\s*/, '') : value }
const sourceList = $('source-list')
for (const [group, prefix] of SOURCE_GROUPS) {
    const items = CFG.SOURCES.filter(([value]) => value.startsWith(prefix))
    if (!items.length) continue
    sourceList.append(Object.assign(document.createElement('div'), { className: 'p2-source-group', textContent: group }))
    for (const [value] of items) {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-source', textContent: sourceLabel(value) })
        b.dataset.value = value
        sourceList.append(b)
    }
}
// the parameters of a generator (playground 1's data section)
const GEN_PARAMS = {
    nTree:    [['depth', 'depth', 1, 14, 8], ['childs', 'children', 1, 8, 2]],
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
function resetPending() {
    const value = sourceValue()
    pending = { value, params: Object.fromEntries(GEN_KEYS.filter(k => params.has(k)).map(k => [k, params.get(k)])),
                along: new Set(sourceStack(value).map(e => e.name)) }
}
function choosePending(value) {
    if (pending.value === value) return
    pending = { value, params: value === sourceValue() ? Object.fromEntries(GEN_KEYS.filter(k => params.has(k)).map(k => [k, params.get(k)])) : {},
                along: new Set(sourceStack(value).map(e => e.name)) }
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
    }
    const box = $('source-params'); box.innerHTML = ''
    for (const [key, label, min, max, dflt] of GEN_PARAMS[genOf(pending.value)] || []) {
        if (pending.params[key] === undefined) pending.params[key] = String(dflt)
        const input = Object.assign(document.createElement('input'), { type: 'number', min, max, value: pending.params[key] })
        input.oninput = ()=> { pending.params[key] = input.value }
        input.onkeydown = e => { if (e.key === 'Enter') applyPending() }
        const l = document.createElement('label'); l.append(label + ' ', input); box.append(l)
    }
    const along = sourceStack(pending.value)
    if (along.length) {
        box.append(Object.assign(document.createElement('div'), { className: 'p2-source-note', textContent: 'presets of this data (added at the end of the stack):' }))
        for (const e of along) {
            const c = Object.assign(document.createElement('input'), { type: 'checkbox', checked: pending.along.has(e.name) })
            c.onchange = ()=> { c.checked ? pending.along.add(e.name) : pending.along.delete(e.name) }
            const l = Object.assign(document.createElement('label'), { className: 'p2-source-preset', title: JSON.stringify(e) })
            l.append(c, ' ' + e.name)
            box.append(l)
        }
    } else if (!genOf(pending.value)) box.append(Object.assign(document.createElement('div'), { className: 'p2-source-note', textContent: 'no presets with this data' }))
}
// OK: the choice applied (a new tree only when something changed), the card closed
function applyPending() {
    const before = sourceValue(), value = pending.value
    const kind = value.slice(0, value.indexOf(':')), v = value.slice(kind.length + 1)
    const sameParams = GEN_KEYS.every(k => (params.get(k) || undefined) === pending.params[k])
    const list = entries(), had = new Set(list.map(e => e.name))
    const sameAlong = sourceStack(value).every(e => had.has(e.name) === pending.along.has(e.name))
    $('data-card').hidden = true
    if (value === before && sameParams && sameAlong) return
    for (const k of ['gen', 'file', ...GEN_KEYS]) params.delete(k)
    params.set(kind, v)
    for (const [k, x] of Object.entries(pending.params)) if (GEN_PARAMS[genOf(value)]) params.set(k, x)
    if (value !== before) params.set('labels', kind === 'gen' && v !== 'fan' ? '1' : 'name')
    // the presets of the source before dropped, the ticked ones of the new source added
    const add = sourceStack(value).filter(e => pending.along.has(e.name))
    const drop = new Set([...sourceStack(before), ...sourceStack(value)].map(e => e.name))
    if (drop.size) saveEntries([...list.filter(e => !drop.has(e.name)), ...add.map(e => JSON.parse(JSON.stringify(e)))])
    dataButton()
    reloadData(sourceLabel(value) + (kind === 'gen' ? ' ' + Object.entries(pending.params).map(([k, x]) => `${k} ${x}`).join(', ') : ''))
}
$('data-ok').onclick = applyPending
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

// Init: what the initialization callbacks give the nodes (data parameters)
function initCard() {
    const card = $('init-card'); card.innerHTML = '<h3>Initialization</h3><p>What dataInitBFS and langInitBFS give the nodes (a new tree).</p>'
    const check = (key, label, on, off, value = '1') => {
        const c = Object.assign(document.createElement('input'), { type: 'checkbox', checked: params.get(key) === value || (key === 'labels' && params.get('labels') === 'name') })
        c.onchange = ()=> { c.checked ? params.set(key, on) : off ? params.set(key, off) : params.delete(key); reloadData(`${label} ${c.checked ? 'on' : 'off'}`) }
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
        reloadData(`icons ${v} %`)
    }
    const l = document.createElement('label'); l.append('icons for ', icons, ' % of the nodes'); card.append(l)
}
initCard()

// Add preset: the library's, the application's (app-presets.js), or a new own entry
// (empty; + adds the options it sets), at the end of the stack (it wins)
const NEW_OWN = '\u0000own'
// the application's presets in groups: the page and its parts, the phone version, the
// two views the app uses most (disk, rect) and the other projections as additional
// views; a preset in none of them (a new one) under "application"
const APP_GROUPS = [
    ['application: pages', n => /^treeOfLife\.(page|base|branch|main)$/.test(n)],
    ['application: phone', n => /^treeOfLife\.(phone|phoneRect|centerHighlight)$/.test(n)],
    ['application: views', n => /^treeOfLife\.view\.(disk|rect)$/.test(n)],
    ['application: additional views', n => n.startsWith('treeOfLife.view.')],
]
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
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'p2-source', textContent: text, title, disabled })
        b.onclick = ()=> addPreset(value)
        box.append(b)
    }
    item(NEW_OWN, 'new own entry', 'an empty entry of your own at the end of the stack (+ adds the options it sets)', false)
    for (const [label, list] of [['library', names.library], ...appGroups(names.app)]) {
        if (!list.length) continue
        box.append(Object.assign(document.createElement('div'), { className: 'p2-source-group', textContent: label }))
        for (const n of list) item(n, n, taken.has(n) ? `${n}: already in the stack` : entryDoc({ name: n }), taken.has(n))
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
    list.push(e)
    saveEntries(list)
    $('preset-card').hidden = true
    applyStack(`+ ${name}`)
    presetMenu()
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
// Reset: the page without parameters (the start: the n-ary tree, the preset playground);
// the stack with its edits lives only in the URL, so it asks first
$('reset-btn').onclick = ()=> {
    if (!confirm('Reset the playground? The stack, its edits and the data settings are dropped (copy the link first to keep them).')) return
    location.search = ''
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
    themeBtn.textContent = t === 'dark' ? 'light' : 'dark'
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
