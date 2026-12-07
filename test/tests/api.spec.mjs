import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, expectScene, expectPlausibleScene, S } from './helpers.mjs'

// The animation and selection API that applications use (e.g. to navigate on click).
// Checked by end state (level 1) and scene snapshot (level 2), filter off and default.

const configs = [
    ['filter-off', `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`],
    ['filter-default', 'gen=nTree&depth=10&childs=2'],
]

// (P: where the root is shown, what goto takes; the state's own P is relative to the
// layout's origin, navigation.origin)
const state = page => page.evaluate(() => {
    const s = harness.ht.stats()
    return { λ: s.λ, P: { re: s.P.re, im: s.P.im } }
})
const center = async page => {
    const b = await diskBox(page)
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

for (const [name, query] of configs) {
    test.describe(name, () => {
        test('gotoNode: animates the node to the center', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            const id = await page.evaluate(async () => {
                const n = harness.ht.data.children[1].children[0].children[1]
                await harness.ht.api.gotoNode(n)
                return n.mergeId
            })
            await waitForStable(page)
            // inner nodes have no circle, so check the node's transformed position
            const r = await page.evaluate(id => {
                const n = harness.ht.data.descendants().find(n => n.mergeId === id)
                return Math.hypot(n.cache.re, n.cache.im)
            }, id)
            expect(r).toBeLessThan(1e-6) // animations end exactly at the target
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `${name}-gotoNode`)
            expectNoErrors(errors)
        })

        test('gotoHome: brings the root back to the center', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            await page.evaluate(async () => {
                await harness.ht.api.gotoNode(harness.ht.data.children[0].children[1])
                await harness.ht.api.gotoHome()
            })
            await waitForStable(page)
            const s = await state(page)
            expect(Math.hypot(s.P.re, s.P.im)).toBeLessThan(1e-9)
            await expectScene(page, testInfo, `${name}-gotoHome`)
            expectNoErrors(errors)
        })

        // Regression: animateTo ignored its λ argument, so goto(p, λ) only translated.
        test('goto: translation and zoom', async ({ page }) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            await page.evaluate(() => harness.ht.api.goto({ re: 0.2, im: -0.3 }, 0.25))
            await waitForStable(page)
            const s = await state(page)
            expect(Math.abs(s.λ - 0.25)).toBeLessThan(1e-9)
            expect(Math.abs(s.P.re - 0.2)).toBeLessThan(1e-9)
            expect(Math.abs(s.P.im + 0.3)).toBeLessThan(1e-9)
            await expectPlausibleScene(page)
            expectNoErrors(errors)
        })

        test('goto: the zoom is limited to λbounds', async ({ page }) => {
            await openTree(page, query)
            await page.evaluate(() => harness.ht.api.goto({ re: 0, im: 0 }, 5))
            await waitForStable(page)
            expect((await state(page)).λ).toBe(await page.evaluate(() => harness.ht.zoomBounds[1]))
        })

        test('goto: translation', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            await page.evaluate(() => harness.ht.api.goto({ re: 0.2, im: -0.3 }, null))
            await waitForStable(page)
            const s = await state(page)
            expect(Math.abs(s.P.re - 0.2)).toBeLessThan(1e-9)
            expect(Math.abs(s.P.im + 0.3)).toBeLessThan(1e-9)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `${name}-goto`)
            expectNoErrors(errors)
        })

        test('gotoλ: zoom only', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            const P0 = (await state(page)).P
            await page.evaluate(() => harness.ht.api.gotoλ(0.2))
            await waitForStable(page)
            const s = await state(page)
            expect(Math.abs(s.λ - 0.2)).toBeLessThan(1e-9)
            expect(s.P.re).toBeCloseTo(P0.re, 6)
            expect(s.P.im).toBeCloseTo(P0.im, 6)
            await expectScene(page, testInfo, `${name}-gotoLambda`)
            expectNoErrors(errors)
        })

        test('zoomStart / zoomStop: a constant zoom while held, presses not queued, stops at a bound', async ({ page }) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            await page.evaluate(() => harness.ht.api.gotoλ(0.1))
            await waitForStable(page)
            const λ0 = (await state(page)).λ
            // zooming in at 2× per second for about 300 ms, then stopped at once
            const run = await page.evaluate(async () => {
                const ht = harness.ht, wait = ms => new Promise(r => setTimeout(r, ms))
                const t0 = performance.now()
                ht.api.zoomStart(2)
                await wait(150)
                ht.api.zoomStart(2)                         // a second press: no restart, no queue
                await wait(150)
                ht.api.zoomStop()
                const t1 = performance.now()
                await wait(200)
                return { ms: t1 - t0, λ: ht.state.transformation.state.λ, running: !!ht.transition }
            })
            const expected = λ0 * Math.pow(2, run.ms / 1000)
            expect(run.λ).toBeGreaterThan(λ0 * 1.1)
            expect(Math.abs(run.λ - expected) / expected).toBeLessThan(0.15)
            expect(run.running).toBe(false)
            // zoomStop(afterMs): it goes on that long; out until the lower bound, then it ends by itself
            const out = await page.evaluate(async () => {
                const ht = harness.ht, wait = ms => new Promise(r => setTimeout(r, ms))
                ht.api.zoomStart(1 / 50)
                ht.api.zoomStop(5000)
                await wait(1500)
                return { λ: ht.state.transformation.state.λ, min: ht.zoomBounds[0], running: !!ht.transition }
            })
            expect(out.λ).toBeCloseTo(out.min, 9)
            expect(out.running).toBe(false)
            expectNoErrors(errors)
        })

        test('animateUp, then drawDetailFrame', async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, query)
            const before = await state(page)
            await page.evaluate(() => new Promise((ok, err) => harness.ht.animateUp(ok, err)))
            await page.evaluate(() => harness.ht.drawDetailFrame())
            await waitForStable(page)
            const after = await state(page)
            expect(Math.abs(after.λ - before.λ)).toBeLessThan(1e-9) // grows back to the start zoom
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `${name}-animateUp`)
            expectNoErrors(errors)
        })
    })
}

test('toggleSelection: selected nodes get a selection path', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`)
    const ids = await page.evaluate(() => {
        const a = harness.ht.data.children[0].children[1].leaves()[0]   // leaf: has a circle
        const b = harness.ht.data.children[1].children[1]               // inner node: path only
        harness.ht.api.toggleSelection(a)
        harness.ht.api.toggleSelection(b)
        return [a.mergeId, b.mergeId].sort((x, y) => x - y)
    })
    await waitForStable(page)
    const s = await page.evaluate(() => ({
        selections: harness.scene().selections,
        selectedNodes: document.querySelectorAll('#nodes .selected').length,
        pathArcs: document.querySelectorAll('#path-arcs path').length,
    }))
    expect(s.selections).toEqual(ids)
    expect(s.selectedNodes).toBeGreaterThan(0)
    expect(s.pathArcs).toBeGreaterThan(0)
    await expectScene(page, testInfo, 'toggleSelection')

    // deselecting one keeps the other
    await page.evaluate(id => harness.ht.api.toggleSelection(harness.ht.data.descendants().find(n => n.mergeId === id)), ids[0])
    expect(await page.evaluate(() => harness.scene().selections)).toEqual([ids[1]])
    expectNoErrors(errors)
})

test('setPathHead: draws a path to the given node', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`)
    const r = await page.evaluate(() => {
        const n = harness.ht.data.children[1].children[0].children[1].children[0]
        harness.ht.api.setPathHead(harness.ht.state.pathes[0], n)
        const onPath = harness.ht.data.descendants().filter(m => m.pathes && m.pathes.isPartOfAnyHighlightPath)
        return { depth: n.depth, onPath: onPath.length, arcs: document.querySelectorAll('#path-arcs path').length }
    })
    expect(r.onPath).toBe(r.depth + 1)
    expect(r.arcs).toBe(r.depth)
    expectNoErrors(errors)
})

test('selectQuery: highlights paths to all matching nodes', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openTree(page, `file=fixtures/small.d3.json&${S.FILTER_OFF}`)
    const r = await page.evaluate(() => {
        harness.ht.api.selectQuery('b', 'name')
        const heads = harness.ht.state.pathes.map(p => p.head && p.head.data.name).filter(Boolean).sort()
        return { heads, arcs: document.querySelectorAll('#path-arcs path').length }
    })
    expect(r.heads).toEqual(['b', 'b1', 'b2', 'b21', 'b22'])
    expect(r.arcs).toBeGreaterThan(0)
    await expectScene(page, testInfo, 'selectQuery')
    expectNoErrors(errors)
})

// selectQuery replaces objects.pathes, including the highlight path object the
// interaction layer references; hovering must keep working anyway.
test('hover still highlights a path after selectQuery', async ({ page }) => {
    await openTree(page, `file=fixtures/small.d3.json&${S.FILTER_OFF}`)
    await page.evaluate(() => harness.ht.api.selectQuery('zzz', 'name')) // matches nothing
    const target = await page.evaluate(() => {
        const c = [...document.querySelectorAll('#nodes circle')].find(c => c.__data__ && c.__data__.depth === 2)
        const r = c.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    await page.mouse.move(target.x, target.y)
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => document.querySelectorAll('#path-arcs path').length)).toBeGreaterThan(0)
})

test('ripple: shows a ripple at the node and removes it when done', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=6&childs=2')
    const shown = await page.evaluate(() => {
        const n = harness.ht.data.children[0]
        const layer = harness.layer('interaction')
        window.__rippleDone = new Promise(ok => layer.ripple(n, n.cache, ok))
        return document.querySelectorAll('.ripple-circle').length
    })
    expect(shown).toBe(1)
    await page.evaluate(() => Promise.race([window.__rippleDone, new Promise((_, e) => setTimeout(() => e(new Error('ripple never finished')), 5000))]))
    expect(await page.evaluate(() => document.querySelectorAll('.ripple-circle').length)).toBe(0)
    expectNoErrors(errors)
})

// Regression: an animation (goto after a click on the Tree of Life branch pages) kept
// running when the user dragged right away; both set the translation and the tree
// jumped between both states on every frame (flickering branches). A drag stops the
// animation where it is; the goto promise still resolves.
test('a drag stops a running goto animation (no fight over the translation)', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=nTree&depth=6&childs=3&${S.FILTER_OFF}`)
    await waitForStable(page)
    // record P on every frame, start a goto, drag at once
    await page.evaluate(() => {
        window.__P = []
        const tick = () => { const P = harness.ht.unitdisk.args.transformation.state.P; __P.push([P.re, P.im]); requestAnimationFrame(tick) }
        requestAnimationFrame(tick)
        const far = harness.ht.data.leaves()[40]
        window.__goto = harness.ht.api.gotoNode(far).then(() => 'resolved')
    })
    const box = await diskBox(page)
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx - box.width * .2, cy + box.height * .1, { steps: 25 })
    await page.mouse.up()
    const r = await page.evaluate(async () => ({ goto: await __goto, P: __P, running: !!harness.ht.transition }))
    // no back and forth: a big jump followed by a jump back
    let jumps = 0
    for (let i = 2; i < r.P.length; i++) {
        const d1 = Math.hypot(r.P[i][0] - r.P[i-1][0], r.P[i][1] - r.P[i-1][1])
        const d2 = Math.hypot(r.P[i][0] - r.P[i-2][0], r.P[i][1] - r.P[i-2][1])
        if (d1 > .05 && d2 < d1 / 3) jumps++
    }
    expect(jumps).toBe(0)
    expect(r.goto).toBe('resolved')
    expect(r.running).toBe(false)
    expectNoErrors(errors)
})
