import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// The label layers that place labels away from their node:
//   labels-force   relaxation (label-force-layer.ts)
//   labels-placed  candidate placement (label-placement-layer.ts)
// Both: in the center a label sits above its node, toward the rim it points outward;
// labels give way to each other (labels-placed: never overlapping); leader lines
// ('auto') only for labels pushed away from their node.

const layerOpts = (layer, extra = {}) => ({ labels: { hidden: true }, [layer]: { hidden: false, hideOnDrag: false, maxLabels: 40, ...extra } })
const open = (page, layer, extra, tree = 'file=fixtures/primates.treeml.xml&labels=name') =>
    openTree(page, `${tree}&${S.layers(layerOpts(layer, extra))}`)

// screen boxes of the drawn labels, overlaps between them, and per label its node
const measure = (page, layer) => page.evaluate(layer => {
    const texts = [...document.querySelectorAll(`[id="${layer}"] text`)]
    const boxes = texts.map(t => t.getBoundingClientRect())
    let overlaps = 0
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j]
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++
    }
    const m = document.querySelector('.unitDisc').getScreenCTM()
    const toScreen = c => ({ x: m.a * c.re + m.c * c.im + m.e, y: m.b * c.re + m.d * c.im + m.f })
    const center = toScreen({ re: 0, im: 0 })
    const labels = texts.map((t, i) => {
        const n = t.__data__, p = toScreen(n.cache), b = boxes[i]
        const lc = { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }
        const out = { x: p.x - center.x, y: p.y - center.y }, len = Math.hypot(out.x, out.y) || 1
        return { r: Math.hypot(n.cache.re, n.cache.im), dx: lc.x - p.x, dy: lc.y - p.y,
                 outward: ((lc.x - p.x) * out.x + (lc.y - p.y) * out.y) / len, id: n.mergeId }
    })
    const lines = [...document.querySelectorAll('.unitDisc line.label-link')].filter(l => l.style.display !== 'none').length
    return { count: texts.length, overlaps, labels, lines }
}, layer)

for (const layer of ['labels-force', 'labels-placed']) {
    test.describe(layer, () => {
        test('no (or almost no) overlaps; labels-placed: none', async ({ page }) => {
            const errors = collectErrors(page)
            for (const tree of ['file=fixtures/primates.treeml.xml&labels=name', 'gen=nTree&depth=5&childs=4&labels=1', 'file=../examples/data/filesystem.d3.json&labels=name']) {
                await open(page, layer, {}, tree)
                await waitForStable(page)
                const r = await measure(page, layer)
                expect(r.count, tree).toBeGreaterThan(10)
                if (layer === 'labels-placed') expect(r.overlaps, tree).toBe(0)
                else expect(r.overlaps, tree).toBeLessThanOrEqual(Math.ceil(r.count * .05))
            }
            expectNoErrors(errors)
        })

        test('above the node in the center, outward toward the rim', async ({ page }) => {
            await open(page, layer)
            await waitForStable(page)
            const { labels } = await measure(page, layer)
            const inner = labels.filter(l => l.r < .25), outer = labels.filter(l => l.r > .85)
            expect(inner.length).toBeGreaterThan(0)
            expect(outer.length).toBeGreaterThan(5)
            // center: mostly above the node (dy < 0)
            expect(inner.filter(l => l.dy < 0).length / inner.length).toBeGreaterThanOrEqual(.5)
            // rim: most labels point outward
            expect(outer.filter(l => l.outward > 0).length / outer.length).toBeGreaterThanOrEqual(.8)
        })

        test('labels stay calm while dragging slowly', async ({ page }) => {
            await open(page, layer)
            await waitForStable(page)
            const box = await diskBox(page)
            const cx = box.x + box.width / 2, cy = box.y + box.height / 2
            await page.mouse.move(cx, cy)
            await page.mouse.down()
            // per step: how far the labels move relative to their node (jumps)
            let prev = await measure(page, layer), jumps = 0, compared = 0
            for (let i = 1; i <= 12; i++) {
                await page.mouse.move(cx + i * 3, cy + i * 2)
                await page.waitForTimeout(40)
                const now = await measure(page, layer)
                const before = new Map(prev.labels.map(l => [l.id, l]))
                for (const l of now.labels) {
                    const b = before.get(l.id)
                    if (!b) continue
                    compared++
                    if (Math.hypot(l.dx - b.dx, l.dy - b.dy) > 25) jumps++   // pixels, relative to the node
                }
                prev = now
            }
            await page.mouse.up()
            expect(compared).toBeGreaterThan(50)
            expect(jumps / compared).toBeLessThan(.05)
        })

        test('leaderLines: never, always, auto (only for labels pushed away)', async ({ page }) => {
            await open(page, layer, { leaderLines: 'never' })
            await waitForStable(page)
            expect((await measure(page, layer)).lines).toBe(0)
            await open(page, layer, { leaderLines: 'always' })
            await waitForStable(page)
            const always = await measure(page, layer)
            expect(always.lines).toBe(always.count)
            await open(page, layer)
            await waitForStable(page)
            const auto = await measure(page, layer)
            expect(auto.lines).toBeGreaterThan(0)
            expect(auto.lines).toBeLessThan(auto.count)
        })
    })
}

// precalc.labelOnHover: such labels are not in the normal selection, only on the
// path to the node under the mouse (highlightLabel / highlightPathLabels)
test('precalc.labelOnHover: only shown for the highlighted node and its path', async ({ page }) => {
    const opts = { labels: { hidden: false, hideOnDrag: false, maxLabels: 50, highlightLabel: true, highlightPathLabels: true } }
    await openTree(page, `gen=nTree&depth=5&childs=3&labels=1&${S.FILTER_OFF}&${S.layers(opts)}`)
    await waitForStable(page)
    // inner nodes of depth 1..3: labels only on hover
    await page.evaluate(() => {
        harness.ht.data.each(n => { if (n.depth >= 1 && n.depth <= 3) n.precalc.labelOnHover = true })
        // (precalc changed while the tree runs: the nodes' flags again, and a frame)
        harness.ht.api.refreshNodeFlags()
    })
    const depths = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__.depth))
    expect((await depths()).filter(d => d >= 1 && d <= 3)).toEqual([])
    const t = await page.evaluate(() => {
        const n = harness.ht.unitdisk.cache.unculledNodes.find(n => n.depth === 4)
        const m = document.querySelector('.unitDisc').getScreenCTM()
        return { path: n.ancestors().filter(a => a.depth >= 1 && a.depth <= 3).map(a => a.mergeId), x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
    })
    await page.mouse.move(t.x + 8, t.y + 8)
    await page.mouse.move(t.x, t.y, { steps: 3 })
    await expect.poll(async () => {
        const ids = await page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__.mergeId))
        return t.path.every(id => ids.includes(id))
    }).toBe(true)
})

// rootLabel: the root's label always, also with labelOnHover and when the highlight path
// would take the whole limit
test('rootLabel: the root always has its label, first in maxLabels', async ({ page }) => {
    const opts = { labels: { hidden: false, hideOnDrag: false, maxLabels: 2, highlightLabel: true, highlightPathLabels: true } }
    await openTree(page, `gen=nTree&depth=5&childs=3&labels=1&${S.FILTER_OFF}&${S.layers(opts)}`)
    await waitForStable(page)
    await page.evaluate(() => { harness.ht.data.precalc.labelOnHover = true; harness.ht.api.refreshNodeFlags(harness.ht.data) })
    // the mouse on a leaf: its path (depth 5 … 1) is longer than the limit
    const t = await page.evaluate(() => {
        const n = harness.ht.unitdisk.cache.unculledNodes.find(n => n.depth === 5)
        const m = document.querySelector('.unitDisc').getScreenCTM()
        return { x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
    })
    await page.mouse.move(t.x + 8, t.y + 8)
    await page.mouse.move(t.x, t.y, { steps: 3 })
    const labelled = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__.depth))
    await expect.poll(async () => (await labelled()).length).toBe(2)
    expect(await labelled()).not.toContain(0)                       // without rootLabel: the highlight label and one by score
    await page.evaluate(() => harness.ht.configure({ layers: { options: { labels: { rootLabel: true } } } }))
    await page.mouse.move(t.x + 8, t.y + 8)
    await page.mouse.move(t.x, t.y, { steps: 3 })
    await expect.poll(async () => (await labelled()).includes(0)).toBe(true)
    expect((await labelled()).length).toBe(2)                       // still the limit: the root and the highlighted node
})

// filter.labels.spacing (2026-12-05): no two labels of the ranking nearer than the spacing; the
// limit is filled with nodes farther out instead
test('filter.labels.spacing: the labels keep their distance, the limit goes to nodes farther out', async ({ page }) => {
    const errors = collectErrors(page)
    const labels = (spacing) => page.evaluate(async spacing => {
        harness.ht.configure({ filter: { labels: { spacing } } })
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const ns = [...document.querySelectorAll('[id="labels-force"] text')].map(t => t.__data__).filter(n => n && n.parent)
        let least = Infinity
        for (const a of ns) for (const b of ns) if (a !== b) least = Math.min(least, Math.hypot(a.cache.re - b.cache.re, a.cache.im - b.cache.im))
        return { count: ns.length, least, meanR: ns.reduce((s, n) => s + Math.hypot(n.cache.re, n.cache.im), 0) / ns.length }
    }, spacing)
    const opts = { 'labels-force': { hidden: false, hideOnDrag: false, maxLabels: 12, transition: 0 } }
    await openTree(page, `gen=nTree&depth=6&childs=3&labels=1&${S.layers(opts)}`)
    await waitForStable(page)
    const without = await labels(null)
    // (more than the least distance without it; the option in em of the labels' font)
    const d = Math.min(.5, without.least * 1.6)
    const font = await page.evaluate(() => harness.ht.state.labelHeight / harness.ht.args.draw.label.lineHeight)
    const spaced = await labels(d / font)
    expect(spaced.least).toBeGreaterThanOrEqual(d - 1e-9)
    expect(spaced.count).toBe(without.count)                     // the limit filled all the same
    expect(spaced.meanR).toBeGreaterThan(without.meanR)          // with nodes farther out
    expectNoErrors(errors)
})

// selectionLabels (labels-force, 2026-12-05): the selected nodes' labels first in maxLabels,
// drawn like the highlighted label, the text and the box's border in the selection's color
test('selectionLabels: the selected nodes\' labels first, with the highlighted label\'s box in the selection\'s color', async ({ page }) => {
    const errors = collectErrors(page)
    const opts = { 'labels-force': { hidden: false, hideOnDrag: false, maxLabels: 3, selectionLabels: true } }
    await openTree(page, `gen=nTree&depth=6&childs=2&labels=1&${S.layers(opts)}`)
    await waitForStable(page)
    // two visible nodes that have no label now (the limit of 3 goes to heavier ones)
    const ids = await page.evaluate(() => {
        const shown = new Set([...document.querySelectorAll('[id="labels-force"] text')].map(t => t.__data__))
        const cands = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.parent && n.precalc.label && !shown.has(n) && Math.hypot(n.cache.re, n.cache.im) < .9)
        const picked = [cands[0], cands[cands.length - 1]]
        for (const n of picked) harness.ht.api.select(n)
        return picked.map(n => n.mergeId)
    })
    await waitForStable(page)
    const r = await page.evaluate(ids => {
        const texts = [...document.querySelectorAll('[id="labels-force"] text')].filter(t => t.__data__)
        return ids.map(id => {
            const t = texts.find(t => t.__data__.mergeId === id)
            if (!t) return null
            const box = t.previousElementSibling
            const probe = document.createElement('div'); probe.style.color = t.__data__.pathes.labelcolor; document.body.appendChild(probe)
            const color = getComputedStyle(probe).color; probe.remove()
            return { highlighted: t.classList.contains('caption-highlighted'), box: !!box && box.classList.contains('caption-hover'),
                     fill: getComputedStyle(t).fill, stroke: box ? getComputedStyle(box).stroke : null, color }
        }).concat([texts.length])
    }, ids)
    const count = r.pop()
    expect(count).toBe(3)                                        // the limit: the two selected and one other
    for (const s of r) {
        expect(s).toMatchObject({ highlighted: true, box: true })
        expect(s.fill).toBe(s.color)
        expect(s.stroke).toBe(s.color)
    }
    // zoomed out far: the selected labels still there, at full size, inside the disk
    const k = () => page.evaluate(ids => [...document.querySelectorAll('[id="labels-force"] text')].filter(t => t.__data__ && ids.includes(t.__data__.mergeId))
        .map(t => { const b = t.getBoundingClientRect(), d = document.querySelector('.unitDisc').getBoundingClientRect()
                    const inside = [[b.left, b.top], [b.right, b.top], [b.left, b.bottom], [b.right, b.bottom]].every(([x, y]) => Math.hypot(x - d.x - d.width / 2, y - d.y - d.height / 2) < d.width / 2)
                    return { k: +/scale\(([^)]+)\)/.exec(t.getAttribute('transform'))[1], inside } }), ids)
    const before = await k()
    await page.evaluate(() => harness.ht.api.gotoλ(.02))
    await waitForStable(page)
    const after = await k()
    expect(after.length).toBe(2)
    after.forEach((a, i) => { expect(a.k).toBeCloseTo(before[i].k, 3); expect(a.inside).toBe(true) })
    // deselected: an ordinary label again (or none), no box in its color
    await page.evaluate(ids => { for (const n of harness.ht.data.descendants()) if (ids.includes(n.mergeId)) harness.ht.api.deselect(n) }, ids)
    await waitForStable(page)
    expect(await page.evaluate(() => document.querySelectorAll('[id="labels-force"] rect.caption-hover').length)).toBe(0)
    expectNoErrors(errors)
})

// rootLabelHighlight (labels-force): the root's label like the highlighted label, full
// size at the rim, inside the view
test('rootLabelHighlight: the root\'s label as the highlighted label, full size and inside the view also with the root at the rim', async ({ page }) => {
    const opts = { 'labels-force': { hidden: false, hideOnDrag: false, maxLabels: 5, rootLabel: true, rootLabelHighlight: true } }
    await openTree(page, `gen=nTree&depth=6&childs=2&labels=1&${S.layers(opts)}`)
    await waitForStable(page)
    const root = () => page.evaluate(() => {
        const t = [...document.querySelectorAll('[id="labels-force"] text')].find(e => e.__data__ && !e.__data__.parent)
        if (!t) return null
        const box = t.getBoundingClientRect(), disk = document.querySelector('.unitDisc').getBoundingClientRect()
        const k = +/scale\(([^)]+)\)/.exec(t.getAttribute('transform'))[1]
        const cx = disk.x + disk.width / 2, cy = disk.y + disk.height / 2, R = disk.width / 2 * .96
        const corners = [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]]
        return { highlighted: t.classList.contains('caption-highlighted'), boxBehind: t.previousElementSibling && t.previousElementSibling.classList.contains('caption-hover'),
                 k, inside: corners.every(([x, y]) => Math.hypot(x - cx, y - cy) < R) }
    })
    const atCenter = await root()
    expect(atCenter).toMatchObject({ highlighted: true, boxBehind: true, inside: true })
    // the root far out at the rim: same size, still inside the disk
    await page.evaluate(() => { harness.ht.state.transformation.state.P = { re: .97, im: 0 }; harness.ht.update.transformation() })
    await waitForStable(page)
    const atRim = await root()
    expect(atRim).toMatchObject({ highlighted: true, boxBehind: true, inside: true })
    expect(atRim.k).toBeCloseTo(atCenter.k, 3)
})

// option transition (labels-force, labels-placed): a label that appears grows from 0,
// one that disappears shrinks to 0 and is then removed; the other labels move smoothly
// (labels-force: giving way, labels-placed: gliding to another place)

// offset of the drawn label center from its node, from the transform
// translate(x y) scale(k): the text starts at x, its center is at x + len·k/2
const centerOffsets = layer => `(() => {
    const out = new Map()
    for (const e of document.querySelectorAll('[id="${layer}"] text')) {
        const n = e.__data__, tr = e.getAttribute('transform')
        const t = /translate\\(([^ ]+) ([^)]+)\\)/.exec(tr), s = /scale\\(([^)]+)\\)/.exec(tr)
        if (!t) continue
        const k = s ? +s[1] : 1, len = n.precalc['${layer}len'] || 0
        out.set(n, { x: +t[1] + len * k / 2 - n.cache.re, y: +t[2] - n.cache.im, k })
    }
    return out
})()`

for (const layer of ['labels-force', 'labels-placed']) {
    test(`${layer}: labels grow when they appear and shrink when they disappear`, async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, layer, { highlightLabel: true, maxLabels: 10 })
        await waitForStable(page)
        // a node without a label so far, not too near the rim
        const t = await page.evaluate(layer => {
            const shown = new Set([...document.querySelectorAll(`[id="${layer}"] text`)].map(e => e.__data__))
            const n = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !shown.has(n) && n.cachep.r > .2 && n.cachep.r < .8)
                .sort((a, b) => a.cachep.r - b.cachep.r)[0]
            const m = document.querySelector('.unitDisc').getScreenCTM()
            return { id: n.mergeId, x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
        }, layer)
        // per animation frame: the scale of the label of node id (null: not drawn) and the
        // largest move of another label relative to its node
        const record = (id, ms) => page.evaluate(([id, ms, offsets]) => new Promise(done => {
            const frames = [], t0 = performance.now()
            let prev = new Map(), last = t0
            const tick = () => {
                let scale = null, move = 0
                const now = eval(offsets), time = performance.now(), per16 = 16 / Math.max(8, time - last)
                last = time
                for (const [n, o] of now) {
                    if (n.mergeId === id) { scale = o.k; continue }
                    const p = prev.get(n)
                    if (p) move = Math.max(move, Math.hypot(o.x - p.x, o.y - p.y) * per16)   // per 16 ms frame
                }
                prev = now
                frames.push({ scale, move })
                if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(frames)
            }
            requestAnimationFrame(tick)
        }), [id, ms, centerOffsets(layer)])

        await page.mouse.move(t.x + 6, t.y + 6)
        const [appear] = await Promise.all([record(t.id, 600), page.mouse.move(t.x, t.y, { steps: 2 })])
        const highlighted = await page.evaluate(id => harness.ht.unitdisk.cache.unculledNodes.find(n => n.mergeId === id).highlighted, t.id)
        expect(highlighted).toBe(true)
        const scales = appear.map(f => f.scale).filter(s => s !== null)
        expect(scales.length).toBeGreaterThan(5)
        expect(scales[0]).toBeLessThan(scales[scales.length - 1] * .5)          // starts small
        for (let i = 1; i < scales.length; i++) expect(scales[i]).toBeGreaterThanOrEqual(scales[i - 1] - 1e-9)   // grows
        expect(Math.max(...appear.map(f => f.move))).toBeLessThan(.05)         // the others: no jumps

        const [vanish] = await Promise.all([record(t.id, 600), page.mouse.move(5, 5)])
        const shrinking = vanish.map(f => f.scale).filter(s => s !== null)
        expect(shrinking.length).toBeGreaterThan(3)                             // still drawn a while
        for (let i = 1; i < shrinking.length; i++) expect(shrinking[i]).toBeLessThanOrEqual(shrinking[i - 1] + 1e-9)
        expect(vanish[vanish.length - 1].scale).toBeNull()                      // then removed
        expect(Math.max(...vanish.map(f => f.move))).toBeLessThan(.05)
        expectNoErrors(errors)
    })

    // hovering one node after the other: the labels that give way or change their place
    // move in small steps (per 16 ms frame; without animation: labels-force ~.07, labels-placed ~.6)
    test(`${layer}: the other labels move smoothly while highlight labels come and go`, async ({ page }) => {
        await open(page, layer, { highlightLabel: true, maxLabels: 30 })
        await waitForStable(page)
        const targets = await page.evaluate(layer => {
            const shown = new Set([...document.querySelectorAll(`[id="${layer}"] text`)].map(e => e.__data__))
            const m = document.querySelector('.unitDisc').getScreenCTM()
            return harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !shown.has(n) && n.cachep.r > .2 && n.cachep.r < .8).slice(0, 12)
                .map(n => ({ x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }))
        }, layer)
        await page.evaluate(offsets => {
            window.__max = 0
            let prev = new Map(), last = performance.now()
            const tick = () => {
                const now = eval(offsets), time = performance.now(), per16 = 16 / Math.max(8, time - last)
                last = time
                for (const [n, o] of now) {
                    const p = prev.get(n)
                    // per 16 ms frame
                    if (p && !n.highlighted) window.__max = Math.max(window.__max, Math.hypot(o.x - p.x, o.y - p.y) * per16)
                }
                prev = now
                requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
        }, centerOffsets(layer))
        for (const t of targets) { await page.mouse.move(t.x, t.y, { steps: 2 }); await page.waitForTimeout(400) }
        expect(targets.length).toBeGreaterThan(5)
        expect(await page.evaluate(() => window.__max)).toBeLessThan(.05)
    })

    test(`${layer}: transition 0 shows and removes labels at once`, async ({ page }) => {
        await open(page, layer, { highlightLabel: true, maxLabels: 25, transition: 0 })
        await waitForStable(page)
        const scales = await page.evaluate(layer => [...document.querySelectorAll(`[id="${layer}"] text`)].map(e => +/scale\(([^)]+)\)/.exec(e.getAttribute('transform'))[1]), layer)
        expect(scales.length).toBeGreaterThan(10)
        expect(scales.every(s => s > .3)).toBe(true)
    })
}

// Clicking a label acts on its node, like clicking the node's voronoi cell. Moving the
// mouse over a label does not: the highlighted node stays the one of the cell under the
// mouse (labels jumped the highlight between nodes while the mouse moved). Tested with a
// label whose center lies in the voronoi cell of another node.
for (const layer of ['labels', 'labels-force', 'labels-placed']) {
    test(`${layer}: clicking a label acts on its node, hovering it not`, async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, layer)
        await waitForStable(page)
        const t = await page.evaluate(layer => {
            const m = document.querySelector('.unitDisc').getScreenCTM(), inv = m.inverse()
            const screen = n => ({ x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f })
            const nodes = harness.ht.unitdisk.cache.unculledNodes.map(screen)
            const texts = [...document.querySelectorAll('[id="labels"] text, [id="labels-force"] text, [id="labels-placed"] text')]
            for (const e of document.querySelectorAll(`[id="${layer}"] text`)) {
                const r = e.getBoundingClientRect()
                if (r.width < 15) continue
                const x = r.left + r.width / 2, y = r.top + r.height / 2
                // free: no node drawn within 10 px (a node there wins), no other label over it
                if (nodes.some(p => Math.hypot(p.x - x, p.y - y) < 10)) continue
                if (texts.some(o => o !== e && (() => { const q = o.getBoundingClientRect(); return x >= q.left - 2 && x <= q.right + 2 && y >= q.top - 2 && y <= q.bottom + 2 })())) continue
                const v = { re: inv.a * x + inv.c * y + inv.e, im: inv.b * x + inv.d * y + inv.f }
                const cell = harness.ht.unitdisk.cache.voronoiDiagram.find(v.re, v.im)
                if (cell && cell.data !== e.__data__) return { x, y, id: e.__data__.mergeId, cell: cell.data.mergeId }
            }
        }, layer)
        expect(t, 'a label over another node\'s cell').toBeTruthy()
        await page.mouse.move(t.x + 40, t.y + 40)
        await page.mouse.move(t.x, t.y, { steps: 3 })
        // highlighted: the node of the cell under the mouse, not the label's node
        await expect.poll(() => page.evaluate(() => { const h = harness.ht.data.descendants().find(n => n.highlighted); return h && h.mergeId })).toBe(t.cell)
        await page.evaluate(() => harness.clearEvents())
        await page.mouse.click(t.x, t.y)
        // clicked: the label's node
        await expect.poll(() => page.evaluate(() => harness.events.filter(e => e.type === 'click').map(e => e.id))).toEqual([t.id])
        expectNoErrors(errors)
    })
}

// filter.weights.importance with the labels' term importance: the weight when choosing the
// labels (with the subtree term off, the importance alone); undefined for a node leaves its
// term out
test('weights.importance with labels.terms.importance decides which nodes get a label', async ({ page }) => {
    const opts = { labels: { hidden: false, hideOnDrag: false, maxLabels: 8 } }
    await openTree(page, `file=fixtures/primates.treeml.xml&labels=name&${S.layers(opts)}`)
    await waitForStable(page)
    const shown = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__.mergeId).sort())
    const before = await shown()
    // a visible node without a label so far, light: chosen with a large importance
    const target = await page.evaluate(ids => {
        const n = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !ids.includes(n.mergeId) && n.cachep.r < .9)
            .sort((a, b) => a.precalc.cullingWeight - b.precalc.cullingWeight)[0]
        harness.ht.configure({ filter: { weights: { importance: x => x === n ? 1e9 : 1 }, labels: { terms: { importance: { scale: 'pow', exponent: 1 } } } } })
        harness.ht.update.transformation()
        return n.mergeId
    }, before)
    await expect.poll(shown).toContain(target)
    // undefined everywhere: as without an importance
    await page.evaluate(() => { harness.ht.args.filter.weights.importance = () => undefined; harness.ht.update.transformation() })
    await expect.poll(shown).toEqual(before)
})

// labels.terms.centerDistance: the priority is the weight × a term of distScale; pow 2 (default)
// prefers the middle, null takes the weight alone: the labels move outward
test('labels.terms.centerDistance null: the weight alone decides, more labels toward the rim', async ({ page }) => {
    const opts = { labels: { hidden: false, hideOnDrag: false, maxLabels: 8 } }
    await openTree(page, `file=fixtures/primates.treeml.xml&labels=name&${S.layers(opts)}`)
    await waitForStable(page)
    // a weight that grows toward the rim (deeper nodes heavier), so centerDistance matters:
    // the importance alone (the subtree term off)
    const shown = () => page.evaluate(() => {
        const ns = [...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__)
        return { ids: ns.map(n => n.mergeId).sort(), meanScale: ns.reduce((s, n) => s + n.distScale, 0) / ns.length }
    })
    await page.evaluate(() => { harness.ht.configure({ filter: { weights: { importance: n => 1 + n.depth }, labels: { terms: { subtree: null, importance: { scale: 'pow', exponent: 1 } } } } }); harness.ht.update.transformation() })
    await waitForStable(page)
    const near = await shown()
    expect(await page.evaluate(() => harness.ht.args.filter.labels.terms.centerDistance)).toEqual({ scale: 'pow', exponent: 2 })
    // the priorities as the library computes them (exported labelPriority)
    const pr = await page.evaluate(() => {
        const ud = harness.ht.unitdisk, n = ud.cache.unculledNodes.find(n => n.parent && n.distScale < .9)
        const w = 1 + n.depth
        harness.ht.configure({ filter: { labels: { terms: { centerDistance: null } } } })
        const p0 = hyt.labelPriority(ud, n)
        harness.ht.configure({ filter: { labels: { terms: { centerDistance: { scale: 'pow', exponent: 2 } } } } })
        return { w, p0, p2: hyt.labelPriority(ud, n), d: n.distScale }
    })
    expect(pr.p0).toBeCloseTo(pr.w, 9)
    expect(pr.p2).toBeCloseTo(pr.w * pr.d * pr.d, 9)
    await page.evaluate(() => harness.ht.configure({ filter: { labels: { terms: { centerDistance: null } } } }))
    await waitForStable(page)
    const far = await shown()
    expect(far.ids).not.toEqual(near.ids)
    expect(far.meanScale).toBeLessThan(near.meanScale)       // further out on average
})

test('labels-placed in the rectangular view: no overlaps', async ({ page }) => {
    const geometry = S.view({ projection: 'cayley' })
    await page.setViewportSize({ width: 1300, height: 700 })
    await openTree(page, `file=fixtures/primates.treeml.xml&labels=name&size=1200x600&${geometry}&${S.layers(layerOpts('labels-placed'))}`)
    await waitForStable(page)
    const r = await measure(page, 'labels-placed')
    expect(r.count).toBeGreaterThan(10)
    expect(r.overlaps).toBe(0)
})
