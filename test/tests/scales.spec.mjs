import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// Scales (config/scale.ts, docs/dev/SCALES.md): an option that maps a node to a value as a
// d3 scale of a value of the node, built with d3-scale itself; the function keeps its spec.

test('a scale for draw.node.radius: the function d3 computes, with its spec; a partial overlay changes a part', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=5&childs=2')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        ht.configure({ draw: { node: { radius: { scale: 'linear', input: 'depth', domain: [0, 5], range: [.01, .02] } } } })
        const f = ht.args.draw.node.radius, ud = ht.unitdisk
        const byDepth = d => f(ud, ht.data.descendants().find(n => n.depth === d))
        const first = { spec: f.scale, d0: byDepth(0), d5: byDepth(5), d2: byDepth(2) }
        // only a new range: the rest of the spec stays
        ht.configure({ draw: { node: { radius: { range: [.02, .04] } } } })
        const g = ht.args.draw.node.radius
        return { first, second: { spec: g.scale, d0: g(ud, ht.data), d5: g(ud, ht.data.descendants().find(n => n.depth === 5)) },
                 d3: hyt.scaleOf({ scale: 'linear', domain: [0, 5], range: [.01, .02] })(2) }
    })
    expect(r.first.spec).toEqual({ scale: 'linear', input: 'depth', domain: [0, 5], range: [.01, .02] })
    expect(r.first.d0).toBeCloseTo(.01, 9)
    expect(r.first.d5).toBeCloseTo(.02, 9)
    expect(r.first.d2).toBeCloseTo(r.d3, 12)
    expect(r.second.spec).toEqual({ scale: 'linear', input: 'depth', domain: [0, 5], range: [.02, .04] })
    expect(r.second.d0).toBeCloseTo(.02, 9)
    expect(r.second.d5).toBeCloseTo(.04, 9)
    expectNoErrors(errors)
})

test('color scales of layer options: sequential by depth for the nodes, a cell\'s option gets the cell', async ({ page }) => {
    const errors = collectErrors(page)
    const layers = S.layers({ nodes: { fill: { scale: 'sequential', input: 'depth', domain: [0, 5], interpolator: 'Viridis' }, show: 'all' },
                              cells: { invisible: false, fill: { scale: 'ordinal', input: 'depth', scheme: 'Category10' } } })
    await openTree(page, `gen=nTree&depth=5&childs=2&${layers}`)
    const r = await page.evaluate(() => {
        const st = harness.ht.unitdisk.layerStack
        const nodeFill = st.layers.nodes.args.fill, cellFill = st.layers.cells.args.fill
        const root = harness.ht.data
        const svgFills = [...document.querySelectorAll('[id="nodes"] circle')].slice(0, 30).map(c => c.style.fill).filter(Boolean)
        return {
            root: nodeFill(root), viridis0: d3Viridis0(),
            cell: cellFill({ data: root }), category0: 'rgb(31, 119, 180)',
            spec: nodeFill.scale && nodeFill.scale.scale, drawn: svgFills.length,
        }
        function d3Viridis0() { return hyt.scaleOf({ scale: 'sequential', domain: [0, 5], interpolator: 'Viridis' })(0) }
    })
    expect(r.spec).toBe('sequential')
    expect(r.root).toBe(r.viridis0)
    expect(r.cell).toBe('#1f77b4')                               // Category10's first, for depth 0
    expect(r.drawn).toBeGreaterThan(5)                           // the disks got their fills
    expectNoErrors(errors)
})

test('the curve: CSS easing keywords and cubic-bezier, over the domain onto the range; the inputs', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=4&childs=3')
    const r = await page.evaluate(() => {
        const c = hyt.cssCurve
        const s = hyt.scaleOf({ scale: 'curve', curve: 'ease-in', domain: [0, 10], range: [1, 3] })
        const leaf = harness.ht.data.leaves()[0]
        const input = name => hyt.inputOf({ scale: 'linear', input: name })
        return {
            linear: c('linear')(.3), easeIn: c('ease-in')(.5), bezier: c('cubic-bezier(0, 0, 1, 1)')(.7), ends: [c('ease')(0), c('ease')(1)],
            scaled: [s(0), s(10), s(5)], easeIn5: 1 + 2 * c('ease-in')(.5),
            inputs: { rootLeaves: input('leaves')(harness.ht.data), leafLeaves: input('leaves')(leaf), rootChildren: input('children')(harness.ht.data), leafDepth: input('depth')(leaf) },
        }
    })
    expect(r.linear).toBeCloseTo(.3, 5)
    expect(r.easeIn).toBeCloseTo(.3154, 3)                       // CSS ease-in at x .5
    expect(r.bezier).toBeCloseTo(.7, 5)
    expect(r.ends).toEqual([0, 1])
    expect(r.scaled[0]).toBeCloseTo(1, 9)
    expect(r.scaled[1]).toBeCloseTo(3, 9)
    expect(r.scaled[2]).toBeCloseTo(r.easeIn5, 9)
    expect(r.inputs).toEqual({ rootLeaves: 81, leafLeaves: 1, rootChildren: 3, leafDepth: 4 })   // (depth=4: four levels below the root)
    expectNoErrors(errors)
})
