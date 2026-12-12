// Shared helpers of the library's performance suite (test/perf/run.mjs): the generated
// trees and modes, opening the test harness until the tree is drawn, the frame hooks
// inside the page, the gestures, the CDP metrics and the statistics. Headless Edge
// through Playwright. The application has the same suite for its real pages
// (hypertree-of-life/perf).
import { chromium } from '@playwright/test'

// the trees: harness URL parameters (test/config.js), deterministic generators
export const TREES = {
    binary:  { query: 'gen=nTree&depth=10&childs=2&labels=1',          label: 'binary 2^10 (2,047 nodes)' },
    ternary: { query: 'gen=nTree&depth=8&childs=3&labels=1',           label: 'ternary 3^8 (9,841 nodes)' },
    wide:    { query: 'gen=nTree&depth=5&childs=8&labels=1&icons=1',   label: 'wide 8^5 with emojis (37,449 nodes)' },
    fan:     { query: 'gen=fan&n=200&depth=6&labels=1',                label: 'fan of 200 leaves + binary 2^6' },
    deep:    { query: 'gen=deepStar&arms=4&depth=40&labels=1',         label: 'deep star, 4 arms of depth 40' },
}

// the modes: desktop unthrottled; slow = CPU 6x slower with touch (pinch), like a phone
export const MODES = {
    desktop: { ctx: { viewport: { width: 1000, height: 1000 } }, rate: 1, touch: false },
    slow:    { ctx: { viewport: { width: 1000, height: 1000 }, hasTouch: true }, rate: 6, touch: true },
}

export async function launch() { return chromium.launch({ channel: 'msedge' }) }

const HT_ACCESSOR = () => { window.__ht = () => window.harness && window.harness.ht }

/**
 * Opens the harness with a tree (plus extra URL parameters) in a mode and waits until
 * the tree is drawn. readyMs: until the component's initPromise resolved (data,
 * layout, first frame). The CPU throttling starts after the load.
 */
export async function open(browser, base, treeName, modeName, extraQuery = '', fullQuery = '') {
    const mode = MODES[modeName]
    const ctx = await browser.newContext(mode.ctx)
    const page = await ctx.newPage()
    await page.route(url => !url.toString().startsWith(base), r => r.abort())
    await page.addInitScript(HT_ACCESSOR)
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('Performance.enable')
    const query = fullQuery || TREES[treeName].query + (extraQuery ? '&' + extraQuery : '')
    const t0 = Date.now()
    await page.goto(`${base}/test/harness.html?${query}`)
    await page.waitForFunction(() => window.harness, null, { timeout: 300_000 })
    await page.evaluate(() => harness.ready)
    // (the nodes drawn: svg circles, or the WebGL canvas, view.renderer 'webgl')
    await page.waitForFunction(() => harness.ht.unitdisk.cache.unculledNodes && (document.querySelector('#nodes circle') || harness.ht.unitdisk.layerStack.gl), null, { timeout: 300_000, polling: 50 })
    const readyMs = Date.now() - t0
    await page.waitForTimeout(800)
    if (mode.rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: mode.rate })
    return { ctx, page, cdp, readyMs, mode }
}

/**
 * Installs the frame hooks in the page: every frame of the unit disk is recorded in
 * window.__rp.frames (reason, JS ms, the filter stages, the layer times, counts, whether
 * an interaction was running). Returns the node counts.
 */
export const HOOKS = () => {
    const ht = window.__ht(), ud = ht.unitdisk
    const R = window.__rp = { frames: [], raf: [], pending: [], t0: performance.now() }
    // the displayed frames: the time of every animation frame (the intervals between them
    // are what the user sees, GPU and compositor included). The loop runs only during a
    // gesture (RAF_ON ... RAF): running always, it cost 18 ms of main thread in 3 s idle on
    // the desktop and 110 ms on the phone (longterm of 2026-12-02)
    window.__rpRafLoop = t => {
        if (!window.__rp.rafOn) { window.__rp.rafRunning = false; return }
        window.__rp.raf.push(+(t - window.__rp.t0).toFixed(2)); requestAnimationFrame(window.__rpRafLoop)
    }
    // the GPU time of the WebGL layers per frame (EXT_disjoint_timer_query_webgl2 around the
    // layer stack's drawGL); the results come a few frames later (__rpPoll)
    window.__rpPoll = () => {
        const keep = []
        for (const p of window.__rp.pending) {
            if (!p.gl.getQueryParameter(p.q, p.gl.QUERY_RESULT_AVAILABLE)) { keep.push(p); continue }
            const f = window.__rp.frames[p.frame]
            if (f && !p.gl.getParameter(p.ext.GPU_DISJOINT_EXT)) f.gpu = +(p.gl.getQueryParameter(p.q, p.gl.QUERY_RESULT) / 1e6).toFixed(3)
            p.gl.deleteQuery(p.q)
        }
        window.__rp.pending = keep
    }
    const LS = Object.getPrototypeOf(ud.layerStack)
    if (!LS.__rpHooked && typeof LS.drawGL === 'function') {
        LS.__rpHooked = true
        const drawGL = LS.drawGL
        LS.drawGL = function (...a) {
            const gl = this.gl && this.gl.gl
            const ext = gl && (this.__rpExt === undefined ? (this.__rpExt = gl.getExtension('EXT_disjoint_timer_query_webgl2')) : this.__rpExt)
            if (!ext) return drawGL.apply(this, a)
            const q = gl.createQuery()
            gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
            try { return drawGL.apply(this, a) }
            finally { gl.endQuery(ext.TIME_ELAPSED_EXT); window.__rp.pending.push({ q, gl, ext, frame: window.__rp.frames.length }) }
        }
    }
    const UD = Object.getPrototypeOf(ud)
    if (!UD.__rpHooked) {
        UD.__rpHooked = true
        const frame = UD.frame
        UD.frame = function (reason) {
            window.__rpPoll()
            const t0 = performance.now()
            frame.call(this, reason)
            const t1 = performance.now()
            const m = this.layerStack.d3meta || { names: [], Δ: [] }
            const c = this.cache
            window.__rp.frames.push({
                t: +(t0 - window.__rp.t0).toFixed(1), reason, js: +(t1 - t0).toFixed(2),
                filter: this.cacheMeta ? this.cacheMeta.Δ.map(x => +x.toFixed(2)) : null,
                layers: m.names.map((n, k) => [n, +m.Δ[k].toFixed(2)]),
                n: c.unculledNodes ? c.unculledNodes.length : 0,
                v: c.visited, sk: c.skipped,          // the walk's counts (culling.ts, since 2026-12-02)
                l: +this.args.transformation.state.λ.toPrecision(4),   // the zoom the frame drew (scalability.mjs: the cost per zoom level)
                moving: this.view.hypertree.isAnimationRunning(),
            })
        }
    }
    const gl = ud.layerStack.gl && ud.layerStack.gl.gl, dbg = gl && gl.getExtension('WEBGL_debug_renderer_info')
    return { nodes: ht.data.descendants().length, visible: ud.cache.unculledNodes.length,
             gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null }
}
export const RESET = () => {
    const R = window.__rp
    for (const p of R.pending) p.gl.deleteQuery(p.q)
    R.pending = []; R.frames.length = 0; R.raf.length = 0; R.t0 = performance.now()
}
// the frames (with the GPU times available by now) and the animation frame times
export const FRAMES = () => { window.__rpPoll(); return window.__rp.frames }
// starts the animation frame loop (after RESET, before a gesture); RAF reads and stops it
export const RAF_ON = () => {
    const R = window.__rp
    R.rafOn = true
    if (!R.rafRunning) { R.rafRunning = true; requestAnimationFrame(window.__rpRafLoop) }
}
export const RAF = () => { window.__rp.rafOn = false; return window.__rp.raf }

// the middle of the view (the unit disk's svg): where the gestures start. Until 2026-12-02
// the center of the .unitDisc element, which the half-plane and half-band views move far
// off the screen (the drag then started outside the window: 0 frames for those variants)
export async function diskCenter(page) {
    const box = await page.evaluate(() => {
        const d = document.querySelector('.unitDisc'), svg = d && d.ownerSVGElement
        const r = (svg || d).getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height }
    })
    return { cx: box.x + box.width / 2, cy: box.y + box.height / 2, r: Math.min(box.width, box.height) / 2 }
}

// --- gestures. pause: ms between the steps; 0 on the unthrottled desktop (the events
// then come at the round-trip rate, like a real mouse), 40 with a throttled CPU.
export const pauseFor = mode => mode.rate > 1 ? 40 : 0
export const DRAG_STEPS = 60, WHEEL_STEPS = 20, PINCH_STEPS = 50, HOVER_STEPS = 40
export async function drag(page, c, pause) {
    await page.mouse.move(c.cx, c.cy)
    await page.mouse.down()
    for (let i = 0; i <= DRAG_STEPS; i++) {
        await page.mouse.move(c.cx + 110 * Math.sin(i / 8), c.cy + 90 * Math.sin(i / 11))
        await page.waitForTimeout(pause)
    }
    await page.mouse.up()
}
export async function pinch(page, cdp, c, pause) {
    const pts = (d, dy) => [{ x: c.cx - d, y: c.cy + dy, id: 0 }, { x: c.cx + d, y: c.cy + dy, id: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(80, 0) })
    for (let i = 1; i <= PINCH_STEPS; i++) {
        const d = 80 + 50 * Math.sin(i / PINCH_STEPS * 2 * Math.PI), dy = 25 * Math.sin(i / 7)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(d, dy) })
        await page.waitForTimeout(pause)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
export async function wheel(page, c, pause) {
    await page.mouse.move(c.cx + 40, c.cy - 30)
    for (let i = 0; i < WHEEL_STEPS; i++) {
        await page.mouse.wheel(0, i < WHEEL_STEPS / 2 ? -100 : 100)
        await page.waitForTimeout(pause)
    }
}
export async function hoverSweep(page, c, pause) {
    for (let i = 0; i < HOVER_STEPS; i++) {
        await page.mouse.move(c.cx + c.r * .7 * Math.cos(i / 4), c.cy + c.r * .7 * Math.sin(i / 3), { steps: 3 })
        await page.waitForTimeout(pause)
    }
}

/** The renderer's cumulative CDP metrics (seconds): TaskDuration, ScriptDuration, LayoutDuration, RecalcStyleDuration. */
export async function metrics(cdp) { return Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value])) }
export const msBetween = (m0, m1, key = 'TaskDuration') => (m1[key] - m0[key]) * 1000

// --- statistics
const nums = a => a.filter(x => typeof x === 'number' && !isNaN(x))
export const median = a => { const s = nums(a).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN }
export const mean = a => { const s = nums(a); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : NaN }
export const sd = a => { const s = nums(a); if (s.length < 2) return NaN; const m = mean(s); return Math.sqrt(s.reduce((x, y) => x + (y - m) ** 2, 0) / (s.length - 1)) }
export const stats = a => ({ n: nums(a).length, mean: mean(a), sd: sd(a), values: nums(a) })
export const quantile = (a, q) => { const s = nums(a).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : NaN }

/**
 * What a gesture's frames say beyond the median (2026-12-02): the frames are the moving
 * ones (the gesture), raf the animation frame times of the same recording.
 *   p95Ms:     the JS of the 95th percentile tree frame (the slow frames the median hides)
 *   usPerNode: µs of JS per visible node and frame (median; comparable across node counts)
 *   rafP95:    the 95th percentile interval between animation frames while the gesture
 *              ran: what the screen shows, GPU and compositor included
 *   jank:      intervals above 33.4 ms (fewer than 30 frames per second for that moment)
 *   gpuMs:     the GPU time of the WebGL layers per frame (median; WebGL only)
 *   pathMs, selectMs, projectMs, labelsMs: the filter's parts (cacheMeta.Δ: the path to the
 *              center, the selection walk, projection and groups, labels + voronoi + images)
 *   layersMs:  the layers' JS (SVG updates and the WebGL batch), summed
 *   visited, skipped: the nodes the filter's walk looked at per frame, and of those the
 *              ones its pre-test dropped without transforming them (medians)
 */
export function gestureStats(frames, raf) {
    const out = {}
    if (!frames.length) return out
    out.p95Ms = quantile(frames.map(f => f.js), .95)
    out.usPerNode = median(frames.filter(f => f.n > 0).map(f => f.js / f.n * 1000))
    const t0 = frames[0].t, t1 = frames[frames.length - 1].t + frames[frames.length - 1].js
    const ts = raf.filter(t => t >= t0 && t <= t1 + 1)
    const iv = ts.slice(1).map((t, i) => t - ts[i])
    if (iv.length) { out.rafP95 = quantile(iv, .95); out.jank = iv.filter(x => x > 33.4).length }
    const gpu = frames.filter(f => typeof f.gpu === 'number').map(f => f.gpu)
    if (gpu.length) out.gpuMs = median(gpu)
    const part = i => median(frames.map(f => f.filter && f.filter.length > i ? f.filter[i] : NaN))
    out.pathMs = part(0); out.selectMs = part(1); out.projectMs = part(2); out.labelsMs = part(3)
    out.layersMs = median(frames.map(f => f.layers.reduce((a, l) => a + l[1], 0)))
    out.visited = median(frames.map(f => typeof f.v === 'number' ? f.v : NaN))
    out.skipped = median(frames.map(f => typeof f.sk === 'number' ? f.sk : NaN))
    return out
}
