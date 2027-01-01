// The scalability result as an HTML report with charts. Self-contained (inline SVG, no
// libraries), light and dark. One tab per series; per series the sections
//   A  frame rate over the parameter, one line per interaction
//   B  where a frame's time goes: the median frame's parts and the browser's share, stacked
//   C  the renderers compared, one line per renderer
//   D  how smooth it feels: the median frame, the 95th percentile frame and the displayed
//      frames' 95th percentile interval, and the distribution of all frames
//   E  memory: the JS heap after loading, and its growth over a gesture
// each as small multiples (rows: desktop and slow, columns: the three views).
//
//   node test/perf/scalability-report.mjs [run | path.json]   (run: a folder under scalability/; default the newest)
//   node test/perf/scalability-report.mjs --dummy      (invented data: scalability/dummy/, to judge the report)
// -> scalability.html next to the JSON (compare.mjs DIR + scalability/<run>/). scalability.mjs calls it at the end of a run.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { DIR } from './compare.mjs'

const RUNS = DIR + 'scalability/'
export function writeReport(name = readdirSync(RUNS).filter(n => n !== 'dummy').sort().at(-1)) {
    const file = /\.json$/.test(name) ? name : RUNS + name + '/scalability.json'
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const out = file.replace(/\.json$/, '.html')
    writeFileSync(out, html(data))
    return out
}

// --- invented data with the shape of a real result (to judge the report before a run)
function dummy() {
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const noise = (v, f = .08) => v * (1 + (rnd() - .5) * 2 * f)
    const st = vals => { const n = vals.length, mean = vals.reduce((a, b) => a + b, 0) / n; return { n, mean, sd: Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1)), values: vals } }
    const series = {
        n:         { zoomMax: .4, trees: [6, 7, 8, 9, 10, 11, 12].map(d => ({ label: `3^${d}`, nodes: (3 ** (d + 1) - 1) / 2, fan: 3 })) },
        branching: { zoomMax: .4, trees: [[2, 15], [3, 10], [5, 7], [8, 5], [16, 4], [32, 3]].map(([c, d]) => ({ label: `${c}^${d}`, nodes: (c ** (d + 1) - 1) / (c - 1), fan: c })) },
        fan:       { zoomMax: .4, trees: [1000, 5000, 20000, 50000].map(k => ({ label: `fan ${k}`, nodes: k + 17, fan: k })) },
        depth:     { zoomMax: .09, trees: [20, 40, 60, 80].map(d => ({ label: `deep ${d + 1}`, nodes: 4 * (d + 1) + 1, fan: 1, depth: d + 1 })) },
        depthOwn:  { trees: [[20, .34], [40, .18], [60, .12], [80, .09]].map(([d, z]) => ({ label: `deep ${d + 1}`, nodes: 4 * (d + 1) + 1, fan: 1, depth: d + 1, zoomMax: z })) },
    }
    const renderers = ['svg', 'webgl.filtered'], modes = ['desktop', 'slow'], views = ['root', 'mid', 'leaf']
    const settings = {}, rows = {}, dist = {}, zoomDist = {}, notes = {}, stopped = {}
    for (const [s, S] of Object.entries(series)) for (const t of S.trees) {
        const zoomMax = t.zoomMax ?? S.zoomMax
        settings[`${s}|${t.label}`] = { zoomMax, zoomMin: .01, λStart: .18 * zoomMax, nodes: t.nodes, heapMB: +(6 + t.nodes * .00068).toFixed(1), preflight: { oneMinus: 1e-4 / (t.depth || 1) }, visibleNodes: { min: 150, max: 500 } }
        for (const mode of modes) for (const r of renderers) {
            const slow = mode === 'slow' ? 9 : 1, gl = r === 'svg' ? 1 : .45
            const stopAt = s === 'fan' && mode === 'slow' ? 'fan 5000' : null
            if (stopAt) stopped[`${s}|${mode}|${r}`] = { tree: stopAt, why: 'pinch 6.2 frames/sec' }
            if (stopAt && S.trees.indexOf(t) > S.trees.findIndex(x => x.label === stopAt)) continue
            rows[`${s}|${t.label}|${mode}|${r}|tree`] = { heapMB: st([noise(6 + t.nodes * .00068 * (r === 'svg' ? 1 : 1.1), .03)]) }
            for (const v of views) {
                const drawn = s === 'fan' && v === 'root' ? t.fan + 17 : Math.min(t.nodes, v === 'leaf' ? 300 : 420)
                const walked = drawn * Math.min(t.fan, 8) * .9
                const key = `${s}|${mode}|${r}|${v}|${t.label}`, row = rows[key] = {}
                const put = (k, f) => { row[k] = st([0, 1, 2].map(() => f())) }
                put('visible', () => drawn); put('drawnMin', () => drawn * .6); put('visited', () => walked)
                for (const g of mode === 'slow' ? ['drag', 'pinch'] : ['drag', 'wheel', 'hover']) {
                    const zoomCost = g === 'pinch' || g === 'wheel' ? 1.25 : 1
                    const parts = {
                        Path:    .004 * (t.depth || 6) * slow,
                        Walk:    walked * .00035 * slow * zoomCost,
                        Project: drawn * .00008 * slow,
                        Labels:  (g === 'hover' ? .25 : .45) * slow,
                        Layers:  g === 'hover' ? drawn * .0012 * slow * gl : drawn * .0045 * slow * gl,
                    }
                    const js = Object.values(parts).reduce((a, b) => a + b, 0)
                    for (const [p, ms] of Object.entries(parts)) put(g + p, () => noise(ms))
                    put(g + 'Median', () => noise(js)); put(g + 'Fps', () => 1000 / noise(js))
                    put(g + 'P95', () => noise(js * 1.7)); put(g + 'RafP95', () => noise(Math.max(16.7, js * 1.9 + (r === 'svg' ? 3 : 1))))
                    put(g + 'Jank', () => Math.max(0, noise(js * 1.9 - 33, .3)))
                    const style = drawn * .0009 * slow * (r === 'svg' ? 1 : .5), layout = drawn * .0012 * slow * (r === 'svg' ? 1 : .55)
                    put(g + 'Script', () => noise(js * 1.08)); put(g + 'Style', () => noise(style)); put(g + 'Layout', () => noise(layout)); put(g + 'Other', () => noise(js * .15 + 1))
                    put(g + 'MainPerStep', () => noise(js * 1.08 + style + layout + js * .15 + 1))
                    put(g + 'HeapMB', () => noise(.3 + drawn * .002, .5)); if (r !== 'svg') put(g + 'Gpu', () => noise(.4 + drawn * .0015))
                    const d = ((dist[key] ??= {})[g] = [])
                    for (let i = 0; i < 150; i++) d.push(+(js * Math.exp((rnd() - .5) * .8) * (rnd() < .05 ? 2.5 : 1)).toFixed(2))
                    if (g === 'wheel' || g === 'pinch') {
                        // λ from the start up and back (wheel ×5, pinch ×2.2 and ×0.21); the cost grows with λ
                        const λ0 = .18 * zoomMax, z = ((zoomDist[key] ??= {})[g] = [])
                        for (let i = 0; i < 120; i++) {
                            const f = g === 'wheel' ? Math.pow(5, Math.sin(i / 119 * Math.PI)) : Math.pow(i < 60 ? 2.2 : .21, Math.sin((i % 60) / 59 * Math.PI))
                            z.push([+(λ0 * f).toPrecision(4), +(js * (.7 + .5 * f / 5) * Math.exp((rnd() - .5) * .4)).toFixed(2)])
                        }
                    }
                }
                put('settleMs', () => noise(5 + drawn * .01 * slow)); put('selectMs', () => noise(2 + drawn * .008 * slow))
                if (mode === 'desktop') put('wheelEndMs', () => noise(1 + t.nodes * .00002))
            }
        }
    }
    notes['fan|slow|svg'] = ['stop rule: pinch 6.2 frames/sec at the root on fan 5000 (below 10): not measured on the larger trees of this series in this view (slow, svg)']
    notes['fan|slow|webgl.filtered'] = ['stop rule: pinch 6.2 frames/sec at the root on fan 5000 (below 10): not measured on the larger trees of this series in this view (slow, webgl.filtered)']
    return { kind: 'scalability-dummy', date: new Date().toISOString(), label: 'INVENTED DATA: only to judge the report', iterations: 3, lib: { commit: 'dummy', dirty: false },
             machine: { cpu: 'no machine (invented data)', cores: 0, os: '-', node: '-' }, runtimeMin: 0, settings, notes, stopFps: 10, stopped, renderers, modes, views, rows, dist, zoomDist }
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function html(data) {
    const title = data.kind === 'scalability-dry' ? 'Scalability (dry run)' : data.kind === 'scalability-dummy' ? 'Scalability (invented data)' : 'Scalability'
    // (results before 2026-12-07 name no origin: the layout's coordinates were the root's)
    const origin = data.origin || 'root'
    const meta = `${data.date.slice(0, 16).replace('T', ' ')} · library ${data.lib.commit}${data.lib.dirty ? ' (uncommitted changes)' : ''} · navigation.origin ${origin} · ${data.iterations} iteration(s) · ${data.runtimeMin} min · ${data.machine.cpu.trim()}`
    const design = origin === 'center'
        ? 'The layout\'s origin follows the middle of the view: a tree may be as deep as one likes, every series has one zoom bound (guards after every gesture: no empty frame, no position that is not a number).'
        : 'Every tree has its own zoom bound that keeps its deepest node inside the layout\'s depth wall (verified per tree; guards after every gesture).'
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
.viz-root {
  color-scheme: light;
  --page: #f9f9f7; --surface-1: #fcfcfb; --text-primary: #0b0b0b; --text-secondary: #52514e;
  --muted: #898781; --grid: #e1e0d9; --axis: #c3c2b7; --border: rgba(11,11,11,0.10);
  --series-1: #2a78d6; --series-2: #eb6834; --series-3: #1baf7a; --series-4: #eda100;
  --series-5: #e87ba4; --series-6: #008300; --series-7: #6250d6; --series-8: #e34948;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --page: #0d0d0d; --surface-1: #1a1a19; --text-primary: #f0efec; --text-secondary: #c3c2b7;
    --muted: #898781; --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10);
    --series-1: #3987e5; --series-2: #d95926; --series-3: #199e70; --series-4: #c98500;
    --series-5: #d55181; --series-6: #0ca30c; --series-7: #9085e9; --series-8: #e66767;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --page: #0d0d0d; --surface-1: #1a1a19; --text-primary: #f0efec; --text-secondary: #c3c2b7;
  --muted: #898781; --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10);
  --series-1: #3987e5; --series-2: #d95926; --series-3: #199e70; --series-4: #c98500;
  --series-5: #d55181; --series-6: #0ca30c; --series-7: #9085e9; --series-8: #e66767;
}
body { margin: 0; }
.viz-root { background: var(--page); color: var(--text-primary); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 24px 32px 48px; min-height: 100vh; box-sizing: border-box; }
h1 { font-size: 22px; margin: 0 0 4px; font-weight: 650; }
h2 { font-size: 18px; margin: 30px 0 2px; font-weight: 650; }
.meta, .sub { color: var(--text-secondary); }
.sub { margin: 2px 0 10px; max-width: 1000px; }
.warn { color: var(--text-primary); font-weight: 600; }
.bar { display: flex; flex-wrap: wrap; gap: 14px 22px; align-items: center; margin: 14px 0 4px; position: sticky; top: 0; background: var(--page); padding: 8px 0; z-index: 3; border-bottom: 1px solid var(--grid); }
.bar label { color: var(--text-secondary); font-size: 12.5px; margin-right: 6px; }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.seg button { border: 0; background: transparent; color: var(--text-secondary); padding: 5px 11px; font: inherit; font-size: 13px; cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--surface-1); color: var(--text-primary); font-weight: 600; }
.legend { display: flex; gap: 14px; flex-wrap: wrap; margin: 4px 0 8px; }
.legend span { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 13px; }
.legend i { width: 14px; height: 3px; border-radius: 2px; display: inline-block; }
.legend i.sw { height: 10px; width: 10px; border-radius: 2px; }
.grid { display: grid; grid-template-columns: repeat(3, minmax(260px, 1fr)); gap: 12px; max-width: 1200px; }
.panel { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 10px 10px 4px; position: relative; }
.panel h3 { font-size: 13px; font-weight: 600; margin: 0 0 2px 4px; color: var(--text-secondary); }
.panel svg { display: block; width: 100%; height: auto; overflow: visible; }
.empty { color: var(--muted); font-size: 13px; padding: 60px 0; text-align: center; }
.tick { fill: var(--muted); font-size: 10.5px; font-variant-numeric: tabular-nums; }
.ref { fill: var(--muted); font-size: 10px; }
.atitle { fill: var(--text-secondary); font-size: 11px; }
.dlabel { font-size: 10.5px; fill: var(--text-secondary); }
.tip { position: absolute; pointer-events: none; background: var(--surface-1); border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,.12); white-space: nowrap; z-index: 2; }
.tip b { font-variant-numeric: tabular-nums; }
.tip .k { color: var(--text-secondary); }
details { margin: 10px 0 0; max-width: 1200px; }
summary { cursor: pointer; color: var(--text-secondary); }
table { border-collapse: collapse; margin: 8px 0; font-size: 12px; font-variant-numeric: tabular-nums; }
th, td { padding: 3px 8px; border-bottom: 1px solid var(--grid); text-align: right; }
th:first-child, td:first-child { text-align: left; }
th { color: var(--text-secondary); font-weight: 600; }
ul.notes { color: var(--text-secondary); font-size: 13px; padding-left: 18px; }
</style></head>
<body><div class="viz-root">
<h1>${esc(title)}</h1>
<div class="meta">${esc(meta)}</div>
${data.kind === 'scalability-dummy' ? '<p class="sub warn">Invented data: only to judge the layout of the report. No number on this page was measured.</p>' : ''}
<p class="sub">${esc(design)} An interaction that falls below ${esc(data.stopFps ?? 10)} frames/sec in a view is not measured in that view on the larger trees of the series; the others go on. Views: the root, a node at half the height, a leaf. Desktop: drag, wheel, hover; slow (CPU ×6, touch): drag, pinch.</p>
<div class="bar">
  <div><label>series</label><span class="seg" id="f-series"></span></div>
  <div><label>renderer (A, B, D, E, F)</label><span class="seg" id="f-renderer"></span></div>
  <div><label>interaction (B, C, D)</label><span class="seg" id="f-gesture"></span></div>
</div>
<div id="report"></div>
</div>
<script>
const DATA = ${JSON.stringify(data)};
// results before the renderer was a parameter: key series|mode|view|tree -> series|mode|svg|view|tree
for (const k of Object.keys(DATA.rows)) { const p = k.split('|'); if (p.length === 4 && p[3] !== 'tree') { DATA.rows[[p[0], p[1], 'svg', p[2], p[3]].join('|')] = DATA.rows[k]; delete DATA.rows[k] } }
const RENDERERS = DATA.renderers || ['svg'], MODES = DATA.modes || ['desktop', 'slow'], VIEWS = DATA.views || ['root', 'mid', 'leaf']
const SERIES_META = {
  n:         { title: 'Number of nodes (3 children per node)', x: 'nodes', log: true },
  branching: { title: 'Branching factor (N about constant)', x: 'children per node', log: true },
  fan:       { title: 'A fan of k leaves under the root', x: 'leaves in the fan', log: true },
  // (with the origin following the view the depth series spans 21 to 1 281: a log axis)
  depth:     DATA.origin === 'center' ? { title: 'Depth (4 arms), the zoom bound of the other series', x: 'depth', log: true }
                                      : { title: 'Depth (4 arms), one zoom bound for all', x: 'depth', log: false },
  depthOwn:  { title: 'Depth (4 arms), each its own safe zoom bound', x: 'depth', log: false },
}
const GESTURES = [
  { id: 'drag',  name: 'drag',  color: 'var(--series-1)' },
  { id: 'wheel', name: 'wheel', color: 'var(--series-2)', only: 'desktop' },
  { id: 'hover', name: 'hover', color: 'var(--series-3)', only: 'desktop' },
  { id: 'pinch', name: 'pinch', color: 'var(--series-4)', only: 'slow' },
]
const RCOLOR = { 'svg': 'var(--series-1)', 'webgl.filtered': 'var(--series-2)', 'webgl.all': 'var(--series-3)' }
// B: the parts, bottom to top: the frame's JS by stage, then the browser
const PARTS = [
  { k: 'Path', name: 'path to the center', color: 'var(--series-1)' },
  { k: 'Walk', name: 'filter walk', color: 'var(--series-2)' },
  { k: 'Project', name: 'projection, groups', color: 'var(--series-3)' },
  { k: 'Labels', name: 'labels, cells', color: 'var(--series-4)' },
  { k: 'Layers', name: 'layers (SVG, WebGL batch)', color: 'var(--series-5)' },
  { k: 'Style', name: 'browser: style', color: 'var(--series-6)' },
  { k: 'Layout', name: 'browser: layout', color: 'var(--series-7)' },
  { k: 'Other', name: 'browser: paint, GC, other', color: 'var(--series-8)' },
]
// D: the three times of a frame
const FEEL = [
  { k: 'Median', name: 'JS, median frame', color: 'var(--series-1)' },
  { k: 'P95', name: 'JS, 95th percentile frame', color: 'var(--series-2)' },
  { k: 'RafP95', name: 'displayed, 95th percentile interval', color: 'var(--series-3)' },
]
const VIEW_NAMES = { root: 'view at the root', mid: 'view at half the height', leaf: 'view at a leaf' }
const seriesAll = [...new Set(Object.keys(DATA.settings).map(k => k.split('|')[0]))]
const state = { series: seriesAll[0], renderer: RENDERERS[0], gesture: 'drag' }

const el = (tag, attrs = {}, parent) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e }
const h = (tag, attrs = {}, text, parent) => { const e = document.createElement(tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; if (parent) parent.appendChild(e); return e }
const fmt = v => v >= 100 ? Math.round(v).toLocaleString('en') : v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)
const fmtX = v => v >= 1e6 ? (v / 1e6).toFixed(1).replace(/\\.0$/, '') + 'M' : v >= 1e3 ? (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\\.0$/, '') + 'k' : String(+v.toPrecision(3))

function treesOf(series) {
  const out = []
  for (const [k, s] of Object.entries(DATA.settings)) {
    const [ser, label] = k.split('|')
    if (ser !== series) continue
    let x = s.nodes
    if (series === 'branching') x = +label.split('^')[0]
    if (series === 'fan') x = +label.split(' ')[1]
    if (series === 'depth' || series === 'depthOwn') x = +label.split(' ')[1]
    out.push({ label, x, s })
  }
  return out.sort((a, b) => a.x - b.x)
}
const row = (series, mode, r, view, label) => DATA.rows[[series, mode, r, view, label].join('|')]
const val = (series, mode, r, view, label, key) => { const x = row(series, mode, r, view, label); const s = x && x[key]; return s && s.n ? s : null }

// --- a panel's axes. kind: 'log' or 'lin' for y; refs: [[value, text]]
function axes(panel, series, trees, yvals, o) {
  const W = 390, H = 222, m = { l: 54, r: 78, t: 10, b: 30 }
  const svg = el('svg', { viewBox: \`0 0 \${W} \${H}\`, role: 'img', 'aria-label': o.aria }, panel)
  const xs = trees.map(t => t.x), xlog = SERIES_META[series].log
  const fx = v => { const a = xlog ? Math.log(xs[0]) : xs[0], b = xlog ? Math.log(xs[xs.length - 1]) : xs[xs.length - 1]; const p = xlog ? Math.log(v) : v; return m.l + (b === a ? .5 : (p - a) / (b - a)) * (W - m.l - m.r) }
  let fy, ticks = []
  if (o.y === 'log') {
    const lo = Math.pow(10, Math.floor(Math.log10(Math.max(1e-3, Math.min(...yvals))))), hi = Math.pow(10, Math.ceil(Math.log10(Math.max(...yvals))))
    fy = v => m.t + (1 - (Math.log(Math.max(v, lo)) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * (H - m.t - m.b)
    for (let d = lo; d <= hi * 1.0001; d *= 10) for (const f of [1, 3]) if (d * f <= hi * 1.0001) ticks.push(d * f)
    o.lo = lo; o.hi = hi
  } else {
    // (from 0, or below it when a value is negative: the heap's growth after a collection)
    const top = Math.max(0, ...yvals) * 1.08, bottom = Math.min(0, ...yvals) * 1.08
    const span = (top - bottom) || 1, mag = Math.pow(10, Math.floor(Math.log10(span)))
    const step = mag * ([1, 2, 5].find(f => span / (mag * f) <= 5) || 10)
    const hi = Math.max(step, Math.ceil(top / step) * step), lo = Math.floor(bottom / step) * step
    fy = v => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b)
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.abs(v) < 1e-9 ? 0 : v)
    o.lo = lo; o.hi = hi
  }
  for (const v of ticks) {
    const y = fy(v)
    el('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: 'var(--grid)', 'stroke-width': 1 }, svg)
    el('text', { x: m.l - 6, y: y + 3.5, 'text-anchor': 'end', class: 'tick' }, svg).textContent = fmtX(v)
  }
  for (const [v, t] of o.refs || []) if (v >= o.lo && v <= o.hi) {
    const y = fy(v)
    el('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: 'var(--axis)', 'stroke-width': 1 }, svg)
    el('text', { x: m.l + 4, y: y - 3, class: 'ref' }, svg).textContent = t
  }
  el('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: 'var(--axis)', 'stroke-width': 1 }, svg)
  for (const t of trees) el('text', { x: fx(t.x), y: H - m.b + 14, 'text-anchor': 'middle', class: 'tick' }, svg).textContent = fmtX(t.x)
  // the axes' titles: the y unit above the y axis, the parameter under the x axis
  // (the y axis' title beside its ticks, turned by 90°, centered on the plot's height)
  const cy = (m.t + H - m.b) / 2
  if (o.unit) el('text', { x: 11, y: cy, 'text-anchor': 'middle', transform: \`rotate(-90 11 \${cy})\`, class: 'atitle' }, svg).textContent = o.unit
  el('text', { x: (m.l + W - m.r) / 2, y: H - 3, 'text-anchor': 'middle', class: 'atitle' }, svg).textContent = SERIES_META[series].x + ' →'
  return { svg, W, H, m, fx, fy }
}
// the hover: a hairline snapping to the nearest tree, one tooltip (lines: [[value text, name]])
function hover(panel, A, trees, linesAt) {
  const { svg, W, H, m, fx } = A
  const hair = el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--axis)', 'stroke-width': 1, visibility: 'hidden' }, svg)
  const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg)
  const tip = h('div', { class: 'tip', hidden: '' }, undefined, panel)
  hit.addEventListener('pointermove', ev => {
    const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W
    const t = trees.reduce((a, b) => Math.abs(fx(b.x) - px) < Math.abs(fx(a.x) - px) ? b : a)
    hair.setAttribute('x1', fx(t.x)); hair.setAttribute('x2', fx(t.x)); hair.setAttribute('visibility', 'visible')
    tip.replaceChildren()
    h('div', { class: 'k' }, \`\${t.label} · \${t.s.nodes.toLocaleString('en')} nodes\`, tip)
    for (const [v, name] of linesAt(t)) { const d = h('div', {}, undefined, tip); h('b', {}, v, d); d.appendChild(document.createTextNode(' ' + name)) }
    const pr = panel.getBoundingClientRect()
    tip.hidden = false
    tip.style.left = Math.min(ev.clientX - pr.left + 14, pr.width - tip.offsetWidth - 4) + 'px'
    tip.style.top = (ev.clientY - pr.top + 10) + 'px'
  })
  hit.addEventListener('pointerleave', () => { tip.hidden = true; hair.setAttribute('visibility', 'hidden') })
}
// lines with ringed dots and direct labels at their last point
function lines(A, trees, defs) {
  const { svg, fx, fy, H, m } = A, labels = []
  for (const d of defs) {
    const pts = trees.map(t => [t, d.at(t)]).filter(p => p[1] !== null && p[1] !== undefined && !isNaN(p[1]))
    if (!pts.length) continue
    el('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + fx(p[0].x).toFixed(1) + ' ' + fy(p[1]).toFixed(1)).join(''), fill: 'none', stroke: d.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg)
    for (const [t, v] of pts) el('circle', { cx: fx(t.x), cy: fy(v), r: 4, fill: d.color, stroke: 'var(--surface-1)', 'stroke-width': 2 }, svg)
    const last = pts[pts.length - 1]
    if (d.label) labels.push({ y: fy(last[1]), x: fx(last[0].x) + 7, name: d.label })
  }
  labels.sort((a, b) => a.y - b.y)
  for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 11) labels[i].y = labels[i - 1].y + 11
  const floor = H - m.b - 6
  for (let i = labels.length - 1; i >= 0; i--) { const max = i === labels.length - 1 ? floor : labels[i + 1].y - 11; if (labels[i].y > max) labels[i].y = max }
  for (const lb of labels) el('text', { x: lb.x, y: lb.y + 3.5, class: 'dlabel' }, svg).textContent = lb.name
}
const legend = (parent, items, swatch) => { const lg = h('div', { class: 'legend' }, undefined, parent); for (const it of items) { const s = h('span', {}, undefined, lg); const i = h('i', { class: swatch ? 'sw' : '' }, undefined, s); i.style.background = it.color; s.appendChild(document.createTextNode(it.name)) } }
// the 2 × 3 panels of a section
function panels(parent, draw) {
  const grid = h('div', { class: 'grid' }, undefined, parent)
  for (const mode of MODES) for (const view of VIEWS) {
    const p = h('div', { class: 'panel' }, undefined, grid)
    h('h3', {}, \`\${mode} · \${VIEW_NAMES[view]}\`, p)
    if (draw(p, mode, view) === false) h('div', { class: 'empty' }, 'no values (not measured, skipped or stopped: see the notes)', p)
  }
}
const gestureFor = mode => { const g = GESTURES.find(x => x.id === state.gesture); return g && (!g.only || g.only === mode) ? g : null }

// --- A: frame rate per interaction
function sectionA(root, series, trees) {
  h('h2', {}, 'A · Frame rate over ' + SERIES_META[series].x, root)
  h('p', { class: 'sub' }, \`Frames/sec the JS of the median frame allows (1000 / its ms), \${state.renderer}. One line per interaction; reference lines at 60 and 30 frames/sec.\`, root)
  legend(root, GESTURES.map(g => ({ name: g.name + (g.only ? ' (' + g.only + ')' : ''), color: g.color })))
  panels(root, (p, mode, view) => {
    const defs = GESTURES.filter(g => !g.only || g.only === mode).map(g => ({ color: g.color, label: g.name, at: t => { const v = val(series, mode, state.renderer, view, t.label, g.id + 'Fps'); return v ? v.mean : null } }))
    const ys = defs.flatMap(d => trees.map(d.at)).filter(v => v)
    if (!ys.length) return false
    const A = axes(p, series, trees, ys, { y: 'log', unit: 'frames/sec', refs: [[60, '60/s'], [30, '30/s']], aria: \`A, \${mode}, \${view}\` })
    lines(A, trees, defs)
    hover(p, A, trees, t => defs.map((d, i) => { const v = d.at(t); return v ? [fmt(v) + ' /s', d.label] : null }).filter(Boolean))
  })
}
// --- B: the parts of a frame, stacked
function sectionB(root, series, trees) {
  h('h2', {}, 'B · Where the time of a frame goes', root)
  h('p', { class: 'sub' }, \`\${state.gesture}, \${state.renderer}: the median frame's JS by stage, then the browser's time per step (style, layout, the rest: paint, garbage collection). One step of a gesture is about one frame. Stacked; the top is about the main thread per step.\`, root)
  legend(root, PARTS, true)
  panels(root, (p, mode, view) => {
    const g = gestureFor(mode); if (!g) return false
    const stack = trees.map(t => { let acc = 0; return PARTS.map(pt => { const v = val(series, mode, state.renderer, view, t.label, g.id + pt.k); const y0 = acc; acc += v ? v.mean : 0; return [y0, acc, v ? v.mean : 0] }) })
    const tops = stack.map(s => s[s.length - 1][1])
    if (!tops.some(v => v > 0)) return false
    const A = axes(p, series, trees, tops, { y: 'lin', unit: 'ms', refs: [[16.7, '16.7 ms'], [33.3, '33 ms']], aria: \`B, \${mode}, \${view}\` })
    PARTS.forEach((pt, i) => {
      if (!stack.some(s => s[i][2] > 0)) return
      const up = trees.map((t, j) => A.fx(t.x).toFixed(1) + ' ' + A.fy(stack[j][i][1]).toFixed(1))
      const down = trees.map((t, j) => A.fx(t.x).toFixed(1) + ' ' + A.fy(stack[j][i][0]).toFixed(1)).reverse()
      el('path', { d: 'M' + up.join('L') + 'L' + down.join('L') + 'Z', fill: pt.color, 'fill-opacity': .85, stroke: 'var(--surface-1)', 'stroke-width': 1 }, A.svg)
    })
    hover(p, A, trees, t => { const j = trees.indexOf(t); return PARTS.map((pt, i) => [fmt(stack[j][i][2]) + ' ms', pt.name]).reverse().concat([[fmt(tops[j]) + ' ms', 'in all']]) })
  })
}
// --- C: the renderers
function sectionC(root, series, trees) {
  h('h2', {}, 'C · The renderers compared', root)
  h('p', { class: 'sub' }, \`\${state.gesture}: frames/sec of the median frame per renderer.\${RENDERERS.length < 2 ? ' Only one renderer was measured.' : ''}\`, root)
  legend(root, RENDERERS.map(r => ({ name: r, color: RCOLOR[r] })))
  panels(root, (p, mode, view) => {
    const g = gestureFor(mode); if (!g) return false
    const defs = RENDERERS.map(r => ({ color: RCOLOR[r], label: r, at: t => { const v = val(series, mode, r, view, t.label, g.id + 'Fps'); return v ? v.mean : null } }))
    const ys = defs.flatMap(d => trees.map(d.at)).filter(v => v)
    if (!ys.length) return false
    const A = axes(p, series, trees, ys, { y: 'log', unit: 'frames/sec', refs: [[60, '60/s'], [30, '30/s']], aria: \`C, \${mode}, \${view}\` })
    lines(A, trees, defs)
    hover(p, A, trees, t => defs.map(d => { const v = d.at(t); return v ? [fmt(v) + ' /s', d.label] : null }).filter(Boolean))
  })
}
// --- D: how smooth it feels: three times and the distribution
function sectionD(root, series, trees) {
  h('h2', {}, 'D · How smooth it feels', root)
  h('p', { class: 'sub' }, \`\${state.gesture}, \${state.renderer}: the JS of the median and of the 95th percentile frame, and the 95th percentile interval between the frames the screen showed (style, layout, paint, GPU and compositor included). Under it every frame: the band from the 25th to the 75th percentile, whiskers to the 5th and 95th, frames beyond as dots. Lower is better; 16.7 ms is 60 frames/sec.\`, root)
  legend(root, FEEL)
  panels(root, (p, mode, view) => {
    const g = gestureFor(mode); if (!g) return false
    const defs = FEEL.map(f => ({ color: f.color, label: f.k === 'RafP95' ? 'displayed p95' : f.k === 'P95' ? 'JS p95' : 'JS median', at: t => { const v = val(series, mode, state.renderer, view, t.label, g.id + f.k); return v ? v.mean : null } }))
    const dists = trees.map(t => { const d = DATA.dist && DATA.dist[[series, mode, state.renderer, view, t.label].join('|')]; return d && d[g.id] ? d[g.id].slice().sort((a, b) => a - b) : null })
    const ys = defs.flatMap(d => trees.map(d.at)).concat(dists.flatMap(d => d || [])).filter(v => v > 0)
    if (!ys.length) return false
    const A = axes(p, series, trees, ys, { y: 'log', unit: 'ms per frame', refs: [[16.7, '16.7 ms'], [33.3, '33 ms']], aria: \`D, \${mode}, \${view}\` })
    const q = (a, f) => a[Math.min(a.length - 1, Math.floor(a.length * f))]
    trees.forEach((t, j) => {
      const d = dists[j]; if (!d || !d.length) return
      const x = A.fx(t.x), w = 7
      el('line', { x1: x, x2: x, y1: A.fy(q(d, .05)), y2: A.fy(q(d, .95)), stroke: 'var(--muted)', 'stroke-width': 1 }, A.svg)
      el('rect', { x: x - w, y: A.fy(q(d, .75)), width: 2 * w, height: Math.max(1, A.fy(q(d, .25)) - A.fy(q(d, .75))), fill: 'var(--muted)', 'fill-opacity': .18, rx: 2 }, A.svg)
      for (const v of d) if (v > q(d, .95)) el('circle', { cx: x, cy: A.fy(v), r: 1.6, fill: 'var(--muted)', 'fill-opacity': .6 }, A.svg)
    })
    lines(A, trees, defs)
    hover(p, A, trees, t => { const j = trees.indexOf(t), out = defs.map(d => { const v = d.at(t); return v ? [fmt(v) + ' ms', d.label] : null }).filter(Boolean); const jank = val(series, mode, state.renderer, view, t.label, g.id + 'Jank'); if (jank) out.push([fmt(jank.mean), 'displayed intervals > 33 ms']); if (dists[j]) out.push([String(dists[j].length), 'frames']); return out })
  })
}
// --- E: memory
function sectionE(root, series, trees) {
  h('h2', {}, 'E · Memory', root)
  h('p', { class: 'sub' }, \`The JS heap after loading the tree (per renderer), and its growth over a gesture (\${state.renderer}; a garbage collection during the gesture makes it smaller or negative: a hint, not an allocation count).\`, root)
  const grid = h('div', { class: 'grid' }, undefined, root)
  for (const mode of MODES) {
    const p = h('div', { class: 'panel' }, undefined, grid)
    h('h3', {}, \`\${mode} · heap after loading\`, p)
    const defs = RENDERERS.map(r => ({ color: RCOLOR[r], label: r, at: t => { const v = DATA.rows[[series, t.label, mode, r, 'tree'].join('|')]; return v && v.heapMB ? v.heapMB.mean : (r === RENDERERS[0] ? t.s.heapMB : null) } }))
    const ys = defs.flatMap(d => trees.map(d.at)).filter(v => v)
    if (!ys.length) { h('div', { class: 'empty' }, 'no values', p); continue }
    const A = axes(p, series, trees, ys, { y: SERIES_META[series].log ? 'log' : 'lin', unit: 'MB', aria: \`E heap, \${mode}\` })
    lines(A, trees, defs)
    hover(p, A, trees, t => defs.map(d => { const v = d.at(t); return v ? [fmt(v) + ' MB', d.label] : null }).filter(Boolean))
  }
  {
    const p = h('div', { class: 'panel' }, undefined, grid)
    h('h3', {}, \`growth over a gesture · view at the root\`, p)
    const defs = []
    for (const mode of MODES) for (const g of GESTURES) if (!g.only || g.only === mode) defs.push({ color: g.color, label: g.name + (mode === 'slow' ? ' (slow)' : ''), at: t => { const v = val(series, mode, state.renderer, 'root', t.label, g.id + 'HeapMB'); return v ? v.mean : null } })
    const ys = defs.flatMap(d => trees.map(d.at)).filter(v => v !== null)
    if (!ys.length) h('div', { class: 'empty' }, 'no values', p)
    else { const A = axes(p, series, trees, ys, { y: 'lin', unit: 'MB', aria: 'E growth' }); lines(A, trees, defs); hover(p, A, trees, t => defs.map(d => { const v = d.at(t); return v !== null ? [fmt(v) + ' MB', d.label] : null }).filter(Boolean)) }
  }
}
// --- F: the cost per zoom level: the zoom gesture's frames by their λ, one line per tree
// (the median JS ms in log-spaced λ bins); the trees are ordered, so one hue light to dark
const RAMP = ['#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b']
function sectionF(root, series, trees) {
  h('h2', {}, 'F · Cost per zoom level', root)
  h('p', { class: 'sub' }, \`The zoom gesture's frames (desktop: the wheel, slow: the pinch), \${state.renderer}: the JS ms of a frame over the zoom λ it drew, the median in bins of λ. One line per tree of the series, light to dark from the smallest to the largest.\`, root)
  const colorOf = i => RAMP[Math.round(trees.length < 2 ? RAMP.length - 1 : 2 + i * (RAMP.length - 3) / (trees.length - 1))]
  legend(root, trees.map((t, i) => ({ name: t.label, color: colorOf(i) })))
  const grid = h('div', { class: 'grid' }, undefined, root)
  for (const mode of MODES) for (const view of VIEWS) {
    const p = h('div', { class: 'panel' }, undefined, grid)
    const g = mode === 'slow' ? 'pinch' : 'wheel'
    h('h3', {}, \`\${mode} · \${g} · \${VIEW_NAMES[view]}\`, p)
    const per = trees.map(t => { const z = DATA.zoomDist && DATA.zoomDist[[series, mode, state.renderer, view, t.label].join('|')]; return z && z[g] && z[g].length ? z[g] : null })
    const all = per.flatMap(z => z || [])
    if (!all.length) { h('div', { class: 'empty' }, 'no values (not measured, skipped or stopped: see the notes)', p); continue }
    const W = 390, H = 222, m = { l: 54, r: 78, t: 10, b: 30 }
    const svg = el('svg', { viewBox: \`0 0 \${W} \${H}\`, role: 'img', 'aria-label': \`F, \${mode}, \${view}\` }, p)
    const lmin = Math.min(...all.map(a => a[0])), lmax = Math.max(...all.map(a => a[0]))
    const ymin = Math.max(.01, Math.min(...all.map(a => a[1]))), ymax = Math.max(...all.map(a => a[1]))
    const ylo = Math.pow(10, Math.floor(Math.log10(ymin))), yhi = Math.pow(10, Math.ceil(Math.log10(ymax)))
    const fx = v => m.l + (lmax === lmin ? .5 : (Math.log(v) - Math.log(lmin)) / (Math.log(lmax) - Math.log(lmin))) * (W - m.l - m.r)
    const fy = v => m.t + (1 - (Math.log(Math.max(v, ylo)) - Math.log(ylo)) / (Math.log(yhi) - Math.log(ylo))) * (H - m.t - m.b)
    for (let d = ylo; d <= yhi * 1.0001; d *= 10) for (const f of [1, 3]) { const v = d * f; if (v > yhi * 1.0001) continue; const y = fy(v); el('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: 'var(--grid)', 'stroke-width': 1 }, svg); el('text', { x: m.l - 6, y: y + 3.5, 'text-anchor': 'end', class: 'tick' }, svg).textContent = fmtX(v) }
    for (const [v, t] of [[16.7, '16.7 ms'], [33.3, '33 ms']]) if (v >= ylo && v <= yhi) { const y = fy(v); el('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: 'var(--axis)', 'stroke-width': 1 }, svg); el('text', { x: m.l + 4, y: y - 3, class: 'ref' }, svg).textContent = t }
    el('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: 'var(--axis)', 'stroke-width': 1 }, svg)
    // x ticks: 1, 2, 5 per decade inside the range
    for (let d = Math.pow(10, Math.floor(Math.log10(lmin))); d <= lmax; d *= 10) for (const f of [1, 2, 5]) { const v = d * f; if (v < lmin * .999 || v > lmax * 1.001) continue; el('text', { x: fx(v), y: H - m.b + 14, 'text-anchor': 'middle', class: 'tick' }, svg).textContent = String(+v.toPrecision(2)) }
    const cy = (m.t + H - m.b) / 2
    el('text', { x: 11, y: cy, 'text-anchor': 'middle', transform: \`rotate(-90 11 \${cy})\`, class: 'atitle' }, svg).textContent = 'ms per frame'
    el('text', { x: (m.l + W - m.r) / 2, y: H - 3, 'text-anchor': 'middle', class: 'atitle' }, svg).textContent = 'zoom λ →'
    // the bins: 8 in log λ over the panel's range
    const B = 8, edge = i => Math.exp(Math.log(lmin) + i / B * (Math.log(lmax) - Math.log(lmin)))
    const med = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1] }
    const binned = per.map(z => { if (!z) return null; const out = []; for (let i = 0; i < B; i++) { const lo = edge(i), hi = edge(i + 1); const inb = z.filter(a => a[0] >= lo * .9999 && (i === B - 1 ? a[0] <= hi * 1.0001 : a[0] < hi)); if (inb.length) out.push([Math.sqrt(lo * hi), med(inb.map(a => a[1])), inb.length]) } return out })
    binned.forEach((b, i) => {
      if (!b || !b.length) return
      el('path', { d: b.map((q, j) => (j ? 'L' : 'M') + fx(q[0]).toFixed(1) + ' ' + fy(q[1]).toFixed(1)).join(''), fill: 'none', stroke: colorOf(i), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg)
      for (const q of b) el('circle', { cx: fx(q[0]), cy: fy(q[1]), r: 3.5, fill: colorOf(i), stroke: 'var(--surface-1)', 'stroke-width': 1.5 }, svg)
    })
    // the hover: the nearest bin, every tree's median there
    const hair = el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--axis)', 'stroke-width': 1, visibility: 'hidden' }, svg)
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg)
    const tip = h('div', { class: 'tip', hidden: '' }, undefined, p)
    hit.addEventListener('pointermove', ev => {
      const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W
      let bi = 0; for (let i = 0; i < B; i++) if (Math.abs(fx(Math.sqrt(edge(i) * edge(i + 1))) - px) < Math.abs(fx(Math.sqrt(edge(bi) * edge(bi + 1))) - px)) bi = i
      const x = fx(Math.sqrt(edge(bi) * edge(bi + 1)))
      hair.setAttribute('x1', x); hair.setAttribute('x2', x); hair.setAttribute('visibility', 'visible')
      tip.replaceChildren(); h('div', { class: 'k' }, \`λ \${edge(bi).toPrecision(2)} – \${edge(bi + 1).toPrecision(2)}\`, tip)
      binned.forEach((b, i) => { const q = b && b.find(q => Math.abs(q[0] - Math.sqrt(edge(bi) * edge(bi + 1))) < 1e-12); if (!q) return; const d = h('div', {}, undefined, tip); h('b', {}, fmt(q[1]) + ' ms', d); d.appendChild(document.createTextNode(\` \${trees[i].label} (\${q[2]} frames)\`)) })
      const pr = p.getBoundingClientRect(); tip.hidden = false
      tip.style.left = Math.min(ev.clientX - pr.left + 14, pr.width - tip.offsetWidth - 4) + 'px'; tip.style.top = (ev.clientY - pr.top + 10) + 'px'
    })
    hit.addEventListener('pointerleave', () => { tip.hidden = true; hair.setAttribute('visibility', 'hidden') })
  }
}
function table(root, series, trees) {
  const d = h('details', {}, undefined, root)
  h('summary', {}, 'Table: every value of this series', d)
  const keys = ['visible', 'drawnMin', 'visited', 'dragFps', 'dragP95', 'dragRafP95', 'dragMainPerStep', 'wheelFps', 'wheelEndMs', 'hoverFps', 'pinchFps', 'pinchMainPerStep', 'settleMs', 'selectMs']
  const t = h('table', {}, undefined, d), hr = h('tr', {}, undefined, h('thead', {}, undefined, t))
  for (const c of ['tree', 'mode', 'renderer', 'view', 'zoom.max', ...keys]) h('th', {}, c, hr)
  const tb = h('tbody', {}, undefined, t)
  for (const mode of MODES) for (const r of RENDERERS) for (const view of VIEWS) for (const tr of trees) {
    const x = row(series, mode, r, view, tr.label); if (!x) continue
    const rr = h('tr', {}, undefined, tb)
    for (const c of [tr.label, mode, r, view, tr.s.zoomMax]) h('td', {}, String(c), rr)
    for (const k of keys) { const s = x[k]; h('td', {}, s && s.n ? (k === 'drawnMin' ? fmt(Math.min(...s.values)) : fmt(s.mean)) : '-', rr) }
  }
}
function render() {
  const root = document.getElementById('report'), s = state.series, trees = treesOf(s)
  root.replaceChildren()
  h('h2', {}, SERIES_META[s] ? SERIES_META[s].title : s, root)
  h('p', { class: 'sub' }, trees.map(t => \`\${t.label}: zoom.max \${t.s.zoomMax}\`).join(' · '), root)
  const notes = Object.entries(DATA.notes).filter(([k]) => k.startsWith(s + '|'))
  if (notes.length) { const ul = h('ul', { class: 'notes' }, undefined, root); for (const [k, v] of notes) h('li', {}, k + ': ' + v.join('; '), ul) }
  sectionA(root, s, trees); sectionB(root, s, trees); sectionC(root, s, trees); sectionD(root, s, trees); sectionE(root, s, trees); sectionF(root, s, trees)
  table(root, s, trees)
}
function seg(id, items, key) {
  const box = document.getElementById(id)
  for (const [v, text] of items) {
    const b = h('button', { 'aria-pressed': String(state[key] === v) }, text, box)
    b.addEventListener('click', () => { state[key] = v; for (const x of box.children) x.setAttribute('aria-pressed', String(x === b)); render() })
  }
}
seg('f-series', seriesAll.map(s => [s, s]), 'series')
seg('f-renderer', RENDERERS.map(r => [r, r]), 'renderer')
seg('f-gesture', GESTURES.map(g => [g.id, g.name + (g.only ? ' (' + g.only + ')' : '')]), 'gesture')
render()
</script>
</body></html>
`
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('test/perf/scalability-report.mjs')
if (isMain) {
    if (process.argv.includes('--dummy')) {
        mkdirSync(RUNS + 'dummy', { recursive: true })
        const out = RUNS + 'dummy/scalability.html'
        writeFileSync(out, html(dummy()))
        console.log('written', out)
    } else console.log('written', writeReport(...process.argv.slice(2, 3)))
}
