// The library's examples as a playground module (d3-hypertree-playground, its README:
// "Modules"): generated trees and two files as data sources, two presets, and the
// named demonstration values of function options. Generic: nothing of an application.
// The test harness registers the presets and the values too (tests name them in their
// stacks). Not part of the npm package.
import * as hyt from 'd3-hypertree'
import { interpolator } from 'd3-hypertree/meta'

/** The data sources: { value (the data parameter, gen:<name> or file:<path>), label, group, nodes?, doc?, stack? }. */
// (a file's path is relative to the library's test folder, as in the tests' URLs)
const sources = [
    { value: 'gen:nTree',    group: 'Generator', label: 'n-ary tree' },
    { value: 'gen:star',     group: 'Generator', label: 'star' },
    { value: 'gen:path',     group: 'Generator', label: 'path' },
    { value: 'gen:deepStar', group: 'Generator', label: 'deep star' },
    { value: 'gen:fan',      group: 'Generator', label: 'fan and binary subtree' },
    { value: 'file:../examples/data/flare.csv',          group: 'File', label: 'flare.csv', nodes: 252,
      doc: 'CSV, the classes as dot paths (the Flare hierarchy of the d3 examples)' },
    { value: 'file:../examples/data/filesystem.d3.json', group: 'File', label: 'filesystem.d3.json', nodes: 10000,
      doc: 'a made-up file system with sizes (data/gen-filesystem.mjs); preset infovis.files' },
    { value: 'file:../examples/data/calltree.d3.json',   group: 'File', label: 'calltree.d3.json', nodes: 2995,
      doc: 'the call tree of five user interactions of d3-hypertree: hover, click goto, pan, pinch, wheel (data/gen-calltree.mjs); preset calltree',
      stack: [[{ name: 'calltree' }], [{ name: 'highlight.cell' }, { name: 'highlight.marker' }]] },
]

const formatBytes = b => {
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let i = 0
    while (b >= 1024 && i < units.length - 1) { b /= 1024; i++ }
    return `${b < 10 && i ? b.toFixed(1) : Math.round(b)} ${units[i]}`
}

/**
 * infovis for a file system tree (nodes with data.size in bytes and data.files, the
 * number of files below; data/filesystem.d3.json): the size as cell color and disk
 * radius, the number of files as link color and width (log scales); folder labels on
 * two lines with their size. Until 2026-11-30 a preset of the library (it is made for
 * one kind of data, so it is an example).
 */
function infovisFiles(o = {}) {
    const yellowToRed = interpolator('YlOrRd')
    const model = hyt.presets['infovis'](Object.assign({
        scale:       'log',
        radiusValue: 'data.size',
        widthValue:  'data.files',
        colorValue:  'data.size',
        colors: {
            cells:  'data.size',
            nodes:  'data.size',
            links:  { value: 'data.files', interpolator: t => yellowToRed(.3 + .7 * t) },
            labels: false,
        },
    }, o))
    model.lang = Object.assign({}, model.lang, { initBFS: (ht, n) => {
        const d = n.data || {}
        n.precalc.label = d.type === 'dir' && typeof d.size === 'number' ? `${d.name}\n${formatBytes(d.size)}` : d.name
    } })
    return model
}

// Named values of function options, by path pattern ('*' matches one segment): what a
// stack entry can name as "@<name>" instead of a constant, a scale or own source
// (d3-hypertree/meta registerNamedValues). Demonstrations of what such a function can do.
const palette = ['#e53935', '#43a047', '#1e88e5', '#fb8c00', '#8e24aa', '#00acc1']
const byDepth = n => palette[((n && n.depth) || 0) % palette.length]
const isLeaf = n => !n.children || !n.children.length
const libNodeRadius = () => hyt.coreDefaults().draw.node.r
const namedValues = {
    'layout.weight': {
        'uniform':     n => 1,
        'leaves':      n => (isLeaf(n) ? 1 : 0),
    },
    'filter.weights.branchWeight': {
        'uniform':     n => 1,
        'height²':     n => (isLeaf(n) ? 1 : n.height * n.height),
    },
    'filter.weights.importance': {
        'shallow first': n => 1 / (n.depth + 1),
        'data.value':    n => (n.data && typeof n.data.value === 'number' ? n.data.value : undefined),
    },
    'draw.node.r': {
        // leaves a constant, inner nodes the library default
        'leaves 0.015':      (ud, n) => (isLeaf(n) ? .015 : libNodeRadius()(ud, n)),
        // inner nodes like the leaves (1.5 × the link width)
        'inner like leaves': (ud, n) => libNodeRadius()(ud, Object.assign({}, n, { children: null })),
    },
    'draw.link.strokeWidth': {
        // (the width in the middle of the disk; toward the rim: shrinkAtRim)
        'thin':  d => .01 * d.precalc.weightScale,
        'by distance only': d => .025,
    },
    'layers.options.*.fill':   { 'by depth': byDepth },
    'layers.options.*.stroke': { 'by depth': byDepth },
    'layers.options.*.color':  { 'by depth': byDepth },
    'layers.options.*.background': { 'root only': n => !n.parent, 'inner nodes': n => !isLeaf(n) },
}

export default {
    name:    'Examples',
    library: true,                 // its presets are listed with the library's
    presets: {
        // fewer emojis (the slowest layer), more nodes, a click centers the node
        playground: {
            doc:   'The playground\'s own settings: more visible nodes (150–750), no emojis (the slowest layer), a click moves the node to the center.',
            build: ()=> ({
                filter:      { nodes: { count: { visibleNodes: { min: 150, max: 750 } } } },
                layers:      { options: { emojis: { hidden: true } } },
                interaction: { click: { action: 'goto' } },
            }),
        },
        'infovis.files': {
            doc:   'A **file system** tree: the size as cell color and node size, the number of files as link width and color, folders labeled with their size. Made for the `filesystem.d3.json` data source.',
            build: infovisFiles,
        },
        calltree: {
            doc:   'A **call tree**: every node labeled with its name (the function), more visible nodes (150–750), a click moves the node to the center. Made for the `calltree.d3.json` data source.',
            build: ()=> ({
                lang:        { initBFS: (ht, n)=> { n.precalc.label = (n.data && n.data.name) || undefined } },
                filter:      { nodes: { count: { visibleNodes: { min: 150, max: 750 } } } },
                interaction: { click: { action: 'goto' } },
            }),
        },
    },
    namedValues,
    sources,
    start: {
        data:  { gen: 'nTree', depth: '8', childs: '2', labels: '1' },
        stack: [[{ name: 'highlight.cell' }, { name: 'highlight.marker' }]],
    },
}
