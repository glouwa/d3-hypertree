import { test, expect } from '@playwright/test'

// The filter's internal magic settles at initialization: the first frame already shows
// the final visible set (it used to grow over many updates, mostly while interacting).
test('the visible node set is final from the first frame', async ({ page }) => {
    await page.goto('harness.html?gen=nTree&depth=10&childs=2')
    await page.waitForFunction(() => window.harness && harness.ht.data && document.querySelector('#link-arcs > *'))
    const visible = () => page.evaluate(() => harness.ht.unitdisk.cache.unculledNodes.length)
    const first = await visible()
    for (let i = 0; i < 20; i++) await page.evaluate(() => harness.ht.update.transformation())
    expect(await visible()).toBe(first)
    // within visibleNodes (magic has only a wide internal safety bound)
    const f = await page.evaluate(() => harness.ht.args.filter.nodes.count)
    expect(first <= f.visibleNodes.max).toBe(true)
    expect(first >= f.visibleNodes.min).toBe(true)
})

import { collectErrors, expectNoErrors, openTree, expectScene, expectPlausibleScene, diskBox, waitForStable, S } from './helpers.mjs'

// Filter options. The filter decides which nodes are visible, so each option gets
// its own scene snapshots, changing one option at a time against the defaults.
// A wide tree with labels gives the filter something to cut.

const base = 'gen=nTree&depth=5&childs=4&labels=1'   // 1,365 nodes
// a filter option, or { layers } for a label layer's own option
const withFilter = opt => opt.layers
    ? `${base}&${S.layers(opt.layers)}`
    : `${base}&${S.filter(opt)}`

// The filter adapts count's magic by the factor alpha on every update, so it
// needs several frames to converge; right after loading (no updates yet) it is
// not settled. Run updates until magic and the visible node count stop changing,
// with a fixed upper bound so the result stays deterministic.
const settle = page => page.evaluate(() => {
    const f = harness.ht.args.filter.nodes.count
    let last = '', same = 0
    for (let i = 0; i < 200 && same < 5; i++) {
        harness.ht.update.transformation()
        const sig = f.magic + '|' + harness.ht.unitdisk.cache.unculledNodes.length
        if (sig === last) same++; else { same = 0; last = sig }
    }
})

const open = async (page, query) => { await openTree(page, query); await settle(page) }

const stats = page => page.evaluate(() => {
    const cache = harness.ht.unitdisk.cache
    return {
        unculled: cache.unculledNodes.length,
        maxR: Math.max(...cache.unculledNodes.map(n => n.cachep.r)),
        labels: harness.scene().labels.length,
    }
})

let defaults
test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 900 }, baseURL: test.info().project.use.baseURL })
    await open(page, base)
    defaults = await stats(page)
    await page.close()
})

test('defaults', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await open(page, base)
    await expectPlausibleScene(page)
    await expectScene(page, testInfo, 'defaults')
    expectNoErrors(errors)
})

const cases = [
    // name, filter option, extra check against the defaults
    // culling.radius hides the nodes beyond it
    ['cullingRadius-0.9', { nodes: { radius: 0.9 } }, (s, d) => expect(s.unculled).toBeLessThan(d.unculled)],
    ['cullingRadius-0.95', { nodes: { radius: 0.95 } }, (s, d) => expect(s.unculled).toBeLessThanOrEqual(d.unculled)],
    ['visibleNodes-small', { nodes: { count: { visibleNodes: { min: 20, max: 40 } } } }, (s, d) => expect(s.unculled).toBeLessThan(d.unculled)],
    // a larger range shows at least as many
    ['visibleNodes-large', { nodes: { count: { visibleNodes: { min: 600, max: 900 } } } }, (s, d) => expect(s.unculled).toBeGreaterThanOrEqual(d.unculled)],
    ['labels-3', { labels: { quotas: { root: { max: 0 }, pinned: { max: 0 }, areas: { max: [3] } } } }, s => expect(s.labels).toBeLessThanOrEqual(3)],
    ['labels-60', { labels: { quotas: { areas: { max: [60] } } } }, (s, d) => expect(s.labels).toBeGreaterThanOrEqual(d.labels)],
]

for (const [name, opt, check] of cases) {
    test(name, async ({ page }, testInfo) => {
        const errors = collectErrors(page)
        await open(page, withFilter(opt))
        check(await stats(page), defaults)
        await expectPlausibleScene(page)
        await expectScene(page, testInfo, name)
        expectNoErrors(errors)
    })
}

test('weight: uniform node weights', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await open(page, `${base}&${S.WEIGHT_UNIFORM}`)
    await expectPlausibleScene(page)
    await expectScene(page, testInfo, 'weight-uniform')
    expectNoErrors(errors)
})

// Regression: when many nodes share one weight, a single step of magic shows or hides
// all of them at once. If that jumps over the whole visibleNodes (below min -> above max),
// the next step went back: the visible set flipped on every update (the Metatheria
// branch of the Tree of Life flickered). The filter must settle instead.
// When no step of magic hides anything (until 2026-12-14 the focus circle held more nodes
// than visibleNodes.max: a flat tree zoomed out; now a star, where all leaves weigh the
// same), magic used to sink toward 0 on every update; moved away from the center every node
// was then too light, nothing was drawn (Coleoptera 16.1 in hypertree-of-life: 0 visible nodes).
test('a flat tree: magic stops sinking when it hides nothing, the tree never gets empty', async ({ page }) => {
    const filterOpt = S.filter({ nodes: { count: { visibleNodes: { min: 100, max: 300 } } } })
    await page.goto(`harness.html?gen=star&n=3000&${filterOpt}`)
    await page.waitForFunction(() => window.harness && harness.ht && harness.ht.unitdisk && harness.ht.unitdisk.cache && harness.ht.unitdisk.cache.unculledNodes)
    // many frames at the center
    await page.evaluate(async () => { for (let i = 0; i < 60; i++) { harness.ht.update.transformation(); await new Promise(r => requestAnimationFrame(r)) } })
    const center = await page.evaluate(() => ({ visible: harness.ht.unitdisk.cache.unculledNodes.length, magic: harness.ht.state.magic }))
    expect(center.visible).toBeGreaterThan(0)
    expect(center.magic).toBeGreaterThan(1e-3)           // did not sink toward 0
    // moved away: never empty (the start node at least). (In a star all leaves weigh
    // the same: one step of magic shows or hides all of them, the filter then stays
    // below visibleNodes on purpose, see the oscillation test below.)
    await page.evaluate(() => harness.ht.api.goto({ re: 0, im: .6 }, null))
    const counts = await page.evaluate(async () => {
        const out = []
        for (let i = 0; i < 60; i++) { harness.ht.update.transformation(); await new Promise(r => requestAnimationFrame(r)); out.push(harness.ht.unitdisk.cache.unculledNodes.length) }
        return out
    })
    expect(Math.min(...counts)).toBeGreaterThan(0)
})

// Zoomed fully in, dragged, zoomed out again: the filter used to stop far above
// visibleNodes.max. Limits learned zoomed in held after zooming out, and the steps
// ended with the last update of the interaction (Mammalia: 1699 nodes of 750..1000).
// Now it goes on by itself until the count is in the range, and then stops updating.
test('zoomed in, dragged, zoomed out: the count comes back into visibleNodes by itself', async ({ page }) => {
    const errors = collectErrors(page)
    const filterOpt = S.filter({ nodes: { count: { visibleNodes: { min: 300, max: 400 } } } })
    await openTree(page, `gen=nTree&depth=12&childs=2&${filterOpt}`)
    const box = await diskBox(page)
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -300)
    await page.waitForTimeout(500)
    await page.mouse.down()
    for (let i = 0; i < 30; i++) await page.mouse.move(cx + 200 * Math.sin(i / 5), cy + 150 * Math.cos(i / 4))
    await page.mouse.up()
    await page.waitForTimeout(500)
    await page.mouse.move(cx, cy)
    for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 300)
    // settled: no update for half a second (one step per frame; slow under load)
    const s = await page.evaluate(async () => {
        const ud = harness.ht.unitdisk, f = ud.update.transformation.bind(ud.update)
        let last = performance.now()
        ud.update.transformation = (...a) => { last = performance.now(); return f(...a) }
        const t0 = performance.now()
        while (performance.now() - last < 500 && performance.now() - t0 < 20000) await new Promise(r => setTimeout(r, 100))
        return { visible: ud.cache.unculledNodes.length, settled: performance.now() - last >= 500 }
    })
    expect(s.settled).toBe(true)
    expect(s.visible).toBeLessThanOrEqual(400)
    expect(s.visible).toBeGreaterThan(0)
    expectNoErrors(errors)
})

test('far too many visible nodes: one frame jumps back into visibleNodes, even during a gesture', async ({ page }) => {
    const errors = collectErrors(page)
    const jump = async keep => {
        const filterOpt = S.filter({ nodes: { count: { visibleNodes: { min: 150, max: 200 } }, keep } })
        await openTree(page, `gen=nTree&depth=6&childs=5&${filterOpt}`)
        return page.evaluate(async () => {
        const ht = harness.ht, ud = ht.unitdisk
        const frame = () => new Promise(ok => { ht.update.transformation(); requestAnimationFrame(() => requestAnimationFrame(ok)) })
        const count = () => ud.cache.unculledNodes.length
        const settled = count()
        // as during a pinch out of a deep zoom: magic far too high, a gesture runs (the
        // filter's settle takes no extra steps then: only the gesture's frames count)
        ud.isDraging = true
        ht.state.magic *= 30
        await frame()                       // selected with the high magic: far too many
        const flooded = count()
        await frame()                       // the jump (one step of 5 % before)
        const next = count()
        await frame()
        const second = count()
        ud.isDraging = false
        return { settled, flooded, next, second }
        })
    }
    const r = await jump(1)
    expect(r.flooded).toBeGreaterThan(200 * 1.5)
    // the middle of 150..200 (one frame late: the same view, so about exactly)
    expect(r.next).toBeGreaterThanOrEqual(150)
    expect(r.next).toBeLessThanOrEqual(200)
    // with the default keep the flood's nodes hold on for one frame more (156, 3906, 781, 156 nodes)
    const held = await jump(1.5)
    expect(held.flooded).toBeGreaterThan(200 * 1.5)
    expect(held.next).toBeLessThan(held.flooded / 2)
    expect(held.second).toBeGreaterThanOrEqual(150)
    expect(held.second).toBeLessThanOrEqual(200)
    expectNoErrors(errors)
})

test('magic does not oscillate when one step jumps over the whole visibleNodes', async ({ page }) => {
    const errors = collectErrors(page)
    const filterOpt = S.filter({ nodes: { count: { visibleNodes: { min: 300, max: 500 } } } })
    await openTree(page, `gen=nTree&depth=4&childs=6&${filterOpt}`)   // flipped 1555 / 259
    const counts = await page.evaluate(() => {
        const ht = harness.ht, out = []
        for (let i = 0; i < 12; i++) { ht.update.transformation(); out.push(ht.unitdisk.cache.unculledNodes.length) }
        return out
    })
    // after the first updates it stays put (no A, B, A, B ...)
    const tail = counts.slice(-6)
    expect(new Set(tail).size, counts.join(' ')).toBe(1)
    expectNoErrors(errors)
})

// The middle of the view without a focus circle (2026-12-14, step T3 of FILTER-STEPS.md):
// the default filter centerDistance weighs the middle up to ×10, so more of it is drawn
// than without the filter, and every visible node counts against visibleNodes (the focus
// circle drew its nodes outside the count, beyond max). Zoomed out (λ .12) at a node deep
// in the tree, where the middle is crowded (at the start the middle holds the root and its
// children only, complete either way).
test('filter.nodes.filters.centerDistance default: the middle fills, within the count', async ({ page }) => {
    const errors = collectErrors(page)
    const count = { visibleNodes: { min: 80, max: 160 } }
    const run = async (filters) => {
        await openTree(page, `gen=nTree&depth=7&childs=3&${S.filter({ nodes: { count, filters } })}`)
        await waitForStable(page)
        await page.evaluate(async () => { const n = harness.ht.data.descendants().filter(n => n.depth === 4)[37]; await harness.ht.api.goto({ node: n, λ: .12 }) })
        await waitForStable(page)
        return page.evaluate(() => {
            const c = harness.ht.unitdisk.cache
            return { focus: harness.ht.args.filter.nodes.focus, visible: c.unculledNodes.length,
                     middle: c.unculledNodes.filter(n => Math.hypot(n.cache.re, n.cache.im) < .3).length }
        })
    }
    const plain = await run({ centerDistance: null }), middle = await run({})
    const info = JSON.stringify({ plain, middle })
    expect(middle.focus, info).toBe(undefined)
    expect(middle.middle, info).toBeGreaterThan(2 * plain.middle)
    for (const r of [plain, middle]) {
        expect(r.visible, info).toBeGreaterThanOrEqual(80)
        expect(r.visible, info).toBeLessThanOrEqual(160)
    }
    expectNoErrors(errors)
})

// filter.nodes.keep (2026-12-13): a node shown in the last frame is hidden only under
// threshold / keep. The threshold is raised by hand just past the first visible node it
// hides (5 %, less than keep) and one frame drawn: without keep that node goes, with keep
// 1.5 every shown node stays. (A node's own threshold of the pass: n.minWeight, for a shown
// node the pass's threshold / keep; at rest every visible node was shown in the last frame.)
test('filter.nodes.keep: a shown node stays when the threshold rises by less than keep, without keep it goes', async ({ page }) => {
    const errors = collectErrors(page)
    const run = async (keep) => {
        await openTree(page, `gen=nTree&depth=7&childs=3&${S.filter({ nodes: { count: { visibleNodes: { min: 200, max: 300 } }, keep } })}`)
        await waitForStable(page)
        return page.evaluate(async (keep) => {
            const ht = harness.ht, c = ht.unitdisk.cache
            const hideable = c.unculledNodes.filter(n => n !== c.startNode && !n.isOut99 && n.eff > 0)
            const minWeight = hideable[0].minWeight * keep                   // the pass's threshold (1 / magic)
            const first = Math.min(...hideable.map(n => n.eff / minWeight))   // the nearest node over it
            const before = new Set(c.unculledNodes)
            ht.state.magic /= first * 1.05
            ht.drawDetailFrame()
            await new Promise(r => setTimeout(r, 300))
            const now = new Set(c.unculledNodes)
            let gone = 0
            for (const n of before) if (!now.has(n)) gone++
            return { visible: before.size, hideable: hideable.length, first, gone }
        }, keep)
    }
    const without = await run(1), with15 = await run(1.5)
    const info = JSON.stringify({ without, with15 })
    expect(without.hideable, info).toBeGreaterThan(5)
    expect(without.gone, info).toBeGreaterThan(0)
    expect(with15.hideable, info).toBeGreaterThan(5)
    expect(with15.gone, info).toBe(0)
    expectNoErrors(errors)
})

// The weight threshold is 1 / magic, whatever the start node (2026-12-14, the user: "W
// entfernen"; until then the start node's weight over magic). (A new tree starts with magic =
// 20 / the root's static culling weight, precalc.cullBase, state/model-state.ts startMagic:
// the start zoom and the zoom bounds are measured with it, as before at the root; the scene
// snapshots with the filter on check that they stayed: without it the start λ of a
// generated tree was .377 instead of .45.)
test('the weight threshold is 1 / magic at the root and deep down', async ({ page }) => {
    const errors = collectErrors(page)
    // (keep 1: a shown node's own threshold is lower by keep)
    await openTree(page, `gen=nTree&depth=7&childs=3&${S.filter({ nodes: { count: { visibleNodes: { min: 200, max: 300 } }, keep: 1 } })}`)
    await waitForStable(page)
    const threshold = () => page.evaluate(() => {
        const ht = harness.ht, c = ht.unitdisk.cache
        const n = c.unculledNodes.find(n => n !== c.startNode && n.minWeight > 0)
        return { minWeight: n.minWeight, inverse: 1 / ht.state.magic, root: ht.data.precalc.cullBase }
    })
    const atRoot = await threshold()
    expect(atRoot.root).toBeGreaterThan(1)                      // W / magic would differ
    expect(atRoot.minWeight).toBeCloseTo(atRoot.inverse, 12)
    await page.evaluate(async () => { const n = harness.ht.data.descendants().find(n => n.depth === 4); await harness.ht.api.gotoNode(n) })
    await waitForStable(page)
    const deep = await threshold()
    expect(deep.minWeight).toBeCloseTo(deep.inverse, 12)
    expectNoErrors(errors)
})


// The walk's pre-test inside relatedness.boostRadius (2026-12-16): ρ taken at the near side of
// the bound, the most the node can have there, so the same nodes are drawn as with the full
// test, and more nodes are dropped without being placed. A relatedness filter with a scale of
// its own switches the near pre-test off (it might fall with ρ): the same values here
// (pow 1), so the same nodes, fewer dropped by the pre-test. (The count out of reach, the
// threshold and the views set by hand, the same for both: as perf/ab/sameset.mjs of the app.)
test('the pre-test inside boostRadius: the same visible nodes, more nodes dropped unplaced', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=4&${S.model({ navigation: { origin: 'root' } })}`)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, st = ht.state.transformation.state, c = ht.unitdisk.cache
        ht.configure({ filter: { nodes: { count: { visibleNodes: { min: 1, max: 1e9 } }, keep: 1 },
                                 weights: { relatedness: { up: [1, .8, .6, .4], beyond: .3, min: .05, below: [1], boost: 2, boostRadius: .5 } } } })
        const magic0 = ht.state.magic, P0 = { re: st.P.re, im: st.P.im }, λ0 = st.λ
        const run = filters => {
            ht.configure({ filter: { nodes: { filters: { relatedness: filters } } } })
            const out = []
            let skipped = 0
            for (const z of [1, .8, 1.25]) for (const m of [1, 3, 1 / 3]) for (let i = 0; i < 7; i++) {
                const a = i * 2.4, r = i === 0 ? 0 : .1 + .05 * i
                st.P.re = P0.re + r * Math.cos(a); st.P.im = P0.im + r * Math.sin(a); st.λ = λ0 * z
                ht.state.magic = magic0 * m
                for (let k = 0; k < 3; k++) ht.unitdisk.update.cache()
                out.push(c.unculledNodes.map(n => n.mergeId).sort((x, y) => x - y).join(','))
                skipped += c.skipped
            }
            return { out, skipped }
        }
        const near = run({ weight: 1, scale: null }), far = run({ weight: 1, scale: { scale: 'pow', exponent: 1 } }), again = run({ weight: 1, scale: null })
        return { views: near.out.length, differ: near.out.filter((s, i)=> s !== far.out[i]).length,
                 repeat: near.out.filter((s, i)=> s !== again.out[i]).length, near: near.skipped, far: far.skipped }
    })
    expect(r.views).toBe(63)
    expect(r.repeat).toBe(0)                    // (the views do not depend on what came before)
    expect(r.differ).toBe(0)
    expect(r.near).toBeGreaterThan(r.far)       // the near pre-test runs
    expectNoErrors(errors)
})
