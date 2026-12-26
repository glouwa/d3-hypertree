// Audits what a page's hypertree does per frame while dragging and pinching: the frames
// (by reason and by what asked for them), the time between frames, the filter's phases,
// the layers, the DOM writes with the share that wrote the value already there, the
// functions the time goes to (a CPU profile) and the browser's own part (style, layout,
// paint) of the main thread (a trace). Finds unnecessary work in a frame; the
// performance suite measures speed over many runs, this looks into one.
//
//   node audit-updates.mjs <url> [tree expression] [--phone] [--cpu 4] [--plain] [--before <js>] [--json file] [--size 1280x800]
//
//   node audit-updates.mjs "http://localhost:3300/lib/test/harness.html?gen=nTree&depth=6&children=4" ht
//   node audit-updates.mjs "http://localhost:3000/otol.html?c=mammalia" app.hypertree --phone --cpu 4
//
// --phone: a 390x844 touch screen (the gestures are touches: a one-finger drag, a pinch
// out and in); without it the mouse (a drag, the wheel). --cpu n: the CPU n times slower.
// --plain: without the DOM observer (it costs about a fifth of the script time): for the
// times. --before <js>: run in the page before the gestures (`ht` is the tree), e.g. a
// configure to compare a setting.
// A write is redundant when the attribute had the value before (a MutationObserver with
// attributeOldValue sees every setAttribute, classList and style write).
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const argv = process.argv.slice(2)
const flag = name => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true }
const opt = name => { const i = argv.indexOf(name); return i < 0 ? undefined : argv.splice(i, 2)[1] }
const phone = flag('--phone'), plain = flag('--plain'), cpu = Number(opt('--cpu') || 1), jsonFile = opt('--json'), before = opt('--before')
const size = (opt('--size') || (phone ? '390x844' : '1280x800')).split('x').map(Number)
const [url, treeExpr = 'ht'] = argv
if (!url) { console.error('usage: node audit-updates.mjs <url> [tree expression] [--phone] [--cpu n] [--json file] [--size WxH]'); process.exit(2) }

const browser = await chromium.launch({ channel: 'msedge' })
const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 3 : 1 })
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
page.on('pageerror', e => console.log('[pageerror]', e.message))
await page.goto(url)
await page.waitForFunction(expr => { try { return Boolean((0, eval)(expr)) } catch { return false } }, treeExpr, { timeout: 60_000 })
await page.evaluate(expr => (0, eval)(expr).initPromise, treeExpr)
await page.waitForTimeout(3000)                                  // fonts, the weight filter's settling
if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })

if (before) { await page.evaluate(([expr, js]) => new Function('ht', js)((0, eval)(expr)), [treeExpr, before]); await page.waitForTimeout(2500) }

// --- the instruments, in the page ----------------------------------------------------------
await page.evaluate(([expr, plain]) => {
    const ht = (0, eval)(expr), ud = ht.unitdisk
    const A = window.__audit = { ht, log: null }
    const fresh = () => ({ frames: [], ticks: [], raf: 0, rafBy: {}, layers: {}, filter: [0, 0, 0, 0], outside: { writes: 0, redundant: 0, added: 0, removed: 0 } })
    A.reset = () => { A.log = fresh() }
    A.reset()

    // who asked: the first functions of the stack outside the frame itself
    const caller = () => (new Error().stack || '').split('\n').slice(3)
        .map(l => (l.match(/at (?:async )?([^\s(]+) \(/) || [])[1])
        .filter(f => f && !/^(Object\.)?(frame|data|transformation|pathes|layout)$|^UnitDisk\.|^update\./.test(f))
        .slice(0, 3).join(' < ') || '(anonymous)'

    const svg = ud.view.parent.ownerSVGElement || ud.view.parent
    const mo = new MutationObserver(() => {})
    if (!plain) mo.observe(svg, { subtree: true, attributes: true, attributeOldValue: true, childList: true, characterData: true, characterDataOldValue: true })
    const layerOf = el => { for (let e = el; e && e !== svg; e = e.parentNode) if (e.id && e.parentNode && e.parentNode.classList && e.parentNode.classList.contains('plane')) return e.id; return '(other)' }
    // the records since the last call, counted per layer group and attribute
    const take = () => {
        const sum = { writes: 0, redundant: 0, added: 0, removed: 0, by: {} }
        for (const r of mo.takeRecords()) {
            const layer = layerOf(r.target)
            if (r.type === 'childList') { sum.added += r.addedNodes.length; sum.removed += r.removedNodes.length; const b = sum.by[layer + ' (elements)'] ||= { writes: 0, redundant: 0 }; b.writes += r.addedNodes.length + r.removedNodes.length; continue }
            const now = r.type === 'attributes' ? r.target.getAttribute(r.attributeName) : r.target.data
            const key = layer + ' ' + (r.type === 'attributes' ? r.attributeName : '#text')
            const b = sum.by[key] ||= { writes: 0, redundant: 0 }
            b.writes++; sum.writes++
            if (now === r.oldValue) { b.redundant++; sum.redundant++ }
        }
        return sum
    }

    // bitmaps of text made now (label-layer.ts textImage): count and time
    const bitmaps = { n: 0, ms: 0 }
    const toDataURL = HTMLCanvasElement.prototype.toDataURL
    HTMLCanvasElement.prototype.toDataURL = function (...a) { const t0 = performance.now(); const r = toDataURL.apply(this, a); bitmaps.n++; bitmaps.ms += performance.now() - t0; return r }

    let tick = 0
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = f => { A.log.raf++; const c = caller(); A.log.rafBy[c] = (A.log.rafBy[c] || 0) + 1; return raf(t => f(t)) }
    // the browser's animation frames, whether the tree draws or not
    const beat = t => { tick++; A.log.ticks.push(t); raf(beat) }
    raf(beat)

    const frame = ud.frame.bind(ud)
    ud.frame = reason => {
        const before = take()                                    // writes outside a frame
        for (const k of ['writes', 'redundant', 'added', 'removed']) A.log.outside[k] += before[k]
        const by = caller(), t0 = performance.now(), b0 = { ...bitmaps }
        ud.cacheMeta = null
        frame(reason)
        const ms = performance.now() - t0, dom = take()
        const meta = ud.layerStack.d3meta || { names: [], Δ: [] }
        let layerMs = 0
        meta.names.forEach((n, i) => { const l = A.log.layers[n] ||= { calls: 0, ms: 0 }; l.calls++; l.ms += meta.Δ[i]; layerMs += meta.Δ[i] })
        if (ud.cacheMeta) ud.cacheMeta.Δ.forEach((d, i) => { A.log.filter[i] += d })
        A.log.frames.push({ reason, by, tick, ms, layerMs, bitmaps: bitmaps.n - b0.n, bitmapMs: bitmaps.ms - b0.ms, top: meta.names.map((n, i) => [n, meta.Δ[i]]).sort((a, b) => b[1] - a[1]).slice(0, 2), visible: ud.cache.unculledNodes ? ud.cache.unculledNodes.length : 0, labels: ud.cache.labels ? ud.cache.labels.length : 0, cells: ud.cache.cells ? ud.cache.cells.length : 0, dom })
    }
    A.result = () => {
        const rest = take()
        for (const k of ['writes', 'redundant', 'added', 'removed']) A.log.outside[k] += rest[k]
        return { ...A.log, elements: svg.querySelectorAll('*').length }
    }
    A.box = () => { const r = ud.view.parent.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
}, [treeExpr, plain])

// --- the gestures ------------------------------------------------------------------------------
const box = await page.evaluate(() => __audit.box())
const cx = box.x + box.w / 2, cy = box.y + box.h / 2, R = Math.min(box.w, box.h) / 2
const at = (fx, fy) => ({ x: Math.round(cx + fx * R), y: Math.round(cy + fy * R) })
const rest = ms => page.waitForTimeout(ms)
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id })) })
const results = []

// the browser's own work on the main thread between the marks, from a trace
const NATIVE = /^(UpdateLayoutTree|RecalculateStyles|Layout|HitTest|UpdateLayout|Paint|PrePaint|PaintImage|UpdateLayerTree|Layerize|CompositeLayers|Commit|LayerTreeHost|ProxyMain::|WaitForCommit|LocalFrameView|InlineNode::|Blink\.)/
function analyzeTrace(events) {
    const s = events.find(e => e.name === 'audit-start'), e2 = events.find(e => e.name === 'audit-end')
    if (!s || !e2) return null
    const xs = events.filter(e => e.ph === 'X' && e.pid === s.pid && e.tid === s.tid && e.dur > 0 && e.ts >= s.ts && e.ts + e.dur <= e2.ts).sort((a, b) => a.ts - b.ts || b.dur - a.dur)
    const self = new Map(), stack = []
    let busy = 0
    for (const e of xs) {
        while (stack.length && stack[stack.length - 1].end <= e.ts) stack.pop()
        if (stack.length) { const p = stack[stack.length - 1]; self.set(p.ev, self.get(p.ev) - Math.min(e.dur, p.end - e.ts)) }
        else busy += e.dur
        self.set(e, e.dur)
        stack.push({ ev: e, end: e.ts + e.dur })
    }
    const native = {}
    for (const [e, d] of self) if (NATIVE.test(e.name)) native[e.name] = (native[e.name] || 0) + d / 1000
    return { busyMs: busy / 1000, native }
}
// the self time per function of a CPU profile
function analyzeProfile(profile) {
    const dt = profile.timeDeltas, byId = new Map(profile.nodes.map(n => [n.id, n])), self = {}
    let total = 0
    profile.samples.forEach((id, i) => {
        const n = byId.get(id), f = n.callFrame, d = (dt[i] || 0) / 1000
        const name = f.functionName || '(anonymous)'
        if (name === '(idle)' || name === '(program)' || name === '(root)') return
        const key = f.url ? `${name}  ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}` : name
        self[key] = (self[key] || 0) + d; total += d
    })
    return { total, top: Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 22) }
}

async function scenario(name, what, gesture, settle = 1500) {
    await page.evaluate(() => __audit.reset())
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    const events = []
    const onData = d => events.push(...d.value)
    cdp.on('Tracing.dataCollected', onData)
    await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'blink.user_timing', 'disabled-by-default-devtools.timeline'] } })
    await cdp.send('Profiler.start')
    await page.evaluate(() => performance.mark('audit-start'))
    const t0 = await page.evaluate(() => performance.now())
    await gesture()
    const t1 = await page.evaluate(() => performance.now())
    await page.evaluate(() => performance.mark('audit-end'))
    const { profile } = await cdp.send('Profiler.stop')
    const done = new Promise(r => cdp.once('Tracing.tracingComplete', r))
    await cdp.send('Tracing.end'); await done
    cdp.off('Tracing.dataCollected', onData)
    const during = await page.evaluate(() => __audit.result())
    await page.evaluate(() => __audit.reset())
    await rest(settle)
    const after = await page.evaluate(() => __audit.result())
    results.push({ name, what, t0, t1, during, after, trace: analyzeTrace(events), profile: analyzeProfile(profile) })
}

const STEPS = 60, GAP = 16
// out and three quarters of the way back, on a curve (the end is not the start: no click)
const dragPath = i => at(.35 - .55 * Math.sin(.75 * Math.PI * i / STEPS), .1 + .3 * Math.sin(1.5 * Math.PI * i / STEPS))
if (phone) {
    const what = `${STEPS} touch moves ${GAP} ms apart, across half the disk and a part of the way back`
    const drag = async () => {
        await touch('touchStart', [dragPath(0)])
        for (let i = 1; i <= STEPS; i++) { await touch('touchMove', [dragPath(i)]); await rest(GAP) }
        await touch('touchEnd', [])
    }
    await scenario('drag (one finger), first', what, drag)
    await scenario('drag (one finger), the same again', what, drag)
    await scenario('pinch (two fingers)', `${STEPS} touch moves ${GAP} ms apart: apart to the triple distance, then together`, async () => {
        const d = i => .12 + .24 * Math.sin(Math.PI * i / STEPS)
        const p = i => [at(-d(i), -.05), at(d(i), .05)]
        await touch('touchStart', [p(0)[0]]); await touch('touchStart', p(0))
        for (let i = 1; i <= STEPS; i++) { await touch('touchMove', p(i)); await rest(GAP) }
        await touch('touchEnd', [])
    })
    await scenario('pinch with a pan', `${STEPS} touch moves ${GAP} ms apart: the fingers apart while both move sideways`, async () => {
        const d = i => .12 + .15 * i / STEPS, s = i => -.2 + .4 * i / STEPS
        const p = i => [at(s(i) - d(i), 0), at(s(i) + d(i), .05)]
        await touch('touchStart', [p(0)[0]]); await touch('touchStart', p(0))
        for (let i = 1; i <= STEPS; i++) { await touch('touchMove', p(i)); await rest(GAP) }
        await touch('touchEnd', [])
    })
}
else {
    const what = `${STEPS} moves with the button down, ${GAP} ms apart`
    const drag = async () => {
        await page.mouse.move(dragPath(0).x, dragPath(0).y); await page.mouse.down()
        for (let i = 1; i <= STEPS; i++) { await page.mouse.move(dragPath(i).x, dragPath(i).y); await rest(GAP) }
        await page.mouse.up()
    }
    await scenario('drag (mouse), first', what, drag)
    await scenario('drag (mouse), the same again', what, drag)
    await scenario('wheel', '30 wheel steps 16 ms apart, in and out', async () => {
        const p = at(.2, .1); await page.mouse.move(p.x, p.y)
        for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, i < 15 ? -100 : 100); await rest(GAP) }
    })
}

// --- the report ----------------------------------------------------------------------------------
const pct = (a, b) => b ? Math.round(100 * a / b) + ' %' : '-'
const count = (list, key) => Object.entries(list.reduce((m, x) => (m[key(x)] = (m[key(x)] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1])
const q = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0
function part(title, log, span) {
    const f = log.frames, dom = { writes: 0, redundant: 0, added: 0, removed: 0, by: {} }
    for (const x of f) {
        for (const k of ['writes', 'redundant', 'added', 'removed']) dom[k] += x.dom[k]
        for (const [k, b] of Object.entries(x.dom.by)) { const t = dom.by[k] ||= { writes: 0, redundant: 0 }; t.writes += b.writes; t.redundant += b.redundant }
    }
    const n = f.length || 1, sum = k => f.reduce((s, x) => s + x[k], 0)
    const empty = f.filter(x => x.dom.writes === x.dom.redundant && !x.dom.added && !x.dom.removed)
    const many = count(f, x => x.tick).filter(([, c]) => c > 1)
    console.log(`### ${title}\n`)
    console.log(`frames ${f.length} (${count(f, x => x.reason).map(([k, c]) => `${k} ${c}`).join(', ') || 'none'}); ` +
        `empty ${empty.length}; animation frames with more than one tree frame ${many.length}`)
    if (span) {
        const ticks = log.ticks.filter(t => t >= span[0] && t <= span[1]), gaps = ticks.slice(1).map((t, i) => t - ticks[i]).sort((a, b) => a - b)
        console.log(`browser frames in the gesture ${ticks.length} in ${(span[1] - span[0]).toFixed(0)} ms: ` +
            `between frames median ${q(gaps, .5).toFixed(1)} ms, 95 % ${q(gaps, .95).toFixed(1)} ms, longest ${(gaps[gaps.length - 1] || 0).toFixed(1)} ms; longer than 25 ms: ${gaps.filter(g => g > 25).length}, than 50 ms: ${gaps.filter(g => g > 50).length}`)
    }
    if (f.length) {
        const ms = f.map(x => x.ms).sort((a, b) => a - b)
        console.log(`script per tree frame: mean ${(sum('ms') / n).toFixed(1)} ms, 95 % ${q(ms, .95).toFixed(1)} ms, longest ${ms[ms.length - 1].toFixed(1)} ms; ` +
            `of the mean: filter ${((sum('ms') - sum('layerMs')) / n).toFixed(1)} ms, layers ${(sum('layerMs') / n).toFixed(1)} ms`)
        console.log(`filter phases per frame: path ${(log.filter[0] / n).toFixed(2)} ms, culling and layout ${(log.filter[1] / n).toFixed(2)} ms, projection and groups ${(log.filter[2] / n).toFixed(2)} ms, labels, cells and images ${(log.filter[3] / n).toFixed(2)} ms`)
        console.log(`per frame: visible nodes ${(sum('visible') / n).toFixed(0)}, labels ${(sum('labels') / n).toFixed(0)}, cells ${(sum('cells') / n).toFixed(0)}; elements in the svg at the end ${log.elements}`)
        console.log(`bitmaps of text made in frames: ${sum('bitmaps')} in ${sum('bitmapMs').toFixed(0)} ms (in ${f.filter(x => x.bitmaps).length} frames)`)
        console.log('slowest frames: ' + [...f].sort((a, b) => b.ms - a.ms).slice(0, 4).map(x => `${x.ms.toFixed(0)} ms (${x.top.map(([k, d]) => `${k} ${d.toFixed(0)}`).join(', ')}; bitmaps ${x.bitmaps}: ${x.bitmapMs.toFixed(0)} ms)`).join(' | '))
        console.log('layers per frame: ' + Object.entries(log.layers).sort((a, b) => b[1].ms - a[1].ms).filter(([, l]) => l.ms / n >= .05).map(([k, l]) => `${k} ${(l.ms / n).toFixed(2)} ms`).join(', '))
    }
    for (const [k, c] of count(f, x => `${x.reason}  by ${x.by}`)) console.log(`  ${String(c).padStart(4)} × ${k}`)
    for (const [k, c] of Object.entries(log.rafBy).sort((a, b) => b[1] - a[1]).slice(0, 5)) console.log(`  raf ${String(c).padStart(4)}  ${k}`)
    console.log(`DOM per frame: ${(dom.writes / n).toFixed(0)} writes, ${pct(dom.redundant, dom.writes)} redundant, +${(dom.added / n).toFixed(1)} / -${(dom.removed / n).toFixed(1)} elements; outside frames: ${log.outside.writes} writes, +${log.outside.added} / -${log.outside.removed}`)
    for (const [k, b] of Object.entries(dom.by).sort((a, b) => b[1].writes - a[1].writes).slice(0, 16))
        console.log(`  ${(b.writes / n).toFixed(1).padStart(8)} per frame  ${pct(b.redundant, b.writes).padStart(5)} redundant  ${k}`)
    console.log('')
}
console.log(`# ${url}\n${phone ? 'phone 390x844, touch' : `desktop ${size.join('x')}, mouse`}, CPU ×${cpu}${plain ? ', without the DOM observer' : ''}${before ? ', before: ' + before : ''}\n`)
for (const r of results) {
    console.log(`## ${r.name}\n${r.what}\n`)
    part('during the gesture', r.during, [r.t0, r.t1])
    if (r.trace) {
        const nat = Object.entries(r.trace.native).sort((a, b) => b[1] - a[1]), natSum = nat.reduce((s, [, d]) => s + d, 0), fr = r.during.frames.length || 1
        console.log(`main thread busy ${r.trace.busyMs.toFixed(0)} ms of ${(r.t1 - r.t0).toFixed(0)} ms (${(r.trace.busyMs / fr).toFixed(1)} ms per tree frame); the browser's part ${natSum.toFixed(0)} ms (${pct(natSum, r.trace.busyMs)}): ` +
            nat.slice(0, 7).map(([k, d]) => `${k} ${(d / fr).toFixed(2)}`).join(', ') + ' ms per frame')
    }
    console.log(`script by function (self time, ${r.profile.total.toFixed(0)} ms sampled):`)
    for (const [k, d] of r.profile.top) console.log(`  ${d.toFixed(1).padStart(7)} ms ${pct(d, r.profile.total).padStart(5)}  ${k}`)
    console.log('')
    part('after the gesture (1.5 s)', r.after, null)
}
if (jsonFile) fs.writeFileSync(jsonFile, JSON.stringify({ url, phone, cpu, results }, null, 1))
await browser.close()
