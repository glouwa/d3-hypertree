import { test, expect } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { collectErrors, expectNoErrors, openTree, S } from './helpers.mjs'

// The positions the layout gives (Bergé, the default): every node's layout.z after placing
// the whole tree at three zooms, compared with the positions recorded on 2026-12-05 before
// the layout's per-frame work was reduced (the children's shares of the wedge computed once
// per tree, no polar copy of the position). A change of the layout's arithmetic shows here
// as a difference in the last digits; a wanted change of the positions needs a new
// reference: LAYOUT_POSITIONS=write npx playwright test tests/layout-positions.spec.mjs
//
// The positions are the root's coordinates: the layout's origin kept at the root
// (navigation.origin; by default it follows the middle of the view). Since 2026-12-07 the
// layout places a node in its parent's frame: these recorded positions are the proof that it
// gives the positions the layout gave with absolute coordinates.

const ROOT_ORIGIN = S.navigation({ origin: 'root' })
const TREES = [
    ['nary',     `gen=nTree&depth=5&childs=3&${S.FILTER_OFF}&${ROOT_ORIGIN}`],
    ['fan',      `gen=fan&n=100&depth=3&${S.FILTER_OFF}&${ROOT_ORIGIN}`],
    ['deepStar', `gen=deepStar&arms=4&depth=30&${S.FILTER_OFF}&${ROOT_ORIGIN}`],
]
const ZOOMS = [.1, .3, .6]

const positions = (page, λ)=> page.evaluate(λ => {
    const ht = harness.ht
    ht.layout.place(ht.data, λ, false)
    return ht.data.descendants().map(n => [n.layout.z.re, n.layout.z.im])
}, λ)

for (const [name, query] of TREES)
    test(`layout positions: ${name} as recorded`, async ({ page }, testInfo) => {
        const errors = collectErrors(page)
        await openTree(page, query)
        const actual = {}
        for (const λ of ZOOMS) actual[λ] = await positions(page, λ)
        const file = join(testInfo.project.testDir, '__layout__', `${name}.json`)
        if (process.env.LAYOUT_POSITIONS === 'write') {
            mkdirSync(dirname(file), { recursive: true })
            writeFileSync(file, JSON.stringify(actual))
        }
        const expected = JSON.parse(readFileSync(file, 'utf8'))
        for (const λ of ZOOMS) {
            expect(actual[λ].length).toBe(expected[λ].length)
            let worst = 0
            actual[λ].forEach((z, i)=> { worst = Math.max(worst, Math.abs(z[0] - expected[λ][i][0]), Math.abs(z[1] - expected[λ][i][1])) })
            expect(worst, `λ ${λ}: the largest difference of a coordinate`).toBeLessThan(1e-12)
        }
        expectNoErrors(errors)
    })

// The filter's path (2026-12-16): Bergé places the nodes the walk looks at one by one and leaves
// their children's slices open until a child asks (layouts.ts bergéSlices). A node placed so
// lands where the whole layout puts it, at every zoom, and the open slices do occur.
test('layout positions: the nodes the filter placed one by one as the whole layout places them', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&${ROOT_ORIGIN}`)
    const r = await page.evaluate(() => {
        const ht = harness.ht, st = ht.state.transformation.state, c = ht.unitdisk.cache, λ0 = st.λ
        let worst = 0, open = 0, compared = 0
        for (const z of [1, .7, 1.4]) {
            st.λ = λ0 * z
            ht.unitdisk.update.cache()
            const vis = c.unculledNodes.slice()
            const got = vis.map(n => [n.layout.z.re, n.layout.z.im])
            // (placed in this pass and dropped: their children were never asked for)
            open += ht.data.descendants().filter(n => n.seen === c.frameNo && n.children && n.layout && n.layout.λ === st.λ && n.layout.sliced === false).length
            ht.layout.place(ht.data, st.λ, false)
            vis.forEach((n, i)=> { compared++; worst = Math.max(worst, Math.abs(n.layout.z.re - got[i][0]), Math.abs(n.layout.z.im - got[i][1])) })
        }
        st.λ = λ0
        return { worst, open, compared }
    })
    expect(r.compared).toBeGreaterThan(100)
    expect(r.worst).toBeLessThan(1e-12)
    expect(r.open).toBeGreaterThan(0)          // (the laziness fires)
    expectNoErrors(errors)
})
