import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// The node state members the interaction and the filter keep on the nodes, so that a drawing
// function reads a member instead of searching the tree: n.isCenterNode (the frame's center
// node, cache.centerNode), n.underMouse (the node under the mouse, whatever
// interaction.highlight.node says) beside n.highlighted.

const state = page => page.evaluate(() => {
    const ht = harness.ht, all = ht.data.descendants(), c = ht.unitdisk.cache.centerNode
    return {
        centers: all.filter(n => n.isCenterNode).map(n => n.mergeId),
        center: c ? c.mergeId : null,
        underMouse: all.filter(n => n.underMouse).map(n => n.mergeId),
        highlighted: all.filter(n => n.highlighted).map(n => n.mergeId),
    }
})

test('n.isCenterNode: exactly the frame\'s center node, also after the view moved', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=6&childs=3')
    await waitForStable(page)
    let s = await state(page)
    expect(s.center).not.toBeNull()
    expect(s.centers).toEqual([s.center])
    const first = s.center
    // a drag moves another node into the middle
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx, cy + 25 * i); await page.waitForTimeout(30) }
    await page.waitForTimeout(150)
    await page.mouse.up()
    await waitForStable(page)
    s = await state(page)
    expect(s.center).not.toBe(first)
    expect(s.centers).toEqual([s.center])
    expectNoErrors(errors)
})

test('n.underMouse: the node under the mouse, with highlight.node center too; none after the mouse left', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model({ interaction: { highlight: { node: 'center' } } })}`)
    await waitForStable(page)
    // the mouse over a node away from the middle: under the mouse, but not highlighted
    const target = await page.evaluate(() => {
        const ht = harness.ht, c = ht.unitdisk.cache.centerNode
        const n = ht.unitdisk.cache.unculledNodes.find(n => n !== c && Math.hypot(n.cache.re, n.cache.im) > .3 && Math.hypot(n.cache.re, n.cache.im) < .6)
        const m = document.querySelector('.unitDisc').getScreenCTM()
        return { x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
    })
    await page.mouse.move(target.x - 3, target.y - 3)
    await page.mouse.move(target.x, target.y, { steps: 3 })
    await expect.poll(async () => (await state(page)).underMouse.length).toBe(1)
    let s = await state(page)
    expect(s.underMouse).not.toEqual(s.highlighted)               // the highlight stays the center's
    expect(s.highlighted).toEqual([s.center])
    // pressed: no node under the mouse (a drag)
    await page.mouse.down()
    expect((await state(page)).underMouse).toEqual([])
    await page.mouse.up()
    // the mouse leaves the tree
    await page.mouse.move(target.x, target.y, { steps: 2 })
    await expect.poll(async () => (await state(page)).underMouse.length).toBe(1)
    await page.mouse.move(2, 2)
    await expect.poll(async () => (await state(page)).underMouse).toEqual([])
    expectNoErrors(errors)
})

// interaction.highlight.node 'center' (2026-12-25): the center node is drawn whatever its weight, and
// has its label (filter.labels.quotas.highlighted)
test('highlight.node center: the center node is drawn and labeled also where the count filter hides it', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=7&childs=3&labels=1&${S.model({ interaction: { highlight: { node: 'center' } },
        filter: { nodes: { count: { visibleNodes: { min: 40, max: 60 } }, filters: { centerDistance: null } }, labels: { quotas: { highlighted: { max: 1 } } } } })}`)
    await waitForStable(page)
    const at = node => page.evaluate(async node => {
        const ht = harness.ht
        ht.configure({ interaction: { highlight: { node } } })
        // a leaf, the lightest node, to the middle: the filter keeps 60 of 3280 nodes
        await ht.api.gotoNode(ht.data.leaves()[1000])
        ht.drawDetailFrame(); ht.drawDetailFrame()
        const c = ht.unitdisk.cache, n = c.centerNode
        return { leaf: !n.children, drawn: c.unculledNodes.includes(n), twice: c.unculledNodes.filter(m => m === n).length > 1,
                 toRoot: n.ancestors().slice(0, 3).every(a => c.unculledNodes.includes(a)), label: (c.labels || []).includes(n), highlighted: n.highlighted, count: c.unculledNodes.length }
    }, node)
    const center = await at('center'), none = await at('none')
    expect(none).toMatchObject({ leaf: true, drawn: false })                  // (what the filter does alone)
    expect(center).toMatchObject({ leaf: true, drawn: true, twice: false, toRoot: true, highlighted: true, label: true })
    expect(center.count).toBeLessThan(80)
})
