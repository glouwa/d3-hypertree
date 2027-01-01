import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, diskBox, S } from './helpers.mjs'

// navigation.start (a typed option: fit, overview, view), api.gotoStart, and the detail frame after an animation.

const open = (page, navigation) =>
    openTree(page, `gen=nTree&depth=6&childs=3` + (navigation ? `&${S.navigation(navigation)}` : ''))
// (P: where the root is shown, what a start view gives; the state's own P is relative to the layout's origin)
const view = page => page.evaluate(() => { const s = harness.ht.stats(); return { P: { re: s.P.re, im: s.P.im }, λ: s.λ } })
const close = (a, b, eps = 1e-6) => Math.abs(a.P.re - b.P.re) < eps && Math.abs(a.P.im - b.P.im) < eps && Math.abs(a.λ - b.λ) < eps

test('startView { P, λ }: the tree zooms up and moves there at the start (startPromise)', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, { start: { type: 'view', P: { re: 0, im: .3 }, λ: .2 } })
    await page.evaluate(() => harness.ht.startPromise)
    expect(close(await view(page), { P: { re: 0, im: .3 }, λ: .2 })).toBe(true)
    expectNoErrors(errors)
})

// (until 2026-11-29 the root's wedge had the effect 'data': the data loaded again; now
// 'tree': the loaded tree initialized again, the same data). The view stays as configure
// keeps it, the same anchor as reconfigure (since 2026-12-12): the node in the middle at its
// place, λ as it was. Until then configure kept P, the root at its place: the tree turned
// around the root.
test('configure of layout.rootWedge (effect tree) keeps the node in the middle and the data: the tree no longer stays a point', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, { start: { type: 'view', P: { re: 0, im: .3 }, λ: .2 } })
    await page.evaluate(() => harness.ht.startPromise)
    const r = await page.evaluate(() => {
        const ht = harness.ht, data = ht.data, n = ht.state.transformation.cache.centerNode
        const now = () => ({ at: { re: n.cache.re, im: n.cache.im }, λ: ht.state.transformation.state.λ })
        const before = now()
        const effect = ht.configure({ layout: { rootWedge: { orientation: 4.9 } } })
        return { effect, growth: ht.growth, sameData: ht.data === data, center: n !== ht.data, before, after: now() }
    })
    expect(r.effect).toBe('tree')
    expect(r.sameData).toBe(true)
    expect(r.growth).toBe(1)
    expect(r.center).toBe(true)                                     // (another node than the root)
    expect(r.after.λ).toBe(r.before.λ)
    expect(Math.hypot(r.after.at.re - r.before.at.re, r.after.at.im - r.before.at.im)).toBeLessThan(1e-9)
    expectNoErrors(errors)
})

test('labels and emojis grow with the tree while it zooms up (growth), full size afterwards', async ({ page }) => {
    await openTree(page, `gen=nTree&depth=6&childs=3&labels=1&icons=1&${S.navigation({ start: { type: 'view', P: { re: 0, im: .3 }, λ: .2 } })}`)
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        await ht.startPromise
        // zoomed up again (the start animation already ran while the page opened)
        const seen = []
        let done = false
        const watch = () => { if (ht.transition) seen.push(ht.growth); if (!done) requestAnimationFrame(watch) }
        const up = new Promise((ok, err) => ht.animateUp(ok, err))
        requestAnimationFrame(watch)
        await up
        done = true
        return { first: seen[0], grew: seen.some(g => g > .2 && g < .9), after: ht.growth }
    })
    expect(r.first).toBeLessThan(.2)
    expect(r.grew).toBe(true)
    expect(r.after).toBe(1)
})

test('startView "overview": the view of api.overview(), computed once', async ({ page }) => {
    await open(page, { start: 'overview' })
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        await ht.startPromise
        const s = ht.stats()
        return { now: { P: { re: s.P.re, im: s.P.im }, λ: s.λ }, start: ht.startView(), same: ht.startView() === ht.startView() }
    })
    expect(close(r.now, r.start)).toBe(true)
    expect(r.same).toBe(true)
})

test('api.gotoStart goes back to the start view after dragging; without startView to the initial view', async ({ page }) => {
    for (const geometry of [{ start: { type: 'view', P: { re: .1, im: .4 }, λ: .15 } }, undefined]) {
        await open(page, geometry)
        await page.evaluate(() => harness.ht.startPromise)
        const start = await view(page)
        const box = await diskBox(page)
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width * .3, box.y + box.height * .7, { steps: 8 })
        await page.mouse.up()
        expect(close(await view(page), start, 1e-3)).toBe(false)
        await page.evaluate(() => harness.ht.api.gotoStart())
        expect(close(await view(page), start)).toBe(true)
    }
})

// new data (api.setModel, e.g. the playground's data source): the navigation starts anew,
// P and λ those of the new tree, not of the old view (until 2026-11-28 only the
// constructor played the start: with a start view the new tree stayed a point)
test('api.setModel with new data starts the navigation anew: P and λ of the new tree\'s start', async ({ page }) => {
    const errors = collectErrors(page)
    for (const navigation of [{ start: 'overview' }, { start: { type: 'view', P: { re: .1, im: .4 }, λ: .15 } }, undefined]) {
        await open(page, navigation)
        await page.evaluate(() => harness.ht.startPromise)
        await page.evaluate(() => harness.ht.api.goto({ re: -.3, im: -.2 }, .4))      // somewhere else
        const q = `gen=star&n=80` + (navigation ? `&${S.navigation(navigation)}` : '')
        const r = await page.evaluate(async q => {
            const ht = harness.ht
            await ht.api.setModel(hypertreeConfig.buildStack(new URLSearchParams(q)))
            await ht.startPromise
            const s = ht.stats()
            return { now: { P: { re: s.P.re, im: s.P.im }, λ: s.λ }, start: ht.startView(), nodes: ht.data.descendants().length }
        }, q)
        expect(r.nodes).toBe(80)                               // the new tree (star: n nodes)
        expect(close(r.now, r.start)).toBe(true)
        if (!navigation) expect(close(r.now, { P: { re: 0, im: 0 }, λ: r.start.λ })).toBe(true)
    }
    expectNoErrors(errors)
})

test('a detail frame after an animation, one after a chain (animateUp, then goto)', async ({ page }) => {
    await open(page)
    const frames = await page.evaluate(async () => {
        const ht = harness.ht
        // the detail frame: a data frame (through the frame scheduler since 2026-11-30)
        let n = 0
        const frame = ht.unitdisk.frame.bind(ht.unitdisk)
        ht.unitdisk.frame = (reason, keep) => { if (reason === 'data') n++; frame(reason, keep) }
        const settle = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        await ht.api.goto({ re: .2, im: .1 }, null)
        await settle()
        const one = n
        n = 0
        await new Promise((ok, err) => ht.animateUp(ok, err)).then(() => ht.api.goto({ re: 0, im: .3 }, null))
        await settle()
        return { one, chain: n }
    })
    expect(frames).toEqual({ one: 1, chain: 1 })
})

test('api.startAfter: the tree shows nothing until the promise is done (the disk stays; its start view computed meanwhile), then its start animation plays to the start view', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, { start: { type: 'view', P: { re: 0, im: .3 }, λ: .2 } })
    // a new model with a hold (the harness's first tree started already), released by the test
    const r = await page.evaluate(async () => {
        const ht = harness.ht
        let release
        const init = ht.api.setModel(hypertreeConfig.buildStack(q, {}))
        ht.api.startAfter(new Promise(ok => { release = ok }))
        const plane = p => getComputedStyle(document.querySelector('.plane-' + p)).visibility
        // hidden at once, also while the data loads and the tree is initialized
        const early = { initializing: !ht.data || ht.isInitializing, hidden: plane('content') === 'hidden' }
        await init
        await new Promise(r => setTimeout(r, 400))
        // (the start view: before the hold is done, so a loading screen covers its cost)
        const waiting = { hidden: plane('content') === 'hidden' && plane('overlay') === 'hidden', disk: plane('disk'), animating: !!ht.transition, startView: !!ht.startView_ }
        release()
        await new Promise(r => requestAnimationFrame(r))
        const started = { visible: plane('content') === 'visible', λ: ht.state.transformation.state.λ }
        await ht.startPromise
        const s = ht.stats()
        return { early, waiting, started, done: { P: { re: s.P.re, im: s.P.im }, λ: s.λ } }
    })
    expect(r.early.hidden).toBe(true)
    expect(r.waiting).toEqual({ hidden: true, disk: 'visible', animating: false, startView: true })
    expect(r.started.visible).toBe(true)
    expect(r.started.λ).toBeLessThan(.05)                 // shown as the animation begins: a point
    expect(close(r.done, { P: { re: 0, im: .3 }, λ: .2 }, 1e-3)).toBe(true)
    expectNoErrors(errors)
})
