// The scalability series of d3-hypertree: the frame rate of the interactions over the number of
// nodes, the branching factor, the size of a fan and the depth, on generated trees in the test
// harness (headless Edge). docs/dev/measurement/SCALABILITY.md.
//
// --origin center (the default): the layout's origin follows the middle of the view
// (navigation.origin), a tree may be as deep as one likes. Every series has one zoom bound
// (.40); the depth series goes to chains of 1 281 links.
// --origin root: the layout's coordinates around the root, as before 2026-12-07. The design
// then keeps every tree inside the layout's depth wall (the clamp of the positions near the
// rim; SCALABILITY.md, "For whoever implements the series"): the depth series at a small zoom
// bound, a second one with a bound per tree, a preflight that verifies the bound on the tree
// that was built, and a guard after every gesture that stops a row that reached the wall
// anyway (no number is reported for it).
//
//   node test/perf/scalability.mjs --prove-guards   the wall's guards fire on a tree beyond it (origin root; a test of the suite)
//   node test/perf/scalability.mjs --dry            the smallest trees of every series, desktop, 1 iteration
//                                                   -> scalability/<date>-dry/
//   node test/perf/scalability.mjs                  all series, desktop and slow, 3 iterations
//                                                   -> scalability/<date>[-<label>]/
//
// Options: --origin center|root; --series n,branching,depth (default; with --origin root also
//   depthOwn; fan only when named); --modes desktop,slow; --views root,mid,leaf;
//   --iterations N; --max-nodes N (larger trees skipped); --heap-limit-mb N (a tree whose heap,
//   extrapolated from the trees before, would pass it is skipped; default 1500); --stop-fps N
//   (an interaction below N frames/sec in a view is not measured in that view on the larger
//   trees of the series; the others go on; default 10); --renderers svg,webgl.filtered[,webgl.all]
//   (default svg,webgl.filtered); --no-build; --server URL; --label "text";
//   --out NAME (the run's folder under scalability/, instead of the date and the label).
// Every run gets a folder of its own (performance/scalability/<name>/scalability.md/.json/.html);
// a name already taken gets -2, -3 ….
// The series' trees are ordered by a growing parameter, so a later tree is never cheaper.
// The HTML report with the charts (scalability-report.mjs) is written at the end.
import { spawn, spawnSync, execSync } from 'node:child_process'
import { writeFileSync, readFileSync, unlinkSync, existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cpus, platform, release, tmpdir } from 'node:os'
import * as L from './lib.mjs'
import { DIR } from './compare.mjs'
import { writeReport } from './scalability-report.mjs'
import { waitForStable } from '../tests/helpers.mjs'

// --- arguments (the origin first: the series depend on it)
const argv = process.argv.slice(2)
const has = k => argv.includes(`--${k}`)
const arg = (k, d) => has(k) ? argv[argv.indexOf(`--${k}`) + 1] : d
const dry = has('dry'), prove = has('prove-guards')
// navigation.origin of the measured trees. center (the default, the library's): the origin
// follows the middle of the view; the positions are relative to it and say nothing about the
// distance from the root, there is no wall to keep away from. root: the layout's coordinates
// around the root (what the runs before 2026-12-07 measured): the zoom bound per tree, the
// preflight and the wall's guard below are about it. (--prove-guards proves the wall's guards.)
const origin = prove ? 'root' : arg('origin', 'center')
if (!['root', 'center'].includes(origin)) { console.error(`--origin root|center, not ${origin}`); process.exit(2) }

// --- the series (SCALABILITY.md "Designing the test data"); zoomMax: the tree's
// navigation.zoom.max. With the origin at the root the largest λ with the deepest node's
// distance from the root ≤ 15; with the origin following, the same bound for every series
const nTree = (c, d) => ({ query: `gen=nTree&depth=${d}&childs=${c}&labels=1`, label: `${c}^${d}`, nodes: (c ** (d + 1) - 1) / (c - 1), depth: d })
const fan = k => ({ query: `gen=fan&n=${k}&depth=3&labels=1`, label: `fan ${k}`, nodes: k + 1 + 1 + 15, depth: 4 })
const deep = (d, zoomMax) => ({ query: `gen=deepStar&arms=4&depth=${d}&labels=1`, label: `deep ${d + 1}`, nodes: 4 * (d + 1) + 1, depth: d + 1, zoomMax })
const SERIES = {
    n:         { title: 'Number of nodes (3 children per node)', zoomMax: .40, trees: [6, 7, 8, 9, 10, 11, 12].map(d => nTree(3, d)) },
    branching: { title: 'Branching factor (N about constant)', zoomMax: .40, trees: [[2, 15], [3, 10], [5, 7], [8, 5], [16, 4], [32, 3]].map(([c, d]) => nTree(c, d)) },
    fan:       { title: 'A fan of k leaves under the root', zoomMax: .40, trees: [1000, 5000, 20000, 50000].map(fan) },
    ...(origin === 'center' ? {
        // chains of 21 to 1 281 links at the zoom bound of the other series: at λ .40 a link is
        // 0.85 units long, the deepest leaf 1 085 units from the root
        depth:     { title: 'Depth (4 arms), the zoom bound of the other series (.40)', zoomMax: .40, trees: [20, 80, 320, 1280].map(d => deep(d)) },
    } : {
        depth:     { title: 'Depth (4 arms), one zoom bound for all (.09)', zoomMax: .09, trees: [20, 40, 60, 80].map(d => deep(d)) },
        depthOwn:  { title: 'Depth (4 arms), each its own safe zoom bound', trees: [[20, .34], [40, .18], [60, .12], [80, .09]].map(([d, z]) => deep(d, z)) },
    }),
}
// the start λ: the suite's wheel zooms up to ×1.175^10 = ×5.02 and its pinch up to ×2.17 and
// down to ×0.21 (lib.mjs wheel, pinch; ratio mode, exponent ≤ 1.6): so every zoom gesture stays
// below 90 % of the bound, and zoom.min below what the pinch reaches
const λStartOf = zoomMax => .18 * zoomMax
const zoomMinOf = λStart => Math.min(1 / 40, λStart * .15)
// the guards' bound: no node nearer to the rim than this; 1 − |z| = 5e-7 is a distance of 15.2
// from the root (the design's budget 15; the clamp is 1 − 1e-8, a distance of 19.1)
const WALL = 1 - 5e-7
// the renderers (the library's presets renderer.*, src/config/presets.ts; the overlays copied
// here so the stack entry is an own one); the night run measures svg and webgl.filtered (the
// user, 2026-12-06), webgl.all on request (--renderers)
const RENDERERS = {
    'svg':            { view: { renderer: 'svg' } },
    'webgl.filtered': { view: { renderer: 'webgl', webgl: { nodes: 'filtered' } } },
    'webgl.all':      { view: { renderer: 'webgl', webgl: { nodes: 'all' } } },
}

// --- the other arguments
// the default leaves out the fan (the user, 2026-12-06: a node with 1 000 children shown is of
// no value to a reader, the fan is a known limit of the concept, not a priority); --series fan
const seriesNames = arg('series', Object.keys(SERIES).filter(s => s !== 'fan').join(',')).split(',').filter(Boolean)
const modes = arg('modes', dry ? 'desktop' : 'desktop,slow').split(',').filter(Boolean)
const views = arg('views', 'root,mid,leaf').split(',').filter(Boolean)
const renderers = arg('renderers', 'svg,webgl.filtered').split(',').filter(Boolean)
for (const r of renderers) if (!RENDERERS[r]) { console.error(`unknown renderer ${r} (${Object.keys(RENDERERS).join(', ')})`); process.exit(2) }
const iterations = Number(arg('iterations', dry ? 1 : 3))
const maxNodes = Number(arg('max-nodes', Infinity))
const heapLimitMB = Number(arg('heap-limit-mb', 1500))
// the stop rule (the user, 2026-12-06): when an interaction falls below this many frames/sec
// (the JS of its median frame) in a view of a tree, that interaction is not measured in that
// view on the larger trees of the series ("wenn er bei 100.000 Nodes schon langsam ist,
// brauchen wir 200.000 nicht mehr"); the other interactions and views go on ("wenn
// Interaktion A unter dieser Framerate fällt, heißt das nicht, dass Interaktion B abgebrochen
// werden muss"). 10 frames/sec (the user).
const stopFps = Number(arg('stop-fps', 10))
const label = arg('label', '')
const kind = dry ? 'scalability-dry' : 'scalability'
// the run's folder: the date and the label (or --out), never an earlier run's
const runName = (() => {
    const day = new Date().toLocaleDateString('sv')
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
    const base = arg('out', [day, dry ? 'dry' : '', slug].filter(Boolean).join('-'))
    let name = base
    for (let i = 2; existsSync(DIR + 'scalability/' + name); i++) name = base + '-' + i
    return name
})()
const OUT = DIR + 'scalability/' + runName + '/'
for (const s of seriesNames) if (!SERIES[s]) { console.error(`unknown series ${s}`); process.exit(2) }
for (const m of modes) if (!L.MODES[m]) { console.error(`unknown mode ${m}`); process.exit(2) }
for (const v of views) if (!['root', 'mid', 'leaf'].includes(v)) { console.error(`unknown view ${v}`); process.exit(2) }

// --- the repository, the lock shared with run.mjs, build and serve (as run.mjs)
const root = fileURLToPath(new URL('../../', import.meta.url))
const git = a => { try { return execSync(`git ${a}`, { cwd: root, encoding: 'utf8' }).trim() } catch { return '' } }
const commit = git('rev-parse --short HEAD') || '-', dirty = git('status --porcelain --untracked-files=no') !== ''
const LOCK = tmpdir() + '/hypertree-perf.lock'
const locked = ()=> { try { const pid = Number(readFileSync(LOCK, 'utf8')); process.kill(pid, 0); return pid !== process.pid } catch { try { unlinkSync(LOCK) } catch {} return false } }
for (let waited = 0; locked(); waited += 10) {
    if (waited === 0) console.log('another measurement is running: waiting ...')
    if (waited > 7200) { console.error('the perf lock was held for two hours: giving up'); process.exit(1) }
    await new Promise(r => setTimeout(r, 10000))
}
writeFileSync(LOCK, String(process.pid))
process.on('exit', ()=> { try { if (readFileSync(LOCK, 'utf8') === String(process.pid)) unlinkSync(LOCK) } catch {} })
const tStart = Date.now()
if (!has('no-build') && !has('server')) {
    console.log('building ...')
    if (spawnSync('npm run build', { cwd: root, shell: true, stdio: 'ignore' }).status) { console.error('build failed'); process.exit(1) }
}
let server = null, base = arg('server', '')
if (!base) {
    const port = 4184
    base = `http://localhost:${port}`
    server = spawn(process.execPath, ['serve.mjs', String(port)], { cwd: root + 'test', stdio: 'ignore' })
    for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/test/harness.html')).ok) break } catch {} await new Promise(r => setTimeout(r, 200)) }
}
base = base.replace(/\/$/, '')

// --- in the page
// the zoom bounds as an own stack entry (helpers.mjs S.navigation): above the harness's own
const zoomQuery = (min, max, renderer = 'svg') => 'stack=' + encodeURIComponent(JSON.stringify([{ name: 'scalability', own: true, overlay: { navigation: { zoom: { min, max }, origin }, ...RENDERERS[renderer] } }]))
// the preflight: the whole tree placed at the upper zoom bound, its largest |z|; then placed
// at the current λ again and a data frame (SCALABILITY.md: the second placement is required)
const PREFLIGHT = () => {
    const ht = harness.ht, λmax = ht.zoomBounds[1], λ = ht.state.transformation.state.λ
    ht.layout.place(ht.data, λmax)
    let maxR = 0, deepest = 0
    ht.data.each(n => { const z = n.layout && n.layout.z; if (z) { const r = Math.hypot(z.re, z.im); if (r > maxR) { maxR = r; deepest = n.depth } } })
    ht.layout.place(ht.data, λ)
    ht.update.data()
    return { maxR, oneMinus: 1 - maxR, deepest, λmax, height: ht.data.height }
}
// the view's node: down the middle child of every node, to half the tree's height (mid) or to a leaf
const PICK = which => {
    const ht = harness.ht, r = ht.data
    if (which === 'root') return { id: r.mergeId, depth: 0 }
    const stop = which === 'mid' ? Math.floor(r.height / 2) : Infinity
    let n = r
    while (n.children && n.children.length && n.depth < stop) n = n.children[n.children.length >> 1]
    return { id: n.mergeId, depth: n.depth }
}
const GOTO = async ([id, λ]) => {
    const ht = harness.ht, n = ht.data.descendants().find(m => m.mergeId === id)
    await ht.api.gotoNode(n)
    await ht.api.gotoλ(λ)
}
// the guards after a gesture (SCALABILITY.md "The last net")
const GUARD = ([atDepth]) => {
    const ht = harness.ht, c = ht.unitdisk.cache, nodes = c.unculledNodes || []
    let maxR = 0, nan = 0
    for (const n of nodes) {
        const z = n.layout && n.layout.z
        if (z) maxR = Math.max(maxR, Math.hypot(z.re, z.im))
        if (!n.cache || isNaN(n.cache.re) || isNaN(n.cache.im)) nan++
    }
    return { maxR, nan, drawn: nodes.length, centerIsRoot: atDepth && c.centerNode === ht.data,
             λ: ht.state.transformation.state.λ, λmax: ht.zoomBounds[1] }
}
const ZOOMS = () => harness.events.filter(e => e.type === 'zoom').map(e => ({ λ: e.λ, atMax: e.atMax, atMin: e.atMin }))
const SELECT = () => {
    const ht = harness.ht, c = ht.unitdisk.cache
    const n = (c.unculledNodes || []).filter(m => m !== ht.data && m.cachep && m.cachep.r < .6).sort((a, b) => a.cachep.r - b.cachep.r)[0]
    if (n) ht.api.select(n)
    return n ? n.mergeId : null
}
const UNSELECT = id => { const ht = harness.ht, n = ht.data.descendants().find(m => m.mergeId === id); if (n) ht.api.toggleSelection(n) }

// --- recording
const samples = {}   // "series|mode|view|tree" -> metric -> values
const add = (key, metric, value) => { if (typeof value === 'number' && !isNaN(value)) ((samples[key] ??= {})[metric] ??= []).push(value) }
const notes = {}     // key -> strings (skipped, guard fired, crashed)
const note = (key, s) => { (notes[key] ??= []).push(s); console.log(`  ${key}: ${s}`) }
const settings = {}  // "series|tree" -> { zoomMax, zoomMin, λStart, preflight, visibleNodes }
const stopped = {}   // "series|mode|renderer|view|gesture" -> { tree, why }: the stop rule fired at that tree
// the interactions of a mode (the select is a single frame and never stopped)
const gesturesOf = mode => L.MODES[mode].touch ? ['drag', 'pinch'] : ['drag', 'wheel', 'hover']
// the interactions the stop rule excludes for a tree in a view: those that fell below stopFps
// on an earlier (smaller) tree of the series
const skipOf = (series, mr, view, tree) => {
    const trees = SERIES[series].trees, i = trees.indexOf(tree), out = new Set()
    for (const g of ['drag', 'wheel', 'hover', 'pinch']) {
        const st = stopped[`${series}|${mr}|${view}|${g}`]
        if (st && i > trees.findIndex(t => t.label === st.tree)) out.add(g)
    }
    return out
}
const heapPerNode = [] // MB per node of the trees loaded so far (the extrapolation)
const fpsOf = frames => { const ms = L.median(frames.map(f => f.js)); return ms > 0 ? 1000 / ms : NaN }
const dist = {}      // key -> gesture -> the JS ms of every frame (all iterations, at most DIST_MAX)
const DIST_MAX = 600
const zoomDist = {}  // key -> gesture (wheel, pinch) -> [λ, JS ms] of every frame (section F: the cost per zoom level)

// everything of a gesture (the report's sections A–E):
//   A  <g>Fps (1000 / the JS of the median frame), <g>MainPerStep (the renderer's main thread)
//   B  the median frame's parts <g>Path, Walk, Project, Labels, Layers (filter/culling.ts
//      cacheMeta.Δ, the layer stack) and per step the browser's <g>Script, Style, Layout
//      (CDP ScriptDuration, RecalcStyleDuration, LayoutDuration) and <g>Other (the rest of
//      the main thread: paint, GC, the compositor's main-thread part)
//   C  the same keys per renderer (the key's renderer part)
//   D  <g>Median (JS ms of the median frame), <g>P95 (of the 95th percentile frame),
//      <g>RafP95 (the displayed frames' 95th percentile interval), <g>Jank (intervals > 33 ms),
//      and dist[key][g] (every frame's JS ms: the distribution)
//   E  <g>HeapMB (the JS heap's growth over the gesture), <g>Gpu (WebGL, GPU ms per frame)
//   F  zoomDist[key][wheel | pinch] (every frame's λ and JS ms: the cost per zoom level)
function record(key, g, frames, raf, m0, m1, steps) {
    const s = L.gestureStats(frames, raf), ms = (k) => (m1[k] - m0[k]) * 1000 / steps
    add(key, g + 'Fps', fpsOf(frames)); add(key, g + 'Median', L.median(frames.map(f => f.js)))
    add(key, g + 'MainPerStep', L.msBetween(m0, m1) / steps)
    add(key, g + 'P95', s.p95Ms); add(key, g + 'RafP95', s.rafP95); add(key, g + 'Jank', s.jank)
    add(key, g + 'Path', s.pathMs); add(key, g + 'Walk', s.selectMs); add(key, g + 'Project', s.projectMs)
    add(key, g + 'Labels', s.labelsMs); add(key, g + 'Layers', s.layersMs); add(key, g + 'Gpu', s.gpuMs)
    const script = ms('ScriptDuration'), style = ms('RecalcStyleDuration'), layout = ms('LayoutDuration'), main = ms('TaskDuration')
    add(key, g + 'Script', script); add(key, g + 'Style', style); add(key, g + 'Layout', layout)
    add(key, g + 'Other', Math.max(0, main - script - style - layout))
    add(key, g + 'HeapMB', (m1.JSHeapUsedSize - m0.JSHeapUsedSize) / 1e6)
    add(key, g + 'Visited', s.visited); if (g === 'drag') add(key, 'visited', s.visited)
    const d = ((dist[key] ??= {})[g] ??= [])
    for (const f of frames) if (d.length < DIST_MAX) d.push(+f.js.toFixed(2))
    //   F  the zoom gestures: every frame's λ with its JS ms
    if (g === 'wheel' || g === 'pinch') {
        const z = ((zoomDist[key] ??= {})[g] ??= [])
        for (const f of frames) if (z.length < DIST_MAX && typeof f.l === 'number') z.push([f.l, +f.js.toFixed(2)])
    }
}

// a guard check: returns null when it holds, else what failed
function guardFailure(g, frames, gesture) {
    if (origin === 'root' && g.maxR > WALL) return `a drawn node at 1 − |z| = ${(1 - g.maxR).toExponential(1)} (bound 5e-7)`
    if (g.nan) return `${g.nan} drawn nodes with NaN positions`
    if (g.centerIsRoot) return 'the center node fell back to the root'
    if (g.λ > g.λmax + 1e-12) return `λ ${g.λ} above the bound ${g.λmax}`
    // (few drawn nodes alone is no failure: zoomed in near a leaf of a small subtree there is
    // little to draw; the smallest count is reported, drawnMin. An empty frame is a failure.)
    if (frames.some(f => f.n === 0)) return `${gesture}: a frame with no drawn node`
    return null
}

async function measureView(o, key, viewNode, λStart, atDepth, skip = new Set()) {
    const { page, cdp, mode } = o, pause = L.pauseFor(mode)
    await page.evaluate(GOTO, [viewNode.id, λStart])
    await waitForStable(page, 120_000)
    const c = await L.diskCenter(page)
    const reset = () => page.evaluate(L.RESET)
    const after = async () => { await page.waitForTimeout(120); return { F: await page.evaluate(L.FRAMES), raf: await page.evaluate(L.RAF) } }
    const check = async (gesture, frames) => {
        const f = guardFailure(await page.evaluate(GUARD, [atDepth]), frames, gesture)
        if (f) note(key, `guard fired after ${gesture}: ${f}${gesture === 'the goto' ? ' (the view is not measured)' : ' (this gesture\'s numbers dropped, the others go on)'}`)
        if (frames.length) add(key, 'drawnMin', Math.min(...frames.map(x => x.n)))
        return !f
    }
    const g0 = await page.evaluate(GUARD, [atDepth])
    if (!(await check('the goto', []))) return false
    add(key, 'visible', g0.drawn)

    // drag, then the 4 s after it (the settled frame, inertia off by default); skipped with
    // the drag when the stop rule fired for it (the 4 s after it need a drag)
    let m0, m1, G, moving, F
    if (!skip.has('drag')) {
        await page.mouse.move(c.cx, c.cy); await page.waitForTimeout(300)
        await reset(); await page.evaluate(L.RAF_ON); m0 = await L.metrics(cdp)
        await L.drag(page, c, pause)
        m1 = await L.metrics(cdp); G = await after(); moving = G.F.filter(f => f.moving)
        // (a fired guard drops this gesture's numbers only; the next gesture starts with a goto)
        if (await check('drag', moving)) {
            record(key, 'drag', moving, G.raf, m0, m1, L.DRAG_STEPS + 1)
            await reset(); m0 = await L.metrics(cdp)
            await page.waitForTimeout(4000)
            m1 = await L.metrics(cdp); F = await page.evaluate(L.FRAMES)
            if (await check('settle', F)) { add(key, 'settleMs', L.msBetween(m0, m1)); add(key, 'settleMaxFrame', Math.max(0, ...F.map(f => f.js))) }
        }
    }

    if (mode.touch && !skip.has('pinch')) {
        // pinch (slow mode)
        await page.evaluate(GOTO, [viewNode.id, λStart]); await waitForStable(page, 120_000)
        await page.evaluate(() => harness.clearEvents())
        await reset(); await page.evaluate(L.RAF_ON); m0 = await L.metrics(cdp)
        await L.pinch(page, cdp, c, pause)
        m1 = await L.metrics(cdp); G = await after(); moving = G.F.filter(f => f.moving)
        if (await check('pinch', moving)) {
            if ((await page.evaluate(ZOOMS)).some(z => z.atMax || z.atMin)) note(key, 'pinch reached a zoom bound (fewer real steps)')
            record(key, 'pinch', moving, G.raf, m0, m1, L.PINCH_STEPS)
        }
    }
    if (!mode.touch && !skip.has('wheel')) {
        // wheel: the steps, then its end (the low-detail burst settles: settleMagic, a detail frame)
        await page.evaluate(GOTO, [viewNode.id, λStart]); await waitForStable(page, 120_000)
        await page.evaluate(() => harness.clearEvents())
        await reset(); await page.evaluate(L.RAF_ON); m0 = await L.metrics(cdp)
        await L.wheel(page, c, pause)
        m1 = await L.metrics(cdp)
        await page.waitForTimeout(600)
        F = await page.evaluate(L.FRAMES); const raf = await page.evaluate(L.RAF)
        const tEnd = F.filter(f => f.moving).reduce((t, f) => Math.max(t, f.t), 0)
        const steps = F.filter(f => f.moving), end = F.filter(f => !f.moving && f.t > tEnd)
        if (await check('wheel', steps)) {
            const zooms = await page.evaluate(ZOOMS)
            if (zooms.some(z => z.atMax || z.atMin)) note(key, 'the wheel reached a zoom bound (fewer real steps)')
            record(key, 'wheel', steps, raf, m0, m1, L.WHEEL_STEPS)
            add(key, 'wheelEndMs', end.reduce((a, f) => a + f.js, 0)); add(key, 'wheelMaxλ', Math.max(0, ...zooms.map(z => z.λ)))
        }
    }
    if (!mode.touch && !skip.has('hover')) {
        // hover (desktop): the style frames
        await page.evaluate(GOTO, [viewNode.id, λStart]); await waitForStable(page, 120_000)
        await reset(); await page.evaluate(L.RAF_ON); m0 = await L.metrics(cdp)
        await L.hoverSweep(page, c, pause)
        m1 = await L.metrics(cdp); G = await after()
        const style = G.F.filter(f => f.reason === 'style')
        if (await check('hover', style)) record(key, 'hover', style, G.raf, m0, m1, L.HOVER_STEPS)
        await page.mouse.move(5, 5)
    }

    // select: a node near the middle, the frames of 500 ms (from the view again: a gesture before
    // may have been dropped by a guard and left the view elsewhere)
    await page.evaluate(GOTO, [viewNode.id, λStart]); await waitForStable(page, 120_000)
    await page.waitForTimeout(300)
    await reset(); m0 = await L.metrics(cdp)
    const id = await page.evaluate(SELECT)
    await page.waitForTimeout(500)
    m1 = await L.metrics(cdp); F = await page.evaluate(L.FRAMES)
    if (id !== null) {
        if (await check('select', F)) { add(key, 'selectMs', L.msBetween(m0, m1)); add(key, 'selectMaxFrame', Math.max(0, ...F.map(f => f.js))) }
        await page.evaluate(UNSELECT, id); await page.waitForTimeout(200)
    }
    // false only when the goto to the view itself fired a guard (the view is invalid as a whole)
    return true
}

async function measureTree(browser, seriesName, tree, modeName, renderer) {
    const mr = `${modeName}|${renderer}`
    const S = SERIES[seriesName], zoomMax = tree.zoomMax ?? S.zoomMax
    const λStart = λStartOf(zoomMax), zoomMin = zoomMinOf(λStart)
    const treeKey = `${seriesName}|${tree.label}`
    if (tree.nodes > maxNodes) { note(`${treeKey}|${mr}`, `skipped: ${tree.nodes} nodes > --max-nodes`); return }
    const perNode = heapPerNode.length ? Math.max(...heapPerNode) : 0
    if (perNode && tree.nodes * perNode > heapLimitMB) {
        note(`${treeKey}|${mr}`, `skipped: heap about ${Math.round(tree.nodes * perNode)} MB (from ${(perNode * 1e6 / 1024).toFixed(2)} KB per node) > ${heapLimitMB} MB`)
        return
    }
    let o
    try {
        o = await L.open(browser, base, null, modeName, '', `${tree.query}&${zoomQuery(zoomMin, zoomMax, renderer)}`)
    } catch (e) { note(`${treeKey}|${mr}`, `the page did not load: ${String(e.message || e).split('\n')[0]}`); return }
    const { page, cdp } = o
    let crashed = false
    page.on('crash', () => { crashed = true })
    try {
        if (o.mode.rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
        await page.evaluate(L.HOOKS)
        const heap = (await L.metrics(cdp)).JSHeapUsedSize / 1e6
        const nodes = await page.evaluate(() => harness.ht.data.descendants().length)
        if (nodes >= 20000) heapPerNode.push(heap / nodes)
        // (the preflight is the wall's: only with the root as the origin; it places the whole tree)
        const pre = origin === 'root' ? await page.evaluate(PREFLIGHT) : null
        const vis = await page.evaluate(() => harness.ht.args.filter.nodes.count.visibleNodes)
        if (!settings[treeKey]) settings[treeKey] = { zoomMax, zoomMin, λStart, nodes, depth: tree.depth, heapMB: +heap.toFixed(1), preflight: pre, visibleNodes: vis }
        add(`${treeKey}|${mr}|tree`, 'heapMB', heap)
        if (pre && pre.maxR > WALL) {
            note(`${treeKey}|${mr}`, `PREFLIGHT FAILED: at λ ${pre.λmax} the deepest node (depth ${pre.deepest}) is at 1 − |z| = ${pre.oneMinus.toExponential(1)}: the tree or its zoom bound violates the design, not measured`)
            return
        }
        if (o.mode.rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: o.mode.rate })
        for (const view of views) {
            const vn = await page.evaluate(PICK, view)
            const key = `${seriesName}|${mr}|${view}|${tree.label}`
            const skip = skipOf(seriesName, mr, view, tree)
            if (gesturesOf(modeName).every(g => skip.has(g))) continue
            if (skip.size) note(key, `not measured (stop rule): ${[...skip].join(', ')}`)
            const ok = await measureView(o, key, vn, λStart, view !== 'root', skip)
            if (!ok) { note(key, 'row stopped: no number reported for this view'); delete samples[key]; continue }
            // the stop rule, per interaction and view: below stopFps this interaction is not
            // measured in this view on the larger trees of the series; the others go on
            const r = samples[key] || {}
            for (const g of gesturesOf(modeName)) {
                const vs = r[g + 'Fps'], v = vs && vs[vs.length - 1], sk = `${seriesName}|${mr}|${view}|${g}`
                if (typeof v === 'number' && v < stopFps && !stopped[sk]) {
                    stopped[sk] = { tree: tree.label, why: `${g} ${v.toFixed(2)} frames/sec` }
                    note(key, `stop rule: ${g} ${v.toFixed(2)} frames/sec (below ${stopFps}): not measured on the larger trees of this series in this view (${modeName}, ${renderer})`)
                }
            }
        }
    } catch (e) {
        note(`${treeKey}|${mr}`, crashed ? 'the page crashed (out of memory?)' : `error: ${String(e.message || e).split('\n')[0]}`)
    } finally {
        await o.ctx.close().catch(() => {})
    }
}

// --- the proof that the guards fire (SCALABILITY.md: a test of the suite, not a measurement)
async function proveGuards(browser) {
    console.log('proving the guards: deepStar depth 40 with zoom.max .65, a view at an arm\'s end at λ .5')
    const o = await L.open(browser, base, null, 'desktop', '', `gen=deepStar&arms=4&depth=40&labels=1&${zoomQuery(1 / 40, .65)}`)
    const { page } = o
    await page.evaluate(L.HOOKS)
    const pre = await page.evaluate(PREFLIGHT)
    const preFails = pre.maxR > WALL
    console.log(`  preflight: deepest node at 1 − |z| = ${pre.oneMinus.toExponential(1)} -> ${preFails ? 'fails (as it must)' : 'PASSES (wrong)'}`)
    const leaf = await page.evaluate(PICK, 'leaf')
    await page.evaluate(GOTO, [leaf.id, .5])
    await waitForStable(page, 60_000).catch(() => {})
    const g = await page.evaluate(GUARD, [true])
    const f = guardFailure(g, [], 'the goto')
    console.log(`  guard after the goto: ${f ? 'fires (as it must): ' + f : 'SILENT (wrong)'}`)
    await o.ctx.close()
    return preFails && !!f
}

// --- run
const browser = await L.launch()
let gpu = null
if (prove) {
    const ok = await proveGuards(browser)
    await browser.close(); if (server) server.kill()
    console.log(ok ? 'the guards work' : 'THE GUARDS DO NOT WORK: fix the suite before measuring')
    process.exit(ok ? 0 : 1)
}
const plan = seriesNames.map(s => [s, dry ? SERIES[s].trees.slice(0, 2) : SERIES[s].trees])
for (let it = 1; it <= iterations; it++)
    for (const [s, trees] of plan)
        for (const modeName of modes) for (const renderer of renderers)
            for (const tree of trees) {
                // the stop rule: a tree is left out only when every interaction of every view
                // is stopped on it (loading it would measure nothing)
                const mr = `${modeName}|${renderer}`
                if (views.every(v => gesturesOf(modeName).every(g => skipOf(s, mr, v, tree).has(g)))) continue
                console.log(`${it}/${iterations} ${s} ${modeName} ${renderer} ${tree.label} (${tree.nodes} nodes)`)
                await measureTree(browser, s, tree, modeName, renderer)
            }
await browser.close()
if (server) server.kill()

// --- write
const result = {
    kind, date: new Date().toISOString(), label, iterations, lib: { commit, dirty },
    machine: { cpu: cpus()[0].model, cores: cpus().length, os: `${platform()} ${release()}`, node: process.version },
    runtimeMin: +((Date.now() - tStart) / 60000).toFixed(1),
    settings, notes, stopFps, stopped, renderers, modes, views, origin, dist, zoomDist,
    rows: Object.fromEntries(Object.entries(samples).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).map(([mk, v]) => [mk, L.stats(v)]))])),
}
mkdirSync(OUT, { recursive: true })
writeFileSync(OUT + 'scalability.json', JSON.stringify(result, null, 1))

const cell = (row, m, d = 0) => { const s = row && row[m]; return s && s.n ? (s.n > 1 ? `${s.mean.toFixed(d)} ± ${s.sd.toFixed(d)}` : s.mean.toFixed(d)) : '-' }
const md = []
md.push(`# Scalability${dry ? ' (dry run)' : ''}`, '',
    `Generated by test/perf/scalability.mjs, do not edit. ${result.date.slice(0, 16).replace('T', ' ')}${label ? `, "${label}"` : ''}. ${iterations} iteration(s); cells are mean ± standard deviation over the iterations.`, '',
    `Library ${commit}${dirty ? ' (uncommitted changes)' : ''}. ${result.machine.cpu}, ${result.machine.os}, Node ${result.machine.node}. Runtime ${result.runtimeMin} min. navigation.origin ${origin}.`, '',
    (origin === 'center'
        ? 'The design (docs/dev/measurement/SCALABILITY.md): the layout\'s origin follows the middle of the view, so a tree may be as deep as one likes; every series has one zoom bound (navigation.zoom.max). Guards after every gesture stop a view with an empty frame, positions that are no numbers, or a zoom beyond the bound.'
        : 'The design (docs/dev/measurement/SCALABILITY.md): the layout\'s coordinates are the root\'s; every tree has its own navigation.zoom.max, the largest λ that keeps its deepest node inside the layout\'s depth wall; a preflight verified it on the built tree; guards after every gesture stop a view that reached the wall anyway.')
    + ' Views: root, a node at half the height, a leaf (down the middle child). frames/sec = 1000 / the median JS of the gesture\'s frames (the rate the JS allows). Desktop: wheel and hover; slow (CPU ×6, touch): pinch.', '')
const notesFor = prefix => Object.entries(notes).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => `- ${k}: ${v.join('; ')}`)
for (const [s] of plan) {
    md.push(`## ${SERIES[s].title}`, '')
    const st = Object.entries(settings).filter(([k]) => k.startsWith(s + '|'))
    if (st.length) {
        // (the deepest node's distance from the root at the bound, in hyperbolic units: a link
        // is 2·artanh λ long, the root's links half of it; with the root as the origin also
        // where the preflight found it)
        const reach = v => ((v.depth - .5) * 2 * Math.atanh(v.zoomMax)).toFixed(1)
        md.push(`| tree | nodes | depth | zoom.max | start λ | deepest node from the root at the bound, units |${origin === 'root' ? ' the same as 1 − abs(z) (preflight) |' : ''} heap MB after loading |`, `|---|---:|---:|---:|---:|---:|${origin === 'root' ? '---:|' : ''}---:|`)
        for (const [k, v] of st) md.push(`| ${k.split('|')[1]} | ${v.nodes} | ${v.depth} | ${v.zoomMax} | ${v.λStart.toFixed(3)} | ${reach(v)} |${v.preflight ? ` ${v.preflight.oneMinus.toExponential(1)} |` : origin === 'root' ? ' - |' : ''} ${v.heapMB} |`)
        md.push('')
    }
    for (const modeName of modes) for (const renderer of renderers) for (const view of views) {
        const keys = Object.keys(samples).filter(k => k.startsWith(`${s}|${modeName}|${renderer}|${view}|`))
        if (!keys.length) continue
        const desk = modeName === 'desktop'
        md.push(`### ${modeName}, ${renderer}, view at the ${view}`, '')
        md.push(`| tree | drawn | fewest drawn | walked | drag frames/sec | drag p95 ms | ${desk ? 'wheel frames/sec | wheel end ms | hover frames/sec' : 'pinch frames/sec | pinch main ms/step'} | settle main ms (4 s) | select ms |`)
        md.push(`|---|---:|---:|---:|---:|---:|${desk ? '---:|---:|---:' : '---:|---:'}|---:|---:|`)
        for (const k of keys) {
            const r = result.rows[k]
            const fewest = r && r.drawnMin && r.drawnMin.n ? Math.min(...r.drawnMin.values) : '-'
            md.push(`| ${k.split('|')[4]} | ${cell(r, 'visible')} | ${fewest} | ${cell(r, 'visited')} | ${cell(r, 'dragFps')} | ${cell(r, 'dragP95', 1)} | ${desk ? `${cell(r, 'wheelFps')} | ${cell(r, 'wheelEndMs', 1)} | ${cell(r, 'hoverFps')}` : `${cell(r, 'pinchFps')} | ${cell(r, 'pinchMainPerStep', 1)}`} | ${cell(r, 'settleMs')} | ${cell(r, 'selectMs', 1)} |`)
        }
        md.push('')
    }
    const n = notesFor(s + '|')
    if (n.length) md.push('Notes:', '', ...n, '')
}
writeFileSync(OUT + 'scalability.md', md.join('\n') + '\n')
console.log(`written ${OUT}scalability.md / .json (${result.runtimeMin} min)`)
console.log(`written ${writeReport(OUT + 'scalability.json')}`)
