import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// The label layer `labels` and the label choice (filter.labels).
// Its types that place labels away from their node:
//   labels-force   relaxation (label-force-layer.ts)
//   labels-placed  candidate placement (label-placement-layer.ts)
// Both: in the center a label sits above its node, toward the rim it points outward;
// labels give way to each other (labels-placed: never overlapping); leader lines
// ('auto') only for labels pushed away from their node.
// Which nodes get a label: filter.labels.quotas, the same for every type.

const PRIMATES = 'file=fixtures/primates.treeml.xml&labels=name'
// the label layer of a type, and labels by score up to n (one area, the whole view)
const layerOpts = (type, extra = {}) => ({ labels: { type, hidden: false, hideOnDrag: false, ...extra } })
const areas = (n, quotas = {}) => ({ labels: { quotas: { areas: { max: [n] }, ...quotas } } })
const open = (page, type, { layer = {}, filter = areas(40), tree = PRIMATES } = {}) =>
    openTree(page, `${tree}&${S.layers(layerOpts(type, layer))}&${S.filter(filter)}`)
const configure = async (page, overlay) => { await page.evaluate(o => { harness.ht.configure(o); harness.ht.drawDetailFrame() }, overlay); await waitForStable(page) }
const shown = page => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__).filter(Boolean).map(n => n.mergeId))
const screenOf = (page, find) => page.evaluate(find => {
    const n = harness.ht.unitdisk.cache.unculledNodes.find(new Function('n', `return ${find}`))
    const m = document.querySelector('.unitDisc').getScreenCTM()
    return { id: n.mergeId, path: n.ancestors().map(a => a.mergeId), depth: n.depth,
             x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
}, find)
const hover = async (page, t) => {
    await page.mouse.move(t.x + 8, t.y + 8)
    await page.mouse.move(t.x, t.y, { steps: 3 })
}

// screen boxes of the drawn labels, overlaps between them, and per label its node
const measure = page => page.evaluate(() => {
    const texts = [...document.querySelectorAll('[id="labels"] text')]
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
})

for (const type of ['labels-force', 'labels-placed']) {
    test.describe(type, () => {
        test('no (or almost no) overlaps; labels-placed: none', async ({ page }) => {
            const errors = collectErrors(page)
            for (const tree of [PRIMATES, 'gen=nTree&depth=5&childs=4&labels=1', 'file=../examples/data/filesystem.d3.json&labels=name']) {
                await open(page, type, { tree })
                await waitForStable(page)
                const r = await measure(page)
                expect(r.count, tree).toBeGreaterThan(10)
                // labels-force: at most one label in eight overlaps another (5 % until 2026-12-14;
                // since the start zoom is searched with the filter settled, primates starts
                // further out, λ .202 instead of .293, and the Galagos and lorises crowd at r .6:
                // 5 overlaps of 41 labels)
                if (type === 'labels-placed') expect(r.overlaps, tree).toBe(0)
                else expect(r.overlaps, tree).toBeLessThanOrEqual(Math.ceil(r.count * .125))
            }
            expectNoErrors(errors)
        })

        test('above the node in the center, outward toward the rim', async ({ page }) => {
            await open(page, type)
            await waitForStable(page)
            const { labels } = await measure(page)
            const inner = labels.filter(l => l.r < .25), outer = labels.filter(l => l.r > .85)
            expect(inner.length).toBeGreaterThan(0)
            // (more than 5 until 2026-12-14: primates starts further out since, 5 labels beyond r .85)
            expect(outer.length).toBeGreaterThanOrEqual(5)
            // center: mostly above the node (dy < 0)
            expect(inner.filter(l => l.dy < 0).length / inner.length).toBeGreaterThanOrEqual(.5)
            // rim: most labels point outward
            expect(outer.filter(l => l.outward > 0).length / outer.length).toBeGreaterThanOrEqual(.8)
        })

        test('labels stay calm while dragging slowly', async ({ page }) => {
            await open(page, type)
            await waitForStable(page)
            const box = await diskBox(page)
            const cx = box.x + box.width / 2, cy = box.y + box.height / 2
            await page.mouse.move(cx, cy)
            await page.mouse.down()
            // per step: how far the labels move relative to their node (jumps)
            let prev = await measure(page), jumps = 0, compared = 0
            for (let i = 1; i <= 12; i++) {
                await page.mouse.move(cx + i * 3, cy + i * 2)
                await page.waitForTimeout(40)
                const now = await measure(page)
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
            await open(page, type, { layer: { leaderLines: 'never' } })
            await waitForStable(page)
            expect((await measure(page)).lines).toBe(0)
            await open(page, type, { layer: { leaderLines: 'always' } })
            await waitForStable(page)
            const always = await measure(page)
            expect(always.lines).toBe(always.count)
            await open(page, type)
            await waitForStable(page)
            const auto = await measure(page)
            expect(auto.lines).toBeGreaterThan(0)
            expect(auto.lines).toBeLessThan(auto.count)
        })
    })
}

// the layer option type at runtime: the same labels, the other type's own defaults gone
test('the label layer\'s type can be switched while the tree runs', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, 'labels-fixed')
    await waitForStable(page)
    const fixed = (await shown(page)).sort()
    const r = await page.evaluate(() => {
        harness.ht.configure({ layers: { options: { labels: { type: 'labels-force' } } } })
        const l = harness.ht.unitdisk.layerStack.layers.labels
        return { type: l.args.type, leaderLines: l.args.leaderLines, kind: l.args.kind }
    })
    expect(r).toMatchObject({ type: 'labels-force', leaderLines: 'auto' })
    expect(r.kind).toBeUndefined()                               // labels-fixed's own option
    await waitForStable(page)
    expect((await shown(page)).sort()).toEqual(fixed)             // the choice does not depend on the type
    expectNoErrors(errors)
})

// precalc.labelOnHover: such labels are not chosen by score, only on the path to the node
// under the mouse (the quotas highlighted and path)
test('precalc.labelOnHover: only shown for the highlighted node and its path', async ({ page }) => {
    const filter = areas(50, { highlighted: { max: 1 }, path: { max: 5 } })
    await openTree(page, `gen=nTree&depth=5&childs=3&labels=1&${S.FILTER_OFF}&${S.layers(layerOpts('labels-fixed'))}&${S.filter(filter)}`)
    await waitForStable(page)
    // inner nodes of depth 1..3: labels only on hover
    await page.evaluate(() => {
        harness.ht.data.each(n => { if (n.depth >= 1 && n.depth <= 3) n.precalc.labelOnHover = true })
        // (precalc changed while the tree runs: the nodes' flags again, and a frame)
        harness.ht.api.refreshNodeFlags()
    })
    const depths = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__.depth))
    expect((await depths()).filter(d => d >= 1 && d <= 3)).toEqual([])
    const t = await screenOf(page, 'n.depth === 4')
    await hover(page, t)
    const path = t.path.slice(1, 4)                                // depth 3 … 1
    await expect.poll(async () => { const ids = await shown(page); return path.every(id => ids.includes(id)) }).toBe(true)
})

// precalc.labelDetail: the text the label layers draw while the node is highlighted; the
// other labels, and the node once it is no longer highlighted, show precalc.label
for (const type of ['labels-fixed', 'labels-force', 'labels-placed'])
test(`precalc.labelDetail: drawn while the node is highlighted (${type})`, async ({ page }) => {
    const filter = areas(50, { highlighted: { max: 1 } })
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.FILTER_OFF}&${S.layers(layerOpts(type))}&${S.filter(filter)}`)
    await waitForStable(page)
    const t = await screenOf(page, 'n.depth === 3')
    await page.evaluate(id => {
        harness.ht.data.each(n => { if (n.mergeId === id) n.precalc.labelDetail = n.precalc.label + '\nsecond line' })
    }, t.id)
    const textOf = id => page.evaluate(id => {
        const e = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && e.__data__.mergeId === id)
        return e ? e.textContent : null
    }, id)
    const label = await page.evaluate(id => { let l; harness.ht.data.each(n => { if (n.mergeId === id) l = n.precalc.label }); return l }, t.id)
    await hover(page, t)
    // two lines (tspans): the text content joins them
    await expect.poll(() => textOf(t.id)).toBe(label + 'second line')
    expect(await page.evaluate(id => [...document.querySelectorAll('[id="labels"] text')]
        .find(e => e.__data__ && e.__data__.mergeId === id).childElementCount, t.id)).toBe(2)
    // the mouse elsewhere: the node is no longer highlighted, its label (if drawn) is precalc.label
    await page.mouse.move(5, 5)
    await expect.poll(async () => { const s = await textOf(t.id); return s === null || s === label }).toBe(true)
})

// cells ('\t', label-cells.ts): a tspan per cell, the cells of a column at one x, an empty cell
// skips its column; style.fill asked per cell (line, column)
for (const type of ['labels-fixed', 'labels-force', 'labels-placed'])
test(`label cells: '\\t' puts the cells of a column at one edge, each its own fill (${type})`, async ({ page }) => {
    const errors = collectErrors(page)
    const filter = areas(50, { highlighted: { max: 1 } })
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.FILTER_OFF}&${S.layers(layerOpts(type))}&${S.filter(filter)}`)
    await waitForStable(page)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { labels: { style: {
        fill: (n, cell) => cell && cell.column === 0 ? 'rgb(255, 0, 0)' : undefined } } } } }))
    const t = await screenOf(page, 'n.depth === 3')
    await page.evaluate(id => {
        harness.ht.data.each(n => { if (n.mergeId === id) n.precalc.labelDetail = 'Mark \t' + n.precalc.label + '\n\tsecond line' })
    }, t.id)
    await hover(page, t)
    const cells = () => page.evaluate(id => {
        const e = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && e.__data__.mergeId === id)
        return e ? [...e.children].map(s => ({ text: s.textContent, x: +s.getAttribute('x'), y: s.getAttribute('y'), fill: s.style.fill })) : null
    }, t.id)
    await expect.poll(async () => (await cells() || []).length).toBe(3)
    const [mark, name, second] = await cells()
    expect(mark).toMatchObject({ text: 'Mark ', x: 0, y: '0', fill: 'rgb(255, 0, 0)' })
    expect(name.x).toBeGreaterThan(0)
    expect(name.fill).toBe('')
    expect(second).toMatchObject({ text: 'second line', x: name.x, y: '1.2em', fill: '' })
    // the label as wide as the table: the mark's column and the wider of the names
    const w = await page.evaluate(id => { let w; harness.ht.data.each(n => { if (n.mergeId === id) w = n.precalc.labelDetaillen }); return w }, t.id)
    expect(w).toBeGreaterThan(name.x)
    expectNoErrors(errors)
})

// quotas.root: the root's label on top of the others, also with labelOnHover and a full path
test('quotas.root: the root has its label on top of the other quotas', async ({ page }) => {
    const filter = areas(0, { root: { max: 0 }, highlighted: { max: 1 }, path: { max: 1 } })
    await openTree(page, `gen=nTree&depth=5&childs=3&labels=1&${S.FILTER_OFF}&${S.layers(layerOpts('labels-fixed'))}&${S.filter(filter)}`)
    await waitForStable(page)
    await page.evaluate(() => { harness.ht.data.precalc.labelOnHover = true; harness.ht.api.refreshNodeFlags(harness.ht.data) })
    // the mouse on a leaf: its path (depth 5 … 1) is longer than the path's quota
    const t = await screenOf(page, 'n.depth === 5')
    await hover(page, t)
    const labelled = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__.depth))
    await expect.poll(async () => (await labelled()).sort()).toEqual([4, 5])   // the highlighted node and its parent
    await configure(page, { filter: { labels: { quotas: { root: { max: 1 } } } } })
    await hover(page, t)
    await expect.poll(async () => (await labelled()).sort()).toEqual([0, 4, 5])
})

// filter.labels.spacing: no two labels of the ranking nearer than the spacing; the
// areas are filled with nodes farther out instead
test('filter.labels.spacing: the labels keep their distance, the places go to nodes farther out', async ({ page }) => {
    const errors = collectErrors(page)
    const labels = (spacing) => page.evaluate(async spacing => {
        harness.ht.configure({ filter: { labels: { spacing } } })
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const ns = [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__).filter(n => n && n.parent)
        let least = Infinity
        for (const a of ns) for (const b of ns) if (a !== b) least = Math.min(least, Math.hypot(a.cache.re - b.cache.re, a.cache.im - b.cache.im))
        return { count: ns.length, least, meanR: ns.reduce((s, n) => s + Math.hypot(n.cache.re, n.cache.im), 0) / ns.length }
    }, spacing)
    await open(page, 'labels-force', { layer: { transition: 0 }, filter: areas(12, { root: { max: 0 } }), tree: 'gen=nTree&depth=6&childs=3&labels=1' })
    await waitForStable(page)
    const without = await labels({ on: false })
    // (more than the least distance without it; the option in em of the labels' font)
    const d = Math.min(.5, without.least * 1.6)
    const font = await page.evaluate(() => harness.ht.state.labelHeight / harness.ht.args.draw.label.lineHeight)
    const spaced = await labels({ on: true, em: d / font })
    expect(spaced.least).toBeGreaterThanOrEqual(d - 1e-9)
    expect(spaced.count).toBe(without.count)                     // the places filled all the same
    expect(spaced.meanR).toBeGreaterThan(without.meanR)          // with nodes farther out
    expectNoErrors(errors)
})

// filter.labels.avoidIcons: no drawn label covers an icon; the places go to other nodes
test('filter.labels.avoidIcons: no label covers an icon, the places go to other nodes', async ({ page }) => {
    const errors = collectErrors(page)
    const covered = (avoidIcons) => page.evaluate(async avoidIcons => {
        harness.ht.configure({ filter: { labels: { avoidIcons } } })
        harness.ht.drawDetailFrame()
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        const labels = [...document.querySelectorAll('[id="labels"] text')].filter(t => t.__data__ && t.__data__.parent)
        const icons = [...document.querySelectorAll('[id="emojis"] > image')].map(e => e.getBoundingClientRect())
        let hits = 0
        for (const t of labels) {
            const a = t.getBoundingClientRect()
            for (const b of icons)
                if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) hits++
        }
        return { hits, count: labels.length, icons: icons.length }
    }, avoidIcons)
    await open(page, 'labels-force', { layer: { transition: 0 }, filter: areas(25, { root: { max: 0 } }), tree: 'gen=nTree&depth=5&childs=3&labels=1&icons=1' })
    await waitForStable(page)
    const without = await covered(null)
    expect(without.icons).toBeGreaterThan(10)
    expect(without.hits).toBeGreaterThan(0)                      // (else the test shows nothing)
    const avoiding = await covered({ margin: .1 })
    expect(avoiding.hits).toBe(0)
    expect(avoiding.count).toBeGreaterThan(without.count / 2)    // the places go to other nodes
    expectNoErrors(errors)
})

// quotas.selected with a style: the selected nodes' labels on top of the others, boxed, the
// text and the box's border in the selection's color (the library's style), full size
test('quotas.selected and style: the selected nodes\' labels, boxed in the selection\'s color, full size and inside the view', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, 'labels-force', { filter: areas(1, { root: { max: 0 }, selected: { max: 10, show: 'evenIfNotVisible' } }), tree: 'gen=nTree&depth=6&childs=2&labels=1' })
    // (full size: the layer's shrinkAtRim says 0 for the selected nodes and nothing own, null, for the others)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { labels: { style: { box: n => !!(n.highlighted || n.selected) }, shrinkAtRim: n => n.selected ? 0 : null } } } }))
    await waitForStable(page)
    // two visible nodes that have no label now
    const ids = await page.evaluate(() => {
        const shown = new Set([...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__))
        const cands = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.parent && n.precalc.label && !shown.has(n) && Math.hypot(n.cache.re, n.cache.im) < .9)
        const picked = [cands[0], cands[cands.length - 1]]
        for (const n of picked) harness.ht.api.select(n)
        return picked.map(n => n.mergeId)
    })
    await waitForStable(page)
    const r = await page.evaluate(ids => {
        const texts = [...document.querySelectorAll('[id="labels"] text')].filter(t => t.__data__)
        return ids.map(id => {
            const t = texts.find(t => t.__data__.mergeId === id)
            if (!t) return null
            const box = t.previousElementSibling
            const probe = document.createElement('div'); probe.style.color = t.__data__.pathes.labelcolor; document.body.appendChild(probe)
            const color = getComputedStyle(probe).color; probe.remove()
            return { boxed: t.classList.contains('caption-boxed'), box: !!box && box.classList.contains('caption-hover'),
                     fill: getComputedStyle(t).fill, stroke: box ? getComputedStyle(box).stroke : null, color }
        }).concat([texts.length])
    }, ids)
    const count = r.pop()
    expect(count).toBe(3)                                        // the two selected and the area's one
    for (const s of r) {
        expect(s).toMatchObject({ boxed: true, box: true })
        expect(s.fill).toBe(s.color)
        expect(s.stroke).toBe(s.color)
    }
    // zoomed out far: the selected labels still there, at full size
    const k = () => page.evaluate(ids => [...document.querySelectorAll('[id="labels"] text')].filter(t => t.__data__ && ids.includes(t.__data__.mergeId))
        .map(t => ({ k: +/scale\(([^)]+)\)/.exec(t.getAttribute('transform'))[1] })), ids)
    const before = await k()
    await page.evaluate(() => harness.ht.api.gotoλ(.02))
    await waitForStable(page)
    const after = await k()
    expect(after.length).toBe(2)
    after.forEach((a, i) => expect(a.k).toBeCloseTo(before[i].k, 3))
    // deselected: an ordinary label again (or none), no box
    await page.evaluate(ids => { for (const n of harness.ht.data.descendants()) if (ids.includes(n.mergeId)) harness.ht.api.deselect(n) }, ids)
    await waitForStable(page)
    expect(await page.evaluate(() => document.querySelectorAll('[id="labels"] rect.caption-hover').length)).toBe(0)
    expectNoErrors(errors)
})

// quotas.root 'evenIfNotVisible' with a style: the root's label boxed, full size at the rim,
// beside its node like every other label (not moved in: the user, 2026-12-19, "so wie die
// anderen labels"; until then its middle was moved inside the disk)
test('quotas.root evenIfNotVisible and style: the root\'s label boxed, full size and beside its node also with the root at the rim', async ({ page }) => {
    // (2 other labels: with more, nodes 4 … 7 of this symmetric tree have the same score but for
    // the last digit, and their order decides at the rim how far the crowd pushes the root's
    // label: 0 to 34 px, 2026-12-23)
    await open(page, 'labels-force', { filter: areas(2, { root: { max: 1, show: 'evenIfNotVisible' } }), tree: 'gen=nTree&depth=6&childs=2&labels=1' })
    await page.evaluate(() => harness.ht.configure({ layers: { options: { labels: { style: { box: n => !n.parent || !!n.highlighted }, shrinkAtRim: n => !n.parent ? 0 : null } } } }))
    await waitForStable(page)
    const root = () => page.evaluate(() => {
        const t = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && !e.__data__.parent)
        if (!t) return null
        const box = t.getBoundingClientRect(), m = document.querySelector('.unitDisc').getScreenCTM()
        const k = +/scale\(([^)]+)\)/.exec(t.getAttribute('transform'))[1]
        const n = t.__data__, node = { x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
        // (the box's nearest point to the node: 0 when the box covers it)
        const near = Math.hypot(Math.max(box.left - node.x, 0, node.x - box.right), Math.max(box.top - node.y, 0, node.y - box.bottom))
        return { boxed: t.classList.contains('caption-boxed'), boxBehind: !!t.previousElementSibling && t.previousElementSibling.classList.contains('caption-hover'),
                 k, near, h: box.height, rim: Math.hypot((box.left + box.right) / 2 - m.e, (box.top + box.bottom) / 2 - m.f) / Math.hypot(m.a, m.b) }
    })
    const atCenter = await root()
    expect(atCenter).toMatchObject({ boxed: true, boxBehind: true })
    expect(atCenter.near).toBeLessThan(atCenter.h)
    // the root far out at the rim: same size, still beside its node (not moved in)
    await page.evaluate(() => { harness.ht.state.transformation.state.P = { re: .97, im: 0 }; harness.ht.update.transformation() })
    await waitForStable(page)
    const atRim = await root()
    expect(atRim).toMatchObject({ boxed: true, boxBehind: true })
    expect(atRim.near).toBeLessThan(atRim.h)
    expect(atRim.rim).toBeGreaterThan(.97)                         // (its middle beyond where it was moved in to)
    expect(atRim.k).toBeCloseTo(atCenter.k, 3)
})

// labels-force rootAt: the root's label beside the root ('node'), at the other end of its
// stem, inside the rim ('stemEnd'), or centered where the line from the middle through the
// stem's end meets the rim, inside the window ('rim'), without a leader line
test('labels-force rootAt: the root\'s label beside the root, at the end of its stem, or at the rim on the line through the stem\'s end', async ({ page }) => {
    await open(page, 'labels-force', { layer: { transition: 0 }, filter: areas(5, { root: { max: 1, show: 'evenIfNotVisible' } }), tree: 'gen=nTree&depth=6&childs=2&labels=1' })
    const root = () => page.evaluate(() => {
        const t = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && !e.__data__.parent)
        const n = t.__data__, box = t.getBoundingClientRect()
        // the unit disk on the screen: its center and radius from the disk group's transformation
        const m = document.querySelector('.unitDisc').getScreenCTM()
        const node = { x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
        const c = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
        const cx = m.e, cy = m.f, R = Math.hypot(m.a, m.b)
        const line = [...document.querySelectorAll('.unitDisc line.label-link')].some(l => l.__data__ === n && l.style.display !== 'none')
        // inside: the label's middle (its box may reach beyond the rim)
        // (the label's middle and the end of the root's stem, the other end of its link, seen from
        // the disk's center: the sine of the angle between them; the stem's path ends there)
        const stem = [...document.querySelectorAll('.unitDisc path')].find(el => el.__data__ === n)
        const nums = stem ? stem.getAttribute('d').match(/-?[\d.]+(e-?\d+)?/g).map(Number) : [0, 0]
        const e = { re: nums[nums.length - 2], im: nums[nums.length - 1] }
        const end = { x: m.a * e.re + m.c * e.im + m.e, y: m.b * e.re + m.d * e.im + m.f }
        const a = { x: c.x - cx, y: c.y - cy }, b = { x: end.x - cx, y: end.y - cy }, nb = Math.hypot(b.x, b.y)
        return { fromNode: Math.hypot(c.x - node.x, c.y - node.y), below: c.y - node.y, rim: Math.hypot(c.x - cx, c.y - cy) / R,
                 inside: Math.hypot(c.x - cx, c.y - cy) < R, line, R, dx: (c.x - cx) / R, dy: (c.y - cy) / R,
                 // (the stem drawn from the root up to the label: its first point from the root, in disk
                 // radii, its last point from the label's middle, in label heights)
                 stemFromRoot: Math.hypot(m.a * nums[0] + m.c * nums[1] + m.e - node.x, m.b * nums[0] + m.d * nums[1] + m.f - node.y) / R,
                 stemToLabel: Math.hypot(end.x - c.x, end.y - c.y) / box.height, stem: !!stem, rootOff: Math.hypot(node.x - cx, node.y - cy) / R,
                 sin: nb ? (a.x * b.y - a.y * b.x) / (Math.hypot(a.x, a.y) * nb) : 0, sameSide: a.x * b.x + a.y * b.y >= 0,
                 // (the text's box inside the window and the svg: rootAt 'rim' moves it in by the shortest way)
                 inWindow: (s => box.top >= Math.max(0, s.top) - .5 && box.bottom <= Math.min(innerHeight, s.bottom) + .5
                     && box.left >= Math.max(0, s.left) - .5 && box.right <= Math.min(innerWidth, s.right) + .5)(document.querySelector('.unitDisc').ownerSVGElement.getBoundingClientRect()) }
    })
    const atNode = await root()
    expect(atNode.fromNode).toBeLessThan(.15 * atNode.R)
    // the tree grows up: the stem goes down from the root to the rim
    await configure(page, { layers: { options: { labels: { rootAt: 'stemEnd' } } } })
    const atEnd = await root()
    expect(atEnd.below).toBeGreaterThan(.6 * atEnd.R)
    expect(atEnd.rim).toBeGreaterThan(.9)
    expect(atEnd).toMatchObject({ inside: true, line: false })
    // 'rim': the label's middle where the line from the middle through the stem's end meets the rim
    await configure(page, { layers: { options: { labels: { rootAt: 'rim' } } } })
    const atRim = await root()
    expect(atRim.inWindow).toBe(true)
    expect(atRim.stem).toBe(true)
    expect(Math.abs(atRim.sin)).toBeLessThan(.01)
    // (on the rim, or moved in only as far as the window asks: within a label's height)
    expect(atRim.rim).toBeLessThan(1.005)
    expect(atRim.rim).toBeGreaterThan(.93)
    expect(atRim.below).toBeGreaterThan(.6 * atRim.R)
    expect(atRim.line).toBe(false)
    // view.inset: the page covers 80 px at the bottom, the label above them (live, and back)
    const bottom = () => page.evaluate(() => {
        const t = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && !e.__data__.parent)
        return Math.min(innerHeight, document.querySelector('.unitDisc').ownerSVGElement.getBoundingClientRect().bottom) - t.getBoundingClientRect().bottom
    })
    const free = await bottom()
    expect(free).toBeLessThan(40)
    await configure(page, { view: { inset: { bottom: 80 } } })
    expect(await bottom()).toBeGreaterThanOrEqual(80)
    expect(await bottom()).toBeLessThan(100)
    await configure(page, { view: { inset: { bottom: 0 } } })
    expect(await bottom()).toBeCloseTo(free, 0)
    // the root moved off the middle: the label's middle still on the line through the stem's end, at the rim
    await page.evaluate(() => harness.ht.api.goto({ path: [], P: { re: .35, im: -.25 }, λ: harness.ht.state.transformation.state.λ }))
    await waitForStable(page)
    const off = await root()
    expect(off.rootOff).toBeGreaterThan(.2)
    expect(Math.abs(off.sin)).toBeLessThan(.01)
    expect(off).toMatchObject({ sameSide: true, line: false, inWindow: true })
    expect(off.rim).toBeCloseTo(1, 2)
    // the root near the rim, its stem's end bounded by draw.stem.range (here 10° from the bottom):
    // the label at the bottom within that bound, not beside the root (until 2026-12-19 the stem's
    // end was its last drawn sample, about the root itself: the label stood at the left rim)
    await configure(page, { draw: { stem: { range: Math.sin(10 * Math.PI / 180) } } })
    await page.evaluate(() => harness.ht.api.goto({ path: [], P: { re: -.9995, im: -.01 }, λ: harness.ht.state.transformation.state.λ }))
    await waitForStable(page)
    const nearRim = await root()
    expect(nearRim.rootOff).toBeGreaterThan(.99)
    expect(Math.abs(nearRim.dx)).toBeLessThan(.2)
    expect(nearRim.dy).toBeGreaterThan(.8)
    // the stem drawn from the root to the label (the user, 2026-12-19: "korrigiere auch den stamm,
    // soll immer zum label gehen"; until then it stopped at once with the root that near the rim)
    expect(nearRim.stemFromRoot).toBeLessThan(.01)
    expect(nearRim.stemToLabel).toBeLessThan(1.5)
    // the same in the rectangle (range .8 of its half width): at its bottom edge, not at the top
    // (until 2026-12-19 a gap turned to the top edge near its middle counted as in range)
    await configure(page, { view: { projection: { type: 'schwarz-christoffel' } }, draw: { stem: { range: .8 } } })
    await page.evaluate(() => harness.ht.api.goto({ path: [], P: { re: -.9995, im: -.01 }, λ: harness.ht.state.transformation.state.λ }))
    await waitForStable(page)
    const rect = await page.evaluate(() => {
        const t = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && !e.__data__.parent)
        const b = t.getBoundingClientRect(), s = t.ownerSVGElement.getBoundingClientRect()
        const n = t.__data__, m = document.querySelector('.unitDisc').getScreenCTM()
        const stem = [...document.querySelectorAll('.unitDisc path')].find(el => el.__data__ === n)
        const nums = stem.getAttribute('d').match(/-?[\d.]+(e-?\d+)?/g).map(Number), x = nums[nums.length - 2], y = nums[nums.length - 1]
        const end = { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }
        const node = { x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
        return { bottom: b.bottom, limit: Math.min(innerHeight, s.bottom),
                 stemFromRoot: Math.hypot(m.a * nums[0] + m.c * nums[1] + m.e - node.x, m.b * nums[0] + m.d * nums[1] + m.f - node.y) / b.height,
                 stemToLabel: Math.hypot(end.x - (b.left + b.right) / 2, end.y - (b.top + b.bottom) / 2) / b.height }
    })
    expect(rect.bottom).toBeLessThanOrEqual(rect.limit + .5)
    expect(rect.bottom).toBeGreaterThan(rect.limit - 40)
    expect(rect.stemFromRoot).toBeLessThan(.5)
    expect(rect.stemToLabel).toBeLessThan(1.5)
    await configure(page, { view: { projection: { type: 'poincare' } }, draw: { stem: { range: null } } })
    // the window lower than the disk: the label moved up only as far as its box needs
    const vp = page.viewportSize()
    await page.setViewportSize({ width: vp.width, height: Math.round(vp.height * .8) })
    await page.evaluate(() => harness.ht.api.goto({ path: [], P: { re: 0, im: .3 }, λ: harness.ht.state.transformation.state.λ }))
    await waitForStable(page)
    const cut = await page.evaluate(() => {
        const t = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && !e.__data__.parent)
        const b = t.getBoundingClientRect(), s = t.ownerSVGElement.getBoundingClientRect()
        return { bottom: b.bottom, limit: Math.min(innerHeight, s.bottom), svgBottom: s.bottom, innerHeight }
    })
    expect(cut.bottom).toBeLessThanOrEqual(cut.limit + .5)
    expect(cut.bottom).toBeGreaterThan(cut.limit - 40)
})

// quotas.areas: the labels by score go into the areas they lie in, each up to its max
test('quotas.areas rings and sectors: each area at most its max; unusedTo takes the places the others leave', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, 'labels-fixed', { filter: areas(0, { root: { max: 0 }, pinned: { max: 0 } }), tree: 'gen=nTree&depth=6&childs=3&labels=1' })
    await waitForStable(page)
    const where = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__).filter(Boolean)
        // (the direction as label-areas.ts computes it: (x + 360) % 360 rounds −1e-15° to 0)
        .map(n => { const z = n.cacheDisk || n.cache, d = Math.atan2(z.im, z.re) * 180 / Math.PI; return { r: Math.hypot(z.re, z.im), deg: d < 0 ? d + 360 : d } }))
    // rings: nothing inside r .5, up to 6 outside
    await configure(page, { filter: { labels: { quotas: { areas: { type: 'rings', bounds: [.5], max: [0, 6] } } } } })
    let ls = await where()
    expect(ls.length).toBeGreaterThan(0)
    expect(ls.length).toBeLessThanOrEqual(6)
    expect(ls.every(l => l.r >= .5)).toBe(true)
    // sectors: the lower half (0 … 180°, y down) 2, the upper half 4
    await configure(page, { filter: { labels: { quotas: { areas: { type: 'sectors', bounds: [0, 180], max: [2, 4] } } } } })
    ls = await where()
    expect(ls.filter(l => l.deg < 180).length).toBeLessThanOrEqual(2)
    expect(ls.filter(l => l.deg >= 180).length).toBeLessThanOrEqual(4)
    // the lower half without places, unusedTo the upper: it takes the lower half's 0 … all 6 above
    await configure(page, { filter: { labels: { quotas: { areas: { max: [0, 2], unusedTo: null } } } } })
    const plain = (await where()).length
    await configure(page, { filter: { labels: { quotas: { areas: { max: [3, 2], unusedTo: 1 } } } } })
    ls = await where()
    expect(plain).toBeLessThanOrEqual(2)
    expect(ls.length).toBeLessThanOrEqual(5)
    expect(ls.filter(l => l.deg >= 180).length).toBeGreaterThanOrEqual(ls.filter(l => l.deg < 180).length > 0 ? 2 : 0)
    // null: no labels by score
    await configure(page, { filter: { labels: { quotas: { areas: null } } } })
    expect((await where()).length).toBe(0)
    expectNoErrors(errors)
})

// quotas.focus: the middle of the view has its own places
test('quotas.focus: up to its max in the middle, the areas only outside', async ({ page }) => {
    await open(page, 'labels-fixed', { filter: areas(0, { root: { max: 0 }, pinned: { max: 0 }, focus: { max: 3, r: .4 } }), tree: 'gen=nTree&depth=6&childs=3&labels=1' })
    await waitForStable(page)
    const rs = () => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__).filter(Boolean)
        .map(n => { const z = n.cacheDisk || n.cache; return Math.hypot(z.re, z.im) }))
    let r = await rs()
    expect(r.length).toBeGreaterThan(0)
    expect(r.length).toBeLessThanOrEqual(3)
    expect(r.every(x => x < .4)).toBe(true)
    await configure(page, { filter: { labels: { quotas: { areas: { max: [4] } } } } })
    r = await rs()
    expect(r.filter(x => x < .4).length).toBeLessThanOrEqual(3)
    expect(r.filter(x => x >= .4).length).toBeGreaterThan(0)
    expect(r.filter(x => x >= .4).length).toBeLessThanOrEqual(4)
})

// registerLabelAreas: an own geometry of the areas
test('registerLabelAreas: an own area type, chosen by its name', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, 'labels-fixed', { filter: areas(0, { root: { max: 0 }, pinned: { max: 0 } }), tree: 'gen=nTree&depth=6&childs=3&labels=1' })
    await waitForStable(page)
    const r = await page.evaluate(async () => {
        hyt.registerLabelAreas('halves', {
            defaults: { max: [5, 0], unusedTo: null },
            count:    () => 2,
            index:    () => n => { const z = n.cacheDisk || n.cache; return z.re < 0 ? 0 : 1 },
        })
        harness.ht.configure({ filter: { labels: { quotas: { areas: { type: 'halves' } } } } })
        harness.ht.drawDetailFrame()
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        return [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__).filter(Boolean).map(n => (n.cacheDisk || n.cache).re)
    })
    expect(r.length).toBeGreaterThan(0)
    expect(r.length).toBeLessThanOrEqual(5)
    expect(r.every(x => x < 0)).toBe(true)
    expectNoErrors(errors)
})

// option transition (labels-force, labels-placed): a label that appears fades in, one that
// disappears fades out and is then removed, both at their full size (until 2026-12-12
// they grew from 0 and shrank to 0); the other labels move smoothly (labels-force: giving
// way, labels-placed: gliding to another place)

// offset of the drawn label center from its node, from the transform
// translate(x y) scale(k): the text starts at x, its center is at x + len·k/2
const centerOffsets = `(() => {
    const out = new Map()
    for (const e of document.querySelectorAll('[id="labels"] text')) {
        const n = e.__data__, tr = e.getAttribute('transform')
        const t = /translate\\(([^ ]+) ([^)]+)\\)/.exec(tr), s = /scale\\(([^)]+)\\)/.exec(tr)
        if (!t) continue
        const k = s ? +s[1] : 1, len = n.precalc.labelslen || 0
        out.set(n, { x: +t[1] + len * k / 2 - n.cache.re, y: +t[2] - n.cache.im, k })
    }
    return out
})()`

for (const type of ['labels-force', 'labels-placed']) {
    test(`${type}: labels fade in when they appear and fade out when they disappear, at their full size`, async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, type, { filter: areas(10, { highlighted: { max: 1 } }) })
        await waitForStable(page)
        // a node without a label so far, not too near the rim
        const t = await page.evaluate(() => {
            const shown = new Set([...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__))
            const n = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !shown.has(n) && n.cachep.r > .2 && n.cachep.r < .8)
                .sort((a, b) => a.cachep.r - b.cachep.r)[0]
            const m = document.querySelector('.unitDisc').getScreenCTM()
            return { id: n.mergeId, x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
        })
        // per animation frame: the label of node id (null: not drawn) with its scale, its
        // opacity and its box's opacity (null: no box; the highlighted node's label has
        // one, just before its text), and the largest move of another label relative to
        // its node
        const record = (id, ms) => page.evaluate(([id, ms, offsets]) => new Promise(done => {
            const frames = [], t0 = performance.now()
            let prev = new Map(), last = t0
            const opacity = e => e.style.opacity === '' ? 1 : +e.style.opacity
            const tick = () => {
                let label = null, move = 0
                const now = eval(offsets), time = performance.now(), per16 = 16 / Math.max(8, time - last)
                last = time
                for (const [n, o] of now) {
                    if (n.mergeId === id) {
                        const text = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ === n)
                        const before = text.previousElementSibling
                        const box = before && before.classList.contains('caption-hover') ? before : null
                        label = { scale: o.k, opacity: opacity(text), box: box ? opacity(box) : null }
                        continue
                    }
                    const p = prev.get(n)
                    if (p) move = Math.max(move, Math.hypot(o.x - p.x, o.y - p.y) * per16)   // per 16 ms frame
                }
                prev = now
                frames.push({ label, move })
                if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(frames)
            }
            requestAnimationFrame(tick)
        }), [id, ms, centerOffsets])

        await page.mouse.move(t.x + 6, t.y + 6)
        const [appear] = await Promise.all([record(t.id, 600), page.mouse.move(t.x, t.y, { steps: 2 })])
        const highlighted = await page.evaluate(id => harness.ht.unitdisk.cache.unculledNodes.find(n => n.mergeId === id).highlighted, t.id)
        expect(highlighted).toBe(true)
        const shown = appear.map(f => f.label).filter(l => l !== null)
        expect(shown.length).toBeGreaterThan(5)
        const full = shown[shown.length - 1].scale
        for (const l of shown) expect(l.scale).toBe(full)                       // at its full size from the start
        expect(shown[0].opacity).toBeLessThan(.5)                               // starts faint
        for (let i = 1; i < shown.length; i++) expect(shown[i].opacity).toBeGreaterThanOrEqual(shown[i - 1].opacity - 1e-9)   // fades in
        expect(shown[shown.length - 1].opacity).toBe(1)                         // then opaque, no style left
        expect(shown.filter(l => l.box !== null).length).toBeGreaterThan(5)     // the highlighted label's box ...
        for (const l of shown) if (l.box !== null) expect(l.box).toBeCloseTo(l.opacity, 5)   // ... fades with it
        expect(Math.max(...appear.map(f => f.move))).toBeLessThan(.05)         // the others: no jumps

        const [vanish] = await Promise.all([record(t.id, 600), page.mouse.move(5, 5)])
        const fading = vanish.map(f => f.label).filter(l => l !== null)
        expect(fading.length).toBeGreaterThan(3)                                // still drawn a while
        for (const l of fading) expect(l.scale).toBe(full)                      // at its full size
        for (let i = 1; i < fading.length; i++) expect(fading[i].opacity).toBeLessThanOrEqual(fading[i - 1].opacity + 1e-9)   // fades out
        expect(fading[fading.length - 1].opacity).toBeLessThan(.25)             // nearly gone ...
        expect(vanish[vanish.length - 1].label).toBeNull()                      // ... then removed
        expect(Math.max(...vanish.map(f => f.move))).toBeLessThan(.05)
        expectNoErrors(errors)
    })

    // hovering one node after the other: the labels that give way or change their place
    // move in small steps (per 16 ms frame; without animation: labels-force ~.07, labels-placed ~.6)
    test(`${type}: the other labels move smoothly while highlight labels come and go`, async ({ page }) => {
        await open(page, type, { filter: areas(30, { highlighted: { max: 1 } }) })
        await waitForStable(page)
        const targets = await page.evaluate(() => {
            const shown = new Set([...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__))
            const m = document.querySelector('.unitDisc').getScreenCTM()
            return harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !shown.has(n) && n.cachep.r > .2 && n.cachep.r < .8).slice(0, 12)
                .map(n => ({ x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }))
        })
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
        }, centerOffsets)
        for (const t of targets) { await page.mouse.move(t.x, t.y, { steps: 2 }); await page.waitForTimeout(400) }
        expect(targets.length).toBeGreaterThan(5)
        expect(await page.evaluate(() => window.__max)).toBeLessThan(.05)
    })

    test(`${type}: transition 0 shows and removes labels at once`, async ({ page }) => {
        await open(page, type, { layer: { transition: 0 }, filter: areas(25, { highlighted: { max: 1 } }) })
        await waitForStable(page)
        const scales = await page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(e => +/scale\(([^)]+)\)/.exec(e.getAttribute('transform'))[1]))
        expect(scales.length).toBeGreaterThan(10)
        expect(scales.every(s => s > .3)).toBe(true)
    })
}

// labels-force: a label takes its full place from its first frame on (the user's choice,
// 2026-12-12): a new label stands where the relaxation puts it while it fades in, only the
// labels around it give way; a label fading out keeps its place until it is gone, then they
// glide back. Hovered: a node without a label whose label and a drawn one push each other
// (the nodes nearest to a labeled node, tried one by one: either label moved). Measured
// 2026-12-12 (px): the neighbour gave way 9.4 and glided back 9.4; the new label moved
// 0.00003, the neighbour 0 while the label faded out. With the push by opacity instead (a
// new label pushing gradually as it fades in) the test failed: in one run the new label
// moved 4.9 and the neighbour 6.3 during the fade-out, in two others the new label moved
// away itself and its neighbour gave way only 0.6 (the gradual push depends on the frame
// times).
test('labels-force: a new label stands at its place while it fades in, the others give way; one fading out keeps its place', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 450, height: 450 })     // a small view: the labels crowd
    await open(page, 'labels-force', { filter: areas(12, { highlighted: { max: 1 } }) })
    await page.mouse.move(5, 5)
    await waitForStable(page)
    // the drawn labels' offsets from their nodes in px, by node; per animation frame for ms
    const offsetsNow = `(() => {
        const m = document.querySelector('.unitDisc').getScreenCTM(), px = Math.hypot(m.a, m.b), out = {}
        for (const [n, o] of ${centerOffsets}) out[n.mergeId] = { x: o.x * px, y: o.y * px }
        return out
    })()`
    const record = ms => page.evaluate(([ms, offsetsNow]) => new Promise(done => {
        const frames = [], t0 = performance.now()
        const tick = () => {
            frames.push(eval(offsetsNow))
            if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(frames)
        }
        requestAnimationFrame(tick)
    }), [ms, offsetsNow])
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
    // the largest move of a label other than node id's from a to b (px; those drawn in both)
    const moved = (a, b, id) => Math.max(0, ...Object.keys(a).filter(k => +k !== id && b[k]).map(k => dist(a[k], b[k])))

    const candidates = await page.evaluate(() => {
        const m = document.querySelector('.unitDisc').getScreenCTM()
        const screen = n => ({ x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f })
        const drawn = new Set([...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__))
        const labeled = [...drawn].map(screen)
        return harness.ht.unitdisk.cache.unculledNodes
            .filter(n => n.precalc.label && !drawn.has(n) && n.cachep.r > .15 && n.cachep.r < .85)
            .map(n => ({ id: n.mergeId, ...screen(n) }))
            .map(p => ({ ...p, near: Math.min(...labeled.map(q => Math.hypot(p.x - q.x, p.y - q.y))) }))
            .sort((a, b) => a.near - b.near).slice(0, 10)
    })
    // the label of node id as drawn per frame, and the largest move of either label
    const labelOf = (frames, id) => frames.filter(f => f[id]).map(f => f[id])
    const pushes = (frames, id) => Math.max(moved(frames[0], frames[frames.length - 1], id),
                                            ...labelOf(frames, id).map(o => dist(o, labelOf(frames, id)[0])))
    let t, appear
    for (const c of candidates) {
        appear = (await Promise.all([record(700), page.mouse.move(c.x, c.y)]))[0]
        if (pushes(appear, c.id) > 4) { t = c; break }
        await page.mouse.move(5, 5)
        await waitForStable(page)
    }
    expect(t, 'a node whose label and a drawn one push each other').toBeTruthy()

    const shown = labelOf(appear, t.id)
    expect(shown.length).toBeGreaterThan(5)
    const gaveWay = moved(appear[0], appear[appear.length - 1], t.id)
    expect(gaveWay).toBeGreaterThan(4)                                          // the others gave way ...
    expect(Math.max(...shown.map(o => dist(o, shown[0])))).toBeLessThan(.1 * gaveWay)   // ... the new label stood

    const vanish = (await Promise.all([record(700), page.mouse.move(5, 5)]))[0]
    const fading = vanish.filter(f => f[t.id])
    expect(fading.length).toBeGreaterThan(3)                                    // still drawn a while
    expect(vanish[vanish.length - 1][t.id]).toBeUndefined()                     // then removed
    const back = moved(vanish[0], vanish[vanish.length - 1], t.id)
    expect(back).toBeGreaterThan(4)                                             // the others glided back ...
    expect(Math.max(...fading.map(f => moved(vanish[0], f, t.id)))).toBeLessThan(.1 * back)   // ... once it was gone
    expectNoErrors(errors)
})

// labels-force: where a label takes the place of another (one fades in while the other fades
// out), the two do not push each other: they cross-fade, each at its place, and the new one
// does not move afterwards (the user's choice, 2026-12-12; before, the leaving label pushed
// the new one, which glided to its place once the other was gone). The layer draws the labels
// of a list (its option data): one node of a pair whose labels overlap, then the other.
test('labels-force: a label taking the place of another cross-fades with it, neither moves', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 450, height: 450 })
    await open(page, 'labels-force')
    await page.mouse.move(5, 5)
    await page.evaluate(() => { window.__labels = []; harness.ht.configure({ layers: { options: { labels: { data: () => window.__labels } } } }) })
    await waitForStable(page)
    const show = ids => page.evaluate(ids => {
        const all = harness.ht.data.descendants()
        window.__labels = ids.map(id => all.find(n => n.mergeId === id))
        harness.ht.update.data()
    }, ids)
    // the screen boxes of the drawn labels by node; per animation frame for ms
    const boxesNow = `(() => {
        const out = {}
        for (const t of document.querySelectorAll('[id="labels"] text')) {
            const b = t.getBoundingClientRect()
            out[t.__data__.mergeId] = { l: b.left, t: b.top, r: b.right, b: b.bottom }
        }
        return out
    })()`
    const record = ms => page.evaluate(([ms, boxesNow]) => new Promise(done => {
        const frames = [], t0 = performance.now()
        const tick = () => {
            frames.push(eval(boxesNow))
            if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(frames)
        }
        requestAnimationFrame(tick)
    }), [ms, boxesNow])
    const overlap = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
    const moved = (a, b) => Math.hypot(a.l - b.l, a.t - b.t)
    // pairs of nodes, nearest first (toward the rim they crowd; in the middle of this view
    // only 6 nodes, far apart); the first whose labels overlap, each alone at its place
    const pairs = await page.evaluate(() => {
        const m = document.querySelector('.unitDisc').getScreenCTM()
        const at = n => ({ x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f })
        const ns = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && n.parent && n.cachep.r < .85)
        const out = []
        for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
            const a = at(ns[i]), b = at(ns[j])
            out.push({ a: ns[i].mergeId, b: ns[j].mergeId, d: Math.hypot(a.x - b.x, a.y - b.y) })
        }
        return out.sort((p, q) => p.d - q.d).slice(0, 10)
    })
    let pair
    for (const p of pairs) {
        await show([p.a]); await waitForStable(page)
        const a = (await page.evaluate(boxesNow))[p.a]
        await show([p.b]); await waitForStable(page)
        const b = (await page.evaluate(boxesNow))[p.b]
        if (a && b && overlap(a, b)) { pair = p; break }
    }
    expect(pair, 'two nodes whose labels overlap').toBeTruthy()

    await show([pair.a]); await waitForStable(page)
    const frames = (await Promise.all([record(1200), show([pair.b])]))[0]
    const a = frames.filter(f => f[pair.a]).map(f => f[pair.a]), b = frames.filter(f => f[pair.b]).map(f => f[pair.b])
    expect(a.length).toBeGreaterThan(3)                                         // the old one fades out ...
    expect(frames[frames.length - 1][pair.a]).toBeUndefined()                   // ... and goes
    expect(b.length).toBeGreaterThan(10)
    expect(frames.some(f => f[pair.a] && f[pair.b] && overlap(f[pair.a], f[pair.b]))).toBe(true)   // they cross-fade
    expect(Math.max(...a.map(x => moved(x, a[0])))).toBeLessThan(.5)            // px: neither moves
    expect(Math.max(...b.map(x => moved(x, b[0])))).toBeLessThan(.5)
    expectNoErrors(errors)
})

// Leader lines: on or off with their label, without an opacity of their own (the theme's);
// none for a label fading out and none while the view moves (the user, 2026-12-12: no
// animation, on or off, not while dragging)
for (const type of ['labels-force', 'labels-placed']) {
    test(`${type}: leader lines on or off without fading, none while dragging`, async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, type, { layer: { leaderLines: 'always' }, filter: areas(10, { highlighted: { max: 1 } }) })
        await page.mouse.move(5, 5)
        await waitForStable(page)
        // per node with a drawn text: the text's opacity ('' none: opaque), its line shown,
        // the line's own opacity ('' none)
        const linesNow = `(() => {
            const out = {}
            for (const t of document.querySelectorAll('[id="labels"] text')) out[t.__data__.mergeId] = { text: t.style.opacity, line: false, opacity: '' }
            for (const l of document.querySelectorAll('.unitDisc line.label-link')) {
                const o = out[l.__data__.mergeId]
                if (o && l.style.display !== 'none') { o.line = true; o.opacity = l.style.opacity }
            }
            return out
        })()`
        const record = ms => page.evaluate(([ms, linesNow]) => new Promise(done => {
            const frames = [], t0 = performance.now()
            const tick = () => {
                frames.push(eval(linesNow))
                if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(frames)
            }
            requestAnimationFrame(tick)
        }), [ms, linesNow])
        const rest = Object.values(await page.evaluate(linesNow))
        expect(rest.length).toBeGreaterThan(5)
        expect(rest.every(l => l.line && l.opacity === '')).toBe(true)
        // a label appearing: its line from its first frame, at the theme's opacity
        const t = await page.evaluate(() => {
            const shown = new Set([...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__))
            const n = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !shown.has(n) && n.cachep.r > .2 && n.cachep.r < .8)
                .sort((a, b) => a.cachep.r - b.cachep.r)[0]
            const m = document.querySelector('.unitDisc').getScreenCTM()
            return { id: n.mergeId, x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
        })
        const appear = (await Promise.all([record(900), page.mouse.move(t.x, t.y)]))[0]
        const drawn = appear.filter(f => f[t.id])
        expect(drawn.filter(f => f[t.id].text !== '').length).toBeGreaterThan(5)   // fading in a while
        expect(drawn.every(f => f[t.id].line && f[t.id].opacity === '')).toBe(true)
        // the label going: no line while it fades out
        const vanish = (await Promise.all([record(900), page.mouse.move(5, 5)]))[0]
        const fading = vanish.filter(f => f[t.id] && f[t.id].text !== '')
        expect(fading.length).toBeGreaterThan(3)
        expect(fading.every(f => !f[t.id].line)).toBe(true)
        expect(vanish[vanish.length - 1][t.id]).toBeUndefined()
        // dragging: no line; afterwards all again
        await waitForStable(page)
        const box = await diskBox(page)
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        let during = 0
        for (let i = 1; i <= 8; i++) {
            await page.mouse.move(cx + i * 4, cy + i * 3)
            await page.waitForTimeout(30)
            during = Math.max(during, Object.values(await page.evaluate(linesNow)).filter(l => l.line).length)
        }
        await page.mouse.up()
        expect(during).toBe(0)
        await waitForStable(page)
        const after = Object.values(await page.evaluate(linesNow))
        expect(after.length).toBeGreaterThan(5)
        expect(after.every(l => l.line)).toBe(true)
        expectNoErrors(errors)
    })
}

// Clicking a label acts on its node, like clicking the node's voronoi cell. Moving the
// mouse over a label does not: the highlighted node stays the one of the cell under the
// mouse (labels jumped the highlight between nodes while the mouse moved). Tested with a
// label whose center lies in the voronoi cell of another node.
for (const type of ['labels-fixed', 'labels-force', 'labels-placed']) {
    test(`${type}: clicking a label acts on its node, hovering it not`, async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, type)
        await waitForStable(page)
        const t = await page.evaluate(() => {
            const m = document.querySelector('.unitDisc').getScreenCTM(), inv = m.inverse()
            const screen = n => ({ x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f })
            const nodes = harness.ht.unitdisk.cache.unculledNodes.map(screen)
            const texts = [...document.querySelectorAll('[id="labels"] text')]
            for (const e of texts) {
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
        })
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

// filter.weights.importance with the labels' filter importance: the weight when choosing the
// labels (with the subtree filter off, the importance alone); undefined for a node leaves its
// part out
test('weights.importance with filters.importance decides which nodes get a label', async ({ page }) => {
    await open(page, 'labels-fixed', { filter: areas(8) })
    await waitForStable(page)
    const ids = async () => (await shown(page)).sort()
    const before = await ids()
    // a visible node without a label so far, light: chosen with a large importance
    const target = await page.evaluate(ids => {
        const n = harness.ht.unitdisk.cache.unculledNodes.filter(n => n.precalc.label && !ids.includes(n.mergeId) && n.cachep.r < .9)
            .sort((a, b) => a.precalc.cullingWeight - b.precalc.cullingWeight)[0]
        harness.ht.configure({ filter: { weights: { importance: x => x === n ? 1e9 : 1 }, labels: { filters: { importance: { weight: 1 } } } } })
        harness.ht.update.transformation()
        return n.mergeId
    }, before)
    await expect.poll(ids).toContain(target)
    // undefined everywhere: as without an importance
    await page.evaluate(() => { harness.ht.args.filter.weights.importance = () => undefined; harness.ht.update.transformation() })
    await expect.poll(ids).toEqual(before)
})

// filters.centerDistance: the score is the weight × distScale^weight; weight 2 (default)
// prefers the middle, off takes the weight alone: the labels move outward
test('filters.centerDistance off: the weight alone decides, more labels toward the rim', async ({ page }) => {
    await open(page, 'labels-fixed', { filter: areas(8) })
    await waitForStable(page)
    // a weight that grows toward the rim (deeper nodes heavier), so centerDistance matters:
    // the importance alone (the subtree filter off)
    const labelled = () => page.evaluate(() => {
        const ns = [...document.querySelectorAll('[id="labels"] text')].map(e => e.__data__)
        return { ids: ns.map(n => n.mergeId).sort(), meanScale: ns.reduce((s, n) => s + n.distScale, 0) / ns.length }
    })
    await page.evaluate(() => { harness.ht.configure({ filter: { weights: { importance: n => 1 + n.depth }, labels: { filters: { branchWeight: null, importance: { weight: 1 } } } } }); harness.ht.update.transformation() })
    await waitForStable(page)
    const near = await labelled()
    expect(await page.evaluate(() => harness.ht.args.filter.labels.filters.centerDistance)).toEqual({ weight: 2 })
    // the scores as the library computes them (exported labelScore)
    const pr = await page.evaluate(() => {
        const ud = harness.ht.unitdisk, n = ud.cache.unculledNodes.find(n => n.parent && n.distScale < .9)
        const w = 1 + n.depth
        harness.ht.configure({ filter: { labels: { filters: { centerDistance: null } } } })
        const p0 = hyt.labelScore(ud, n)
        harness.ht.configure({ filter: { labels: { filters: { centerDistance: { weight: 2 } } } } })
        return { w, p0, p2: hyt.labelScore(ud, n), d: n.distScale }
    })
    expect(pr.p0).toBeCloseTo(pr.w, 9)
    expect(pr.p2).toBeCloseTo(pr.w * pr.d * pr.d, 9)
    await page.evaluate(() => harness.ht.configure({ filter: { labels: { filters: { centerDistance: null } } } }))
    await waitForStable(page)
    const far = await labelled()
    expect(far.ids).not.toEqual(near.ids)
    expect(far.meanScale).toBeLessThan(near.meanScale)       // further out on average
})

// a function in place of the filters (2026-12-25, until then filter.labels.combine): the plain values and the node
test('filter.labels.filters as a function: the score from the values; the same formula gives the same labels', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, 'labels-fixed', { filter: areas(8) })
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht, ud = ht.unitdisk, n = ud.cache.unculledNodes.find(n => n.parent && n.distScale < .9)
        const labels = () => { ht.drawDetailFrame(); return [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__.mergeId).sort().join() }
        const filters = f => ht.configure({ filter: { labels: { filters: f } } })
        const product = hyt.labelScore(ud, n), byObject = labels()
        filters(({ branchWeight, centerDistance }) => branchWeight * centerDistance ** 2)          // the default's product
        const same = hyt.labelScore(ud, n), byFunction = labels()
        let seen
        filters((v, node) => { seen = { ...v, importance: v.importance, node: node === n }; return node === n ? 7 : NaN })
        const own = hyt.labelScore(ud, n), nan = hyt.labelScore(ud, n.parent)
        filters({ branchWeight: { weight: 1 }, centerDistance: { weight: 2 } })                    // an object again
        return { product, same, byObject, byFunction, own, nan, importance: seen.importance, back: hyt.labelScore(ud, n) }
    })
    expect(r.product).toBeGreaterThan(0)
    expect(r.same).toBeCloseTo(r.product, 12)
    expect(r.byFunction).toBe(r.byObject)
    expect(r.own).toBe(7)
    expect(r.nan).toBeGreaterThan(0)                          // (no number: next to nothing, never NaN)
    expect(r.importance).toBe(1)                              // (no weights.importance)
    expect(r.back).toBeCloseTo(r.product, 12)
    expectNoErrors(errors)
})

test('labels-placed in the rectangular view: no overlaps', async ({ page }) => {
    const geometry = S.view({ projection: 'cayley' })
    await page.setViewportSize({ width: 1300, height: 700 })
    await openTree(page, `${PRIMATES}&size=1200x600&${geometry}&${S.layers(layerOpts('labels-placed'))}&${S.filter(areas(40))}`)
    await waitForStable(page)
    const r = await measure(page)
    expect(r.count).toBeGreaterThan(10)
    expect(r.overlaps).toBe(0)
})

test('quotas.pinned.avoidIcons false: a pinned label may lie over an icon, the spacing stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&icons=1&${S.FILTER_OFF}`)
    const labeled = (avoidIcons, em) => page.evaluate(async ([avoidIcons, em]) => {
        const ht = harness.ht, pin = n => n.depth === 3
        ht.configure({ filter: { labels: { spacing: { on: true, em }, avoidIcons: { margin: 0 }, quotas: { highlighted: { max: 0 },
            pinned: { max: 50, nodes: c => c.filter(pin), avoidIcons } } } } })
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const got = ht.unitdisk.cache.labels.filter(pin), px = em * ht.state.labelHeight / ht.args.draw.label.lineHeight
        const near = got.filter(n => got.some(o => o !== n && Math.hypot(o.cache.re - n.cache.re, o.cache.im - n.cache.im) < px - 1e-9))
        return { got: got.length, near: near.length }
    }, [avoidIcons, em])
    const off = await labeled(true, .5), over = await labeled(false, .5), apart = await labeled(false, 6)
    expect(over.got).toBeGreaterThan(off.got)
    expect(apart.got).toBeLessThan(over.got)
    expect(apart.got).toBeGreaterThan(0)
    expect(apart.near + over.near).toBe(0)
    expectNoErrors(errors)
})

test('areas ringSectors: a label per direction around the rim; quotas.pinned.countInAreas takes places', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=3&labels=1&${S.FILTER_OFF}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const at = n => { const r = Math.hypot(n.cache.re, n.cache.im), t = Math.atan2(n.cache.im, n.cache.re) / (2 * Math.PI)
            return r < .6 ? 'in' + Math.floor((t < 0 ? t + 1 : t) * 2) : 'rim' + Math.floor((t < 0 ? t + 1 : t) * 8) }
        const areas = { type: 'ringSectors', bounds: [.6], parts: [2, 8], max: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], unusedTo: null }
        const run = async pinned => {
            ht.configure({ filter: { labels: { spacing: { on: false }, quotas: { root: { max: 0 }, highlighted: { max: 0 }, focus: { max: 0 }, areas, pinned } } } }); await frame()
            const count = {}
            for (const n of ht.unitdisk.cache.labels) count[at(n)] = (count[at(n)] || 0) + 1
            return count
        }
        const inside = n => at(n) === 'in0'
        return { free: await run({ max: 0 }),
                 counted: await run({ max: 2, nodes: c => c.filter(inside).slice(-1), countInAreas: true }),
                 onTop:   await run({ max: 2, nodes: c => c.filter(inside).slice(-2), countInAreas: false }) }
    })
    expect(r.free.in0).toBe(1)
    const rim = Object.entries(r.free).filter(([k]) => k.startsWith('rim'))
    expect(rim.length).toBeGreaterThan(4)
    expect(rim.every(([, n]) => n === 1)).toBe(true)
    expect(r.counted).toEqual(r.free)
    expect(r.onTop.in0).toBe(3)
    expectNoErrors(errors)
})

// While the view moves the labels are chosen in every second frame; the frame between keeps the
// last one's labels that are still drawn. A frame at rest chooses, and so does a moving frame
// whose center node is another one. (The choices are counted by the pinned quota's function,
// asked once per choice.)
test('the label choice while the view moves: every second frame, at once when the center node changed, every frame at rest', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=3&labels=1&${S.layers({ labels: { hideOnDrag: false } })}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, ud = ht.unitdisk
        let choices = 0
        ht.configure({ filter: { labels: { quotas: { pinned: { max: 2, nodes: c => { choices++; return c.slice(0, 2) } } } } } })
        const frame = P => new Promise(ok => {
            if (P) ht.state.transformation.state.P = P
            ht.update.transformation()
            requestAnimationFrame(() => requestAnimationFrame(ok))
        })
        // n frames: the choices made, and whether every label of every frame was drawn in it
        const run = async n => {
            const before = choices
            let drawn = true
            for (let i = 0; i < n; i++) {
                await frame()
                drawn = drawn && ud.cache.labels.length > 0 && ud.cache.labels.every(l => !l.parent || l.shownAt === ud.cache.frameNo)
            }
            return { choices: choices - before, drawn }
        }
        await frame()
        const rest = await run(4)
        ud.isDraging = true
        const moving = await run(6)
        // after a frame that chose, a frame with another center node: it chooses too
        let was = choices
        await frame()
        if (choices === was) await frame()
        was = choices
        const center = ud.cache.centerNode
        await frame({ re: .6, im: .3 })
        const moved = { choices: choices - was, other: ud.cache.centerNode !== center }
        ud.isDraging = false
        const after = await run(1)
        return { rest, moving, moved, after }
    })
    expect(r.rest).toEqual({ choices: 4, drawn: true })
    expect(r.moving).toEqual({ choices: 3, drawn: true })
    expect(r.moved).toEqual({ choices: 1, other: true })
    expect(r.after).toEqual({ choices: 1, drawn: true })
    expectNoErrors(errors)
})
