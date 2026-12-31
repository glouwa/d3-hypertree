import { test, expect } from '@playwright/test'
import { collectErrors, expectNoErrors, openTree, waitForStable, diskBox, expectScene, expectPlausibleScene, S } from './helpers.mjs'

// Configuration options and switchable features. Every option is changed on its
// own against the defaults and checked by state and scene snapshot.

const base = 'gen=nTree&depth=4&childs=3&labels=1&icons=1'
const ALWAYS = ['interaction']

test.describe('each layer on its own', () => {
    // layer names as configured by the default layer set
    const layers = ['background', 'cells', 'culling-r', 'mouse-r', 'λ', '(0,0)',
        'center-node', 'path-arcs', 'link-arcs', 'stem-arc', 'nodes', 'highlight-marker', 'images', 'emoji-backgrounds', 'emojis',
        'labels', 'traces']
    const safe = name => name.replace(/[^a-z0-9-]/gi, c => ({ '(': '', ')': '', ',': '-', 'λ': 'lambda', '𝐖': 'W' })[c] ?? '_')

    test('the default layer set is unchanged', async ({ page }) => {
        await openTree(page, base)
        expect(await page.evaluate(() => harness.layerNames())).toEqual([...layers.slice(0, -1), ...ALWAYS, 'traces'])
    })

    for (const layer of layers) {
        test(`only "${layer}"`, async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, base)
            await page.evaluate(l => harness.showOnly([l, 'interaction', 'interaction']), layer)
            await waitForStable(page)
            const counts = await page.evaluate(() => harness.scene().layers)
            for (const [name, n] of Object.entries(counts)) {
                if (name === layer || ALWAYS.includes(name)) continue
                // every other data-driven layer is empty
                if (!['background', 'λ', '(0,0)', 'stem-arc', 'center-node', 'culling-r', 'mouse-r'].includes(name))
                    expect(n, `${name} must be empty`).toBe(0)
            }
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `only-${safe(layer)}`)
            expectNoErrors(errors)
        })
    }

    // the label layer's other types (its option type): the same labels, placed otherwise
    for (const type of ['labels-force', 'labels-placed']) {
        test(`only "labels" of type ${type}`, async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, `${base}&${S.layers({ labels: { type, hideOnDrag: false } })}`)
            await page.evaluate(() => harness.showOnly(['labels', 'interaction', 'interaction']))
            await waitForStable(page)
            expect(await page.evaluate(() => harness.scene().layers.labels)).toBeGreaterThan(0)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `only-${type}`)
            expectNoErrors(errors)
        })
    }

    test('traces: touch points are drawn while touching', async ({ page, browser }) => {
        const context = await browser.newContext({ viewport: { width: 900, height: 900 }, hasTouch: true, baseURL: test.info().project.use.baseURL })
        const p = await context.newPage()
        const errors = collectErrors(p)
        await openTree(p, `${base}&${S.layers({ traces: { hidden: false, hideOnDrag: false } })}`)
        const box = await diskBox(p)
        const cdp = await context.newCDPSession(p)
        const x = box.x + box.width * 0.6, y = box.y + box.height * 0.45
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] })
        for (let i = 1; i <= 5; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 10, y, id: 0 }] })
            await p.waitForTimeout(16)
        }
        await p.waitForTimeout(100)
        const during = await p.evaluate(() => document.getElementById('traces').querySelectorAll('*').length)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await waitForStable(p)
        const after = await p.evaluate(() => document.getElementById('traces').querySelectorAll('*').length)
        expect(during).toBeGreaterThan(0)
        expect(after).toBe(0)
        expectNoErrors(errors)
        await context.close()
    })
})

test.describe('layer options', () => {
    test('color callbacks: node fill and link stroke', async ({ page }, testInfo) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=6&childs=2&${S.COLORS}`)
        const s = await page.evaluate(() => harness.scene())
        // node circles are only drawn for leaves (all at depth 6 here), so the
        // colors by depth show on the links, which cover every depth
        expect(s.nodes.every(n => n.fill && n.fill.startsWith('rgb'))).toBe(true)
        expect(Object.keys(s.linkColors).length).toBeGreaterThan(1)
        expect(Object.keys(s.linkColors).every(c => c.startsWith('rgb'))).toBe(true)
        await expectScene(page, testInfo, 'colors')
        expectNoErrors(errors)
    })

    // the geodesic (1) and the mirrored arc (−1; the scenes of the former '-' and '+')
    for (const curvature of [-1, 1]) {
        test(`link curvature ${curvature}`, async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, `gen=nTree&depth=6&childs=2&${S.layers({ 'link-arcs': { curvature } })}`)
            const tag = await page.evaluate(() => { const e = document.getElementById('link-arcs').firstElementChild; return e && e.tagName })
            expect(tag).toBe('path')
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `curvature-${curvature < 0 ? 'plus' : 'minus'}`)
            expectNoErrors(errors)
        })
    }

    // the curvature is the constant of the arcs' formula (projection/bend.ts): 1 the
    // hyperbolic geodesic, its middle nearer the center than the chord's; −1 a sphere's
    // great circle, its middle farther out (the links arch outward); the end points stay
    test('link curvature: 1 arcs toward the center, −1 outward like routes over a sphere', async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=6&childs=2`)
        const r = await page.evaluate(() => {
            const shape = k => {
                harness.ht.configure({ draw: { link: { curvature: k } } })
                return [...document.querySelectorAll('#link-arcs path')].map(p => {
                    const L = p.getTotalLength(), a = p.getPointAtLength(0), b = p.getPointAtLength(L), m = p.getPointAtLength(L / 2)
                    return { ends: [a.x, a.y, b.x, b.y].map(v => v.toFixed(4)).join(), out: Math.hypot(m.x, m.y) - Math.hypot((a.x + b.x) / 2, (a.y + b.y) / 2), arc: / A /.test(p.getAttribute('d')) }
                })
            }
            const hyp = shape(1), sph = shape(-1)
            let n = 0, inward = 0, outward = 0, ends = 0
            for (let i = 0; i < hyp.length; i++) {
                if (!hyp[i].arc || !sph[i].arc || Math.abs(hyp[i].out) < 1e-4) continue
                n++
                if (hyp[i].out < 0) inward++
                if (sph[i].out > 0) outward++
                if (hyp[i].ends === sph[i].ends) ends++
            }
            return { n, inward, outward, ends }
        })
        expect(r.n).toBeGreaterThan(10)
        expect(r.inward).toBe(r.n)
        expect(r.outward).toBe(r.n)
        expect(r.ends).toBe(r.n)
        expectNoErrors(errors)
    })

    // Regression: curvature 0 crashed once (the path function was called without `this`).
    test('link curvature 0 draws straight lines', async ({ page }) => {
        const errors = collectErrors(page)
        await page.goto(`harness.html?gen=nTree&depth=6&childs=2&${S.layers({ 'link-arcs': { curvature: 0 } })}`)
        await page.waitForFunction(() => window.harness && harness.ht.data && document.querySelectorAll('#link-arcs path').length > 10)
        const ds = await page.evaluate(() => [...document.querySelectorAll('#link-arcs path')].map(p => p.getAttribute('d')))
        expect(ds.every(d => /^M \S+ \S+ L \S+ \S+$/.test(d))).toBe(true)
        expectNoErrors(errors)
    })

    test('draw.link.curvature 0 straightens both arc layers', async ({ page }) => {
        const errors = collectErrors(page)
        await page.goto(`harness.html?gen=nTree&depth=6&childs=2&${S.draw({ link: { curvature: 0 } })}`)
        await page.waitForFunction(() => window.harness && harness.ht.data && document.querySelectorAll('#link-arcs path').length > 10)
        expect(await page.evaluate(() => [...document.querySelectorAll('#link-arcs path')].some(p => p.getAttribute('d').includes(' A ')))).toBe(false)
        expectNoErrors(errors)
    })

    test('dark theme renders like the light one (coarse image check)', async ({ page }, testInfo) => {
        const errors = collectErrors(page)
        await openTree(page, 'gen=nTree&depth=6&childs=2&theme=dark')
        await expectScene(page, testInfo, 'theme-dark')
        // level 3: coarse image comparison, catches broken CSS or empty renders
        await expect(page).toHaveScreenshot('theme-dark.png', { maxDiffPixelRatio: 0.02, threshold: 0.3 })
        expectNoErrors(errors)
    })
})

test.describe('layout', () => {
    const wedges = [
        ['wedge-right-half', { rootWedge: { orientation: 0, angle: Math.PI } }],
        ['wedge-full', { rootWedge: { orientation: 3 * Math.PI / 2, angle: 2 * Math.PI } }],
        ['wedge-narrow-up', { rootWedge: { orientation: 3 * Math.PI / 2, angle: Math.PI / 2 } }],
    ]
    for (const [name, layout] of wedges) {
        test(`rootWedge ${name}`, async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${S.layout(layout)}`)
            // all children of the root lie within the wedge
            const ok = await page.evaluate(w => harness.ht.data.children.every(c => {
                const a = Math.atan2(c.layout.z.im, c.layout.z.re)
                const d = Math.atan2(Math.sin(a - w.orientation), Math.cos(a - w.orientation))
                return Math.abs(d) <= w.angle / 2 + 1e-6
            }), layout.rootWedge)
            expect(ok).toBe(true)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `layout-${name}`)
            expectNoErrors(errors)
        })
    }

    for (const type of ['berge', 'spiral', 'buchheim', 'unitLines', 'unitVectors']) {
        test(`layout type ${type} (filter off)`, async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            await openTree(page, `gen=nTree&depth=5&childs=2&${S.FILTER_OFF}&${S.layoutType(type)}`)
            expect((await page.evaluate(() => harness.scene())).layers['link-arcs']).toBeGreaterThan(10)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `layout-type-${type}`)
            expectNoErrors(errors)
        })
    }
})

test.describe('presets', () => {
    // the library's presets (generic; the Tree of Life presets live with the application)
    for (const preset of ['defaults', 'infovis', 'infovis.emoji']) {
        test(`preset ${preset}`, async ({ page }, testInfo) => {
            const errors = collectErrors(page)
            const content = preset === 'defaults' ? '' : '&labels=1&icons=1'
            await openTree(page, `gen=nTree&depth=4&childs=3${content}&${S.stack(S.preset(preset))}`)
            expect((await page.evaluate(() => harness.scene())).nodes.length).toBeGreaterThan(5)
            await expectPlausibleScene(page)
            await expectScene(page, testInfo, `preset-${preset}`)
            expectNoErrors(errors)
        })
    }

    test('the presets until v1 are gone; the model overlay of an application replaces them', async ({ page }) => {
        await openTree(page, 'gen=nTree&depth=3&childs=2')
        expect(await page.evaluate(() => Object.keys(hyt.presets).sort())).toEqual(['defaults', 'highlight.cell', 'highlight.marker', 'inertia', 'infovis', 'infovis.emoji', 'renderer.svg', 'renderer.webgl.all', 'renderer.webgl.filtered'])
    })

    // infovis.files on the generated file system (../examples/data/gen-filesystem.mjs): the size
    // as cell color, the number of files as link color, folder labels with their size
    test('infovis.files: size as cell color, number of files as link color', async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `file=../examples/data/filesystem.d3.json&${S.stack(S.preset('infovis.files'))}`)
        await waitForStable(page)
        const r = await page.evaluate(() => {
            const same = (els, key, style) => {   // equal data value -> equal color; how many colors
                const byValue = new Map()
                for (const e of els) {
                    const v = key(e.__data__); if (v === undefined) continue
                    if (!byValue.has(v)) byValue.set(v, new Set())
                    byValue.get(v).add(style(e))
                }
                return { consistent: [...byValue.values()].every(s => s.size === 1), colors: new Set([...byValue.values()].map(s => [...s][0])).size }
            }
            return {
                nodes: harness.ht.data.descendants().length,
                cells: same([...document.querySelectorAll('[id="cells"] polygon')], p => p.data.data.size, e => e.style.fill),
                links: same([...document.querySelectorAll('[id="link-arcs"] > *')], n => n.data.files, e => e.style.stroke),
                folderLabel: harness.ht.data.precalc.label,
            }
        })
        expect(r.nodes).toBe(10000)
        expect(r.cells.consistent).toBe(true)
        expect(r.cells.colors).toBeGreaterThan(20)
        expect(r.links.consistent).toBe(true)
        expect(r.links.colors).toBeGreaterThan(10)
        expect(r.folderLabel).toMatch(/^\/\n\d+(\.\d)? GB$/)
        expectNoErrors(errors)
    })

    // infovis: values mapped with d3-scales to sizes and colors
    test('infovis: own values as size and color of nodes, links, cells and label backgrounds', async ({ page }) => {
        await openTree(page, `gen=nTree&depth=4&childs=3&labels=1&${S.FILTER_OFF}&values=1&${S.stack(S.preset('infovis', { value: 'value', colorValue: 'depth' }))}`)
        await waitForStable(page)
        const r = await page.evaluate(() => {
            const nodes = [...document.querySelectorAll('#nodes circle')]
            const byDepth = {}
            for (const c of nodes) (byDepth[c.__data__.depth] = byDepth[c.__data__.depth] || new Set()).add(c.style.fill)
            return {
                inner: nodes.some(c => c.__data__.children),                              // show: 'all'
                radii: new Set(nodes.map(c => c.getAttribute('r'))).size,                 // radius from the value
                colorsPerDepth: Object.values(byDepth).map(s => s.size),                  // color from the depth
                depthColors: new Set(Object.values(byDepth).map(s => [...s][0])).size,
                links: new Set([...document.querySelectorAll('[id="link-arcs"] > *')].map(l => l.style.stroke)).size,
                cells: [...document.querySelectorAll('[id="cells"] polygon')].filter(p => p.style.fill).length,
                backgrounds: [...document.querySelectorAll('[id="labels"] rect')].filter(r => r.style.fill).length,
            }
        })
        expect(r.inner).toBe(true)
        expect(r.radii).toBeGreaterThan(10)
        expect(r.colorsPerDepth.every(n => n === 1)).toBe(true)
        expect(r.depthColors).toBeGreaterThan(3)
        expect(r.links).toBeGreaterThan(3)
        expect(r.cells).toBeGreaterThan(10)
        expect(r.backgrounds).toBeGreaterThan(3)
    })
})

test.describe('node layer option show', () => {
    const circles = page => page.evaluate(() => [...document.querySelectorAll('#nodes circle')].map(c => c.__data__))
    test('default "leaves": leaves, root and nodes with hidden children only', async ({ page }) => {
        await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`)
        const ds = await page.evaluate(() => [...document.querySelectorAll('#nodes circle')].map(c => !!(c.__data__.children && c.__data__.parent)))
        expect(ds.length).toBeGreaterThan(10)
        expect(ds.some(inner => inner)).toBe(false)
    })
    test('"all": a disk for every visible node, inner nodes included', async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${S.layers({ nodes: { show: 'all' } })}`)
        const r = await page.evaluate(() => ({
            circles: document.querySelectorAll('#nodes circle').length,
            visible: harness.ht.unitdisk.cache.unculledNodes.length,
            inner: [...document.querySelectorAll('#nodes circle')].filter(c => c.__data__.children && c.__data__.parent).length }))
        expect(r.circles).toBe(r.visible)
        expect(r.inner).toBeGreaterThan(10)
        expectNoErrors(errors)
    })
    test('a function chooses the nodes', async ({ page }) => {
        await openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}`)
        await page.evaluate(() => { harness.layer('nodes').args.show = n => n.depth === 3; harness.ht.update.data() })
        await page.waitForTimeout(200)
        expect(await page.evaluate(() => [...new Set([...document.querySelectorAll('#nodes circle')].map(c => c.__data__.depth))])).toEqual([3])
    })
})

// shrinkAtRim (the labels of type labels-fixed and labels-force and the emojis: draw.label): how much
// smaller at the rim, 0 not at all, .5 (the default) half the size, 1 down to nothing like the links;
// times the size bound to the data: a text label's draw.label.fontSize, an emoji's layer option size
test.describe('shrinkAtRim and the size bound to the data', () => {
    // s: a text's scale (its size over the base font); an emoji's size in screen pixels (its bitmap is one em
    // of its own font, drawn with its size in the units of the disk)
    const scales = (page, [layer, force]) => page.evaluate(([layer, force]) => [...document.querySelectorAll(`[id="${layer}"] > text, [id="${layer}"] > image`)]
        .filter(t => t.__data__.forcepoints !== undefined || !force).map(t => {
            const m = /scale\(([^)]+)\)/.exec(t.getAttribute('transform') || '')
            const unit = t.tagName === 'image' ? harness.ht.state.pxPerUnit : 1
            return { s: (m ? +m[1] : 1) * unit, k: t.__data__.distScale, damped: t.__data__.dampedDiskDistScale, root: !t.__data__.parent, depth: t.__data__.depth }
        }), [layer, force])
    // a text's scale is drawn in steps of 1/64 (layers/label-geometry.ts textScale), an emoji's as it is
    const drawn = (title, k) => title === 'emojis' ? k : Math.round(k * 64) / 64
    const open = (page, query, draw, layers) => openTree(page, `gen=nTree&depth=6&childs=2&${S.FILTER_OFF}&${query}`
        + (draw ? `&${S.draw(draw)}` : '')
        + `&${S.layers(layers)}`)
    // [title, layer, query, factor (a text: 1, the base font; an emoji: the emojis layer's default size in pixels), its layer options]
    for (const [title, id, query, factor, base] of [['labels', 'labels', 'labels=1', 1, {}], ['emojis', 'emojis', 'icons=1', 24, {}],
                                                    ['labels-force', 'labels', 'labels=1', 1, { labels: { type: 'labels-force' } }]]) {
        const layer = [id, title === 'labels-force']
        for (const [mode, expected] of [[undefined, t => t.damped], [0, () => 1], [.5, t => t.damped], [.25, t => 1 - .25 * (1 - t.k)], [1, t => t.k]]) {
            test(`${title}: draw.label.shrinkAtRim ${mode === undefined ? 'default (.5)' : mode}`, async ({ page }) => {
                const errors = collectErrors(page)
                await open(page, query, mode !== undefined && { label: { shrinkAtRim: mode } }, base)
                const list = await scales(page, layer)
                expect(list.length).toBeGreaterThan(5)
                for (const t of list) expect(t.s).toBeCloseTo(drawn(title, expected(t) * factor), 6)
                expectNoErrors(errors)
            })
        }
        // the three places: the layer's own over its kind's over draw's; null: nothing own there
        test(`${title}: the more specific place counts (draw, draw.label, the layer)`, async ({ page }) => {
            const errors = collectErrors(page)
            // the kind switched off: draw.shrinkAtRim (here .25)
            await open(page, query, { shrinkAtRim: .25, label: { shrinkAtRim: null } }, base)
            let list = await scales(page, layer)
            expect(list.length).toBeGreaterThan(5)
            for (const t of list) expect(t.s).toBeCloseTo(drawn(title, (1 - .25 * (1 - t.k)) * factor), 6)
            // the layer's own over both
            await open(page, query, { shrinkAtRim: .25, label: { shrinkAtRim: .5 } }, Object.assign({}, base, { [id]: Object.assign({}, base[id], { shrinkAtRim: 1 }) }))
            list = await scales(page, layer)
            expect(list.length).toBeGreaterThan(5)
            for (const t of list) expect(t.s).toBeCloseTo(drawn(title, t.k * factor), 6)
            expectNoErrors(errors)
        })
        // a function of the node gives the number per node; a scale description becomes one
        test(`${title}: shrinkAtRim as a function of the node and as a scale`, async ({ page }) => {
            const errors = collectErrors(page)
            await open(page, query, undefined, base)
            await page.evaluate(() => harness.ht.configure({ draw: { label: { shrinkAtRim: n => n.depth % 2 ? 1 : 0 } } }))
            await waitForStable(page)
            let list = await scales(page, layer)
            expect(list.length).toBeGreaterThan(5)
            expect(new Set(list.map(t => t.depth % 2)).size).toBe(2)
            for (const t of list) expect(t.s).toBeCloseTo(drawn(title, (t.depth % 2 ? t.k : 1) * factor), 6)
            await page.evaluate(() => harness.ht.configure({ draw: { label: { shrinkAtRim: { scale: 'linear', input: 'depth', domain: [0, 6], range: [0, 1], clamp: true } } } }))
            await waitForStable(page)
            list = await scales(page, layer)
            expect(list.length).toBeGreaterThan(5)
            for (const t of list) expect(t.s).toBeCloseTo(drawn(title, (1 - t.depth / 6 * (1 - t.k)) * factor), 6)
            expectNoErrors(errors)
        })
        // an emoji: the layer's option size, a CSS size or a function of the node: the font size it is drawn
        // with, in screen pixels, whatever the label font
        if (title === 'emojis') test(`${title}: the layer's size is the size on the screen, whatever the label font`, async ({ page }) => {
            const errors = collectErrors(page)
            await open(page, query, undefined, { emojis: { shrinkAtRim: 1, size: '36px' } })
            let list = await scales(page, layer)
            expect(list.length).toBeGreaterThan(5)
            for (const t of list) expect(t.s).toBeCloseTo(t.k * 36, 6)
            // measured on the screen, as it would be in the middle: an emoji's ink is about as high as its font size
            const heights = () => page.evaluate(() => [...document.querySelectorAll('[id="emojis"] > image')]
                .map(e => ({ id: e.__data__.mergeId, h: e.getBoundingClientRect().height / e.__data__.distScale })))
            const before = await heights()
            for (const e of before) { expect(e.h).toBeGreaterThan(36 * .9); expect(e.h).toBeLessThan(36 * 1.3) }
            // other label fonts: the same pixels
            for (const font of ['13px', '18px']) {
                await page.evaluate(font => harness.ht.configure({ draw: { label: { fontSize: font } } }), font)
                await waitForStable(page)
                list = await scales(page, layer)
                for (const t of list) expect(t.s).toBeCloseTo(t.k * 36, 6)
                const after = new Map((await heights()).map(e => [e.id, e.h]))
                expect(before.filter(e => after.has(e.id)).length).toBeGreaterThan(5)
                for (const e of before) if (after.has(e.id)) expect(after.get(e.id) / e.h).toBeCloseTo(1, 4)
            }
            // a function of the node
            await page.evaluate(() => harness.ht.configure({ layers: { options: { emojis: { size: n => n.depth % 2 ? '36px' : '27px' } } } }))
            await waitForStable(page)
            list = await scales(page, layer)
            expect(new Set(list.map(t => t.depth % 2)).size).toBe(2)
            for (const t of list) expect(t.s).toBeCloseTo(t.k * (t.depth % 2 ? 36 : 27), 6)
            expectNoErrors(errors)
        })
        // a text label: draw.label.fontSize as a function of the node, relative to the root's
        // size (the base font); the text layers have no scale of their own since 2026-11-29
        else test(`${title}: draw.label.fontSize as a function multiplies the size`, async ({ page }) => {
            await open(page, query, { label: { shrinkAtRim: 1 } }, base)
            await page.evaluate(() => harness.ht.configure({ draw: { label: { fontSize: n => n.parent ? '18px' : '12px' } } }))
            await waitForStable(page)
            const list = (await scales(page, layer)).filter(t => !t.root)
            expect(list.length).toBeGreaterThan(5)
            for (const t of list) expect(t.s).toBeCloseTo(drawn(title, t.k * 1.5 * factor), 6)
        })
    }
})

// shrinkAtRim for what is measured in disk units: the node disks (the scale of their transform) and the links
// and the stem (their width), by draw.shrinkAtRim, draw.node / draw.link .shrinkAtRim and the layer's own; a
// link's width at least draw.link.minStrokeWidth
test.describe('shrinkAtRim: node disks, links and the stem', () => {
    const open = (page, draw, layers, view) => openTree(page, `gen=nTree&depth=5&childs=3&${S.FILTER_OFF}`
        + (view ? `&${S.view(view)}` : '') + (draw ? `&${S.draw(draw)}` : '') + (layers ? `&${S.layers(layers)}` : ''))
    // s: a disk's scale; w: a link's width, w0: its width in the middle; k: distScale, x: the rim value in the disk
    const read = page => page.evaluate(() => {
        const scaleOf = e => { const m = /scale\(([^)]+)\)/.exec(e.getAttribute('transform') || ''); return m ? +m[1] : 1 }
        const width = harness.ht.args.draw.link.strokeWidth, root = harness.ht.data
        const of = e => ({ k: e.__data__.distScale, x: e.__data__.diskDistScale, depth: e.__data__.depth, id: e.__data__.mergeId })
        return {
            nodes: [...document.querySelectorAll('[id="nodes"] circle')].map(e => Object.assign(of(e), { s: scaleOf(e) })),
            links: [...document.querySelectorAll('[id="link-arcs"] path')].map(e => Object.assign(of(e), { w: +e.getAttribute('stroke-width'), w0: width(e.__data__) })),
            stem:  { w: +document.querySelector('[id="stem-link"] path').getAttribute('stroke-width'), w0: width(root), k: root.distScale },
        }
    })
    const some = r => { expect(r.nodes.length).toBeGreaterThan(20); expect(r.links.length).toBeGreaterThan(20) }

    test('default: down to nothing at the rim', async ({ page }) => {
        const errors = collectErrors(page)
        await open(page)
        const r = await read(page)
        some(r)
        expect(Math.min(...r.links.map(l => l.k))).toBeLessThan(.5)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(n.k, 9)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.w0 * l.k, 9)
        expect(r.stem.w).toBeCloseTo(r.stem.w0 * r.stem.k, 9)
        expectNoErrors(errors)
    })
    test('draw.shrinkAtRim 0: no shrinking; a number between: that share', async ({ page }) => {
        await open(page, { shrinkAtRim: 0 })
        let r = await read(page)
        some(r)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(1, 9)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.w0, 9)
        await open(page, { shrinkAtRim: .5 })
        r = await read(page)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(.5 + .5 * n.k, 9)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.w0 * (.5 + .5 * l.k), 9)
    })
    test('the kind over draw, the layer over the kind', async ({ page }) => {
        // the nodes by draw.node, the links by draw
        await open(page, { shrinkAtRim: 1, node: { shrinkAtRim: 0 } })
        let r = await read(page)
        some(r)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(1, 9)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.w0 * l.k, 9)
        // the layers' own: the links by link-arcs, the nodes by nodes; the stem still by draw.link
        await open(page, { node: { shrinkAtRim: 0 }, link: { shrinkAtRim: .5 } }, { 'link-arcs': { shrinkAtRim: 0 }, 'nodes': { shrinkAtRim: 1 } })
        r = await read(page)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(n.k, 9)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.w0, 9)
        expect(r.stem.w).toBeCloseTo(r.stem.w0 * (.5 + .5 * r.stem.k), 9)
    })
    test('a function of the node: some links do not shrink', async ({ page }) => {
        await open(page)
        await page.evaluate(() => harness.ht.configure({ draw: { link: { shrinkAtRim: n => n.depth === 2 ? 0 : 1 } } }))
        await waitForStable(page)
        const r = await read(page)
        some(r)
        expect(r.links.some(l => l.depth === 2)).toBe(true)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.depth === 2 ? l.w0 : l.w0 * l.k, 9)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(n.k, 9)
    })
    test('a function says null for a node: the next place counts for it (a layer names only its exceptions)', async ({ page }) => {
        // the links' layer: depth 2 not at all, the others nothing own → draw.link (.5); the nodes' layer: every
        // second node not at all, the others nothing own → draw.node says nothing either (a function, null) → draw (1)
        await open(page)
        await page.evaluate(() => harness.ht.configure({
            draw: { shrinkAtRim: 1, link: { shrinkAtRim: .5 }, node: { shrinkAtRim: n => null } },
            layers: { options: { 'link-arcs': { shrinkAtRim: n => n.depth === 2 ? 0 : null }, 'nodes': { shrinkAtRim: n => n.mergeId % 2 ? 0 : undefined } } } }))
        await waitForStable(page)
        const r = await read(page)
        some(r)
        expect(r.links.some(l => l.depth === 2)).toBe(true)
        expect(r.nodes.filter(n => n.id % 2).length).toBeGreaterThan(5)
        expect(r.nodes.filter(n => !(n.id % 2)).length).toBeGreaterThan(5)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.depth === 2 ? l.w0 : l.w0 * (.5 + .5 * l.k), 9)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(n.id % 2 ? 1 : n.k, 9)
    })
    test('draw.link.minStrokeWidth holds after the shrinking, for the links and the stem', async ({ page }) => {
        const MIN = .004
        await open(page, { link: { minStrokeWidth: MIN } })
        let r = await read(page)
        some(r)
        expect(r.links.some(l => l.w0 * l.k < MIN)).toBe(true)
        expect(r.links.some(l => l.w0 * l.k > MIN)).toBe(true)
        for (const l of r.links) expect(l.w).toBeCloseTo(Math.max(MIN, l.w0 * l.k), 9)
        // a function of the node; one above every width: the stem takes it too
        await page.evaluate(() => harness.ht.configure({ draw: { link: { minStrokeWidth: n => .1 } } }))
        await waitForStable(page)
        r = await read(page)
        for (const l of r.links) expect(l.w).toBeCloseTo(.1, 9)
        expect(r.stem.w).toBeCloseTo(.1, 9)
    })
    test('another projection: its own scale stays, also without shrinking', async ({ page }) => {
        await open(page, { shrinkAtRim: 0 }, undefined, { projection: { type: 'schwarz-christoffel' } })
        const r = await read(page)
        some(r)
        // (k / x is the rectangle's own scale, its map's at the center: another view unit than the disk's radius)
        expect(r.nodes.every(n => Math.abs(n.k / n.x - 1) > .01)).toBe(true)
        for (const n of r.nodes) expect(n.s).toBeCloseTo(n.k / n.x, 9)
        for (const l of r.links) expect(l.w).toBeCloseTo(l.w0 * l.k / l.x, 9)
    })
})

// filter.labels.quotas: their sum caps the labels, the same for every type of the label layer
const ONLY_AREAS = n => ({ labels: { quotas: { root: { max: 0 }, pinned: { max: 0 }, areas: { max: [n] } } } })
const shownLabels = page => page.evaluate(() => [...document.querySelectorAll('[id="labels"] text')].map(t => t.__data__.mergeId))
for (const type of ['labels-fixed', 'labels-force', 'labels-placed']) {
    test(`label quotas cap the labels: ${type}`, async ({ page }) => {
        const errors = collectErrors(page)
        await openTree(page, `gen=nTree&depth=6&childs=3&labels=1&${S.FILTER_OFF}&${S.layers({ labels: { type, hideOnDrag: false } })}&${S.filter(ONLY_AREAS(3))}`)
        await waitForStable(page)
        const three = (await shownLabels(page)).length
        expect(three).toBeGreaterThan(0)
        expect(three).toBeLessThanOrEqual(3)
        await page.evaluate(f => { harness.ht.configure({ filter: f }); harness.ht.drawDetailFrame() }, ONLY_AREAS(8))
        await expect.poll(async () => (await shownLabels(page)).length).toBeGreaterThan(three)
        expect((await shownLabels(page)).length).toBeLessThanOrEqual(8)
        // the root's quota: its label comes on top
        await page.evaluate(() => { harness.ht.configure({ filter: { labels: { quotas: { root: { max: 1 } } } } }); harness.ht.drawDetailFrame() })
        const root = await page.evaluate(() => harness.ht.data.mergeId)
        await expect.poll(async () => (await shownLabels(page)).includes(root)).toBe(true)
        expect((await shownLabels(page)).length).toBeLessThanOrEqual(9)
        expectNoErrors(errors)
    })
}

// default node radius, relative to the node's link: inner nodes half the link width
// (the disk never sticks out of the link), leaves 1.5 times (disk three times as wide)
test('nodes: default disks, inner nodes as wide as their link, leaves three times', async ({ page }) => {
    const layers = { nodes: { show: 'all' } }
    await openTree(page, `gen=nTree&depth=4&childs=3&${S.FILTER_OFF}&${S.layers(layers)}`)
    await waitForStable(page)
    const r = await page.evaluate(() => {
        const width = new Map([...document.querySelectorAll('[id="link-arcs"] > *')].map(l => [l.__data__, +l.getAttribute('stroke-width')]))
        return [...document.querySelectorAll('#nodes circle')].filter(c => c.__data__.parent && width.has(c.__data__)).map(c => {
            const s = /scale\(([^)]+)\)/.exec(c.getAttribute('transform'))
            const d = c.__data__
            return { leaf: !d.children || !d.children.length, ratio: +c.getAttribute('r') * (s ? +s[1] : 1) / width.get(d) }
        })
    })
    const leaves = r.filter(x => x.leaf), inner = r.filter(x => !x.leaf)
    expect(leaves.length).toBeGreaterThan(20)
    expect(inner.length).toBeGreaterThan(5)
    for (const { ratio } of leaves) expect(ratio).toBeCloseTo(1.5, 3)
    // inner: at most half the link width (lazy nodes are drawn at 80 %)
    for (const { ratio } of inner) { expect(ratio).toBeLessThanOrEqual(0.5001); expect(ratio).toBeGreaterThan(0.39) }
})

// filter.labels.quotas.highlighted / path: the node under the mouse gets a label, then the path
// from it to the root, nearest first, each up to its quota's max on top of the others; a node
// counts in one quota only, so the areas still show their max of the other nodes
test.describe('label quotas: the highlighted node and its path', () => {
    for (const type of ['labels-fixed', 'labels-force']) {
        for (const quota of ['highlighted', 'path']) {
            test(`${type}: ${quota}`, async ({ page }) => {
                const errors = collectErrors(page)
                const quotas = { root: { max: 0 }, pinned: { max: 0 }, highlighted: { max: 1 }, path: { max: quota === 'path' ? 1 : 0 }, areas: { max: [4] } }
                await openTree(page, `gen=nTree&depth=5&childs=3&labels=1&${S.FILTER_OFF}&${S.layers({ labels: { type, hideOnDrag: false } })}&${S.filter({ labels: { quotas } })}`)
                await waitForStable(page)
                const shown = shownLabels
                const before = await shown(page)
                expect(before.length).toBe(4)                   // the areas' max
                // hover a node of depth 3
                const target = await page.evaluate(() => {
                    const n = harness.ht.unitdisk.cache.unculledNodes.find(n => n.depth === 3)
                    const m = document.querySelector('.unitDisc').getScreenCTM()
                    return { id: n.mergeId, path: n.ancestors().map(a => a.mergeId), x: m.a * n.cache.re + m.c * n.cache.im + m.e, y: m.b * n.cache.re + m.d * n.cache.im + m.f }
                })
                await page.mouse.move(target.x + 8, target.y + 8)
                await page.mouse.move(target.x, target.y, { steps: 3 })
                await page.waitForFunction(id => harness.ht.data.descendants().find(n => n.mergeId === id).highlighted, target.id)
                await expect.poll(async () => (await shown(page)).includes(target.id)).toBe(true)
                // the highlighted node (and its parent) on top of the areas' four
                const extra = quota === 'path' ? target.path.slice(0, 2) : target.path.slice(0, 1)
                await expect.poll(async () => (await shown(page)).length).toBe(4 + extra.length)
                const ids = await shown(page)
                expect(ids).toEqual(expect.arrayContaining(extra))
                // the path is asked for only with its quota
                if (quota === 'highlighted') expect(ids.filter(id => target.path.slice(1, 3).includes(id) && !before.includes(id))).toEqual([])
                // the mouse leaves: back to the others
                await page.mouse.move(2, 2)
                await expect.poll(async () => [...(await shown(page))].sort()).toEqual([...before].sort())
                expectNoErrors(errors)
            })
        }
    }
})
