import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// A node with children the filter hid (n.hasOutChildren) shows it twice: the nodes layer's
// disk with class lazy (the red dot) and, in an application that fills its cells by it, the
// cell. Both read the same frame, so in every drawn frame, also while the view moves, a cell
// filled by hasOutChildren and the node's lazy disk go together (2026-12-05: cells seemed to
// blink without their dot).
const TREE = `gen=nTree&depth=6&childs=3&${S.model({
    filter: { culling: { weightFilter: { visibleNodes: { min: 60, max: 120 } } } },
    layers: { options: { cells: { invisible: false, hideOnDrag: false } } },
})}`

test('cells filled by hasOutChildren go with the lazy node disks in every frame', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await waitForStable(page)
    await page.evaluate(() => {
        const ht = harness.ht
        ht.configure({ layers: { options: { cells: { fill: d => d.data && d.data.hasOutChildren ? 'rgb(255, 0, 0)' : 'none' } } } })
        window.cmp = { frames: 0, cells: 0, filled: 0, mismatches: [] }
        let last = -1, stop = false
        window.stopCmp = () => { stop = true }
        const tick = () => {
            const frame = ht.unitdisk.cache.frameNo
            if (frame !== last) {
                last = frame; cmp.frames++
                const lazy = new Set([...document.querySelectorAll('circle.lazy')].map(e => e.__data__))
                for (const e of document.querySelectorAll('#cells polygon')) {
                    const n = e.__data__ && e.__data__.data
                    if (!n) continue
                    cmp.cells++
                    const filled = e.style.fill === 'rgb(255, 0, 0)'
                    if (filled) cmp.filled++
                    if (filled !== lazy.has(n) && cmp.mismatches.length < 5)
                        cmp.mismatches.push(`frame ${frame}: node ${n.mergeId} cell ${filled ? 'filled' : 'empty'}, disk ${lazy.has(n) ? 'lazy' : 'not lazy'}`)
                }
            }
            if (!stop) requestAnimationFrame(tick)
        }
        tick()
    })
    // the view moves: to three nodes in turn, then a zoom out
    await page.evaluate(async () => {
        const ht = harness.ht, nodes = ht.data.descendants()
        for (const n of [nodes[40], nodes[400], nodes[3]]) await ht.api.gotoNode(n)
    })
    await page.mouse.move(400, 400)
    for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(80) }
    await waitForStable(page)
    const r = await page.evaluate(() => { stopCmp(); return cmp })
    expect(r.frames).toBeGreaterThan(20)
    expect(r.filled).toBeGreaterThan(0)                  // the filter hid children somewhere
    expect(r.filled).toBeLessThan(r.cells)
    expect(r.mismatches).toEqual([])
    expectNoErrors(errors)
})
