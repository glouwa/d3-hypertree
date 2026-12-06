import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, S } from './helpers.mjs'

// Layer highlight-marker option update (2026-12-05): 'settled' hides the marker while the view
// moves; when the view rests it moves on from where it was, along the tree, to the
// highlighted node (transition), instead of following the view in every frame.

const marker = page => page.evaluate(() => {
    const c = document.querySelector('circle.highlight-marker'), n = harness.ht.highlighted
    return { shown: !!c && getComputedStyle(c).display !== 'none', x: c ? +c.getAttribute('cx') : NaN, y: c ? +c.getAttribute('cy') : NaN,
             to: n && n.cache ? { x: n.cache.re, y: n.cache.im } : null }
})

test('highlight-marker update settled: hidden while dragging, then on its way to the highlighted node', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false, update: 'settled', transition: 600 } } } }
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model(overlay)}`)
    await waitForStable(page)
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx - 18 * i, cy + 10 * i); await page.waitForTimeout(30) }
    expect((await marker(page)).shown).toBe(false)               // while the view moves
    await page.waitForTimeout(150)                               // (resting before the release: no glide)
    await page.mouse.up()
    // shown again, first away from the (new) highlighted node, then there
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const first = await marker(page)
    await page.waitForTimeout(900)
    const last = await marker(page)
    const d = m => Math.hypot(m.x - m.to.x, m.y - m.to.y)
    expect(d(last)).toBeLessThan(1e-6)
    expect(d(first)).toBeGreaterThan(d(last))
    expectNoErrors(errors)
})

// option easing: the curve of the way; a step at the end keeps the marker where it was for
// the whole transition
test('highlight-marker easing: the curve of its way to the next node', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false, update: 'settled', transition: 800 } } } }
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model(overlay)}`)
    await waitForStable(page)
    await page.evaluate(() => harness.ht.configure({ layers: { options: { 'highlight-marker': { easing: t => (t < 1 ? 0 : 1) } } } }))
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx - 18 * i, cy + 10 * i); await page.waitForTimeout(30) }
    await page.waitForTimeout(150)
    await page.mouse.up()
    await expect.poll(async () => (await marker(page)).shown).toBe(true)
    const d = m => Math.hypot(m.x - m.to.x, m.y - m.to.y)
    const first = await marker(page)
    await page.waitForTimeout(300)
    const mid = await marker(page)
    expect(Math.hypot(mid.x - first.x, mid.y - first.y)).toBeLessThan(1e-6)       // not moved yet
    expect(d(mid)).toBeGreaterThan(1e-3)
    await page.waitForTimeout(800)
    expect(d(await marker(page))).toBeLessThan(1e-6)                              // there at the end
    expectNoErrors(errors)
})

test('highlight-marker update live (default): it follows the view while dragging', async ({ page }) => {
    const errors = collectErrors(page)
    const overlay = { interaction: { highlight: { node: 'center' } }, layers: { options: { 'highlight-marker': { hidden: false } } } }
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.model(overlay)}`)
    await waitForStable(page)
    const box = await page.locator('.unitDisc').first().boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(cx - 18 * i, cy + 10 * i); await page.waitForTimeout(30) }
    expect((await marker(page)).shown).toBe(true)
    await page.mouse.up()
    expectNoErrors(errors)
})
