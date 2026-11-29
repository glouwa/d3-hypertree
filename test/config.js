// Turns URL parameters into the stack of overlays of a d3-hypertree. Shared by the
// test harness (test/harness.html) and the playground (playground2/index.html), so
// every configuration clicked together in the playground can be opened as a test.
// Needs hyt (../dist/d3-hypertree.js) and hytOptions (../playground/options.js).
//
// Data (one of):
//   gen=nTree&depth=10&childs=2   full n-ary tree (default: binary, depth 10 = 2047 nodes)
//   gen=star&n=250                one root with n children
//   gen=path&n=50                 a path of n nodes
//   gen=deepStar&arms=4&depth=30  root with arms, each a path
//   gen=data                      small inline tree via loaders.fromData (tests only, not
//                                 in the playground's sources)
//   gen=fan&n=100&depth=3         root with a fan (node "fan" with n leaf children) and
//                                 a full binary subtree "binary" with 2^depth leaves
//   file=fixtures/flare.csv       loaders.fromFile (.d3.json, .csv, SKOS/TreeML .xml),
//                                 relative to the test folder
//   lang=fixtures/small.lang.json loaders.fromLangFile; labels from the language map
//
// Node content:
//   labels=1   deterministic label per node     labels=name  the node's own name
//   multiline=1  labels on two lines (break at the first space or in the middle)
//   icons=1   emoji per node     iconPercent=25  only that share of the nodes gets one
//             (spread evenly in breadth-first order; default 100)
//   values=1   example data: n.data.value 1..100 (for the infovis presets and scales)
//
// The configuration: the stack, named overlays over the library defaults, applied in
// order (docs/dev/PLAYGROUND-2.md). The provenance of every option names its entry.
//   stack=[{"name":"infovis","options":{...}},            a preset: hyt.presets[name](options)
//          {"name":"playground","patch":{...}},           a preset with edits: the patch
//                                                         applied right after it
//          {"name":"mine","own":true,"overlay":{...}}]    an own entry (any options)
//   enabled:false keeps an entry in the stack without applying it. stack= may come
//   several times: the entries of each, in order (the tests add an own entry per part).
// An overlay is JSON: a function option holds its mode (playground/options.js
// resolveNamed): a constant, "@name" (a named value), own source (a function expression
// as text, e.g. "d => .02 * d.distScale"), or a scale
// { "@scale": { value, scale, interpolator, opacity | range } }.
//   theme=dark                    (applied by the page, not part of the model)
(function () {
    const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
    const merge = (a, b) => {
        for (const [k, v] of Object.entries(b || {}))
            if (v !== undefined)
                a[k] = isPlain(v) && isPlain(a[k]) ? merge(a[k], v) : v
        return a
    }
    const json = (q, k) => (q.get(k) ? JSON.parse(q.get(k)) : undefined)
    const num = (q, k, d) => Number(q.get(k) || d)

    // ---------------------------------------------------------------------------------
    // the data

    const DATA_PARAMS = ['gen', 'depth', 'childs', 'n', 'arms', 'file', 'lang', 'labels', 'multiline', 'icons', 'iconPercent', 'values']
    // every preset of hypertree-of-life's pages (treeOfLife.page composes them in this
    // order). A level with alternatives: a list, one of them at a time, the first by default,
    // or { group, of: [...] } with the group's name; an entry with enabled: false is off at
    // first (the phone version). The Data card shows a level in one line, the tree every
    // alternative as an entry (the chosen one on, a group tag beside it)
    const APP_BRANCH_PAGE = [
        [{ name: 'highlight.cell' }, { name: 'highlight.marker' }],
        { name: 'treeOfLife.common' },
        { group: 'page', of: [{ name: 'treeOfLife.clade' }, { name: 'treeOfLife.overview' }] },
        // (the views of the app's dropdown; glatzhofer, band and half-band stay in the
        // playground's Add preset, not in the stack)
        [{ name: 'treeOfLife.view.rect' }, { name: 'treeOfLife.view.disk' }, { name: 'treeOfLife.view.ball' }],
        { name: 'treeOfLife.phone', enabled: false },
        { name: 'treeOfLife.phone.rect', enabled: false },
    ]
    const SOURCES = [
        ['gen:nTree', 'Generator: n-ary tree'],
        ['gen:star', 'Generator: star'],
        ['gen:path', 'Generator: path'],
        ['gen:deepStar', 'Generator: deep star'],
        ['gen:fan', 'Generator: fan and binary subtree'],
        ['file:fixtures/flare.csv', 'File: flare.csv', undefined, { nodes: 252, doc: 'CSV, the classes as dot paths (the Flare hierarchy of the d3 examples)' }],
        ['file:fixtures/filesystem.d3.json', 'File: filesystem.d3.json', undefined, { nodes: 10000, doc: 'a made-up file system with sizes; preset infovisFiles' }],
        // the presets of hypertree-of-life as a tree: each path from the root a page's
        // composition (treeOfLife.page; the app's e2e presets-copy test keeps it so); a
        // click opens the playground with the presets of the node's path (its data.href)
        ['file:../playground/app-presets-tree.d3.json', 'File: app-presets-tree.d3.json',
            [{ name: 'on-click open links', own: true, overlay: { interaction: { click: { action: 'link' } } } }],
            { nodes: 26, doc: 'the presets of hypertree-of-life: a path per page' }],
        // the Tree of Life files with the presets the app composes a branch page of
        // (hypertree-of-life treeOfLife.page: highlight.cell, common, clade, the rectangle
        // view, the label size of settings.labelPx); fixtures/README.md: their origin
        ['file:fixtures/primates.d3.json', 'Hyperbolic Tree of Life: Primates', APP_BRANCH_PAGE, { nodes: 1128, doc: 'primates (depth 19)' }],
        ['file:fixtures/embryophyta.d3.json', 'Hyperbolic Tree of Life: Embryophyta', APP_BRANCH_PAGE, { nodes: 45740, doc: 'land plants (depth 88)' }],
        ['file:fixtures/lepidoptera.d3.json', 'Hyperbolic Tree of Life: Lepidoptera', APP_BRANCH_PAGE, { nodes: 14617, doc: 'butterflies and moths' }],
        ['file:fixtures/insecta.d3.json', 'Hyperbolic Tree of Life: Insecta', APP_BRANCH_PAGE, { nodes: 40517, doc: 'insects' }],
        ['file:fixtures/dikarya.d3.json', 'Hyperbolic Tree of Life: Dikarya', APP_BRANCH_PAGE, { nodes: 8031, doc: 'fungi (sac and club fungi)' }],
        ['file:fixtures/actinopteri.d3.json', 'Hyperbolic Tree of Life: Actinopteri', APP_BRANCH_PAGE, { nodes: 47470, doc: 'ray-finned fishes' }],
        ['file:fixtures/selachii.d3.json', 'Hyperbolic Tree of Life: Selachii', APP_BRANCH_PAGE, { nodes: 958, doc: 'sharks' }],
        ['file:fixtures/aves.d3.json', 'Hyperbolic Tree of Life: Aves', APP_BRANCH_PAGE, { nodes: 28449, doc: 'birds' }],
    ]
    // (the third member, optional: the stack entries the source brings along, plain JSON;
    // a level may be a list of alternatives, one of them at a time (the first by default);
    // playground 2 adds them at the end of the stack when the source is chosen. The fourth,
    // optional: { nodes, doc }, a file's node count and what it is, shown in the Data card)

    const inlineData = {
        name: 'root', children: [
            { name: 'a', children: [{ name: 'a1' }, { name: 'a2' }] },
            { name: 'b', children: [{ name: 'b1' }, { name: 'b2' }, { name: 'b3' }] },
            { name: 'c' },
        ],
    }
    function fanData(n, depth) {
        const binary = (name, d) => (d ? { name, children: [binary(name + '0', d - 1), binary(name + '1', d - 1)] } : { name })
        return { name: 'root', children: [
            { name: 'fan', children: Array.from({ length: n }, (_, i) => ({ name: 'f' + i })) },
            binary('binary', depth),
        ] }
    }

    /** The data entry of the stack: the loaders and the initialization callbacks from the data parameters. */
    function dataOverlay(q, fileBase = '') {
        const gen = q.get('gen') || 'nTree'
        const loaders = {
            nTree:    ok => hyt.nTree(ok, num(q, 'depth', 10), num(q, 'childs', 2)),
            star:     hyt.star_(num(q, 'n', 250)),
            // n nodes like star (path_(len) makes len links below the root: len + 1 nodes)
            path:     hyt.path_(num(q, 'n', 50) - 1),
            deepStar: ok => hyt.deepStar(ok, num(q, 'arms', 4), num(q, 'depth', 30)),
            data:     hyt.fromData(inlineData),
            fan:      ok => hyt.fromData(fanData(num(q, 'n', 100), num(q, 'depth', 3)))(ok),   // lazy: depth is also deepStar's
        }
        const loader = q.get('file') ? hyt.fromFile(fileBase + q.get('file')) : loaders[gen]
        if (!loader) throw new Error('unknown generator ' + gen)
        // (lang left out unless set: it would replace the defaults' loader and initBFS)
        const model = { data: { loader }, lang: {} }

        if (q.get('lang')) {
            model.lang.loader = hyt.fromLangFile(fileBase + q.get('lang'))
            model.lang.initBFS = (ht, n) => { n.precalc.label = ht.langMap && ht.langMap[n.data.name] }
        }
        if (q.get('labels') === '1') {
            // breadth-first numbers, from 0 at the root on every pass (the initialization
            // runs again after a data or layout change; a counter kept across passes
            // numbered the root "Node 251" on a path of 251 nodes)
            let i = 0
            model.lang.initBFS = (ht, n) => { if (!n.parent) i = 0; n.precalc.label = 'Node ' + (i++) }
        }
        if (q.get('labels') === 'name') {
            // the node's own name (CSV ids are dot paths: use the last segment)
            model.lang.initBFS = (ht, n) => {
                const d = n.data || {}
                n.precalc.label = d.name || (d.id !== undefined ? String(d.id).split('.').pop() : undefined)
            }
        }
        if (q.get('multiline') === '1' && model.lang.initBFS) {
            // two-line labels: break at the first space, long single words in the middle
            const init = model.lang.initBFS
            const twoLines = s => !s ? s
                : s.includes(' ') ? s.replace(' ', '\n')
                : s.length >= 8 ? s.slice(0, Math.ceil(s.length / 2)) + '\n' + s.slice(Math.ceil(s.length / 2))
                : s
            model.lang.initBFS = (ht, n) => { init(ht, n); n.precalc.label = twoLines(n.precalc.label) }
        }
        if (q.get('icons') === '1') {
            const emojis = ['🌳', '🐟', '🐦', '🦎', '🐸', '🐭', '🦋', '🌸']
            // iconPercent: node i gets an icon when the running share crosses an integer,
            // so p% of the nodes get one, evenly spread and the same on every run
            const p = Math.max(0, Math.min(100, num(q, 'iconPercent', 100))) / 100
            let i = 0, k = 0
            model.data.initBFS = (ht, n) => {
                const has = Math.floor((i + 1) * p) > Math.floor(i * p)
                i++
                n.precalc.icon = has ? emojis[(k++) % emojis.length] : undefined
            }
        }
        if (q.get('values') === '1') {
            // example data: n.data.value 1..100, the same on every run
            const prev = model.data.initBFS
            let vi = 0
            model.data.initBFS = (ht, n) => {
                if (prev) prev(ht, n)
                n.data = n.data || {}
                if (typeof n.data.value !== 'number') n.data.value = 1 + (Math.imul(vi++ + 1, 2654435761) >>> 0) % 100
            }
        }
        if (!Object.keys(model.lang).length) delete model.lang
        return model
    }

    // ---------------------------------------------------------------------------------
    // the stack

    /** The presets an entry can name: the library's (but defaults) and the application's (window.hytPresets). */
    function presetNames() {
        const lib = Object.keys(hyt.presets).filter(p => p !== 'defaults').concat(['playground'])
        const app = Object.keys(window.hytPresets || {})
        return { library: lib, app }
    }
    // the playground's own preset: fewer emojis (the slowest layer), more nodes, a click centers the node
    const playgroundPreset = () => ({
        filter:      { culling: { weightFilter: { rangeNodes: { min: 150, max: 750 } } } },
        layers: {
            options: { emojis: { invisible: true } },
        },
        interaction: {
            click: {
                action: 'goto',
            },
        },
    })
    // defaults (as an overlay it changes nothing) is not listed but accepted
    const presetFactory = name => (window.hytPresets && window.hytPresets[name]) || (name === 'playground' && playgroundPreset) || hyt.presets[name]

    /** The stack of the URL: [{ name, options?, patch?, own?, overlay?, enabled? }], the entries of every stack= in order. */
    function parseStack(q) {
        const stack = []
        for (const s of q.getAll('stack')) {
            const v = JSON.parse(s)
            for (const e of Array.isArray(v) ? v : [v]) if (e && e.name) stack.push(e)
        }
        return stack
    }

    /** The kind of an entry: a library or application preset, an own entry. */
    const entryKind = e => e.own || e.overlay ? 'own' : presetFactory(e.name) ? (window.hytPresets && window.hytPresets[e.name] ? 'app' : 'library') : 'unknown'

    /**
     * The named overlays for the constructor, with functions: the data, then the
     * stack's enabled entries (presets resolved from their factories, the own entries'
     * modes resolved by resolveNamed), then the harness callbacks.
     * @param options  { fileBase: prefix for file/lang paths (default ''),
     *                   interaction: callbacks to install (e.g. event recorders) }
     */
    /** The mark in a preset's patch for "this entry does not set it" (playground 2's Delete, Move to). */
    const UNSET = '@unset'
    const plainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
    /**
     * A preset's overlay and its patch with the UNSET marks applied: the marked keys taken
     * out of a copy of the overlay (objects copied along the way, the rest kept), the
     * marks taken out of a copy of the patch. Returns [overlay, patch].
     */
    function applyUnset(base, patch) {
        const walk = (b, p) => {
            const ob = plainObject(b) ? Object.assign({}, b) : b, op = {}
            for (const [k, v] of Object.entries(p)) {
                if (v === UNSET) { if (plainObject(ob)) delete ob[k]; continue }
                if (plainObject(v) && plainObject(ob) && plainObject(ob[k])) { const [nb, np] = walk(ob[k], v); ob[k] = nb; if (Object.keys(np).length) op[k] = np }
                else op[k] = v
            }
            return [ob, op]
        }
        return walk(base, patch)
    }

    function buildStack(q, options = {}) {
        const stack = parseStack(q)
        const out = [{ name: 'data', overlay: dataOverlay(q, options.fileBase || '') }]
        // the layer types by name, for the layer options of own entries (added layers)
        const types = {}
        const collect = o => { for (const s of (o && o.layers && Array.isArray(o.layers.stack) ? o.layers.stack : [])) if (s && typeof s === 'object' && s.type) types[s.name || s.type] = s.type }
        for (const e of stack) {
            if (e.enabled === false) continue
            const kind = entryKind(e)
            let overlay
            // a preset with its edits (playground 2): the patch applied right after the preset's
            // overlay; UNSET in the patch takes the key out of the preset's overlay (the entry
            // then does not set it: the earlier entries and the defaults decide; null would
            // switch the option off)
            if (kind === 'library' || kind === 'app') {
                const base = presetFactory(e.name)(e.options)
                if (!e.patch) overlay = base
                else { const [b, p] = applyUnset(base, e.patch); overlay = hyt.composeOverlays(b, hytOptions.resolveNamed(p, n => types[n])) }
            }
            else if (kind === 'own') { collect(e.overlay); overlay = hytOptions.resolveNamed(e.overlay || {}, n => types[n]) }
            else throw new Error('unknown preset ' + e.name)
            collect(overlay)
            out.push({ name: e.name, overlay })
        }
        if (options.interaction) out.push({ name: 'harness', overlay: { interaction: Object.assign({}, options.interaction) } })
        return out
    }

    /** The stack composed into one overlay (the harness; the same result as the stack in the constructor). */
    function buildModel(q, options = {}) {
        return hyt.composeOverlays(...buildStack(q, options).map(e => e.overlay))
    }

    window.hypertreeConfig = { buildModel, buildStack, parseStack, dataOverlay, presetNames, presetFactory, entryKind, merge, applyUnset, UNSET, DATA_PARAMS, SOURCES, APP_BRANCH_PAGE }
})()
