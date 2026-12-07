// The schema of the result tables: the groups (one markdown table each), their row
// label and metric columns. The three result files (longterm, last-commit, last-run)
// and compare.mjs share it. A metric cell holds { n, mean, sd, values }.
export const GROUPS = [
    { key: 'load', title: 'Load (data, layout, first frame)', rowLabel: 'tree, mode', metrics: [
        { key: 'readyMs',  label: 'ready ms', digits: 0 },
        { key: 'nodes',    label: 'nodes', digits: 0 },
        { key: 'visible',  label: 'visible nodes', digits: 0 },
    ] },
    { key: 'idle', title: 'Idle (3 s standing still)', rowLabel: 'tree, mode', metrics: [
        { key: 'frames',   label: 'frames', digits: 1 },
        { key: 'mainMs',   label: 'main thread ms', digits: 0 },
    ] },
    { key: 'drag', title: 'Drag (61 pointer steps)', rowLabel: 'tree, mode', metrics: [
        { key: 'mainPerStep', label: 'main thread ms/step', digits: 1 },
        { key: 'fps',         label: 'frames/sec (JS of the median frame)', digits: 0 },
        { key: 'filterMs',    label: 'filter ms/frame', digits: 1 },
        { key: 'frames',      label: 'frames during', digits: 0 },
        { key: 'visible',     label: 'visible nodes', digits: 0 },
        // (2026-12-02, lib.mjs gestureStats)
        { key: 'p95Ms',       label: 'JS ms of the p95 frame', digits: 1 },
        { key: 'usPerNode',   label: 'JS µs per visible node and frame', digits: 1 },
        { key: 'rafP95',      label: 'displayed: frame interval p95 ms', digits: 1 },
        { key: 'jank',        label: 'displayed: intervals > 33 ms', digits: 1 },
        { key: 'heapMB',      label: 'heap growth MB', digits: 1 },
    ] },
    { key: 'dragParts', title: 'Drag: the parts of a moving frame (median JS ms)', rowLabel: 'tree, mode', metrics: [
        { key: 'pathMs',    label: 'filter: path to the center', digits: 2 },
        { key: 'selectMs',  label: 'filter: selection walk', digits: 2 },
        { key: 'projectMs', label: 'filter: projection, groups', digits: 2 },
        { key: 'labelsMs',  label: 'filter: labels, voronoi, images', digits: 2 },
        { key: 'layersMs',  label: 'layers (SVG updates, WebGL batch)', digits: 2 },
        // the walk's counts (culling.ts; since 2026-12-02)
        { key: 'visited',   label: 'filter: nodes the walk looked at', digits: 0 },
        { key: 'skipped',   label: 'filter: of those dropped without transformation', digits: 0 },
    ] },
    { key: 'afterDrag', title: 'After the drag (4 s)', rowLabel: 'tree, mode', metrics: [
        { key: 'frames',   label: 'frames', digits: 1 },
        { key: 'mainMs',   label: 'main thread ms', digits: 0 },
        { key: 'lastAt',   label: 'last frame at ms', digits: 0 },
    ] },
    { key: 'wheel', title: 'Wheel zoom (20 steps, desktop) and the 4 s after', rowLabel: 'tree, mode', metrics: [
        { key: 'mainPerStep',  label: 'main thread ms/step', digits: 1 },
        { key: 'framesDuring', label: 'frames during', digits: 0 },
        { key: 'framesAfter',  label: 'frames after', digits: 1 },
        { key: 'mainAfterMs',  label: 'main thread after ms', digits: 0 },
    ] },
    { key: 'pinch', title: 'Pinch (50 touch steps, slow mode)', rowLabel: 'tree, mode', metrics: [
        { key: 'mainPerStep', label: 'main thread ms/step', digits: 1 },
        { key: 'fps',         label: 'frames/sec (JS of the median frame)', digits: 0 },
        { key: 'frames',      label: 'frames during', digits: 0 },
        { key: 'p95Ms',       label: 'JS ms of the p95 frame', digits: 1 },
        { key: 'rafP95',      label: 'displayed: frame interval p95 ms', digits: 1 },
        { key: 'jank',        label: 'displayed: intervals > 33 ms', digits: 1 },
    ] },
    { key: 'hover', title: 'Hover sweep (40 mouse positions, desktop)', rowLabel: 'tree, mode', metrics: [
        { key: 'mainPerStep',  label: 'main thread ms/position', digits: 1 },
        { key: 'fps',          label: 'frames/sec (JS of the median style frame)', digits: 0 },
        { key: 'styleFrames',  label: 'style frames', digits: 0 },
    ] },
    { key: 'layers', title: 'Layers: frames/sec each layer alone would allow during the drag (from its median ms per moving frame)', rowLabel: 'tree, mode, layer', metrics: [
        { key: 'fps', label: 'frames/sec if only this layer ran (1000 / its ms per frame)', digits: 0 },
    ] },
    { key: 'features', title: 'Features: a drag with one option changed (URL parameter or ht.configure after the load)', rowLabel: 'tree, mode, variant', metrics: [
        { key: 'mainPerStep', label: 'main thread ms/step', digits: 1 },
        { key: 'fps',         label: 'frames/sec (JS of the median frame)', digits: 0 },
        { key: 'frames',      label: 'frames during', digits: 0 },
        { key: 'visible',     label: 'visible nodes', digits: 0 },
        { key: 'usPerNode',   label: 'JS µs per visible node and frame', digits: 1 },
        { key: 'rafP95',      label: 'displayed: frame interval p95 ms', digits: 1 },
        { key: 'gpuMs',       label: 'GPU ms/frame (WebGL)', digits: 2 },
    ] },
    { key: 'presets', title: 'Presets: a drag with a library preset applied', rowLabel: 'tree, mode, preset', metrics: [
        { key: 'readyMs',     label: 'ready ms', digits: 0 },
        { key: 'mainPerStep', label: 'main thread ms/step', digits: 1 },
        { key: 'fps',         label: 'frames/sec (JS of the median frame)', digits: 0 },
        { key: 'visible',     label: 'visible nodes', digits: 0 },
        { key: 'usPerNode',   label: 'JS µs per visible node and frame', digits: 1 },
        { key: 'rafP95',      label: 'displayed: frame interval p95 ms', digits: 1 },
        { key: 'gpuMs',       label: 'GPU ms/frame (WebGL)', digits: 2 },
    ] },
]

// the layers reported (in this order); others are added when they cost something
export const LAYERS = ['cells', 'link-arcs', 'nodes', 'labels-force', 'labels-placed', 'labels', 'emojis', 'emoji-backgrounds', 'highlight-marker', 'path-arcs', 'symbols']

// the stack of the harness (test/config.js) as a URL parameter: own entries, presets
const stack = (...entries) => 'stack=' + encodeURIComponent(JSON.stringify(entries))
const own = (name, overlay) => ({ name, own: true, overlay })
const projection = p => stack(own('view', { view: { projection: p } }))

// the feature variants: `query` adds URL parameters of the harness (data parameters
// or the stack), otherwise the object is a model overlay for ht.configure after the load
export const FEATURES = {
    base:             null,
    rectangle:        { query: projection('schwarz-christoffel') },
    halfplane:        { query: projection('cayley') },
    glatzhofer:       { query: projection('glatzhofer') },
    band:             { query: projection('band') },
    halfBand:         { query: projection('half-band') },
    icons:            { query: 'icons=1' },
    multiline:        { query: 'multiline=1' },
    filterOff:        { query: stack(own('filter off', { filter: { culling: { radius: 1, count: { alpha: 2, visibleNodes: { min: 1e9, max: 1e10 } } } } })) },
    weightUniform:    { query: stack(own('weight uniform', { filter: { weights: { subtree: '@uniform' } } })) },
    colors:           { query: stack(own('colors', { layers: { options: { 'nodes': { fill: '@by depth' }, 'link-arcs': { stroke: '@by depth' } } } })) },
    noCells:          { layers: { options: { cells: { hidden: true } } } },
    cellsHideOnDrag:  { layers: { options: { cells: { hideOnDrag: true } } } },
    noLabels:         { layers: { options: { 'labels-force': { hidden: true }, 'labels-placed': { hidden: true }, labels: { hidden: true } } } },
    labelsPlaced:     { layers: { options: { 'labels-force': { hidden: true }, 'labels-placed': { hidden: false, hideOnDrag: false } } } },
    labelsPlain:      { layers: { options: { 'labels-force': { hidden: true }, labels: { hidden: false, hideOnDrag: false } } } },
    noHighlight:      { interaction: { highlight: { node: 'none' } } },
    noMarker:         { layers: { options: { 'highlight-marker': { hidden: true } } } },
    noKeepInView:     { navigation: { bounds: { keepTreeInView: false } } },
    // the layout's origin kept at the root (navigation.origin; base: it follows the middle
    // of the view): what the origin's changes cost, against the coordinates of before
    originRoot:       { navigation: { origin: 'root' } },
    straightLinks:    { layers: { options: { 'link-arcs': { curvature: 0 }, 'path-arcs': { curvature: 0 } } } },
    noNodes:          { layers: { options: { nodes: { hidden: true } } } },
    noLinks:          { layers: { options: { 'link-arcs': { hidden: true } } } },
    // the WebGL renderer (view.renderer, docs/dev/rendering/WEBGL-RENDERER.md; 2026-12-02): the
    // filtered nodes on the canvas, and the whole tree on the GPU
    webgl:            { query: stack(own('webgl', { view: { renderer: 'webgl' } })) },
    webglAll:         { query: stack(own('webgl all', { view: { renderer: 'webgl', webgl: { nodes: 'all' } } })) },
}

// the library's presets (src/config/presets.ts): a stack entry each; `url` replaces
// the tree (infovis.files needs the file system fixture). The rows are named after the
// presets (2026-11-29 renamed: infovisEmoji, infovisFiles, highlightCell, highlightDisk)
export const PRESETS = {
    'infovis':          { query: stack({ name: 'infovis' }) + '&values=1' },
    'infovis.emoji':    { query: stack({ name: 'infovis.emoji' }) + '&values=1' },
    'infovis.files':    { url: 'file=../examples/data/filesystem.d3.json&' + stack({ name: 'infovis.files' }) },
    'highlight.cell':   { query: stack({ name: 'highlight.cell' }) },
    'highlight.marker': { query: stack({ name: 'highlight.marker' }) },
}
