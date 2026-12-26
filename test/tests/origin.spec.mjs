import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, S } from './helpers.mjs'

// The layout's origin (navigation.origin, src/navigation/origin.ts): the node at the center
// of the layout's coordinates. By default it follows the node in the middle of the view, so
// the nodes in view are always near it and their positions exact, however deep the tree is.
// What must hold:
//   - the picture does not depend on the origin: another origin, every node where it was
//   - the gestures give the pictures they give with the root as the origin (no view turns
//     the picture at the root)
//   - a tree far deeper than absolute coordinates can hold is drawn right at any depth
//   - the origin follows the middle of the view at rest, and during a long drag before it
//     gets far from it

const NARY = 'gen=nTree&depth=7&childs=3'
// (the wheel in steps, no glides: a gesture ends in a view that does not depend on its timing)
const PLAIN = S.interaction({ wheelGlide: 0, inertia: null })

// the visible nodes' positions in the disk, by id
const picture = page => page.evaluate(() => Object.fromEntries(
    harness.ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut).map(n => [n.mergeId, [n.cache.re, n.cache.im]])))
// the largest distance of a node of a from its place in b; the nodes only one of them shows
const compare = (a, b) => {
    let worst = 0, common = 0
    for (const id in a) if (b[id]) { common++; worst = Math.max(worst, Math.hypot(a[id][0] - b[id][0], a[id][1] - b[id][1])) }
    return { worst, common, onlyA: Object.keys(a).length - common, onlyB: Object.keys(b).length - common }
}

test('another origin, the same picture: every visible node stays where it is, and the way back gives the view back', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, NARY)
    const r = await page.evaluate(async () => {
        const ht = harness.ht, s = ht.state.transformation.state
        // the origin by hand: a rule that takes the node set here (null: the root)
        let want = null
        ht.configure({ navigation: { origin: () => want } })
        await ht.api.goto({ re: .35, im: -.2 }, .3)              // a view off the root, zoomed in
        // (two frames: at rest the origin changes after a frame is drawn, the next one is
        // computed with it)
        const pic = () => {
            ht.update.transformation()
            ht.update.transformation()
            return new Map(ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut).map(n => [n, { re: n.cache.re, im: n.cache.im }]))
        }
        const view = () => ({ P: { ...s.P }, θ: { ...s.θ } })
        const base = pic(), v0 = view(), leaves = ht.data.leaves()
        // near, far, a leaf at the other end of the tree, the node in the middle
        const nodes = [ht.data.children[1], ht.data.children[2].children[0].children[1], leaves[40], ht.unitdisk.cache.centerNode, leaves[leaves.length - 7]]
        const out = []
        for (const n of nodes) {
            want = n
            const p = pic()
            let worst = 0, missing = 0
            for (const [m, z] of base) {
                const w = p.get(m)
                if (!w) { missing++; continue }
                worst = Math.max(worst, Math.hypot(w.re - z.re, w.im - z.im))
            }
            out.push({ isOrigin: ht.origin === n, worst, missing, extra: p.size - (base.size - missing), absP: Math.hypot(s.P.re, s.P.im),
                       turn: Math.abs(Math.hypot(s.θ.re, s.θ.im) - 1) })
        }
        want = null
        pic()
        const v1 = view()
        return { out, visible: base.size, atRoot: ht.origin === ht.data,
                 back: Math.hypot(v1.P.re - v0.P.re, v1.P.im - v0.P.im) + Math.hypot(v1.θ.re - v0.θ.re, v1.θ.im - v0.θ.im) }
    })
    expect(r.visible).toBeGreaterThan(100)
    for (const o of r.out) {
        expect(o.isOrigin, JSON.stringify(o)).toBe(true)
        expect(o.worst, JSON.stringify(o)).toBeLessThan(1e-9)
        expect(o.missing + o.extra, JSON.stringify(o)).toBe(0)           // the same nodes
        expect(o.absP).toBeLessThan(1)
        expect(o.turn).toBeLessThan(1e-12)                               // the rotation stays a unit number
    }
    expect(r.atRoot).toBe(true)
    expect(r.back).toBeLessThan(1e-9)
    expectNoErrors(errors)
})

// the same gestures with the root as the origin and with the origin following the middle
const gestures = async (page, origin) => {
    await openTree(page, `${NARY}&${PLAIN}&${S.navigation({ origin, bounds: { keepTreeInView: false } })}`)
    const box = await diskBox(page), at = (x, y) => [box.x + box.width * x, box.y + box.height * y]
    const drag = async (from, to) => {
        await page.mouse.move(...at(...from))
        await page.mouse.down()
        await page.mouse.move(...at(...to), { steps: 12 })
        await page.mouse.up()
        await waitForStable(page)
    }
    const wheel = async (where, dy, times) => {
        await page.mouse.move(...at(...where))
        for (let i = 0; i < times; i++) { await page.mouse.wheel(0, dy); await waitForStable(page) }
    }
    const pictures = []
    const shot = async () => pictures.push(await picture(page))
    await drag([.5, .5], [.72, .3]);   await shot()
    await wheel([.35, .6], -100, 3);   await shot()         // in, at a node off the middle
    await drag([.3, .3], [.75, .7]);   await shot()
    await drag([.6, .65], [.25, .4]);  await shot()
    await wheel([.7, .4], 100, 2);     await shot()         // out
    await drag([.5, .4], [.45, .8]);   await shot()
    const state = await page.evaluate(() => {
        const ht = harness.ht
        return { atRoot: ht.origin === ht.data, originDepth: ht.origin.depth, P: ht.stats().P, own: { ...ht.state.transformation.state.P }, λ: ht.stats().λ }
    })
    return { pictures, state }
}

test('drags and wheel steps give the pictures they give with the root as the origin', async ({ browser }) => {
    const pageA = await browser.newPage({ viewport: { width: 900, height: 900 } }), pageB = await browser.newPage({ viewport: { width: 900, height: 900 } })
    const errors = [...collectErrors(pageA), ...collectErrors(pageB)]
    const root = await gestures(pageA, 'root'), moving = await gestures(pageB, 'center')
    expect(root.state.atRoot).toBe(true)
    expect(moving.state.atRoot).toBe(false)                              // it followed the view
    expect(moving.state.originDepth).toBeGreaterThan(0)
    for (let i = 0; i < root.pictures.length; i++) {
        const c = compare(root.pictures[i], moving.pictures[i])
        expect(c.common, `picture ${i}: ${JSON.stringify(c)}`).toBeGreaterThan(50)
        expect(c.worst, `picture ${i}: ${JSON.stringify(c)}`).toBeLessThan(1e-7)
        expect(c.onlyA + c.onlyB, `picture ${i}: ${JSON.stringify(c)}`).toBeLessThanOrEqual(2)   // (a node at a threshold of the filter)
    }
    // the root is shown where it is with the root as the origin (stats().P), and the zoom is the same
    expect(Math.hypot(root.state.P.re - moving.state.P.re, root.state.P.im - moving.state.P.im)).toBeLessThan(1e-7)
    expect(Math.abs(root.state.λ - moving.state.λ)).toBeLessThan(1e-12)
    // with the root as the origin the view's own P is where the root is shown
    expect(Math.hypot(root.state.P.re - root.state.own.re, root.state.P.im - root.state.own.im)).toBeLessThan(1e-15)
    expect(errors).toEqual([])
    await pageA.close(); await pageB.close()
})

test('a chain 200 links deep: every link has its length around a node far beyond what absolute coordinates hold', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `gen=deepStar&arms=4&depth=200&${PLAIN}`)
    // the links of the chain around the middle of the view: the hyperbolic distance of the
    // drawn positions of neighbours (2·artanh |a − b| / |1 − āb|) over the link's length
    // 2·artanh λ; how straight the chain is drawn (the turn at each node); the depths in view
    const chain = () => {
        const ht = harness.ht, λ = ht.state.transformation.state.λ, d = 2 * Math.atanh(λ)
        const vis = ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut && n.parent && !n.parent.isOut && n.depth > 2 && Math.hypot(n.cache.re, n.cache.im) < .9)
        const hd = (a, b) => 2 * Math.atanh(Math.hypot(a.re - b.re, a.im - b.im) / Math.hypot(1 - (a.re * b.re + a.im * b.im), a.re * b.im - a.im * b.re))
        let worst = 0
        for (const n of vis) worst = Math.max(worst, Math.abs(hd(n.cache, n.parent.cache) / d - 1))
        const depths = vis.map(n => n.depth)
        return { λ, links: vis.length, worst, min: Math.min(...depths), max: Math.max(...depths), origin: ht.origin.depth, center: ht.unitdisk.cache.centerNode.depth,
                 rootR: Math.hypot(ht.data.cache.re, ht.data.cache.im), P: ht.stats().P }
    }
    const jumped = await page.evaluate(async chain => {
        const ht = harness.ht
        await ht.api.gotoλ(.3)
        let n = ht.data.children[1]
        while (n.depth < 150) n = n.children[0]
        // the node in the middle, without an animation (an animation runs in the root's coordinates)
        ht.updateLayoutPath_(n)
        ht.update.transformation()
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        return new Function(`return (${chain})()`)()
    }, chain.toString())
    // 150 links of 2·artanh(.3) = 93 units from the root: absolute coordinates end at 19
    expect(jumped.center).toBe(150)
    expect(jumped.origin).toBe(150)
    expect(jumped.links).toBeGreaterThan(8)
    expect(jumped.worst, JSON.stringify(jumped)).toBeLessThan(1e-9)
    expect(jumped.rootR).toBeGreaterThan(.999)                          // the root: a point at the rim
    expect(jumped.rootR).toBeLessThanOrEqual(1)

    // dragged along the chain, zoomed in at a node, dragged again: still every link its length
    const box = await diskBox(page), cx = box.x + box.width / 2, cy = box.y + box.height / 2
    const states = []
    for (const [dx, dy] of [[.3, .1], [-.2, -.35], [.35, .3]]) {
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        await page.mouse.move(cx + box.width * dx, cy + box.height * dy, { steps: 10 })
        await page.mouse.up()
        await waitForStable(page)
        states.push(await page.evaluate(chain => new Function(`return (${chain})()`)(), chain.toString()))
        await page.mouse.move(cx + 40, cy - 30)
        await page.mouse.wheel(0, -100)
        await waitForStable(page)
        states.push(await page.evaluate(chain => new Function(`return (${chain})()`)(), chain.toString()))
    }
    for (const s of states) {
        expect(s.links, JSON.stringify(s)).toBeGreaterThan(3)
        expect(s.worst, JSON.stringify(s)).toBeLessThan(1e-9)
        expect(s.min).toBeGreaterThan(100)                              // still deep in the arm
        expect(Math.abs(s.origin - s.center), JSON.stringify(s)).toBeLessThanOrEqual(1)   // the origin follows the middle
        expect(isFinite(s.P.re) && isFinite(s.P.im) && Math.hypot(s.P.re, s.P.im) <= 1).toBe(true)
    }
    expect(states[states.length - 1].λ).toBeGreaterThan(.3)             // zoomed in, at that depth

    // api.gotoNode there (a click on a node): the node comes to the middle, the links keep their length
    const gone = await page.evaluate(async chain => {
        const ht = harness.ht
        let n = ht.unitdisk.cache.centerNode
        for (let i = 0; i < 4 && n.children && n.children.length; i++) n = n.children[0]
        await ht.api.gotoNode(n)
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        return { ...new Function(`return (${chain})()`)(), target: n.depth, at: Math.hypot(n.cache.re, n.cache.im) }
    }, chain.toString())
    expect(gone.center).toBe(gone.target)
    expect(gone.at).toBeLessThan(1e-9)
    expect(gone.worst, JSON.stringify(gone)).toBeLessThan(1e-9)
    expect(gone.links).toBeGreaterThan(3)
    expectNoErrors(errors)
})

test('navigation.origin: root keeps the root, a function decides, set while the tree runs the picture stays', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${NARY}&${PLAIN}&${S.navigation({ origin: 'root' })}`)
    const box = await diskBox(page), cx = box.x + box.width / 2, cy = box.y + box.height / 2
    const drag = async (dx, dy) => {
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        await page.mouse.move(cx + box.width * dx, cy + box.height * dy, { steps: 8 })
        await page.mouse.up()
        await waitForStable(page)
    }
    await drag(.25, -.2)
    expect(await page.evaluate(() => harness.ht.origin === harness.ht.data)).toBe(true)
    const rooted = await picture(page)

    // 'center' while the tree runs: the next frame moves the origin, the picture stays
    const effect = await page.evaluate(() => harness.ht.configure({ navigation: { origin: 'center' } }))
    expect(effect).toBe('frame')
    await waitForStable(page)
    const followed = await page.evaluate(() => ({ atRoot: harness.ht.origin === harness.ht.data, isCenter: harness.ht.origin === harness.ht.unitdisk.cache.centerNode }))
    expect(followed).toEqual({ atRoot: false, isCenter: true })
    // (a frame computed with the new origin: at rest the origin changes after a frame is drawn)
    await page.evaluate(() => harness.ht.update.transformation())
    expect(compare(rooted, await picture(page)).worst).toBeLessThan(1e-9)

    // a function: here the center node's parent
    await page.evaluate(() => { harness.ht.configure({ navigation: { origin: (center, origin) => center.parent } }); harness.ht.update.transformation() })
    await waitForStable(page)
    expect(await page.evaluate(() => harness.ht.origin === harness.ht.unitdisk.cache.centerNode.parent)).toBe(true)
    expect(compare(rooted, await picture(page)).worst).toBeLessThan(1e-9)

    // and back to the root
    await page.evaluate(() => harness.ht.configure({ navigation: { origin: 'root' } }))
    await waitForStable(page)
    expect(await page.evaluate(() => harness.ht.origin === harness.ht.data)).toBe(true)
    await page.evaluate(() => harness.ht.update.transformation())
    expect(compare(rooted, await picture(page)).worst).toBeLessThan(1e-9)
    expectNoErrors(errors)
})

test('a long drag: the origin moves before it gets far from the middle, and the grabbed node stays under the pointer', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, `${NARY}&${PLAIN}&${S.navigation({ bounds: { keepTreeInView: false } })}`)
    await page.evaluate(() => harness.ht.api.gotoλ(.3))
    await waitForStable(page)
    const box = await diskBox(page), y = Math.round(box.y + box.height / 2)
    const x0 = Math.round(box.x + box.width * .08), x1 = Math.round(box.x + box.width * .92)
    // The point of the tree under the pointer stays under it for the whole drag. Seen through
    // a node: its hyperbolic distance from the pointer's disk position (the tree's point there)
    // never changes, whatever the view and the origin are. The node: the visible one nearest
    // to where the drag begins.
    const probe = ([x, y, id]) => {
        const ht = harness.ht
        const m = document.querySelector('.unitDisc').getScreenCTM().inverse(), p = new DOMPoint(x, y).matrixTransform(m)
        const hd = (a, b) => 2 * Math.atanh(Math.hypot(a.re - b.re, a.im - b.im) / Math.hypot(1 - (a.re * b.re + a.im * b.im), a.re * b.im - a.im * b.re))
        const nodes = ht.unitdisk.cache.unculledNodes.filter(n => !n.isOut)
        let n = id === null ? null : nodes.find(n => n.mergeId === id)
        if (id === null) for (const c of nodes) if (!n || hd(c.cache, { re: p.x, im: p.y }) < hd(n.cache, { re: p.x, im: p.y })) n = c
        const s = ht.state.transformation.state
        return { id: n ? n.mergeId : null, d: n ? hd(n.cache, { re: p.x, im: p.y }) : null, origin: ht.origin.mergeId,
                 absP: Math.hypot(s.P.re, s.P.im), dragging: !!ht.unitdisk.isDraging }
    }
    await page.mouse.move(x0, y)
    const start = await page.evaluate(probe, [x0, y, null])
    await page.mouse.down()
    const seen = []
    for (let i = 1; i <= 24; i++) {
        const px = Math.round(x0 + (x1 - x0) * i / 24)
        await page.mouse.move(px, y)
        await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))
        seen.push(await page.evaluate(probe, [px, y, start.id]))
    }
    await page.mouse.up()
    await waitForStable(page)
    // while the button was down the origin changed (the first one would be at |P| .99 and beyond)
    expect(seen.every(s => s.dragging)).toBe(true)
    expect(new Set(seen.map(s => s.origin)).size).toBeGreaterThan(1)
    for (const s of seen) expect(s.absP, JSON.stringify(s)).toBeLessThan(.9995)
    // the node keeps its distance from the tree's point under the pointer, also over the
    // frames in which the origin changed
    expect(start.d).not.toBeNull()
    for (const s of seen) if (s.d !== null) expect(Math.abs(s.d - start.d), JSON.stringify({ start, s })).toBeLessThan(1e-6)
    expect(seen.filter(s => s.d !== null).length).toBeGreaterThan(20)
    expectNoErrors(errors)
})

// At rest the origin changes after the frame is drawn. Positions computed for another origin
// differ in their last digits, so a frame drawn with the new one would write every position
// into the DOM again for the same picture.
test('an origin change at rest writes nothing: the frame draws what it had, a style frame after it too', async ({ page }) => {
    const errors = collectErrors(page)
    await openTree(page, 'gen=nTree&depth=6&childs=3')
    const r = await page.evaluate(async () => {
        const ht = harness.ht, s = ht.state.transformation.state
        let want = null
        ht.configure({ navigation: { origin: () => want } })
        await ht.api.goto({ re: .35, im: -.2 }, .3)
        // (the frames the animation's end asked for are drawn)
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
        ht.update.transformation()
        // what one frame writes into the svg (the records of that frame alone)
        const svg = document.querySelector('svg')
        const writes = frame => {
            const mo = new MutationObserver(() => {})
            mo.observe(svg, { attributes: true, childList: true, characterData: true, subtree: true })
            frame()
            const n = mo.takeRecords().length
            mo.disconnect()
            return n
        }
        const out = { same: writes(() => ht.update.transformation()) }
        const shown = ht.unitdisk.cache.unculledNodes
        const before = new Map(shown.map(n => [n, [n.cache.re, n.cache.im]]))
        want = ht.unitdisk.cache.centerNode.parent
        out.atRoot = ht.origin === ht.data
        out.change = writes(() => ht.update.transformation())
        out.isOrigin = ht.origin === want
        out.moved = [...before].filter(([n, z]) => n.cache.re !== z[0] || n.cache.im !== z[1]).length
        out.style = writes(() => ht.update.pathes())
        // the nodes the frame showed are placed for the new origin: the view maps them where they are drawn
        let worst = 0
        for (const n of shown) {
            const z = n.layout.z, wr = s.θ.re * z.re - s.θ.im * z.im, wi = s.θ.re * z.im + s.θ.im * z.re
            const Dr = 1 + s.P.re * wr + s.P.im * wi, Di = s.P.re * wi - s.P.im * wr, d2 = Dr * Dr + Di * Di
            const nr = wr + s.P.re, ni = wi + s.P.im
            worst = Math.max(worst, Math.hypot((nr * Dr + ni * Di) / d2 - n.cache.re, (ni * Dr - nr * Di) / d2 - n.cache.im))
        }
        out.visible = shown.length
        out.worst = worst
        return out
    })
    expect(r.visible).toBeGreaterThan(100)
    expect(r.atRoot).toBe(true)
    expect(r.same).toBe(0)                                               // (the write guard: nothing changed)
    expect(r.isOrigin).toBe(true)
    expect(r.change, JSON.stringify(r)).toBe(0)
    expect(r.moved).toBe(0)
    expect(r.style, JSON.stringify(r)).toBe(0)
    expect(r.worst, JSON.stringify(r)).toBeLessThan(1e-12)
    expectNoErrors(errors)
})
