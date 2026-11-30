// The data of a d3-hypertree from URL parameters: a generated tree or a file, and what
// the nodes get (labels, icons, example values). Shared by the library's test harness
// (test/harness.html) and the playground (the sibling project d3-hypertree-playground),
// so every configuration clicked together in the playground can be opened as a test.
//
// The configuration beside the data is the stack (stack=...), the library's entry
// d3-hypertree/meta: parseStack and buildStack (src/meta/stack.ts). A page puts the two
// together: [{ name: 'data', overlay: dataOverlay(q, fileBase) }, ...buildStack(parseStack(q), { compile })].
// (Until 2026-11-30 examples/url.mjs did that and held the pages' eval.)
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
//   file=../examples/data/flare.csv   loaders.fromFile (.d3.json, .csv, SKOS/TreeML .xml),
//                                 relative to the library's test folder; a path that starts
//                                 with / as it is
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
// order (../d3-hypertree-playground/docs/PLAYGROUND-2.md). The provenance of every option names its entry.
//   stack=[{"name":"infovis","options":{...}},            a preset: hyt.presets[name](options)
//          {"name":"playground","patch":{...}},           a preset with edits: the patch
//                                                         applied right after it
//          {"name":"mine","own":true,"overlay":{...}}]    an own entry (any options)
//   enabled:false keeps an entry in the stack without applying it. stack= may come
//   several times: the entries of each, in order (the tests add an own entry per part).
// An overlay is JSON: a function option holds its mode (hytMeta.resolveNamed): a constant, "@name" (a named value), own source (a function expression
// as text, e.g. "d => .02 * d.distScale"), or a scale
// { "@scale": { value, scale, interpolator, opacity | range } }.
//   theme=dark                    (applied by the page, not part of the model)
import * as hyt from 'd3-hypertree'
import { merge } from 'd3-hypertree/meta'

const json = (q, k) => (q.get(k) ? JSON.parse(q.get(k)) : undefined)
const num = (q, k, d) => Number(q.get(k) || d)

// ---------------------------------------------------------------------------------
// the data

/** The URL parameters that describe the data. */
export const DATA_PARAMS = ['gen', 'depth', 'childs', 'n', 'arms', 'file', 'lang', 'labels', 'multiline', 'icons', 'iconPercent', 'values']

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
export function dataOverlay(q, fileBase = '') {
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
    // (a path from the server's root, e.g. an application's file under /app/, without the base)
    const at = p => p.startsWith('/') ? p : fileBase + p
    const loader = q.get('file') ? hyt.fromFile(at(q.get('file'))) : loaders[gen]
    if (!loader) throw new Error('unknown generator ' + gen)
    // (lang left out unless set: it would replace the defaults' loader and initBFS)
    const model = { data: { loader }, lang: {} }

    if (q.get('lang')) {
        model.lang.loader = hyt.fromLangFile(at(q.get('lang')))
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
