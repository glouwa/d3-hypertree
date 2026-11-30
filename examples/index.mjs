// The library's examples as a playground module (d3-hypertree-playground, its README:
// "Modules"): generated trees and a few files as data sources, and the playground's
// own preset. Generic: nothing of an application. The files are the tests' fixtures
// (test/fixtures, one copy); their paths are relative to test/, as in the tests' URLs.
// Not part of the npm package.

/** The data sources: { value (the data parameter, gen:<name> or file:<path>), label, group, nodes?, doc?, stack? }. */
const sources = [
    { value: 'gen:nTree',    group: 'Generator', label: 'n-ary tree' },
    { value: 'gen:star',     group: 'Generator', label: 'star' },
    { value: 'gen:path',     group: 'Generator', label: 'path' },
    { value: 'gen:deepStar', group: 'Generator', label: 'deep star' },
    { value: 'gen:fan',      group: 'Generator', label: 'fan and binary subtree' },
    { value: 'file:fixtures/flare.csv',          group: 'File', label: 'flare.csv', nodes: 252,
      doc: 'CSV, the classes as dot paths (the Flare hierarchy of the d3 examples)' },
    { value: 'file:fixtures/filesystem.d3.json', group: 'File', label: 'filesystem.d3.json', nodes: 10000,
      doc: 'a made-up file system with sizes; preset infovis.files' },
    // two large real trees, the reference data of tests and the performance suite
    // (test/fixtures/README.md), plain data without presets
    { value: 'file:fixtures/primates.d3.json',    group: 'File', label: 'primates.d3.json', nodes: 1128, doc: 'primates (depth 19)' },
    { value: 'file:fixtures/embryophyta.d3.json', group: 'File', label: 'embryophyta.d3.json', nodes: 45740, doc: 'land plants (depth 88)' },
]

export default {
    name:    'Examples',
    library: true,                 // its presets are listed with the library's
    presets: {
        // fewer emojis (the slowest layer), more nodes, a click centers the node
        playground: {
            doc:   'The playground\'s own settings: more visible nodes (150–750), no emojis (the slowest layer), a click moves the node to the center.',
            build: ()=> ({
                filter:      { culling: { weightFilter: { rangeNodes: { min: 150, max: 750 } } } },
                layers:      { options: { emojis: { invisible: true } } },
                interaction: { click: { action: 'goto' } },
            }),
        },
    },
    sources,
    start: {
        data:  { gen: 'nTree', depth: '8', childs: '2', labels: '1' },
        stack: [[{ name: 'highlight.cell' }, { name: 'highlight.marker' }]],
    },
}
