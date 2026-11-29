// Writes playground/app-presets-tree.d3.json: the presets of hypertree-of-life as a tree
// (a data source of playground 2). Each path from the root to a leaf is the composition
// treeOfLife.page gives a page (the app's e2e test presets-copy.spec.mjs checks it); each
// node's href opens playground 2 with exactly the presets on its path (a click on the
// node: interaction.click.action 'link', the entry "on-click open links" this data source loads along,
// test/config.js SOURCES), on the primates fixture (a tree of the Tree of Life), a leaf
// with the page's label size (13 px, settings.labelPx) as an own entry.
//   node playground/app-presets-tree.mjs
import { writeFile } from 'node:fs/promises'

const p = (name, preset, children, options)=> ({ name, preset, options, children })
const leaf = (name, page)=> ({ name, page, adds: 'caption, page' })
const phone = (page, children)=> p('phone', 'treeOfLife.phone', children, { page })

const tree =
    p('defaults', null, [
    p('highlight.cell', 'highlight.cell', [
    p('common', 'treeOfLife.common', [
        p('overview', 'treeOfLife.overview', [
            p('view.disk', 'treeOfLife.view.disk', [
                leaf('mainpage', 'index.html'),
                phone('main', [leaf('mainpage-phone', 'index.html')]),
            ]),
        ]),
        p('clade', 'treeOfLife.clade', [
            p('view.disk', 'treeOfLife.view.disk', [
                leaf('branchpage-disk', 'otol.html'),
                phone('branch', [leaf('branchpage-disk-phone', 'otol.html')]),
            ]),
            p('view.rect', 'treeOfLife.view.rect', [
                leaf('branchpage-rect', 'otol.html'),
                phone('branch', [p('phone.rect', 'treeOfLife.phone.rect', [leaf('branchpage-rect-phone', 'otol.html')])]),
            ]),
            ...['ball', 'glatzhofer', 'band', 'half-band'].map(v =>
                p('view.' + v, 'treeOfLife.view.' + v, [leaf('branchpage-' + v, 'otol.html?view=' + v)])),
        ]),
    ]),
    ]),
    ])

const CAPTION = { name: 'caption', own: true, overlay: { draw: { caption: { px: 13 } } } }
const href = stack => '?' + new URLSearchParams({ file: 'fixtures/primates.d3.json', labels: 'name', stack: JSON.stringify(stack) })
// the node as data: its fields, the href of its path, the children
const out = (n, path)=> {
    const own = n.preset ? [...path, Object.assign({ name: n.preset }, n.options ? { options: n.options } : {})] : path
    const o = { name: n.name }
    if (n.preset) o.preset = n.preset
    if (n.options) o.options = n.options
    if (n.page) { o.page = n.page; o.adds = n.adds }
    o.href = href(n.page ? [...own, CAPTION] : own)
    if (n.children) o.children = n.children.map(c => out(c, own))
    return o
}
const file = new URL('./app-presets-tree.d3.json', import.meta.url)
await writeFile(file, JSON.stringify(out(tree, []), null, 1) + '\n')
console.log('wrote', file.pathname)
