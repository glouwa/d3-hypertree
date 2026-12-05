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

test('the highlighted node lies above the other disks, the highlight path\'s links above the other links; a radius that follows the hover is drawn at once', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=7&childs=3&${filterOpt}`)
    // a radius twice as large on hover (as an application's draw.node.r may do)
    await page.evaluate(() => {
        const r = harness.ht.args.draw.node.r
        harness.ht.configure({ draw: { node: { r: (ud, d) => r(ud, d) * (d.highlighted ? 2 : 1) } } })
    })
    await waitForStable(page)
    // a node with a disk, away from the center: the mouse onto it
    const target = await page.evaluate(() => {
        const off = n => Math.abs(Math.hypot(n.cache.re, n.cache.im) - .5)
        const c = [...document.querySelectorAll('[id="nodes"] circle')].map(e => e.__data__).filter(n => n.parent).sort((a, b) => off(a) - off(b))[0]
        const m = document.querySelector('[id="nodes"]').getScreenCTM()
        return { x: m.a * c.cache.re + m.c * c.cache.im + m.e, y: m.b * c.cache.re + m.d * c.cache.im + m.f }
    })
    await page.mouse.move(target.x - 6, target.y - 6)
    await page.mouse.move(target.x, target.y, { steps: 3 })
    await expect.poll(() => page.evaluate(() => !!harness.ht.unitdisk.cache.unculledNodes.find(n => n.highlighted))).toBe(true)
    await page.waitForTimeout(100)
    const r = await page.evaluate(() => {
        const circles = [...document.querySelectorAll('[id="nodes"] circle')]
        const last = circles[circles.length - 1], head = last.__data__
        const layer = harness.ht.unitdisk.layerStack.layers['nodes']
        // the links: every one on the path after every other
        const links = [...document.querySelectorAll('[id="link-arcs"] path')].map(e => e.classList.contains('highlighted'))
        const firstOnPath = links.indexOf(true)
        return { highlighted: !!head.highlighted, r: +last.getAttribute('r'), expected: layer.radius(head),
                 onPath: links.filter(x => x).length, offPathAfter: firstOnPath < 0 ? -1 : links.slice(firstOnPath).filter(x => !x).length }
    })
    expect(r.highlighted).toBe(true)
    expect(r.r).toBeCloseTo(r.expected, 6)
    expect(r.onPath).toBeGreaterThan(1)
    expect(r.offPathAfter).toBe(0)
    expectNoErrors(errors)
})
