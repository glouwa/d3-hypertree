import { test, expect } from '@playwright/test'
import fs from 'node:fs'

// What applications use instead of the tree's internals: ht.element, api.setLanguage, the
// generators by what they make; and the internals are not in the type declarations.

const open = async (page, query) => {
    await page.goto('harness.html?' + query)
    await page.waitForFunction(() => window.harness)
    await page.evaluate(() => harness.ready)
}

test('ht.element is the element the tree was created in', async ({ page }) => {
    await open(page, 'gen=data')
    expect(await page.evaluate(() => harness.ht.element === document.querySelector('#tree'))).toBe(true)
})

test('api.setLanguage: another label loader, the tree and the view stay; resolved when the labels are there', async ({ page }) => {
    await open(page, 'gen=data&labels=name')
    const r = await page.evaluate(async () => {
        const ht = harness.ht, root = ht.data, state = ht.state.transformation.state
        ht.configure({ lang: { initBFS: (ht, n) => { n.precalc.label = (ht.langMap && ht.langMap[n.data.name]) || n.data.name } } })
        const before = { label: root.children[0].precalc.label, λ: state.λ, nodes: root.descendants().length }
        await ht.api.setLanguage(ok => setTimeout(() => ok({ a: 'Anton', b: 'Berta' }), 30))
        return { before, label: root.children[0].precalc.label, other: root.children[1].precalc.label, untranslated: root.precalc.label,
                 sameTree: ht.data === root, λ: state.λ, loaderKept: typeof ht.args.lang.loader }
    })
    expect(r.before.label).toBe('a')
    expect([r.label, r.other, r.untranslated]).toEqual(['Anton', 'Berta', 'root'])
    expect(r.sameTree).toBe(true)
    expect(r.λ).toBe(r.before.λ)
    expect(r.loaderKept).toBe('function')
})

test('data.progress: the initialization in steps on later tasks, then done; a language change reports labels', async ({ page }) => {
    await open(page, 'gen=data&labels=name')
    const r = await page.evaluate(async () => {
        const ht = harness.ht, steps = []
        let returned = false
        const progress = (step, i, n) => steps.push([step, i, n, returned])
        // the labels arrive while the tree is still being initialized (after its step 'labels')
        let lang
        const langLoader = ok => { lang = ok }
        const init = ht.api.setModel({
            data: { loader: hyt.generators.nTree(4, 3), progress },
            lang: { loader: langLoader, initBFS: (ht, n) => { n.precalc.label = (ht.langMap && ht.langMap[n.data.name]) || 'none' } },
        })
        returned = true
        await new Promise(ok => { const wait = () => steps.some(s => s[0] === 'zoom') ? ok() : setTimeout(wait, 5); wait() })
        lang({ [ht.data.name]: 'Root' })
        await init
        const rootLabel = ht.data.precalc.label
        const before = steps.length
        await ht.api.setLanguage(ok => setTimeout(() => ok({ [ht.data.name]: 'Wurzel' }), 10))
        return { steps: steps.slice(0, before), lang: steps.slice(before), rootLabel, label: ht.data.precalc.label }
    })
    expect(r.steps.map(s => s[0])).toEqual(['tree', 'weights', 'nodes', 'labels', 'zoom', 'done'])
    expect(r.steps.map(s => s[1])).toEqual([0, 1, 2, 3, 4, 5])
    expect(r.steps.every(s => s[2] === 5)).toBe(true)
    // the steps after the first ran on later tasks (the browser could paint between them)
    expect(r.steps.slice(1).every(s => s[3])).toBe(true)
    expect(r.rootLabel).toBe('Root')                      // the late language map made the labels again
    expect(r.lang.map(s => s[0])).toEqual(['labels', 'done'])
    expect(r.label).toBe('Wurzel')
})

test('generators: each returns a loader for the tree its name says', async ({ page }) => {
    await open(page, 'gen=data')
    const r = await page.evaluate(() => {
        const count = loader => { let n = 0; loader(root => { const walk = d => { n++; (d.children || []).forEach(walk) }; walk(root) }); return n }
        const g = hyt.generators
        return { names: Object.keys(g).sort(), nTree: count(g.nTree(3, 2)), wide: count(g.nTree(2, 5)), star: count(g.star(10)), path: count(g.path(7)), deepStar: count(g.deepStar(3, 4)),
                 defaults: [count(g.nTree()), count(g.star()), count(g.path()), count(g.deepStar())],
                 old: ['nTree', 'star_', 'path_', 'deepStar', 'nTreeAtFirst', 'obj2data', 'code'].filter(n => n in hyt) }
    })
    expect(r.names).toEqual(['deepStar', 'nTree', 'path', 'star'])
    expect(r).toMatchObject({ nTree: 15, wide: 31, star: 10, path: 7, deepStar: 16 })
    expect(r.defaults).toEqual([2047, 250, 50, 125])
    expect(r.old).toEqual([])
})

test('the tree\'s internals are not in its type declarations', () => {
    const d = fs.readFileSync(new URL('../../dist/d/hypertree.d.ts', import.meta.url), 'utf8')
    for (const member of ['unitdisk', 'view_', 'transition', 'layout', 'update', 'modelMeta', 'applyEffects', 'initTree'])
        expect(d, member).not.toMatch(new RegExp(`^\\s+(public |readonly )?${member}\\b`, 'm'))
    for (const member of ['args', 'state', 'provenance', 'data', 'element', 'api', 'configure', 'reconfigure', 'defaultArgs', 'stats', 'initPromise'])
        expect(d, member).toMatch(new RegExp(`^\\s+(get |readonly )?${member}\\b`, 'm'))
})
