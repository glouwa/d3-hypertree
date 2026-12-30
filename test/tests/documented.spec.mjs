import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, diskBox, waitForStable, S } from './helpers.mjs'

// Features described in the documentation (readme.md, docs/readme.md and docs/shrink-at-rim.md).
// Each test checks the documented behavior, by the v2 option names (the docs name
// only those; v1 names are not translated any more).

const m = obj => `${S.model(obj)}`
const tree = 'file=fixtures/small.d3.json'

// --- readme.md ------------------------------------------------------------------

// readme "Layer Configuration" example: layerOptions.nodes.fill and
// layerOptions['link-arcs'].stroke as functions of the node.
test('readme: fill and stroke color nodes and links', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.layers({ nodes: { fill: "n => '#e53935'" }, 'link-arcs': { stroke: "n => '#e53935'" } })}`)
    const s = await page.evaluate(() => harness.scene())
    expect(s.nodes.some(n => n.fill === 'rgb(229, 57, 53)')).toBe(true)
    expect(Object.keys(s.linkColors)).toContain('rgb(229, 57, 53)')
})

test('readme: interaction.wheelFactor changes the zoom step', async ({ page }) => {
    const step = async query => {
        await openTree(page, query)
        await page.evaluate(() => harness.ht.api.gotoλ(0.3))
        await waitForStable(page)
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.wheel(0, 100)
        await page.waitForTimeout(200)
        return page.evaluate(() => 0.3 / harness.ht.unitdisk.args.transformation.state.λ)
    }
    const normal = await step('gen=nTree&depth=6&childs=2')
    const strong = await step(`gen=nTree&depth=6&childs=2&${S.interaction({ wheelFactor: 2 })}`)
    expect(strong).toBeGreaterThan(normal * 1.3)
})

test('readme: interaction.wheelGlide: a notch glides to its target, quick notches add up; 0 jumps', async ({ page }) => {
    const notches = async (query, n) => {
        await openTree(page, query)
        await page.evaluate(() => harness.ht.api.gotoλ(0.2))
        await waitForStable(page)
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        // n notches in a row, then λ sampled every animation frame for 400 ms
        return page.evaluate(async n => {
            const ht = harness.ht, λ = () => ht.unitdisk.args.transformation.state.λ
            const el = document.querySelector('#tree .mouse-circle-cursor') || document.querySelector('#tree svg')
            const r = el.getBoundingClientRect()
            for (let i = 0; i < n; i++)
                el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }))
            const t0 = performance.now(), samples = []
            while (performance.now() - t0 < 400) { await new Promise(requestAnimationFrame); samples.push({ t: performance.now() - t0, λ: λ() }) }
            return { factor: ht.args.interaction.wheelFactor, samples }
        }, n)
    }
    const glide = await notches('gen=nTree&depth=6&childs=2', 2)
    const target = 0.2 * glide.factor ** 2                         // two notches: one target
    const mid = glide.samples.filter(s => s.t > 30 && s.t < 100)
    expect(mid.some(s => s.λ > 0.2 * 1.01 && s.λ < target * 0.99)).toBe(true)   // on its way
    expect(glide.samples[glide.samples.length - 1].λ).toBeCloseTo(target, 9)     // there
    const jump = await notches(`gen=nTree&depth=6&childs=2&${S.interaction({ wheelGlide: 0 })}`, 1)
    expect(jump.samples[1].λ).toBeCloseTo(0.2 * jump.factor, 9)                  // at once
})

// readme cheat sheet: layout.linklen is left out for now (the zoom λ is the link
// length in this layout); removed from the docs.

// readme cheat sheet: filter.nodes.count: null | number | {...}
// Today null doesn't even arrive: merging with the defaults drops it, and the
// filter code dereferences count unconditionally.
test('readme: filter.nodes.count null disables weight culling', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto(`harness.html?gen=nTree&depth=5&childs=4&${m({ filter: { nodes: { count: null } } })}`)
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => harness.ht.args.filter.nodes.count)).toBeNull()
    expectNoErrors(errors)
    expect(await page.evaluate(() => document.querySelectorAll('#nodes circle').length)).toBeGreaterThan(0)
})

// --- docs/readme.md (API reference) ---------------------------------------------

// "Geometry and Layer Options": draw.link.curvature 0 draws straight links, −1 the arcs
// bent to the other side
test('docs: draw.link.curvature 0 gives straight links, −1 mirrored arcs', async ({ page }) => {
    await openTree(page, `${tree}&${m({ draw: { link: { curvature: 0 } } })}`)
    const ds = await page.evaluate(() => [...document.querySelectorAll('[id="link-arcs"] path')].map(p => p.getAttribute('d')))
    expect(ds.length).toBeGreaterThan(0)
    expect(ds.every(d => / L /.test(d) && !/ A /.test(d))).toBe(true)
    const flags = k => page.evaluate(k => { harness.ht.configure({ draw: { link: { curvature: k } } })
        return [...document.querySelectorAll('[id="link-arcs"] path')].map(p => (/ A \S+ \S+, 0, \d, (\d),/.exec(p.getAttribute('d')) || [])[1]) }, k)
    const one = await flags(1), mirrored = await flags(-1)
    const arcs = one.map((f, i) => [f, mirrored[i]]).filter(([a, b]) => a !== undefined && b !== undefined)
    expect(arcs.length).toBeGreaterThan(0)
    expect(arcs.every(([a, b]) => a !== b)).toBe(true)          // the sweep flips
})

// "Geometry and Layer Options": a layer on or off by layerOptions[name].hidden
test('docs: layerOptions hidden true hides a default layer', async ({ page }) => {
    await openTree(page, `${tree}&${m({ layers: { options: { 'stem-arc': { hidden: true } } } })}`)
    expect(await page.evaluate(() => harness.layer('stem-arc').args.hidden)).toBe(true)
})

test('docs: layerOptions hidden false enables an optional layer', async ({ page }) => {
    await openTree(page, `${tree}&${m({ layers: { options: { traces: { hidden: false } } } })}`)
    expect(await page.evaluate(() => harness.layer('traces').args.hidden)).toBe(false)
})

// "navigation.start: fit as loaded (its size: the outermost visible node within this part of the
// disk radius"
test('docs: navigation.start fit with size fits the initial tree into that radius', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${m({ layout: {  }, navigation: { start: { type: 'fit', size: 0.5 } } })}`)
    const maxR = await page.evaluate(() => Math.max(...harness.ht.unitdisk.cache.unculledNodes.map(n => n.cachep.r)))
    expect(maxR).toBeLessThanOrEqual(0.55)
})

// "Data Model": icons (unicode emojis by node id) and lang.map (translations)
test('docs: icons assigns emojis to nodes', async ({ page }) => {
    await openTree(page, `${tree}&${m({ data: { icons: { a: '🐱', b: '🐶' } } })}`)
    expect(await page.evaluate(() => document.querySelectorAll('#emojis > text, #emojis > image').length)).toBeGreaterThan(0)
})

test('docs: langmap translates node labels', async ({ page }) => {
    await openTree(page, `${tree}&${m({ lang: { map: { a: 'Ast A', b: 'Ast B' } } })}`)
    expect(await page.evaluate(() => harness.scene().labels)).toContain('Ast A')
})

// "Filter Options": count.visibleNodes { min, max } = range of visible nodes
// The range is a target: nodes of one weight show or hide together, so a tree may not
// reach every range.
test('docs: filter.nodes.count.visibleNodes limits the number of visible nodes', async ({ page }) => {
    const visible = async range => {
        await openTree(page, `gen=nTree&depth=5&childs=4&${m({ filter: { nodes: { count: { visibleNodes: range } } } })}`)
        expect(await page.evaluate(() => harness.ht.args.filter.nodes.count.visibleNodes)).toEqual(range)
        return page.evaluate(() => harness.ht.unitdisk.cache.unculledNodes.length)
    }
    const few = await visible({ min: 10, max: 20 })
    const many = await visible({ min: 300, max: 600 })
    expect(few).toBeLessThan(many)
    expect(many).toBeGreaterThanOrEqual(300)
})

// "State": ht.state.selections = the selected nodes
test('docs: ht.state.selections can be changed through toggleSelection', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, tree)
    const sel = await page.evaluate(() => {
        harness.ht.api.toggleSelection(harness.ht.data.children[0])
        return harness.ht.state.selections.map(n => n.data.name)
    })
    expect(sel).toEqual(['a'])
    expectNoErrors(errors)
})


// "navigation.start": fit's position = the initial translation
test('docs: navigation.start fit with position sets the initial translation', async ({ page }) => {
    await openTree(page, `${tree}&${m({ navigation: { start: { type: 'fit', position: { re: -0.2, im: 0.1 } } } })}`)
    const P = await page.evaluate(() => harness.ht.stats().P)       // where the root is shown
    expect(P.re).toBeCloseTo(-0.2, 9)
    expect(P.im).toBeCloseTo(0.1, 9)
})

test('filter.nodes.count null: no node is culled by weight', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=4&childs=3&${m({ filter: { nodes: { count: null, radius: 1 } } })}`)
    expect(await page.evaluate(() => harness.ht.unitdisk.cache.unculledNodes.every(n => !n.isOutWeight))).toBe(true)
})

// --- docs/shrink-at-rim.md --------------------------------------------------------
// (the three places, a function's null and minStrokeWidth themselves: config.spec.mjs)

test.describe('docs/shrink-at-rim.md', () => {
    const open = page => openTree(page, `gen=nTree&depth=5&childs=3&labels=1&icons=1&${S.FILTER_OFF}`)
    // an overlay with functions, built in the page: configure(page, () => ({ … }))
    const configure = async (page, overlay) => {
        await page.evaluate(`harness.ht.configure((${overlay})())`)
        await waitForStable(page)
    }
    // what is drawn: per layer the scale of an element's transform (a link: its width; an emoji and its disk:
    // their size in the units of the disk, times px the screen pixels), with the node's distance from the
    // middle r (the scale input r) and its rim value x
    const read = page => page.evaluate(() => {
        const scaleOf = e => { const m = /scale\(([^)]+)\)/.exec(e.getAttribute('transform') || ''); return m ? +m[1] : 1 }
        const of = e => { const n = e.__data__; return { id: n.mergeId, r: hyt.SCALE_INPUTS.r.of(n), x: n.diskDistScale, leaf: !n.children, s: scaleOf(e) } }
        const all = sel => [...document.querySelectorAll(sel)].map(of)
        return {
            px:     harness.ht.state.pxPerUnit,
            nodes:  all('[id="nodes"] circle'),
            labels: all('[id="labels"] > text'),
            emojis: all('[id="emojis"] > image'),
            disks:  all('[id="emoji-backgrounds"] > circle'),
            links:  [...document.querySelectorAll('[id="link-arcs"] path')].map(e => Object.assign(of(e), { w: +e.getAttribute('stroke-width'), w0: harness.ht.args.draw.link.strokeWidth(e.__data__) })),
            paths:  [...document.querySelectorAll('[id="path-arcs"] path')].map(e => Object.assign(of(e), { w: +e.getAttribute('stroke-width'), w0: harness.ht.args.draw.link.strokeWidth(e.__data__) })),
        }
    })
    const left = (amount, x) => 1 - amount * (1 - x)
    const text = k => Math.round(k * 64) / 64         // a text's scale is drawn in steps of 1/64

    test('the formula: x = √(1 − r²), and the worked example\'s places', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        await configure(page, () => ({
            draw: { shrinkAtRim: 1, node: { r: () => .012 }, link: { strokeWidth: () => .006, minStrokeWidth: .0025 },
                    label: { fontSize: '16px', shrinkAtRim: .5 } },
            layers: { options: { emojis: { size: '22px', shrinkAtRim: .75 } } } }))
        const d = await read(page)
        for (const list of [d.nodes, d.labels, d.emojis, d.links]) expect(list.length).toBeGreaterThan(5)
        for (const n of d.nodes) expect(n.x).toBeCloseTo(Math.sqrt(1 - n.r * n.r), 9)
        for (const n of d.nodes) expect(n.s).toBeCloseTo(n.x, 9)                                    // 1 from draw
        for (const l of d.links) expect(l.w).toBeCloseTo(Math.max(.0025, .006 * l.x), 9)            // 1 from draw, the smallest width
        expect(d.links.some(l => .006 * l.x < .0025)).toBe(true)
        for (const t of d.labels) expect(t.s).toBeCloseTo(text(left(.5, t.x)), 6)                   // .5 from draw.label
        for (const e of d.emojis) expect(e.s * d.px).toBeCloseTo(22 * left(.75, e.x), 6)            // .75 from the emojis layer, of 22 px
        expectNoErrors(errors)
    })

    test('the amount as a scale of the distance r, at draw.label and at a layer', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        await configure(page, () => {
            const outer = { scale: 'linear', input: 'r', domain: [.6, 1], range: [0, .5], clamp: true }
            return { draw: { label: { shrinkAtRim: outer } },
                     layers: { options: { nodes: { shrinkAtRim: { scale: 'linear', input: 'r', domain: [0, 1], range: [0, 1] } } } } }
        })
        const d = await read(page)
        expect(d.labels.length).toBeGreaterThan(5)
        expect(d.emojis.length).toBeGreaterThan(5)
        // the labels and the emojis (both draw.label): nothing up to 60 % of the radius, then up to .5
        const amount = r => Math.max(0, Math.min(1, (r - .6) / .4)) * .5
        expect(d.emojis.some(e => e.r < .6)).toBe(true)
        expect(d.emojis.some(e => e.r > .8)).toBe(true)
        for (const t of d.labels) expect(t.s).toBeCloseTo(text(left(amount(t.r), t.x)), 6)
        for (const e of d.emojis) expect(e.s * d.px).toBeCloseTo(24 * left(amount(e.r), e.x), 6)    // (24 px: the emojis layer's default size)
        // the nodes layer's own scale: the amount is the distance itself
        expect(d.nodes.length).toBeGreaterThan(5)
        for (const n of d.nodes) expect(n.s).toBeCloseTo(left(n.r, n.x), 6)
        // the table's rows: what is left at 80 % and 90 % of the radius
        expect(left(amount(.8), .6)).toBeCloseTo(.90, 2)
        expect(left(amount(.9), Math.sqrt(1 - .81))).toBeCloseTo(.79, 2)
        expectNoErrors(errors)
    })

    test('a function reads the distance (never smaller than a share) or the kind of node', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        await configure(page, () => ({ draw: { node: { shrinkAtRim: n => {
            const r = hyt.SCALE_INPUTS.r.of(n)
            return Math.min(1, (1 - .6) / (1 - Math.sqrt(1 - r * r)))
        } } } }))
        let d = await read(page)
        expect(d.nodes.some(n => n.x > .7)).toBe(true)
        expect(d.nodes.some(n => n.x < .5)).toBe(true)
        for (const n of d.nodes) expect(n.s).toBeCloseTo(Math.max(.6, n.x), 6)
        // the leaves' disks keep their size, the inner nodes' take draw.node's (here .5)
        await configure(page, () => ({ draw: { node: { shrinkAtRim: .5 } }, layers: { options: { nodes: { show: 'all', shrinkAtRim: n => n.children ? null : 0 } } } }))
        d = await read(page)
        expect(d.nodes.some(n => n.leaf)).toBe(true)
        expect(d.nodes.some(n => !n.leaf)).toBe(true)
        for (const n of d.nodes) expect(n.s).toBeCloseTo(n.leaf ? 1 : left(.5, n.x), 6)
        expectNoErrors(errors)
    })

    test('the disks under the emojis follow the emojis layer; a pixel as the smallest width; the paths\' edge', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        await configure(page, () => ({
            draw: { link: { minStrokeWidth: () => harness.ht.state.pxPerUnit > 0 ? 1 / harness.ht.state.pxPerUnit : 0 } },
            layers: { options: { emojis: { shrinkAtRim: .75 }, 'emoji-backgrounds': { hidden: false },
                                 'path-arcs': { strokeWidth: n => harness.ht.args.draw.link.strokeWidth(n) + .02 } } } }))
        await page.evaluate(() => harness.ht.api.toggleSelection(harness.ht.data.leaves()[0]))
        await waitForStable(page)
        const d = await read(page)
        expect(d.px).toBeGreaterThan(0)
        expect(d.disks.length).toBeGreaterThan(5)
        const emoji = new Map(d.emojis.map(e => [e.id, e.s]))
        for (const e of d.emojis) expect(e.s * d.px).toBeCloseTo(24 * left(.75, e.x), 6)
        for (const c of d.disks) expect(c.s).toBeCloseTo(emoji.get(c.id), 9)
        expect(d.links.some(l => l.w0 * l.x * d.px < 1)).toBe(true)
        expect(d.links.some(l => l.w0 * l.x * d.px > 1)).toBe(true)
        for (const l of d.links) expect(l.w * d.px).toBeCloseTo(Math.max(1, l.w0 * l.x * d.px), 6)
        expect(d.paths.length).toBeGreaterThan(1)
        for (const p of d.paths) expect(p.w * d.px).toBeCloseTo(Math.max(1, (p.w0 + .02) * p.x * d.px), 6)
        expectNoErrors(errors)
    })
})
