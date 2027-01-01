import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox } from './helpers.mjs'

// Screen positions of the largest visible nodes (excluding the root), largest first.
async function bigNodes(page, count = 2) {
    return page.evaluate(count => [...document.querySelectorAll('#nodes circle')]
        .filter(c => c.__data__ && c.__data__.depth >= 1)
        .map(c => ({ c, r: c.getBoundingClientRect() }))
        .sort((a, b) => b.r.width - a.r.width)
        .slice(0, count)
        .map(({ c, r }) => ({ id: c.__data__.mergeId, x: r.x + r.width / 2, y: r.y + r.height / 2 })), count)
}

const events = (page, type) => page.evaluate(t => harness.events.filter(e => !t || e.type === t), type)
const clear = page => page.evaluate(() => harness.clearEvents())

test.describe('callbacks: mouse', () => {
    test.beforeEach(async ({ page }) => {
        await openTree(page, 'gen=nTree&depth=10&childs=2')
        await clear(page)
    })

    test('onNodeClick: a click on a node reports that node', async ({ page }) => {
        const errors = collectErrors(page)
        const [a] = await bigNodes(page)
        await page.mouse.click(a.x, a.y)
        await page.waitForTimeout(200)
        const clicks = await events(page, 'click')
        expect(clicks.map(e => e.id)).toEqual([a.id])
        expect(await events(page, 'hold')).toEqual([])
        expectNoErrors(errors)
    })

    // (the middle one within its mouse event: a window opened in it is a tab in the background)
    test('click.onClick: the mouse button is the fourth argument; a middle click comes in its event', async ({ page }) => {
        const [a] = await bigNodes(page)
        await page.evaluate(() => {
            window.clicks = []
            let event = null
            addEventListener('mouseup', () => event = 'mouseup', true)
            addEventListener('auxclick', () => event = null, true)
            ht.configure({ interaction: { click: { onClick: (n, m, l, button) => clicks.push({ id: n.mergeId, button, event }) } } })
        })
        await page.mouse.click(a.x, a.y, { button: 'middle' })
        expect(await page.evaluate(() => clicks)).toEqual([{ id: a.id, button: 1, event: 'mouseup' }])
        await page.mouse.click(a.x, a.y)
        await page.waitForFunction(() => clicks.length === 2)
        expect(await page.evaluate(() => [clicks[1].id, clicks[1].button])).toEqual([a.id, 0])
        // dragged with the middle button: no click, as with the left one
        await page.mouse.move(a.x, a.y)
        await page.mouse.down({ button: 'middle' })
        await page.mouse.move(a.x + 60, a.y + 30, { steps: 5 })
        await page.mouse.up({ button: 'middle' })
        await page.waitForTimeout(200)
        expect(await page.evaluate(() => clicks.length)).toBe(2)
    })

    test('onNodeClick: dragging is not a click', async ({ page }) => {
        const [a] = await bigNodes(page)
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        await page.mouse.move(a.x + 60, a.y + 40, { steps: 5 })
        await page.mouse.up()
        await page.waitForTimeout(200)
        expect(await events(page, 'click')).toEqual([])
    })

    test('onNodeHold: pressing for holdDuration reports the node, and no click follows', async ({ page }) => {
        const errors = collectErrors(page)
        const [a] = await bigNodes(page)
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        await page.waitForTimeout(800) // default holdDuration: 500 ms
        await page.mouse.up()
        await page.waitForTimeout(200)
        expect((await events(page, 'hold')).map(e => e.id)).toEqual([a.id])
        expect(await events(page, 'click')).toEqual([])
        expectNoErrors(errors)
    })

    test('onNodeHold: moving while pressed cancels the hold', async ({ page }) => {
        const [a] = await bigNodes(page)
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        await page.mouse.move(a.x + 40, a.y, { steps: 4 })
        await page.waitForTimeout(800)
        await page.mouse.up()
        await page.waitForTimeout(200)
        expect(await events(page, 'hold')).toEqual([])
    })

    test('onNodeHold: a short click is not a hold', async ({ page }) => {
        const [a] = await bigNodes(page)
        await page.mouse.click(a.x, a.y)
        await page.waitForTimeout(800)
        expect(await events(page, 'hold')).toEqual([])
    })

    test('highlight.onChange: fires once per change of the highlighted node', async ({ page }) => {
        const errors = collectErrors(page)
        const [a, b] = await bigNodes(page)
        await page.mouse.move(a.x, a.y)
        await page.mouse.move(a.x + 1, a.y + 1) // same node: no new event
        await page.mouse.move(b.x, b.y)
        await page.waitForTimeout(200)
        expect((await events(page, 'hover')).map(e => e.id)).toEqual([a.id, b.id])
        expectNoErrors(errors)
    })

    test('highlight.onChange: leaving the tree reports undefined', async ({ page }) => {
        const [a] = await bigNodes(page)
        await page.mouse.move(a.x, a.y)
        await page.evaluate(() => {
            // a real mouseout on the interaction layer, as when the pointer leaves the component
            const el = document.querySelector('#tree svg')
            el.querySelectorAll('*').forEach(e => e.dispatchEvent(new MouseEvent('mouseout', { bubbles: false })))
        })
        await page.waitForTimeout(200)
        const ids = (await events(page, 'hover')).map(e => e.id)
        expect(ids[0]).toBe(a.id)
        expect(ids[ids.length - 1]).toBeUndefined()
    })

    test('onCenterNodeChange: dragging another node to the center reports it', async ({ page }) => {
        const [a] = await bigNodes(page)
        const box = await diskBox(page)
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 })
        await page.mouse.up()
        await waitForStable(page)
        const centers = (await events(page, 'center')).map(e => e.id)
        expect(centers.length).toBeGreaterThan(0)
        expect(centers[centers.length - 1]).toBe(a.id)
    })

    test('interaction.matchers: a predicate matcher fires onChange at rest with the visible min-r matching node', async ({ page }) => {
        // the matcher picks nodes at even depth; drag another node toward the center and let
        // the view settle. onChange fires at rest (not during the drag) with a valid node id,
        // and that node matches the predicate.
        const [a] = await bigNodes(page)
        await page.evaluate(() => {
            window.matchCalls = []
            ht.configure({ interaction: { matchers: { even: {
                match: n => n.depth % 2 === 0,
                onChange: n => matchCalls.push(n ? n.mergeId : null),
            } } } })
        })
        const box = await diskBox(page)
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 })
        await page.mouse.up()
        await waitForStable(page)
        const calls = await page.evaluate(() => matchCalls)
        expect(calls.length).toBeGreaterThan(0)
        const last = calls[calls.length - 1]
        expect(last).not.toBeNull()
        const depth = await page.evaluate(id => ht.data.descendants().find(n => n.mergeId === id).depth, last)
        expect(depth % 2).toBe(0)
    })

    test('onZoomChange: reports λ and the bounds, atMax / atMin at the zoom bounds', async ({ page }) => {
        // (the first frame's report came before clear: a new one only after a change)
        expect(await events(page, 'zoom')).toEqual([])
        const [min, max] = await page.evaluate(() => harness.ht.zoomBounds)
        await page.evaluate(() => harness.ht.api.gotoλ(0))           // clamped to the lower bound
        await waitForStable(page)
        const down = await events(page, 'zoom'), bottom = down[down.length - 1]
        expect(bottom.λ).toBeCloseTo(min, 9)
        expect(bottom.atMin).toBe(true)
        expect(bottom.atMax).toBe(false)
        expect(down.slice(0, -1).every(e => !e.atMin)).toBe(true)    // the animation's steps above it
        await clear(page)
        await page.evaluate(() => harness.ht.api.gotoλ(10))          // clamped to the upper bound
        await waitForStable(page)
        const up = await events(page, 'zoom'), top = up[up.length - 1]
        expect(top.λ).toBeCloseTo(max, 9)
        expect(top.atMax).toBe(true)
        expect(top.atMin).toBe(false)
    })
})

test.describe('callbacks: touch', () => {
    test.use({ hasTouch: true })

    const touchAt = async (page, x, y, holdMs) => {
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] })
        await page.waitForTimeout(holdMs)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.waitForTimeout(200)
    }

    test.beforeEach(async ({ page }) => {
        await openTree(page, 'gen=nTree&depth=10&childs=2')
        await clear(page)
    })

    test('tap reports onNodeClick', async ({ page }) => {
        const [a] = await bigNodes(page)
        await touchAt(page, a.x, a.y, 50)
        expect((await events(page, 'click')).map(e => e.id)).toEqual([a.id])
        expect(await events(page, 'hold')).toEqual([])
    })

    test('long press reports onNodeHold and no click', async ({ page }) => {
        const [a] = await bigNodes(page)
        await touchAt(page, a.x, a.y, 800)
        expect((await events(page, 'hold')).map(e => e.id)).toEqual([a.id])
        expect(await events(page, 'click')).toEqual([])
    })
})

test.describe('callbacks: API', () => {
    test('onNodeSelect: toggleSelection reports the node and its new state', async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, 'gen=nTree&depth=10&childs=2')
        await clear(page)
        const r = await page.evaluate(() => {
            const n = harness.ht.data.children[0].children[1]
            harness.ht.api.toggleSelection(n)
            const afterSelect = harness.ht.state.selections.includes(n)
            harness.ht.api.toggleSelection(n)
            return { id: n.mergeId, afterSelect, afterDeselect: harness.ht.state.selections.includes(n) }
        })
        expect(r.afterSelect).toBe(true)
        expect(r.afterDeselect).toBe(false)
        expect(await events(page, 'select')).toEqual([
            { type: 'select', id: r.id, arg: true },
            { type: 'select', id: r.id, arg: false },
        ])
        expectNoErrors(errors)
    })
})
