import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// One object shape for every node (data/n.ts initNodeFields, newPrecalc, newPathes): the
// filter's walk and the layers read the same fields of thousands of nodes per frame, and a
// field that first appears on some nodes while the tree runs gives the nodes several
// shapes and every such access a slow path (2026-12-05: three new fields outside
// initNodeFields cost 15 % of a phone's frame; every precalc object was in dictionary
// mode). The key lists stand for the shapes here; the application's suite counts the real
// ones (hypertree-of-life: npm run perf:shapes -- --check).
const TREE = `gen=nTree&depth=6&childs=3&labels=1&${S.filter({ nodes: { count: { visibleNodes: { min: 80, max: 160 } }, filters: { angle: { weight: 2 } } } })}`

const keyLists = page => page.evaluate(() => {
    const all = harness.ht.data.descendants()
    const lists = objs => [...new Set(objs.map(o => Object.keys(o).join(',')))]
    return { nodes: lists(all), precalc: lists(all.map(n => n.precalc)), pathes: lists(all.map(n => n.pathes)), count: all.length }
})

test('every node, precalc and path state has the same fields in the same order, also after hovering, selecting and dragging', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    const first = await keyLists(page)
    expect(first.nodes.length).toBe(1)
    expect(first.precalc.length).toBe(1)
    expect(first.pathes.length).toBe(1)

    // the mouse over several nodes (highlight paths), a selection, a query, a drag (the
    // filter visits other nodes, the center node and its path change)
    const box = await diskBox(page), cx = box.x + box.width / 2, cy = box.y + box.height / 2
    for (let i = 0; i < 12; i++) await page.mouse.move(cx + box.width * .3 * Math.cos(i), cy + box.height * .3 * Math.sin(i), { steps: 2 })
    await page.evaluate(() => {
        const ht = harness.ht, n = ht.unitdisk.cache.unculledNodes[5]
        ht.api.select ? ht.api.select(n) : null
    })
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 0; i <= 30; i++) await page.mouse.move(cx + box.width * .2 * Math.sin(i / 5), cy + box.height * .15 * Math.sin(i / 7))
    await page.mouse.up()
    await waitForStable(page)

    const after = await keyLists(page)
    expect(after.nodes).toEqual(first.nodes)
    expect(after.precalc).toEqual(first.precalc)
    expect(after.pathes).toEqual(first.pathes)
    // the fields of 2026-12-04/05 are among them, and the leaves have the children field
    for (const f of ['children', 'eff', 'shownAt', 'onCenterPath']) expect(first.nodes[0].split(',')).toContain(f)
    expectNoErrors(errors)
})
