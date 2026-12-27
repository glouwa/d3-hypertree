import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// Hover and selection (phase 2 step 8): the node state (n.highlighted, n.selected) is set
// by strategies in model.interaction (hover, selection, maxSelections, clickAction);
// the layers only show it.

const open = (page, interaction = {}) =>
    openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${S.interaction(interaction)}`)
const selected = page => page.evaluate(() => harness.ht.state.selections.map(n => n.mergeId))
const flags = page => page.evaluate(() => harness.ht.data.descendants().filter(n => n.selected).map(n => n.mergeId).sort((a, b) => a - b))
const selectEvents = page => page.evaluate(() => harness.events.filter(e => e.type === 'select').map(e => [e.id, e.arg]))
const leaf = (page, i) => page.evaluate(i => harness.ht.data.leaves()[i].mergeId, i)
const call = (page, fn, i) => page.evaluate(([fn, i]) => harness.ht.api[fn](i === undefined ? undefined : harness.ht.data.leaves()[i]), [fn, i])

test('api.select / deselect / clearSelection keep objects.selections, n.selected and the callback in sync', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    const [a, b] = [await leaf(page, 0), await leaf(page, 5)]
    await call(page, 'select', 0)
    await call(page, 'select', 5)
    await call(page, 'select', 5)                         // already selected: no change
    expect(await selected(page)).toEqual([a, b])
    expect(await flags(page)).toEqual([a, b].sort((x, y) => x - y))
    await call(page, 'deselect', 0)
    expect(await selected(page)).toEqual([b])
    await call(page, 'clearSelection')
    expect(await selected(page)).toEqual([])
    expect(await flags(page)).toEqual([])
    expect(await selectEvents(page)).toEqual([[a, true], [b, true], [a, false], [b, false]])
    expectNoErrors(errors)
})

test('selection "single": a new selection replaces the old one', async ({ page }) => {
    await open(page, { selection: { mode: 'single' } })
    const [a, b] = [await leaf(page, 0), await leaf(page, 5)]
    await call(page, 'toggleSelection', 0)
    await call(page, 'toggleSelection', 5)
    expect(await selected(page)).toEqual([b])
    expect(await selectEvents(page)).toEqual([[a, true], [a, false], [b, true]])
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => document.querySelectorAll('#nodes .selected').length)).toBeGreaterThan(0)
})

test('selection "multi" with maxSelections drops the oldest', async ({ page }) => {
    await open(page, { selection: { mode: 'multi', max: 3 } })
    for (const i of [0, 1, 2, 3, 4]) await call(page, 'toggleSelection', i)
    const ids = await Promise.all([2, 3, 4].map(i => leaf(page, i)))
    expect(await selected(page)).toEqual(ids)
    const dropped = (await selectEvents(page)).filter(([, s]) => s === false).map(([id]) => id)
    expect(dropped).toEqual(await Promise.all([0, 1].map(i => leaf(page, i))))
})

test('selection "none": nothing can be selected', async ({ page }) => {
    await open(page, { selection: { mode: 'none' } })
    await call(page, 'toggleSelection', 0)
    await call(page, 'select', 1)
    expect(await selected(page)).toEqual([])
    expect(await selectEvents(page)).toEqual([])
})

test('highlightNode "mousehover" sets n.highlighted on the node under the mouse; "none" hovers nothing', async ({ page }) => {
    const hoverAt = async interaction => {
        await open(page, interaction)
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4, { steps: 3 })
        await page.waitForTimeout(250)
        return page.evaluate(() => ({
            highlighted: harness.ht.data.descendants().filter(n => n.highlighted).length,
            paths: harness.ht.state.pathes.filter(p => p.type === 'HighlightPath').length,
            events: harness.events.filter(e => e.type === 'hover').length > 0 }))
    }
    expect(await hoverAt({})).toEqual({ highlighted: 1, paths: 1, events: true })
    expect(await hoverAt({ highlight: { node: 'none' } })).toEqual({ highlighted: 0, paths: 0, events: false })
})

test('highlightNode "mousehover": onHoverNodeChange once per change, not on every mouse move', async ({ page }) => {
    await open(page)
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4)
    await page.waitForTimeout(200)
    await page.evaluate(() => harness.clearEvents())
    // small moves inside one cell: no change
    for (let i = 1; i <= 4; i++) await page.mouse.move(box.x + box.width * 0.55 + i * .3, box.y + box.height * 0.4)
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => harness.events.filter(e => e.type === 'hover').length)).toBe(0)
    // leaving the tree: undefined once
    await page.mouse.move(box.x - 40, box.y - 40)
    await page.waitForTimeout(200)
    const after = await page.evaluate(() => ({
        events: harness.events.filter(e => e.type === 'hover').map(e => e.id),
        highlighted: harness.ht.data.descendants().filter(n => n.highlighted).length }))
    expect(after).toEqual({ events: [undefined], highlighted: 0 })
})

test.describe('highlightNode "center"', () => {
    const state = page => page.evaluate(() => {
        const ht = harness.ht, c = ht.lastCenterNode
        const highlighted = ht.data.descendants().filter(n => n.highlighted)
        return {
            center: c && c.mergeId,
            highlighted: highlighted.map(n => n.mergeId),
            paths: ht.state.pathes.filter(p => p.type === 'HighlightPath').map(p => p.head.mergeId),
        }
    })

    test('the center node is highlighted: n.highlighted, the highlight path, onHoverNodeChange', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, { highlight: { node: 'center' } })
        await page.waitForTimeout(300)
        const s = await state(page)
        expect(s.center).toBeDefined()
        expect(s.highlighted).toEqual([s.center])
        expect(s.paths).toEqual([s.center])
        expect(await page.evaluate(() => harness.events.filter(e => e.type === 'hover').map(e => e.id).pop())).toBe(s.center)
        expectNoErrors(errors)
    })

    test('the mouse does not change it (moving over other nodes, leaving the tree)', async ({ page }) => {
        await open(page, { highlight: { node: 'center' } })
        await page.waitForTimeout(300)
        const before = await state(page)
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3, { steps: 4 })
        await page.mouse.move(box.x - 40, box.y - 40)
        await page.waitForTimeout(250)
        expect(await state(page)).toEqual(before)
    })

    test('follows the center node during a drag, not only at its end', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, { highlight: { node: 'center' } })
        await page.waitForTimeout(300)
        const start = await state(page)
        await page.evaluate(() => harness.clearEvents())
        const box = await diskBox(page)
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        const during = []
        for (let i = 1; i <= 12; i++) {
            await page.mouse.move(cx + i * box.width * .03, cy - i * box.height * .02)
            await page.waitForTimeout(40)
            during.push(await state(page))
        }
        // still pressed: the highlight is the center node of the frame
        expect(await page.evaluate(() => harness.ht.unitdisk.isDraging)).toBe(true)
        const mid = during[during.length - 1]
        expect(mid.center).not.toBe(start.center)
        expect(mid.highlighted).toEqual([mid.center])
        expect(mid.paths).toEqual([mid.center])
        await page.mouse.up()
        await page.waitForTimeout(300)
        const end = await state(page)
        expect(end.highlighted).toEqual([end.center])
        // one onHoverNodeChange per change, each one a center node (onCenterNodeChange)
        const ev = await page.evaluate(() => harness.events.filter(e => e.type === 'hover' || e.type === 'center').map(e => [e.type, e.id]))
        const changes = ev.filter(([t]) => t === 'hover').map(([, id]) => id)
        const centers = ev.filter(([t]) => t === 'center').map(([, id]) => id)
        expect(changes.length).toBeGreaterThan(0)
        expect(changes).toEqual(centers)
        expectNoErrors(errors)
    })
})

test.describe('highlightUpdate "settled"', () => {
    const highlighted = page => page.evaluate(() => harness.ht.data.descendants().filter(n => n.highlighted).map(n => n.mergeId))

    test('"center": not while dragging, when the view stands still', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page, { highlight: { node: 'center', update: 'settled' } })
        await page.waitForTimeout(300)
        const start = await highlighted(page)
        expect(start).toEqual([await page.evaluate(() => harness.ht.lastCenterNode.mergeId)])
        const box = await diskBox(page)
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        for (let i = 1; i <= 12; i++) { await page.mouse.move(cx + i * box.width * .03, cy - i * box.height * .02); await page.waitForTimeout(30) }
        // the center node changed, the highlight did not
        expect(await page.evaluate(() => harness.ht.lastCenterNode.mergeId)).not.toBe(start[0])
        expect(await highlighted(page)).toEqual(start)
        await page.mouse.up()
        await page.waitForTimeout(400)
        expect(await highlighted(page)).toEqual([await page.evaluate(() => harness.ht.lastCenterNode.mergeId)])
        expectNoErrors(errors)
    })

    test('"mousehover" with highlightDelay: only after the mouse rested', async ({ page }) => {
        await open(page, { highlight: { update: 'settled', delay: 300 } })
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4, { steps: 3 })
        await page.waitForTimeout(100)
        expect(await highlighted(page)).toEqual([])
        await page.waitForTimeout(500)
        expect((await highlighted(page)).length).toBe(1)
    })
})

// precalc.labelDetail: a node without a label of its own shows its detail (here its parent's
// label) while it is highlighted, with the detail's width measured once; its label stays
// empty, and it is no label candidate otherwise
test('precalc.labelDetail: a node without a label shows its detail while highlighted, measured, label untouched', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&labels=1`)
    const r = await page.evaluate(() => {
        const ht = harness.ht
        const leaf = ht.data.leaves()[3], parent = leaf.parent, other = ht.data.leaves()[20]
        leaf.precalc.label = ''
        leaf.precalc.labelDetail = parent.precalc.label + ' / more and more'
        ht.api.refreshNodeFlags(leaf)
        ht.highlighting.set(leaf)
        const on = { label: leaf.precalc.label, width: leaf.precalc.labelDetaillen, parentWidth: parent.precalc.labelslen }
        ht.highlighting.set(other)
        return { parent: parent.precalc.label, on, after: leaf.precalc.label, widthKept: leaf.precalc.labelDetaillen === on.width }
    })
    expect(r.on.label).toBe('')
    expect(r.on.width).toBeGreaterThan(r.on.parentWidth)           // the longer text, measured
    expect(r.after).toBe('')
    expect(r.widthKept).toBe(true)                                 // measured once
})

// drawn: the highlighted node's detail is the label the layer shows; another node highlighted, none
test('precalc.labelDetail: drawn for the highlighted node without a label, not for the others', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&labels=1&${S.layers({ labels: { type: 'labels-fixed', hidden: false } })}&${S.filter({ labels: { quotas: { highlighted: { max: 1 } } } })}`)
    const drawn = id => page.evaluate(id => {
        const e = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && e.__data__.mergeId === id)
        return e ? e.textContent : null
    }, id)
    const ids = await page.evaluate(() => {
        const ht = harness.ht, leaf = ht.data.leaves()[3], other = ht.data.leaves()[20]
        leaf.precalc.label = ''
        leaf.precalc.labelDetail = 'the detail'
        ht.api.refreshNodeFlags(leaf)
        ht.highlighting.set(leaf)
        return { leaf: leaf.mergeId, other: other.mergeId }
    })
    await expect.poll(() => drawn(ids.leaf)).toBe('the detail')
    await page.evaluate(id => { const ht = harness.ht; ht.highlighting.set(ht.data.leaves()[20]) })
    await expect.poll(() => drawn(ids.leaf)).toBe(null)
})

// pinned: a node without a label that quotas.pinned.nodes returns (no candidate: it has no label)
// shows its detail, measured; pinned no more, it shows nothing and the flag is reset
test('precalc.labelDetail: a pinned node without a label shows its detail', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&labels=1&${S.layers({ labels: { type: 'labels-fixed', hidden: false } })}`
        + `&${S.filter({ labels: { quotas: { highlighted: { max: 0 } } } })}`)
    const drawn = id => page.evaluate(id => {
        const e = [...document.querySelectorAll('[id="labels"] text')].find(e => e.__data__ && e.__data__.mergeId === id)
        return e ? e.textContent : null
    }, id)
    const pin = on => page.evaluate(async on => {
        const ht = harness.ht, leaf = ht.data.leaves()[3]
        if (!leaf.precalc.labelDetail) { leaf.precalc.label = ''; leaf.precalc.labelDetail = 'the detail'; ht.api.refreshNodeFlags(leaf) }
        ht.configure({ filter: { labels: { quotas: { pinned: { max: 5, nodes: on ? ()=> [leaf] : null } } } } })
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        return { id: leaf.mergeId, flag: leaf.showsDetail, width: leaf.precalc.labelDetaillen, label: leaf.precalc.label,
                 chosen: ht.unitdisk.cache.labels.includes(leaf) }
    }, on)
    const on = await pin(true)
    expect(on.flag).toBe(true)
    expect(on.chosen).toBe(true)
    expect(on.width).toBeGreaterThan(0)                           // measured
    expect(on.label).toBe('')                                     // label untouched
    await expect.poll(() => drawn(on.id)).toBe('the detail')
    const off = await pin(false)
    expect(off.flag).toBe(false)
    expect(off.chosen).toBe(false)
    await expect.poll(() => drawn(on.id)).toBe(null)
})

test.describe('layer highlight-marker', () => {
    const openMarker = (page, interaction = {}) => openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`
        + `&${S.interaction(interaction)}`
        + `&${S.layers({ 'highlight-marker': { hidden: false, transition: 400 } })}`)
    const marker = page => page.evaluate(() => {
        const c = document.querySelector('circle.highlight-marker'), n = harness.ht.highlighted
        return { shown: !!c && c.style.display !== 'none', x: c && +c.getAttribute('cx'), y: c && +c.getAttribute('cy'),
                 target: n && { x: n.cache.re, y: n.cache.im } }
    })
    const near = (m, eps = 1e-6) => Math.hypot(m.x - m.target.x, m.y - m.target.y) < eps

    test('off by default; on: a disk on the highlighted node, moving along the tree to a new one', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        expect(await page.evaluate(() => { const c = document.querySelector('circle.highlight-marker'); return !c || c.style.display === 'none' })).toBe(true)

        await openMarker(page)
        const nodes = await page.evaluate(() => {
            const ht = harness.ht, [a, b] = [ht.data.leaves()[0], ht.data.leaves()[40]]
            ht.highlighting.set(a)
            return [a.mergeId, b.mergeId]
        })
        await page.waitForTimeout(500)
        expect(near(await marker(page))).toBe(true)
        // to another leaf: on the way it is on neither node, then on the new one
        await page.evaluate(id => harness.ht.highlighting.set(harness.ht.data.leaves().find(n => n.mergeId === id)), nodes[1])
        await page.waitForTimeout(120)
        const mid = await marker(page)
        expect(mid.shown).toBe(true)
        expect(near(mid, 1e-3)).toBe(false)
        await page.waitForTimeout(500)
        expect(near(await marker(page))).toBe(true)
        expectNoErrors(errors)
    })

    test('presets highlight.cell and highlight.marker: the cell or the marker shows the highlighted node', async ({ page }) => {
        const show = async preset => {
            await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${S.stack(S.preset(preset))}`)
            const box = await diskBox(page)
            await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4, { steps: 3 })
            await page.waitForTimeout(400)
            return page.evaluate(() => {
                const c = document.querySelector('circle.highlight-marker')
                return { cell: document.querySelectorAll('.cell.highlighted').length > 0, disk: !!c && c.style.display !== 'none',
                         r: c ? +c.getAttribute('r') : 0, font: harness.ht.state.labelHeight / harness.ht.args.draw.label.lineHeight }
            })
        }
        const cell = await show('highlight.cell')
        expect({ cell: cell.cell, disk: cell.disk }).toEqual({ cell: true, disk: false })
        const disk = await show('highlight.marker')
        expect({ cell: disk.cell, disk: disk.disk }).toEqual({ cell: false, disk: true })
        expect(disk.r).toBeLessThanOrEqual(1.5 * disk.font + 1e-9)        // 3 fonts high in the center, smaller toward the rim
        expect(disk.r).toBeGreaterThan(.3 * disk.font)
    })

    test('stays on the center node while dragging (highlightNode "center")', async ({ page }) => {
        await openMarker(page, { highlight: { node: 'center' } })
        await page.waitForTimeout(600)
        const box = await diskBox(page)
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        for (let i = 1; i <= 10; i++) { await page.mouse.move(cx + i * box.width * .03, cy - i * box.height * .02); await page.waitForTimeout(30) }
        await page.mouse.up()
        await page.waitForTimeout(700)
        const m = await marker(page)
        expect(m.shown).toBe(true)
        expect(await page.evaluate(() => harness.ht.highlighted === harness.ht.lastCenterNode)).toBe(true)
        expect(near(m)).toBe(true)
    })
})

test.describe('clickAction', () => {
    const clickNode = async page => {
        const t = await page.evaluate(() => {
            const c = [...document.querySelectorAll('#nodes circle')].filter(c => c.__data__ && c.__data__.depth >= 3)
                .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]
            const r = c.getBoundingClientRect()
            return { id: c.__data__.mergeId, x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })
        await page.mouse.click(t.x, t.y)
        return t.id
    }

    test('"select" toggles the selection of the clicked node; onNodeClick still fires', async ({ page }) => {
        await open(page, { click: { action: 'select' } })
        const id = await clickNode(page)
        await page.waitForTimeout(300)
        expect(await selected(page)).toEqual([id])
        expect(await page.evaluate(() => harness.events.some(e => e.type === 'click'))).toBe(true)
    })

    test('"goto" animates the clicked node to the center', async ({ page }) => {
        await open(page, { click: { action: 'goto' } })
        const id = await clickNode(page)
        await page.waitForTimeout(1000)
        await waitForStable(page)
        const r = await page.evaluate(id => { const n = harness.ht.data.descendants().find(n => n.mergeId === id); return Math.hypot(n.cache.re, n.cache.im) }, id)
        expect(r).toBeLessThan(1e-6)
    })

    // (the links: fragments, so following one keeps the page and the test can read it)
    test('"link" follows the clicked node\'s data.href in the same window; a node without href: nothing', async ({ page }) => {
        await open(page, { click: { action: 'link' } })
        await page.evaluate(() => { for (const n of harness.ht.data.descendants()) if (n.depth >= 3) n.data.href = '#node=' + n.mergeId })
        const pages = page.context().pages().length
        const id = await clickNode(page)
        await page.waitForTimeout(300)
        expect(await page.evaluate(() => location.hash)).toBe('#node=' + id)
        expect(page.context().pages().length).toBe(pages)                    // no new tab
        expect(await selected(page)).toEqual([])
        expect(await page.evaluate(() => harness.events.some(e => e.type === 'click'))).toBe(true)
        await page.evaluate(() => { history.replaceState(null, '', location.pathname + location.search); for (const n of harness.ht.data.descendants()) delete n.data.href })
        await clickNode(page)
        await page.waitForTimeout(300)
        expect(await page.evaluate(() => location.hash)).toBe('')
    })

    test('default: a click only calls onNodeClick', async ({ page }) => {
        await open(page)
        await clickNode(page)
        await page.waitForTimeout(300)
        expect(await selected(page)).toEqual([])
    })
})

// Layer options hover / selection decide how a layer shows the state: 'path' (default:
// the node and its ancestors), 'node' (the node itself) or 'none' / false.
test.describe('layers show the state as configured', () => {
    const run = async (page, layers) => {
        await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${S.layers(layers)}`)
        await page.evaluate(() => harness.ht.api.toggleSelection(harness.ht.data.leaves()[3]))
        await page.waitForTimeout(200)
        return page.evaluate(() => ({
            nodes: document.querySelectorAll('#nodes .selected').length,
            links: document.querySelectorAll('#link-arcs .selected').length }))
    }
    test('default "path": the selected leaf and the links up to the root', async ({ page }) => {
        const r = await run(page, {})
        expect(r.nodes).toBeGreaterThan(0)
        expect(r.links).toBe(6)          // depth 6: one link per level
    })
    test('"node": only the node itself', async ({ page }) => {
        const r = await run(page, { 'link-arcs': { selection: 'node' } })
        expect(r.links).toBe(1)
    })
    test('"none": nothing, the selection itself is unchanged', async ({ page }) => {
        const r = await run(page, { nodes: { selection: 'none' }, 'link-arcs': { selection: false } })
        expect(r).toEqual({ nodes: 0, links: 0 })
        expect(await page.evaluate(() => harness.ht.state.selections.length)).toBe(1)
    })
    test('path-arcs: "none" leaves out the selection path, the default draws it', async ({ page }) => {
        const pathArcs = () => page.evaluate(() => document.querySelectorAll('[id="path-arcs"] path, [id="path-arcs"] line').length)
        await run(page, {})
        expect(await pathArcs()).toBe(6)
        await run(page, { 'path-arcs': { selection: 'none' } })
        expect(await pathArcs()).toBe(0)
    })
})
