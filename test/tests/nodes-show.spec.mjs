import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The nodes layer's option show: which visible nodes get a disk. The common choices by name
// ('innerleaves' default, 'leaves', 'all'), a function for anything else. (Until 2026-11-29
// 'leaves' meant innerleaves and its test was the core option draw.node.filter.)

// a tree too large for visibleNodes: the filter hides children, so some inner nodes end the drawn tree
const filterOpt = S.filter({ culling: { weightFilter: { visibleNodes: { min: 60, max: 120 } } } })

const drawn = page => page.evaluate(() => {
    const visible = harness.ht.unitdisk.cache.unculledNodes
    const disks = [...document.querySelectorAll('[id="nodes"] circle')].map(c => c.__data__)
    const isLeaf = n => !n.children || !n.children.length
    return {
        disks: disks.length, visible: visible.length,
        leaves: visible.filter(isLeaf).length,
        ends: visible.filter(n => isLeaf(n) || !n.parent || (n.hasOutChildren && n.isOutλ)).length,
        innerDisks: disks.filter(n => !isLeaf(n)).length,
        lazyDisks: disks.filter(n => n.hasOutChildren).length,
        shallow: visible.filter(n => n.depth < 3).length,
        deepDisks: disks.filter(n => n.depth >= 3).length,
    }
})

for (const [show, check] of [
    ['innerleaves', s => { expect(s.disks).toBe(s.ends); expect(s.lazyDisks).toBeGreaterThan(0); expect(s.disks).toBeGreaterThan(s.leaves) }],
    ['leaves',      s => { expect(s.disks).toBe(s.leaves); expect(s.innerDisks).toBe(0) }],
    ['all',         s => { expect(s.disks).toBe(s.visible) }],
]) {
    test(`nodes show '${show}'`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=7&childs=3&${filterOpt}&${S.layers({ nodes: { show } })}`)
        await waitForStable(page)
        check(await drawn(page))
        expectNoErrors(errors)
    })
}

test('nodes show: the default is innerleaves; a function for anything else', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&${filterOpt}`)
    await waitForStable(page)
    expect(await page.evaluate(() => harness.ht.unitdisk.layerStack.layers['nodes'].args.show)).toBe('innerleaves')
    await page.evaluate(() => harness.ht.configure({ layers: { options: { nodes: { show: n => n.depth < 3 } } } }))
    await waitForStable(page)
    const s = await drawn(page)
    expect(s.disks).toBe(s.shallow)
    expect(s.deepDisks).toBe(0)
    expectNoErrors(errors)
})
