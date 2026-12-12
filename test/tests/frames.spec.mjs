import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, diskBox, S } from './helpers.mjs'

// What a frame does while dragging (docs/dev/rendering/RENDER-AUDIT.md): at most one frame of the
// tree per browser frame (view/frame-scheduler.ts), no frames of the weight filter while
// the button is down, positions written only when they changed (view/dom-write.ts), the
// emojis' bitmaps made before (api.prepareImages), a drag out and back is no click.

const TREE = `gen=nTree&depth=6&childs=4`

// counts the tree's frames per browser frame (the animation frame's timestamp) and who drew them
const countFrames = page => page.evaluate(() => {
    const ud = harness.ht.unitdisk, log = window.__frames = { frames: [], ticks: 0 }
    let tick = 0
    const beat = () => { tick++; log.ticks = tick; requestAnimationFrame(beat) }
    requestAnimationFrame(beat)
    const frame = ud.frame.bind(ud)
    ud.frame = (reason, keep) => { log.frames.push({ reason, tick }); frame(reason, keep) }
})
const frames = page => page.evaluate(() => {
    const f = window.__frames.frames, perTick = {}
    for (const x of f) perTick[x.tick] = (perTick[x.tick] || 0) + 1
    return { n: f.length, most: Math.max(0, ...Object.values(perTick)), reasons: [...new Set(f.map(x => x.reason))] }
})

test('one frame of the tree per browser frame: the pointer, the filter, an animation and the highlight share it', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, TREE)
    await countFrames(page)
    // several sources in one browser frame: three frames asked for, one drawn
    await page.evaluate(() => new Promise(ok => {
        const ht = harness.ht
        requestAnimationFrame(() => {
            ht.frames.request('style')
            ht.frames.request('transform')
            ht.frames.beforeFrame(() => ht.frames.request('style'))
            requestAnimationFrame(() => requestAnimationFrame(ok))
        })
    }))
    expect(await frames(page)).toEqual({ n: 1, most: 1, reasons: ['transform'] })
    // a drag: never two in one browser frame
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5)
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width * (.6 - .01 * i), box.y + box.height * (.5 + .005 * i))
    await page.mouse.up()
    await page.waitForTimeout(500)
    const f = await frames(page)
    expect(f.n).toBeGreaterThan(5)
    expect(f.most).toBe(1)
    expectNoErrors(errors)
})

test('a frame drawn covers what was asked for before it; asked for while drawing, it comes next', async ({ page }) => {
    await openTree(page, TREE)
    await countFrames(page)
    const r = await page.evaluate(() => new Promise(ok => {
        const ht = harness.ht
        ht.frames.request('style')
        ht.update.transformation()                    // synchronous: covers the style frame
        requestAnimationFrame(() => requestAnimationFrame(() => ok(window.__frames.frames.map(f => f.reason))))
    }))
    expect(r).toEqual(['transform'])
})

test('while the button is down the weight filter asks for no frames of its own', async ({ page }) => {
    await openTree(page, TREE)
    const box = await diskBox(page)
    await page.mouse.move(box.x + box.width * .55, box.y + box.height * .5)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * .3, box.y + box.height * .6, { steps: 8 })
    await page.waitForTimeout(100)
    // the button held still: no frames, also when the filter is out of its range
    await page.evaluate(() => { harness.ht.state.magic *= 50 })
    await countFrames(page)
    await page.waitForTimeout(600)
    const held = await frames(page)
    await page.mouse.up()
    await page.waitForTimeout(800)
    const after = await frames(page)
    expect(held.n).toBe(0)
    expect(after.n).toBeGreaterThan(0)                 // after the drag the filter settles
})

test('a frame where nothing moved writes no position, class or style again', async ({ page }) => {
    // (icons: the emojis and their root, which was recreated in every frame: twice in the
    // emoji layer's data when it was the start node)
    await openTree(page, `${TREE}&icons=1`)
    const changes = await page.evaluate(() => {
        const svg = document.querySelector('#tree svg'), mo = new MutationObserver(() => {})
        harness.ht.update.transformation()             // what the last frame left different
        mo.observe(svg, { subtree: true, attributes: true, childList: true })
        harness.ht.update.transformation()
        const recs = mo.takeRecords(); mo.disconnect()
        return recs.map(m => m.type === 'childList' ? `${m.target.id} elements` : `${m.target.tagName} ${m.attributeName}`)
    })
    expect(changes).toEqual([])
})

test('api.prepareImages makes the emojis\' bitmaps before they are drawn: none is made in a frame afterwards', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=5&childs=4&icons=1&${S.FILTER_OFF}`)
    const r = await page.evaluate(async () => {
        const steps = []
        await harness.ht.api.prepareImages(f => steps.push(f))
        let made = 0
        const toDataURL = HTMLCanvasElement.prototype.toDataURL
        HTMLCanvasElement.prototype.toDataURL = function (...a) { made++; return toDataURL.apply(this, a) }
        // every node once in the middle: every emoji drawn
        for (const n of harness.ht.data.descendants().filter(n => n.precalc.icon).slice(0, 40)) {
            await harness.ht.api.gotoNode(n)
        }
        HTMLCanvasElement.prototype.toDataURL = toDataURL
        const images = [...document.querySelectorAll('[id="emojis"] > image')]
        return { made, last: steps[steps.length - 1], images: images.length }
    })
    expect(r.made).toBe(0)
    expect(r.last).toBe(1)
    expect(r.images).toBeGreaterThan(10)
    expectNoErrors(errors)
})

test('a drag that ends where it began is no click', async ({ page }) => {
    await openTree(page, TREE)
    const box = await diskBox(page)
    const a = { x: box.x + box.width * .62, y: box.y + box.height * .48 }
    await page.evaluate(() => harness.clearEvents())
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(a.x - box.width * .2, a.y, { steps: 6 })
    await page.mouse.move(a.x, a.y, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(300)
    expect((await page.evaluate(() => harness.events)).filter(e => e.type === 'click')).toEqual([])
    // a press without moving still is one
    await page.mouse.click(a.x, a.y)
    await page.waitForTimeout(300)
    expect((await page.evaluate(() => harness.events)).filter(e => e.type === 'click').length).toBe(1)
})
