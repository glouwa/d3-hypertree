import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// Scales (config/scale.ts, docs/dev/config/SCALES.md): an option that maps a node to a value as a
// d3 scale of a value of the node, built with d3-scale itself; the function keeps its spec.

test('a scale for draw.node.r: the function d3 computes, with its spec; a partial overlay changes a part', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=5&childs=2')
    const r = await page.evaluate(() => {
        const ht = harness.ht
        ht.configure({ draw: { node: { r: { scale: 'linear', input: 'depth', domain: [0, 5], range: [.01, .02] } } } })
        const f = ht.args.draw.node.r, ud = ht.unitdisk
        const byDepth = d => f(ud, ht.data.descendants().find(n => n.depth === d))
        const first = { spec: f.scale, d0: byDepth(0), d5: byDepth(5), d2: byDepth(2) }
        // only a new range: the rest of the spec stays
        ht.configure({ draw: { node: { r: { range: [.02, .04] } } } })
        const g = ht.args.draw.node.r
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
                              cells: { hidden: false, fill: { scale: 'ordinal', input: 'depth', scheme: 'Category10' } } })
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

// The values of the frame's filter as inputs (2026-12-15): what the filter computed for a drawn node,
// to show the steps of the filter by a cell's color, a node's radius
test('the filter\'s values as inputs: relatedness, the threshold, the angle culling\'s loss, the label score; a dynamic one without a domain', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=5&childs=6&labels=1&${S.filter({ nodes: { filters: { centerDistance: null } } })}`)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const ht = harness.ht
        ht.configure({ filter: { weights: { relatedness: { up: [1, .6, .3], beyond: .1, below: [1] }, angle: { minAngle: 3 } }, nodes: { filters: { angle: { weight: 2 } } } } })
        ht.drawDetailFrame()
        const c = ht.unitdisk.cache, vis = c.unculledNodes, I = hyt.SCALE_INPUTS
        const free = vis.filter(n => !n.onCenterPath && n !== c.startNode)
        const rel = hyt.scaleFunction({ scale: 'linear', input: 'relatedness', range: [0, 10] })      // no domain: [0, 1]
        const ds = hyt.scaleFunction({ scale: 'linear', input: 'distScale', range: [0, 2] })
        const n = free.find(n => n.relatedness > 0 && n.relatedness < 1) || free[0]
        const labeled = hyt.chooseLabels(ht.unitdisk)
        const scored = vis.filter(n => I.labelScore.of(n) !== undefined)
        const above = free.every(n => I.aboveThreshold.of(n) > 1), aboveSome = free.length
        // without the count filter the angle culling's loser stays drawn with a part of its weight
        ht.configure({ filter: { nodes: { count: null } } }); ht.drawDetailFrame()
        const vis2 = c.unculledNodes, losers = vis2.filter(n => I.angleGap.of(n) !== undefined)
        // the meta's check: a value of the frame without a range of its own needs a domain
        const t = new hytMeta.NodeScale({ kind: 'nodeScale', output: 'color' })
        return {
            rels: [...new Set(vis.map(n => n.relatedness))], relOf: rel(n), rel10: 10 * n.relatedness, dsOf: ds(n), ds2: 2 * n.distScale,
            rs: vis.every(n => Math.abs(Math.hypot(I.r.of(n), n.diskDistScale) - 1) < 1e-9),
            above, aboveSome, noCount: vis2.every(n => I.aboveThreshold.of(n) === undefined),
            losers: losers.length, gaps: losers.every(n => I.angleGap.of(n) < 3),
            factors: losers.every(n => Math.abs(I.angleFactor.of(n) - (I.angleGap.of(n) / 3) ** 2) < 1e-9),
            winners: vis2.length - losers.length,
            labeled: labeled.length, scoredAll: labeled.every(n => I.labelScore.of(n) > 0), scored: scored.length,
            refused: t.check({ scale: 'sequential', input: 'eff', interpolator: 'Viridis' }).map(e => e.message),
            withDomain: t.check({ scale: 'sequential', input: 'eff', domain: [0, 1], interpolator: 'Viridis' }).length,
        }
    })
    expect(r.rs).toBe(true)                              // r: the radius in the disk, distScale = √(1 − r²)
    expect(r.relOf).toBeCloseTo(r.rel10, 9)
    expect(r.dsOf).toBeCloseTo(r.ds2, 9)
    expect(r.aboveSome).toBeGreaterThan(10)
    expect(r.above).toBe(true)                         // every drawn node: its weight over its threshold
    expect(r.losers).toBeGreaterThan(0)                // without a count the soft loser stays drawn
    expect(r.gaps).toBe(true)
    expect(r.factors).toBe(true)                       // the default factor (gap / min)²
    expect(r.winners).toBeGreaterThan(0)
    expect(r.noCount).toBe(true)                       // without a count no threshold
    expect(r.labeled).toBeGreaterThan(0)
    expect(r.scoredAll).toBe(true)
    expect(r.refused).toEqual(['needs a domain: eff changes with every movement and has no range of its own'])
    expect(r.withDomain).toBe(0)
    expectNoErrors(errors)
})

// A filter's value scale that is linear over an ascending domain, clamped, runs without d3's
// closures (config/scale.ts rawValueScale, 2026-12-16) and gives what d3 gives, to the last digit
test('a clamped piecewise linear value scale: the numbers d3 computes, without d3; the other forms through d3', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=3&childs=2')
    const r = await page.evaluate(() => {
        const specs = [
            { scale: 'linear', domain: [.243, .8, .937, 1], range: [.05, 1, 1, 10], clamp: true },   // the app's center distance filter
            { scale: 'linear', domain: [0, 1], range: [3, -2], clamp: true },
            { scale: 'linear', domain: [-2, -1, 0, .5, 7], range: [1e-3, 5, 2, 2, 100], clamp: true },
        ]
        let differ = 0, checked = 0
        for (const s of specs) {
            const f = hyt.valueScaleOf(s), d3f = hyt.scaleOf(s)
            const xs = [...s.domain, s.domain[0] - 1, s.domain[s.domain.length - 1] + 1, -Infinity, Infinity]
            for (let i = 0; i <= 1000; i++) xs.push(s.domain[0] - .1 + (s.domain[s.domain.length - 1] - s.domain[0] + .2) * i / 1000)
            for (const x of xs) { checked++; if (!Object.is(f(x), +d3f(x))) differ++ }
            if (!Number.isNaN(f(NaN))) differ++
        }
        // what the fast form does not take goes through d3 as before: descending, nice, unknown, no clamp
        const others = [
            { scale: 'linear', domain: [1, 0], range: [0, 10], clamp: true },
            { scale: 'linear', domain: [.03, .97], range: [0, 10], clamp: true, nice: true },
            { scale: 'linear', domain: [0, 1], range: [0, 10] },
        ]
        let otherDiffer = 0
        for (const s of others) for (const x of [-.5, .25, .5, 1.5]) if (!Object.is(hyt.valueScaleOf(s)(x), +hyt.scaleOf(s)(x))) otherDiffer++
        return { differ, checked, otherDiffer }
    })
    expect(r.checked).toBeGreaterThan(3000)
    expect(r.differ).toBe(0)
    expect(r.otherDiffer).toBe(0)
    expectNoErrors(errors)
})

// The scale inputs of the angle culling and the label choice hold fractions; they start as NaN
// with stamps no pass has (data/n.ts initNodeFields): a node no pass looked at has no value
test('the scale inputs angleGap, angleFactor, labelScore: undefined for a node no pass looked at', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.filter({ nodes: { count: { visibleNodes: { min: 40, max: 80 } } } })}`)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const I = hyt.SCALE_INPUTS, all = harness.ht.data.descendants()
        const unseen = all.filter(n => n.seen === 0)
        return { unseen: unseen.length, values: unseen.filter(n => I.angleGap.of(n) !== undefined || I.angleFactor.of(n) !== undefined || I.labelScore.of(n) !== undefined).length }
    })
    expect(r.unseen).toBeGreaterThan(100)
    expect(r.values).toBe(0)
    expectNoErrors(errors)
})
