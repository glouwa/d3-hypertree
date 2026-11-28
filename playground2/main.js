// Playground 2 (docs/dev/PLAYGROUND-2.md): the configuration as one tree in the tree
// editor (../object-tree-editor). The first level: the stack's entries (presets, own
// entries, the url entry) with what each sets, then Result, the resolved model
// (read-only). Changes without reloading: ht.reconfigure for the stack (the data, the
// view and the center node stay), setModel only for a new data source.
//
// Phase 4 (this file so far): ribbon, one panel, the preset tree, the result node;
// edits of the url entry. Phase 5: the override rule, patches of library and app
// presets, function values by modes or own source, the URL of all of it.

import { createTreeEditor, monacoCodeEditor } from 'object-tree-editor'
import 'object-tree-editor/src/style.css'
import './style.css'
import * as monaco from 'monaco-editor'
// (the workers by their file: through the alias the dependency optimizer took them for plain modules)
import EditorWorker from '../../object-tree-editor/node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker'
import TsWorker from '../../object-tree-editor/node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js?worker'
self.MonacoEnvironment = { getWorker: (_, label) => label === 'typescript' || label === 'javascript' ? new TsWorker() : new EditorWorker() }

const CFG = window.hypertreeConfig, O = window.hytOptions
const $ = id => document.getElementById(id)

// --- the state: the URL's parameters (data and stack), as in playground 1 ---------------
const params = new URLSearchParams(location.search)
if (!params.has('gen') && !params.has('file')) { params.set('gen', 'nTree'); params.set('depth', '8'); params.set('childs', '2'); params.set('labels', '1') }
if (!params.has('stack')) params.set('stack', JSON.stringify([{ name: 'playground' }]))
const entries = ()=> CFG.parseStack(params)
const saveEntries = list => {
    const out = list.filter(e => !(e.name === 'url' && !Object.keys(e.overlay || {}).length)).map(e => {
        const o = { name: e.name }
        if (e.options) o.options = e.options
        if (e.enabled === false) o.enabled = false
        if (CFG.entryKind(e) === 'own') { o.own = true; o.overlay = e.overlay }
        if (e.name === 'url') o.overlay = e.overlay
        return o
    })
    params.set('stack', JSON.stringify(out))
    history.replaceState(null, '', '?' + params.toString())
}
// the callbacks of the tree into the log (the stack's last entry 'harness', as playground 1)
const nodeName = n => n ? (n.precalc && n.precalc.label) || (n.data && (n.data.name || n.data.id)) || `#${n.mergeId}` : '—'
const callbacks = {
    onNodeClick:        n => log('onNodeClick', nodeName(n)),
    onNodeSelect:       (n, s) => log('onNodeSelect', `${nodeName(n)} ${s ? 'selected' : 'deselected'}`),
    onNodeHold:         n => log('onNodeHold', nodeName(n)),
    onCenterNodeChange: n => { log('onCenterNodeChange', nodeName(n)); status() },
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
// the stack changed (an entry on / off, moved, removed, a value of the url entry)
function applyStack(what = 'stack') {
    const t0 = performance.now()
    const effect = ht.reconfigure(stack())
    const ms = performance.now() - t0
    refresh()
    log('reconfigure', `${what} → ${effect} (${ms.toFixed(0)} ms)`)
    status(`reconfigure → ${effect}`)
}

// --- the editor: the schema and the value of the preset tree -----------------------
const modelSchema = hytSchema.build({
    model: ()=> ht ? ht.args : hyt.coreDefaults(),
    layer: name => (ht && ht.unitdisk && ht.unitdisk.layerStack && ht.unitdisk.layerStack.layers[name] || {}).args || {},
    defaultOf: path => path.split('.').reduce((v, k)=> v == null ? undefined : v[k], hyt.coreDefaults()),
})
const kindOf = e => CFG.entryKind(e)
const editable = e => kindOf(e) === 'url' || kindOf(e) === 'own'
// an entry's overlay as it applies: a preset from its factory, an own or the url entry as stored
const overlayOf = e => kindOf(e) === 'library' || kindOf(e) === 'app' ? CFG.presetFactory(e.name)(e.options) : (e.overlay || {})

// the resolved model for Result: the state (objects, the transformation, the filter's
// threshold) as a short text, not the live objects
function resultValue() {
    if (!ht || !ht.args) return {}
    const strip = (v, s) => {
        if (s && s['x-state']) return v && v.constructor ? `(state: ${v.constructor.name})` : '(state)'
        if (v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
            const out = {}
            for (const [k, x] of Object.entries(v)) out[k] = strip(x, s && s.properties ? s.properties[k] : (s && typeof s.additionalProperties === 'object' ? s.additionalProperties : null))
            return out
        }
        return v
    }
    return strip(ht.args, modelSchema)
}

function treeSchemaAndValue() {
    const list = entries()
    const properties = {}, value = {}
    for (const e of list) {
        properties[e.name] = Object.assign({}, modelSchema, { title: e.name, readOnly: !editable(e), 'x-entry': true })
        value[e.name] = overlayOf(e)
    }
    properties.Result = Object.assign({}, modelSchema, { title: 'Result', readOnly: true, description: 'the resolved model: the defaults with every enabled entry, in order' })
    value.Result = resultValue()
    return { schema: { type: 'object', properties }, value }
}

// a layer's row (…geometry.layerOptions.<name>): visible and hide on drag; in the url
// entry editable (they set invisible / hideOnDrag), elsewhere shown: what the entry sets,
// in Result what the layer does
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
    if (node.path.length === 4 && node.path[1] === 'geometry' && node.path[2] === 'layerOptions') return layerActions(node, ed)
    if (node.depth !== 0 || node.key === 'Result') return null
    const list = entries(), i = list.findIndex(e => e.name === node.key), e = list[i]
    if (!e) return null
    const btn = (text, title, fn, disabled) => { const b = document.createElement('button'); b.className = 'p2-btn'; b.textContent = text; b.title = title; b.disabled = !!disabled; b.onclick = fn; return b }
    const on = document.createElement('input'); on.type = 'checkbox'; on.checked = e.enabled !== false; on.title = 'applied'
    on.setAttribute('aria-label', 'applied')
    on.onchange = ()=> { e.enabled = on.checked ? undefined : false; saveEntries(list); applyStack() }
    const move = d => ()=> { const j = i + d; [list[i], list[j]] = [list[j], list[i]]; saveEntries(list); applyStack() }
    const lastMovable = list.length - 1 - (list[list.length - 1].name === 'url' ? 1 : 0)
    return [on,
        btn('↑', 'up', move(-1), i === 0 || e.name === 'url'),
        btn('↓', 'down', move(1), i >= lastMovable || e.name === 'url'),
        btn('✕', 'remove from the stack', ()=> { list.splice(i, 1); saveEntries(list); applyStack() }, e.name === 'url')]
}
const entryBadge = node => {
    if (node.depth !== 0) return null
    if (node.key === 'Result') return 'read-only'
    const e = entries().find(e => e.name === node.key)
    return e ? (kindOf(e) === 'url' ? 'this link' : kindOf(e)) : null
}

let editor = null
function refresh() {
    const { schema, value } = treeSchemaAndValue()
    if (!editor) {
        editor = createTreeEditor($('editor'), {
            schema, value,
            actions: entryActions,
            badge: entryBadge,
            open: n => n.depth < 0 || (n.depth === 0 && n.key !== 'Result'),
            codeEditor: monacoCodeEditor(monaco),
            onChange: onEdit,
        })
        window.editor = editor
    }
    else editor.setSchema(schema, value)
}
// an edit in the url entry (the only editable one in phase 4): into its overlay, then
// reconfigure; the others are read-only in the editor
function onEdit(patch) {
    const [name, ...path] = patch.path
    const list = entries(), e = list.find(x => x.name === name)
    if (!e || !editable(e)) return
    e.overlay = JSON.parse(JSON.stringify(editor.value[name], (k, v)=> typeof v === 'function' ? undefined : v))
    saveEntries(list)
    applyStack(`${patch.op} ${[name, ...path].join('.')}`)
}

// --- ribbon: the data -------------------------------------------------------------
const saveParams = ()=> history.replaceState(null, '', '?' + params.toString())
// new data (the source, its parameters, the initialization): setModel, a new tree
function reloadData(what) {
    saveParams()
    const t0 = performance.now()
    ht.api.setModel(stack()).then(()=> { refresh(); log('setModel', `${what} (${(performance.now() - t0).toFixed(0)} ms)`); status(what) })
}
const sourceSel = $('source')
for (const [value, label] of CFG.SOURCES) sourceSel.append(new Option(label, value))
const sourceValue = ()=> params.get('file') ? 'file:' + params.get('file') : 'gen:' + (params.get('gen') || 'nTree')
sourceSel.value = sourceValue()
// the parameters of a generator (playground 1's data section)
const GEN_PARAMS = {
    nTree:    [['depth', 'depth', 1, 14, 8], ['childs', 'children', 1, 8, 2]],
    star:     [['n', 'nodes', 2, 5000, 250]],
    path:     [['n', 'nodes', 2, 2000, 50]],
    deepStar: [['arms', 'arms', 1, 12, 4], ['depth', 'arm depth', 1, 200, 30]],
    fan:      [['n', 'fan', 2, 2000, 100], ['depth', 'binary depth', 1, 12, 3]],
}
function sourceParams() {
    const box = $('source-params'); box.innerHTML = ''
    const gen = params.get('file') ? null : params.get('gen') || 'nTree'
    for (const [key, label, min, max, dflt] of GEN_PARAMS[gen] || []) {
        if (!params.has(key)) params.set(key, String(dflt))
        const input = Object.assign(document.createElement('input'), { type: 'number', min, max, value: params.get(key) })
        input.onchange = ()=> { params.set(key, input.value); reloadData(`${label} ${input.value}`) }
        const l = document.createElement('label'); l.append(label + ' ', input); box.append(l)
    }
}
sourceSel.onchange = ()=> {
    const [kind, v] = sourceSel.value.split(':')
    for (const k of ['gen', 'file', 'depth', 'childs', 'n', 'arms']) params.delete(k)
    params.set(kind, v)
    params.set('labels', kind === 'gen' && v !== 'fan' ? '1' : 'name')
    sourceParams()
    reloadData(sourceSel.options[sourceSel.selectedIndex].text)
}
sourceParams()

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

// Add preset: the library's, the application's (app-presets.js), own ones (localStorage)
function presetMenu() {
    const sel = $('add-preset'); sel.innerHTML = ''
    sel.append(new Option('choose…', ''))
    const names = CFG.presetNames(), taken = new Set(entries().map(e => e.name))
    let own = {}
    try { own = JSON.parse(localStorage.getItem('hyt-playground-presets') || '{}') } catch {}
    for (const [label, list] of [['library', names.library], ['application', names.app], ['own', Object.keys(own)]]) {
        if (!list.length) continue
        const g = document.createElement('optgroup'); g.label = label
        for (const n of list) { const o = new Option(n, n); o.disabled = taken.has(n); g.append(o) }
        sel.append(g)
    }
    sel.onchange = ()=> {
        const name = sel.value
        if (!name) return
        const list = entries()
        const e = own[name] ? { name, own: true, overlay: own[name] } : { name }
        list.splice(list.length - 1, 0, e)          // before the url entry
        saveEntries(list)
        applyStack(`+ ${name}`)
        presetMenu()
    }
}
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
        const box = document.createElement('div'); box.className = 'api-call'
        const b = Object.assign(document.createElement('button'), { type: 'button' })
        let params = null
        if (f.params) {
            const host = document.createElement('div'); host.className = 'api-params'
            const initial = { P: { re: 0, im: 0 }, λ: null }
            const value = {}
            for (const [k, s] of Object.entries(f.params.properties)) value[k] = s.default !== undefined ? s.default : initial[k]
            params = createTreeEditor(host, { schema: f.params, value, open: ()=> true, onChange: ()=> { b.textContent = label() } })
            box.append(b, host)
        } else box.append(b)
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
}
themeBtn.onclick = ()=> setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
setTheme(params.get('theme') === 'dark' ? 'dark' : 'light')
$('link-btn').onclick = ()=> navigator.clipboard.writeText(location.href).then(()=> status('link copied'))

const panel = $('panel'), splitter = $('splitter')
const setWidth = w => { panel.style.width = `${Math.max(320, Math.min(window.innerWidth - 240, Math.round(w)))}px`; try { localStorage.setItem('p2-width', String(panel.style.width)) } catch {} }
try { const w = localStorage.getItem('p2-width'); if (w) panel.style.width = w } catch {}
splitter.addEventListener('pointerdown', e => {
    e.preventDefault(); splitter.setPointerCapture(e.pointerId)
    const x0 = e.clientX, w0 = panel.getBoundingClientRect().width
    const move = m => setWidth(w0 + m.clientX - x0)
    const up = ()=> { splitter.removeEventListener('pointermove', move); splitter.removeEventListener('pointerup', up) }
    splitter.addEventListener('pointermove', move); splitter.addEventListener('pointerup', up)
})
splitter.addEventListener('dblclick', ()=> setWidth(580))

// the statistics: nodes, visible, λ, P, the center node, the last frame's layer time
let lastMsg = ''
function status(msg) {
    if (msg) lastMsg = msg
    const c = ht && ht.unitdisk && ht.unitdisk.cache
    if (!c || !ht.data) { $('status').textContent = lastMsg; return }
    const s = ht.args.geometry.transformation.state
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
