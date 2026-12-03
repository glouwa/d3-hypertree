import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, diskBox, waitForStable, S } from './helpers.mjs'

// Features described in the documentation (readme.md and docs/readme.md).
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

// readme cheat sheet: filter.culling.weightFilter: null | number | {...}
// Today null doesn't even arrive: merging with the defaults drops it, and the
// filter code dereferences weightFilter unconditionally.
test('readme: filter.culling.weightFilter null disables weight culling', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto(`harness.html?gen=nTree&depth=5&childs=4&${m({ filter: { culling: { weightFilter: null } } })}`)
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => harness.ht.args.filter.culling.weightFilter)).toBeNull()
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

// "Geometry and Layer Options": a layer on or off by layerOptions[name].invisible
test('docs: layerOptions invisible true hides a default layer', async ({ page }) => {
    await openTree(page, `${tree}&${m({ layers: { options: { 'stem-arc': { invisible: true } } } })}`)
    expect(await page.evaluate(() => harness.layer('stem-arc').args.invisible)).toBe(true)
})

test('docs: layerOptions invisible false enables an optional layer', async ({ page }) => {
    await openTree(page, `${tree}&${m({ layers: { options: { traces: { invisible: false } } } })}`)
    expect(await page.evaluate(() => harness.layer('traces').args.invisible)).toBe(false)
})

// "navigation.start: fit as loaded (its size: the outermost visible node within this part of the
// disk radius"
test('docs: navigation.start fit with size fits the initial tree into that radius', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${m({ layout: {  }, navigation: { start: { type: 'fit', size: 0.5 } } })}`)
    const maxR = await page.evaluate(() => Math.max(...harness.ht.unitdisk.cache.unculledNodes.map(n => n.cachep.r)))
    expect(maxR).toBeLessThanOrEqual(0.55)
})

// "Data Model": iconmap (unicode emojis by node id) and lang.map (translations)
test('docs: iconmap assigns emojis to nodes', async ({ page }) => {
    await openTree(page, `${tree}&${m({ data: { iconmap: { a: '🐱', b: '🐶' } } })}`)
    expect(await page.evaluate(() => document.querySelectorAll('#emojis > text, #emojis > image').length)).toBeGreaterThan(0)
})

test('docs: langmap translates node labels', async ({ page }) => {
    await openTree(page, `${tree}&${m({ lang: { map: { a: 'Ast A', b: 'Ast B' } } })}`)
    expect(await page.evaluate(() => harness.scene().labels)).toContain('Ast A')
})

// "Filter Options": weightFilter.visibleNodes { min, max } = range of visible nodes
// The range is a target: nodes inside the focus area are never culled by weight, so a
// tree may not reach every range.
test('docs: filter.culling.weightFilter.visibleNodes limits the number of visible nodes', async ({ page }) => {
    const visible = async range => {
        await openTree(page, `gen=nTree&depth=5&childs=4&${m({ filter: { culling: { weightFilter: { visibleNodes: range } } } })}`)
        expect(await page.evaluate(() => harness.ht.args.filter.culling.weightFilter.visibleNodes)).toEqual(range)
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
    const P = await page.evaluate(() => harness.ht.unitdisk.args.transformation.state.P)
    expect(P.re).toBeCloseTo(-0.2, 9)
    expect(P.im).toBeCloseTo(0.1, 9)
})

test('filter.culling.weightFilter null: no node is culled by weight', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=4&childs=3&${m({ filter: { culling: { weightFilter: null, radius: 1 } } })}`)
    expect(await page.evaluate(() => harness.ht.unitdisk.cache.unculledNodes.every(n => !n.isOutWeight))).toBe(true)
})
