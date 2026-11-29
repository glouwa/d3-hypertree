// Descriptors of the d3-hypertree options, the named function values and the scale
// specs: what kind of value an option takes, its bounds and a short documentation
// (docs/dev/PLAYGROUND.md, section 3). The playground builds its controls from them;
// test/config.js resolves the modes of function options with them (resolveNamed).
//
// when(model, layer): whether the option takes effect in the model (the playground
// disables its control otherwise, with `note` as the reason); layer(name) gives a
// layer's effective options. A layer option's when(model, args, layer) gets the
// layer's own options too.
//
// They live here and not in the library because no application needs them at
// runtime. A test (tests/options.spec.mjs) keeps them complete: every default of the
// library has a descriptor, every descriptor describes an existing option.
//
// Needs the globals hyt (../dist/d3-hypertree.js) and d3 (the interpolators of the
// scale specs; ../node_modules/d3/dist/d3.min.js), loaded before.
(function () {
    'use strict'
    const π = Math.PI
    const stateDisplay = { kind: 'enum', values: ['path', 'node', 'none'],
                           valueDocs: { path: 'the path from the node to the root', node: 'the node only', none: 'not at all' } }
    const curvature = { kind: 'number', min: -20, max: 20, step: .1 }
    // conditions shared by several options
    const weightFilterOn = m => !!m.filter.culling.weightFilter
    const highlighting = m => m.interaction.highlight.node !== 'none'
    const selecting = m => m.interaction.selection.mode !== 'none'
    const projectionIs = (m, ...kinds) => kinds.includes(m.view.projection.type)
    const CLIP_CIRCLE = ['poincare', 'klein', 'equal-area', 'equidistant', 'stretch']   // the projections that clip with clipRadius

    // ---------------------------------------------------------------------------------
    // the core options, by path (the longest described prefix of a path describes it)
    //
    // typed options (config/typed.ts: { type, ...members }): kind 'typed' at the option's
    // path with a doc per type (types); the members every type has as path.member, a
    // type's own members as path@type.member (their defaults in the type's class)

    const options = {
        'lang.map':                 { kind: 'object',   doc: 'Labels by node name: the base of the language map.\n\nThe loader\'s labels (`lang.loader`) go over it.' },
        'data.iconmap':             { kind: 'object',   doc: 'An emoji per node name (or id), applied once when the tree is initialized.' },
        'data.loader':              { kind: 'callback', doc: 'Loads the data and calls back with a d3 hierarchy.\n\nReady-made: `loaders.fromData`, `loaders.fromFile`, the generators.' },
        'lang.loader':              { kind: 'callback', doc: 'Loads the language map (node name → text) and calls back with it.\n\n`lang.initBFS` turns it into the labels.' },
        'data.initBFS':             { kind: 'callback', doc: 'Called for every node after loading: sets what the node shows besides its label, e.g. `precalc.icon`, `imageHref`, `clickable`, its cell.' },
        'lang.initBFS':             { kind: 'callback', doc: 'Called for every node after both loaders, and again on a language change: sets `precalc.label` and `precalc.wiki`.' },

        'layout':                   { kind: 'typed', doc: 'The layout: where the nodes go in the disk.\n\nA switch of the type keeps the old type\'s values in `layout.inactive` and brings them back when you switch back ("show inactive" shows them). `weight`, `childOrder` and `rootWedge` belong to every type.',
                                      types: {
                                          berge:       '**Bergé** (default): each child gets a part of its parent\'s wedge by its weight, every link has the length λ. The only layout that suits the weight filter.',
                                          buchheim:    '**Tidy tree** (Buchheim, d3.tree) in the root wedge: the levels on rings of depth × λ.',
                                          spiral:      '**Spiral**: the nodes on a spiral, independent of λ.',
                                          unitLines:   '**Unit lines**: a test layout, the nodes on straight lines.',
                                          unitVectors: '**Unit vectors**: a test layout, the children on the four unit directions.' } },
        'layout.weight':            { kind: 'function', returns: 'number', doc: 'The layout weight of a node. Summed over the subtree, it is the subtree\'s share of its parent\'s wedge.\n\nDefault: leaves `1`, inner nodes `0` (a subtree takes the room of its leaves).' },
        'layout.childOrder':        { kind: 'enum', values: ['data', 'balanced', 'alternating'], doc: 'The order of the children in their wedge.',
                                      valueDocs: { data: 'as in the data', balanced: 'the heaviest child in the middle, the others on the lighter side: the heaviest path runs straight, like a spruce', alternating: 'as in the data, reversed on every second level (even heights)' } },
        'layout@berge.multirow':    { kind: 'boolean', doc: 'Many leaf children of a node in several rows, a staircase.\n\nThe node then needs only the angle of its columns, and a big fan no longer squeezes its siblings. Off: one row, every leaf its own angle. Try it with the star generator.' },
        'layout@berge.rootLinkLength': { kind: 'number', min: .01, max: 1, step: .01, nullable: true, doc: 'Shorter links near the root: the root\'s children get this part of a link length, the leaves a whole one, linear in between.\n\nOff: the root\'s children `rootChildLength` (default half), all other links whole. The Tree of Life\'s rectangle view uses `.1`.' },
        'layout@berge.rootChildLength': { kind: 'number', min: .05, max: 1, step: .05, doc: 'The link length of the root\'s children, as a share of λ, when `rootLinkLength` is off.\n\nDefault `.5`: the root\'s children half as far, the rest of the tree gets more room.' },
        'layout@berge.linkDecay':   { kind: 'number', min: .5, max: 1.5, step: .01, doc: 'The link length changes by this factor per level: a link at depth `d` is `λ × linkDecay^(d−1)` long (times `rootLinkLength`\'s factor).\n\n- `1` (default): every link λ, as before\n- below `1`: deeper links shorter, the subtrees more compact toward the rim\n- above `1`: deeper links longer, the tree reaches the rim sooner' },
        'layout@berge.fanStep':     { kind: 'number', min: 0, max: .5, step: .01, doc: 'The step of the staircase of many leaf children (`multirow`): each further row this many link lengths further out.' },
        'layout@berge.fanMin':      { kind: 'number', min: 2, max: 50, step: 1, doc: 'From this many leaf children on, a node\'s leaves form a staircase (`multirow`); fewer stay in one row.' },
        'layout@berge.fanRunDivisor': { kind: 'number', min: .5, max: 8, step: .1, doc: 'How many leaves go into one column of the staircase: `k / ln k / fanRunDivisor` of `k` leaf children.\n\nLarger: shorter columns, more of them (a wider fan); smaller: longer columns (a deeper fan).' },
        'layout@buchheim.cousinSeparation': { kind: 'number', min: 1, max: 4, step: .1, doc: 'The gap between neighboring subtrees with different parents, in siblings\' gaps (siblings have `1`).' },
        'layout@buchheim.depthDivides': { kind: 'boolean', doc: 'The gaps divided by the depth (the radial variant): the deep levels, which have more room on their larger rings, get narrower gaps.\n\nOff: the same gaps on every ring.' },
        'layout@spiral.nodesPerTurn': { kind: 'number', min: 4, max: 200, step: 1, doc: 'How many nodes make one turn of the spiral.' },
        'layout@spiral.zoom':       { kind: 'boolean', doc: 'The spiral follows the zoom λ: node `i` at the hyperbolic radius `λ × √i` (the area per node about constant).\n\nOff (default): a fixed spiral, `r = 2^(i/n) − 1`, the wheel changes nothing.' },
        'navigation.start':         { kind: 'typed', doc: 'Where the tree starts.\n\nWith a start view (`overview`, `view`) the tree zooms up to it and moves there; `api.gotoStart()` goes back, e.g. for a home button. A switch of the type keeps the other type\'s values.',
                                      types: {
                                          fit:      '**Fit** (default): the tree as loaded, its outermost visible node within `size` of the disk radius, the root at `position`. No animation.',
                                          overview: '**Overview** (`api.overview()`): the root at the bottom, the main branchings in the middle, the branches filling the disk.',
                                          view:     '**View**: a given view `{ P, λ }`.' } },
        'navigation.start@fit.size':     { kind: 'number', min: .3, max: 1, step: .01, doc: 'The start zoom: the outermost visible node lies within this part of the disk radius.' },
        'navigation.start@fit.position': { kind: 'point', min: -.9, max: .9, step: .01, nullable: true, doc: 'The translation at the start: where the root sits in the disk, e.g. `{ re: 0, im: .5 }`.\n\nOff: the root in the center.' },
        'navigation.start@view.P':       { kind: 'point', min: -.95, max: .95, step: .005, doc: 'The translation of the start view: where the root sits in the disk.' },
        'navigation.start@view.λ':       { kind: 'number', min: .001, max: 1, step: .0005, doc: 'The zoom of the start view: the link length λ.' },
        'layout.rootWedge.orientation': { kind: 'angle', min: 0, max: 2 * π, step: π / 180, doc: 'The direction of the root wedge: where the root\'s children go.' },
        'layout.rootWedge.angle':   { kind: 'angle', min: π / 18, max: 2 * π, step: π / 180, doc: 'The opening angle of the root wedge. The gap opposite is where the stem goes.' },

        'filter.culling.radius':     { kind: 'number', min: .5, max: 1, step: .01, doc: 'Nodes beyond this radius of the disk are hidden.' },
        'filter.culling.weightFilter':      { kind: 'object', nullable: true, doc: 'The weight filter: the number of visible nodes decides what is drawn, the lightest subtrees are hidden first.\n\nOff: every node within `culling.radius` is visible (fine for small trees; large trees get slow).' },
        'filter.culling.weightFilter.weight': { kind: 'function', returns: 'number', when: weightFilterOn, note: 'the weight filter is off', doc: 'The culling weight of a node, summed over the subtree: the lighter, the earlier hidden.\n\nDefault: leaves `1`, inner nodes `height²`.' },
        'filter.culling.weightFilter.rangeNodes': { kind: 'range', min: 0, max: 5000, step: 10, when: weightFilterOn, note: 'the weight filter is off', doc: 'The number of visible nodes the filter aims at: above `max` it hides more, below `min` it shows more.\n\nThe filter adapts its threshold a little on every update, so the visible set settles over a few frames.' },
        'filter.culling.weightFilter.alpha': { kind: 'number', min: 1.001, max: 2, step: .005, when: weightFilterOn, note: 'the weight filter is off', doc: 'How fast the filter adapts its weight threshold per update: the factor of one step.' },
        'filter.focus.extension':    { kind: 'number', min: .5, max: 4, step: .05, when: weightFilterOn, note: 'the weight filter is off: nothing is hidden anyway', doc: 'The focus circle grows with the zoom: its radius is `min(λ × extension, maxRadius)`. Inside it the filter hides nothing.\n\nLayers › Indicators › `focus-r` draws it.' },
        'filter.focus.maxRadius':    { kind: 'number', min: .1, max: .99, step: .01, when: weightFilterOn, note: 'the weight filter is off: nothing is hidden anyway', doc: 'The largest radius of the focus circle.' },
        'filter.labels.score':        { kind: 'function', returns: 'number', nullable: true, doc: 'The score of a node when the label layers choose which nodes get a label (times `distScale^centerDistance`).\n\nOff: the subtree weight.' },
        'filter.labels.rings':        { kind: 'object', nullable: true, members: {
                                          bounds: { kind: 'numbers', min: 0, max: 1, step: .05, doc: 'The rings\' outer bounds, ascending (`r`: 0 center, 1 rim), e.g. `[.5, .75, .9]`.' },
                                          max:    { kind: 'numbers', min: 0, max: 1000, step: 1, doc: 'The labels per ring, one more than `bounds` (the last ring beyond the last bound), e.g. `[1000, 1000, 2, 1]`.' } },
                                      doc: '**Experimental.** At most `max[i]` labels of the hover path per ring of the distance from the center of the view, the most important first.\n\nE.g. `{ bounds: [.5, .75, .9], max: [Infinity, Infinity, 2, 1] }`. Off: no limit.' },
        'filter.relatedness':         { kind: 'object', nullable: true, members: {
                                          up:           { kind: 'numbers', min: 0, max: 1, step: .05, doc: 'The factor of a branch by how many levels above the reference it leaves the path: `0` the path itself, `1` siblings, `2` cousins, …' },
                                          beyond:       { kind: 'number', min: 0, max: 1, step: .05, doc: 'Beyond the `up` table: its last value × `beyond` per further level.' },
                                          min:          { kind: 'number', min: 0, max: 1, step: .005, doc: 'The floor: far relatives get less likely, never impossible.' },
                                          below:        { kind: 'numbers', min: 0, max: 10, step: .1, doc: 'The reference\'s subtree by levels: the reference, its children, grandchildren, … (deeper: 1). Not with `boostRadius`.' },
                                          boost:        { kind: 'number', min: 1, max: 10, step: .1, doc: 'With `boostRadius`: the reference\'s subtree × `boost` in the middle of the view, fading to × 1 at `boostRadius`.' },
                                          boostRadius:  { kind: 'number', min: 0, max: 1, step: .05, doc: 'The boost by the distance from the center of the view instead of by levels, e.g. `.5`.' },
                                          reference:    { kind: 'enum', values: ['center', 'middle'], doc: 'What the relation is measured from.',
                                                          valueDocs: { center: 'the center node', middle: 'the common ancestor of the visible nodes within `middleRadius` (steadier)' } },
                                          middleRadius: { kind: 'number', min: .1, max: 1, step: .05, doc: 'For `reference: middle`: the radius of the nodes whose common ancestor counts (default `.5`).' },
                                          named:        { kind: 'boolean', doc: '`up` counts only the named levels: for trees with many unnamed levels, like the Open Tree.' },
                                          culling:      { kind: 'boolean', doc: 'The culling weight × the factor.' },
                                          labels:       { kind: 'boolean', doc: 'The label score × the factor.' },
                                          ancestors:    { kind: 'boolean', doc: 'The labels of the reference\'s ancestors weakened too (the culling keeps the path).' } },
                                      doc: '**Experimental.** The culling weight and the label score × a factor by the relation in the tree to the middle of the view (its common ancestor, or the center node).\n\nThe app uses `{ up: [1, .8, .6, .4], beyond: .3, min: .05, below: [1], boost: 2, boostRadius: .5, reference: \'middle\', named: true, culling: true, labels: true, ancestors: true }`. Off: no factor.' },
        'filter.labels.centerDistance':     { kind: 'number', min: 0, max: 4, step: .25, doc: 'How much the distance from the center of the view lowers the label score: `score × distScale^centerDistance`.\n\n- `distScale = √(1 − r²)`, `r` the distance from the center of the disk (0 center, 1 rim); the center of the view is a point of the picture, not the center node\n- `2` (default): heavy nodes near the center first\n- `0`: the score alone, more labels at the rim' },

        'view.projection':      { kind: 'typed',
                                      types: {
                                          poincare:              '**Disk** (Poincaré).',
                                          cayley:                '**Half-plane** (Cayley transform): the disk\'s rim becomes the top edge, the gap of the root wedge goes to infinity below, links are arcs centered on the edge.',
                                          'schwarz-christoffel': '**Rectangle**, the conformal image of the whole disk: the rim becomes the rectangle\'s edge, every node and the path to the root stay in the picture, the aspect ratio follows the element.',
                                          glatzhofer:            '**Compressed half-plane**: the half-plane squeezed into the rectangle with a tanh, the rim on the top edge only, the gap of the root wedge on the other three; every node in the picture, the stem to the bottom middle.',
                                          band:                  '**Band** (strip): the half-plane under the complex logarithm, a horizontal strip, the rim on its top and bottom edges, the gap at the left end, the stem along the axis. Conformal, infinitely long.',
                                          'half-band':           '**Half band**: the half-plane under arccosh, the strip closed at the right end, the rim on its top, bottom and right edges, the gap at the open left end. Conformal.',
                                          klein:                 '**Klein disk**: geodesics are straight lines (Beltrami–Klein).',
                                          'equal-area':          '**Ball** (equal-area disk): drawn area = hyperbolic area for small areas, saturating at the rim; more room toward the rim than the Poincaré disk.',
                                          equidistant:           '**Equidistant disk**: the hyperbolic distance from the center halved, more context at the rim.',
                                          gans:                  '**Gans plane**: the orthographic image of the hyperboloid, unbounded.',
                                          stretch:               '**Stretched disk**: the disk stretched to an ellipse that fills the box.',
                                          squircle:              '**Squircle**: a rectangle with the rim on all four edges (elliptic grid map, not conformal).',
                                          sector:                '**Sector**: a 120° wedge, the root at the apex (conformal).' },
                                      doc: 'How the hyperbolic plane is drawn on the screen.\n\nLayout, filter and navigation stay the same; nodes stay circles. The last seven are closed-form maps (`projection/euclidean.ts`). An own `Projection` object can be the type too.' },
        'view.growth':          { kind: 'enum', values: ['up', 'down', 'left', 'right'], nullable: true, doc: 'The screen direction the tree grows in from the root (the stem opposite): the whole view turned.\n\nOff: as the projection draws it, up (the band and the half band to the right).' },
        'view.diskSize':        { kind: 'number', min: .5, max: 1.5, step: .01, when: m => !projectionIs(m, 'cayley'), note: 'the half-plane view has a fixed scale', doc: 'The diameter of the disk in the square view (default `.96`); above `1` it reaches beyond the view.' },
        'layers.stack':          { kind: 'layers', doc: 'The layers in drawing order: specs `{ type, name, data, options }`, or the name of a default layer.' },
        'layers.options':    { kind: 'object', doc: 'The options of each layer, by layer name, over the specs\' options. The layer types describe them.' },
        'view.clipRadius':      { kind: 'number', min: .5, max: 1.5, step: .01, when: m => projectionIs(m, ...CLIP_CIRCLE), note: 'this projection clips with its own shape', doc: 'The radius of the circle the disk is clipped to.' },
        'draw.node.radius':      { kind: 'function', returns: 'number', min: .002, max: .06, step: .001, doc: 'The radius of a node\'s disk.\n\nDefault: relative to the width of its link, leaves `1.5 ×` (a disk three times as wide), inner nodes `.5 ×` (never wider than the link; shown with nodes › show all).' },
        'draw.node.scale':       { kind: 'function', returns: 'number', min: .1, max: 3, step: .05, doc: 'The scale of a node\'s disk.\n\nDefault: the display scale `distScale`, `.8 ×` for nodes with hidden children.' },
        'draw.node.filter':      { kind: 'function', returns: 'boolean', when: (m, layer) => layer('nodes').show !== 'all', note: 'the nodes layer shows all nodes', doc: 'Which nodes get a disk when the nodes layer shows "leaves".\n\nDefault: leaves, the root and nodes with hidden children.' },
        'draw.link.width':       { kind: 'function', returns: 'number', min: .0005, max: .03, step: .0005, doc: 'The width of a link.\n\nDefault: `.025 × distScale × weightScale` (thinner toward the rim and for small subtrees).' },
        'draw.link.curvature':   Object.assign({ doc: 'The curvature of links, paths and the stem: the constant in the formula of the arcs. A layer can override it.\n\n- `1` (default): the hyperbolic geodesic, arcs orthogonal to the rim\n- `0`: straight\n- `-1`: a great circle of a sphere, arcs through two opposite rim points: the links arch outward like flight routes over a planet, the long ones most\n- any value between and beyond' }, curvature),
        'draw.stem.range':       { kind: 'number', min: 0, max: 1, step: .05, nullable: true, doc: 'How far the end of the root\'s stem may move from the middle of the edge: its offset across the growth direction at most this share of the rim\'s half width (the rectangle\'s, the disk\'s radius).\n\nBeyond, the stem stays at that point of the rim while you navigate further. `0`: always the middle. Off: free, the geodesic into the gap wherever it is.' },
        'draw.caption.shrinkAtRim':     { kind: 'enum', values: ['none', 'damped', 'full'], doc: 'How labels, force labels and emojis shrink toward the rim. A layer binds its own size to the data with its option `scale`, times this factor.',
                                      valueDocs: { none: 'constant', damped: 'from 1 to .5 (default)', full: 'like the links, to 0' } },
        'draw.caption.font':     { kind: 'string', when: () => false, note: 'only without an SVG to measure in; the playground measures in the SVG', doc: 'The font the labels are measured in, only without an SVG to measure in.' },
        'draw.caption.height':   { kind: 'number', min: .01, max: .12, step: .005, when: m => m.draw.caption.px === null || m.draw.caption.px === undefined, note: 'captionPx sets it (captionRatio × the font)', doc: 'The height of a label line, in disk units.' },
        'navigation.transformation':  { kind: 'typed', doc: 'How the view navigates: the map of the disk onto itself that dragging, pinching, the wheel and the animations change.\n\nAn own factory `(start)=> Transformation` can be the type too. The running transformation with the view is `ht.state.transformation`.',
                                        types: {
                                            hyperbolic: '**Hyperbolic** (default): the Möbius transformation, an isometry of the hyperbolic plane.' } },

        'draw.caption.px':       { kind: 'number', min: 6, max: 30, step: .5, unit: 'px', nullable: true, doc: 'The labels in screen pixels: their font is scaled so a caption has this size on the screen, kept when the tree\'s element changes its size. `caption.height` is set to `caption.ratio ×` the font.\n\nOff: in disk units, as large as the disk.' },
        'draw.caption.ratio':    { kind: 'number', min: 1, max: 2, step: .05, when: m => m.draw.caption.px !== null && m.draw.caption.px !== undefined, note: 'with captionPx only', doc: 'With `caption.px`: the label boxes (`caption.height`) this many times the font size.' },

        'navigation.bounds.pointerRadius': { kind: 'number', min: .3, max: 1, step: .01, doc: 'Where the pointer acts, as a share of the disk radius: the capture circle of clicks, hover and drag, and the clamp of a drag point and of the pinch center (beyond, a hyperbolic shift grows without bound).\n\nLayers › Indicators › `mouse-r` draws it.' },
        'interaction.highlight.node': { kind: 'enum', values: ['mousehover', 'center', 'none'], doc: 'Which node is highlighted (`n.hovered`: its hover path, cell and label).\n\nThe strategies set the node state; the layers decide how they show it.',
                                      valueDocs: { mousehover: 'the node under the mouse (default)', center: 'the node nearest to the center, also while dragging: for touch screens', none: 'none' } },
        'interaction.highlight.update': { kind: 'enum', values: ['live', 'settled'], when: highlighting, note: 'nothing is highlighted', doc: 'When the highlight is set.',
                                      valueDocs: { live: 'at once: every mouse move, every frame while dragging (default)', settled: 'when the view stands still and the mouse or the center rested `delay` ms' } },
        'interaction.highlight.delay': { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', when: m => highlighting(m) && m.interaction.highlight.update === 'settled', note: 'with highlight.update settled only', doc: 'With `update: settled`: the rest before the highlight is set.' },
        'interaction.highlight.labelFallback': { kind: 'enum', values: ['none', 'ancestor'], when: highlighting, note: 'nothing is highlighted', doc: 'A highlighted node without a label of its own.',
                                      valueDocs: { none: 'shows no label (default)', ancestor: 'shows the label of its nearest ancestor with one, only as the hover label' } },
        'interaction.selection.mode':    { kind: 'enum', values: ['none', 'single', 'multi'], doc: 'How nodes are selected.',
                                      valueDocs: { none: 'no selection', single: 'a new selection replaces the old one', multi: 'several, at most `selection.max` (the oldest goes)' } },
        'interaction.selection.max': { kind: 'number', min: 1, max: 100, step: 1, when: m => m.interaction.selection.mode === 'multi', note: 'with selection multi only', doc: 'With `mode: multi`: beyond this many the oldest selection is dropped.' },
        'interaction.click.action':  { kind: 'typed', doc: 'What a click on a node does, besides `onClick`. A switch of the type keeps the other type\'s values.',
                                       types: {
                                           select: '**Select**: toggles the selection of the node.',
                                           goto:   '**Goto**: animates the node to the center.',
                                           link:   '**Link**: follows the address in the node\'s data (`field`) like a link.',
                                           none:   '**None** (default): nothing.' } },
        'interaction.click.action@link.field':     { kind: 'string', doc: 'The member of the node\'s data with the address. A node without one: nothing happens.' },
        'interaction.click.action@link.newWindow': { kind: 'boolean', doc: 'Opens the address in a new window (tab) instead of this one.' },
        'interaction.click.onClick':  { kind: 'callback', doc: 'Called on a click on a node: `(node, position, layer)`.' },
        'interaction.selection.onChange': { kind: 'callback', doc: 'Called on every selection change: `(node, selected)`.' },
        'interaction.hold.onHold':   { kind: 'callback', nullable: true, doc: 'Called when the pointer is pressed on a node for `hold.duration` ms without moving; no click follows.\n\nOff: a long press is a click.' },
        'interaction.hold.duration': { kind: 'number', min: 100, max: 3000, step: 50, unit: 'ms', when: m => !!m.interaction.hold.onHold, note: 'no hold.onHold callback', doc: 'How long the pointer must rest on a node before `onHold`.' },
        'interaction.highlight.onChange': { kind: 'callback', doc: 'Called when the highlighted node changes (mouse or center; `undefined` when leaving the tree).' },
        'interaction.onCenterNodeChange': { kind: 'callback', doc: 'Called when the node in the center changes: `(node, path string)`.' },
        'navigation.bounds.keepTreeInView': { kind: 'boolean', when: m => !projectionIs(m, 'cayley'), note: 'not in the half-plane view (its focus is no visible point)', doc: 'The center of the view never lies beyond the tip of the tree nor in the stem\'s gap: dragging, pinching and the wheel keep the translation on that boundary, the tree slides along it.\n\nThe zoom and the animations are not limited.' },
        'navigation.zoom.bounds':       { kind: 'pair', min: .001, max: 1, step: .005, when: m => m.navigation.zoom.minFill === null || m.navigation.zoom.maxLinkLength === null, note: 'minFill and maxLinkLength replace both bounds', doc: 'The range of the zoom λ: every zoom stays within `[min, max]` (the start, the wheel, pinch, `gotoλ`).\n\n`minFill` replaces `min`, `maxLinkLength` replaces `max`.' },
        'navigation.zoom.minFill':       { kind: 'number', min: .3, max: 1, step: .01, nullable: true, doc: 'The tree never fills less than this share of the disk radius: the lower λ bound, computed per tree after loading (replaces `bounds[0]`).' },
        'navigation.zoom.maxLinkLength': { kind: 'number', min: .1, max: 1, step: .01, nullable: true, doc: 'A normal link whose parent is in the middle of the disk is at most this long (share of the radius): the upper λ bound (replaces `bounds[1]`).' },
        'interaction.animation.duration': { kind: 'number', min: 0, max: 3000, step: 25, unit: 'ms', doc: 'The duration of `goto`, `gotoNode`, `gotoHome`, `gotoλ` and `gotoOverview`.' },
        'interaction.animation.easing': { kind: 'function', returns: 'number', when: m => m.interaction.animation.duration > 0, note: 'the animations are off (duration 0)', doc: 'The curve of the animations: the share of the way at the share `t` of the time, both 0..1.\n\nDefault: a symmetric tanh sigmoid that starts and stops softly.' },
        'interaction.wheelFactor':       { kind: 'number', min: 1.01, max: 2, step: .005, doc: 'The zoom step per wheel notch.' },
    }

    // ---------------------------------------------------------------------------------
    // the layer options, by layer type ('*': every layer) and option name

    const layerOptions = {
        '*': {
            invisible:  { kind: 'boolean', doc: 'The layer is not drawn.' },
            hideOnDrag: { kind: 'boolean', doc: 'The layer is not drawn while dragging, pinching or animating (faster gestures).' },
            plane:      { kind: 'enum', values: ['disk', 'content', 'overlay'], doc: 'The compositor plane the layer is drawn in (default by the layer\'s name).',
                          valueDocs: { disk: 'with the disk (background, indicators)', content: 'the tree', overlay: 'above the tree' } },
            data:       { kind: 'data', doc: 'What the layer draws: a channel of the frame cache (`links`, `paths`, `cells`, `emojis`, …) or a function of the layer.' },
            className:  { kind: 'string', doc: 'The CSS class of the layer\'s elements.' },
            removed:    { kind: 'boolean', doc: 'The layer is taken out of the stack (`invisible` only hides it).' },
        },
        'background': {},
        'cells': {
            hover:       { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Highlights the cell of the highlighted node. The events and callbacks fire either way.' },
            selection:   { kind: 'boolean', when: selecting, note: 'nothing is selected (interaction.selection.mode)', doc: 'Highlights the cells of the selected nodes.' },
            fill:        { kind: 'function', returns: 'color', doc: 'The fill of a cell (its data is the node).' },
            stroke:      { kind: 'function', returns: 'color', doc: 'The border of a cell.' },
            strokeWidth: { kind: 'function', returns: 'number', min: 0, max: .02, step: .0005, doc: 'The border width of a cell.' },
        },
        'focus': {
            r:      { kind: 'function', returns: 'number', min: .004, max: 1, step: .004, doc: 'The radius of the circle: a number or a function of the layer context.' },
            center: { kind: 'function', returns: 'point', doc: 'The center of the circle in disk coordinates: a function of the layer context.' },
        },
        'nodes': {
            show:        { kind: 'enum', values: ['leaves', 'all'], doc: 'Which nodes get a disk. The API also takes a function of the node.',
                           valueDocs: { leaves: 'the leaves, the root and nodes with hidden children (`draw.node.filter`)', all: 'every node' } },
            r:           { kind: 'function', returns: 'number', min: .002, max: .06, step: .001, doc: 'The radius of a disk. Default: `draw.node.radius`.' },
            transform:   { kind: 'function', returns: 'string', doc: 'The SVG transform of a disk. Default: the node\'s position, scaled by `draw.node.scale`.' },
            fill:        { kind: 'function', returns: 'color', doc: 'The fill of a disk (default: the theme).' },
            stroke:      { kind: 'function', returns: 'color', doc: 'The border of a disk.' },
            strokeWidth: { kind: 'function', returns: 'number', min: 0, max: .02, step: .0005, doc: 'The border width of a disk.' },
            hover:       Object.assign({ doc: 'How the highlighted node is shown.', when: highlighting, note: 'nothing is highlighted' }, stateDisplay),
            selection:   Object.assign({ doc: 'How the selected nodes are shown.', when: selecting, note: 'nothing is selected (interaction.selection.mode)' }, stateDisplay),
            lazyScale:   { kind: 'number', min: 1, max: 3, step: .1, when: weightFilterOn, note: 'the weight filter is off: no node has hidden children', doc: 'Nodes with hidden children (class `lazy`, red in the themes) are drawn this much larger.' },
        },
        'arcs': {
            role:        { kind: 'enum', values: ['links', 'paths'], internal: true, doc: 'What the layer draws.',
                           valueDocs: { links: 'the links of the tree', paths: 'the hover and selection paths over them' } },
            curvature:   Object.assign({ doc: 'The curvature of the arcs: `1` the hyperbolic geodesic, `-1` a sphere\'s great circle, `0` straight. Default: `draw.link.curvature`.' }, curvature),
            stroke:      { kind: 'function', returns: 'color', doc: 'The color of an arc (default: the theme).' },
            strokeWidth: { kind: 'function', returns: 'number', min: .001, max: .05, step: .0005, doc: 'The width of an arc. Default: `draw.link.width`.' },
            hover:       Object.assign({ doc: 'How the highlighted node is shown (`node`: its own link only).', when: highlighting, note: 'nothing is highlighted' }, stateDisplay),
            selection:   Object.assign({ doc: 'How the selected nodes are shown.', when: selecting, note: 'nothing is selected (interaction.selection.mode)' }, stateDisplay),
        },
        'stem': {
            curvature: Object.assign({ doc: 'The curvature of the stem.\n\n- `1`: the geodesic into the gap\n- `0`: a straight line\n- other values: the projection\'s arc for that curvature to the same end (`-1` a sphere\'s great circle)\n\nDefault: `draw.link.curvature`.' }, curvature),
            width:     { kind: 'function', returns: 'number', min: .001, max: .05, step: .0005, doc: 'The width of the stem. Default: `draw.link.width`.' },
        },
        'symbols': {
            transform: { kind: 'function', returns: 'string', doc: 'The SVG transform of a symbol.' },
            hover:     Object.assign({ doc: 'How the highlighted node is shown.', when: highlighting, note: 'nothing is highlighted' }, stateDisplay),
            selection: Object.assign({ doc: 'How the selected nodes are shown.', when: selecting, note: 'nothing is selected (interaction.selection.mode)' }, stateDisplay),
        },
        'images': {
            width:     { kind: 'number', min: .01, max: .3, step: .005, doc: 'The width of an image, in disk units.' },
            height:    { kind: 'number', min: .01, max: .3, step: .005, doc: 'The height of an image, in disk units.' },
            imagehref: { kind: 'function', returns: 'string', doc: 'The image URL of a node. Default: `precalc.imageHref` (the playground\'s data sets none).' },
        },
        'labels': {
            kind:       { kind: 'enum', values: ['text', 'emoji'], internal: true, doc: 'What the layer draws.',
                          valueDocs: { text: 'the labels beside their node', emoji: 'the emojis centered on it' } },
            text:       { kind: 'function', returns: 'string', doc: 'The text of a node. Default: `precalc.label`.' },
            delta:      { kind: 'function', returns: 'point', doc: 'The offset of the text from its node.' },
            color:      { kind: 'function', returns: 'color', doc: 'The color of the text (default: the theme).' },
            background: { kind: 'function', returns: 'boolean', doc: 'A background box behind the label: on for every label, off, or per node.' },
            scale:      { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'The size bound to the data (default `1`), times `draw.caption.shrinkAtRim`.' },
            maxLabels:  { kind: 'number', min: 0, max: 200, step: 1, doc: 'At most this many labels: the highest score × display scale² first (big subtrees near the center; the root always).' },
            hoverLabel: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Always a label for the highlighted node. It counts in `maxLabels`.' },
            hoverPathLabels: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Labels on the path from the highlighted node to the root, nearest first. They take `maxLabels` first, the other labels get the rest.' },
            rootLabel:  { kind: 'boolean', doc: 'The root\'s label always while the root is visible, first in `maxLabels` (like the hover label), also when the root has `precalc.labelOnHover`.' },
            asImage:    { kind: 'boolean', doc: 'Every distinct text drawn once as a cached bitmap: faster with many labels, a little blurry when the browser zooms.' },
        },
        'labels-force': {
            text:       { kind: 'function', returns: 'string', doc: 'The text of a node. Default: `precalc.label`.' },
            color:      { kind: 'function', returns: 'color', doc: 'The color of the text (default: the theme).' },
            background: { kind: 'function', returns: 'boolean', doc: 'A background box behind the label: on, off, or per node (default: the root\'s).' },
            scale:      { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'The size bound to the data (default `1`), times `draw.caption.shrinkAtRim`.' },
            maxLabels:  { kind: 'number', min: 0, max: 200, step: 1, doc: 'At most this many labels, the highest score first.' },
            hoverLabel: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Always a label for the highlighted node. It counts in `maxLabels`.' },
            hoverPathLabels: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Labels on the path from the highlighted node to the root, nearest first. They take `maxLabels` first, the other labels get the rest.' },
            rootLabel:  { kind: 'boolean', doc: 'The root\'s label always while the root is visible, first in `maxLabels` (like the hover label), also when the root has `precalc.labelOnHover`.' },
            rootLabelHighlight: { kind: 'boolean', when: (m, a) => !!a.rootLabel, note: 'with rootLabel only', doc: 'The root\'s label drawn like the highlighted label (box, border), at full size also at the rim, and kept inside the view when the root is filtered out or out of view: it says where one is, e.g. on a phone without a title.' },
            leaderLines: { kind: 'enum', values: ['auto', 'always', 'never'], doc: 'A line from a label to its node.',
                           valueDocs: { auto: 'when the label was pushed away from its node', always: 'always', never: 'never' } },
            transition: { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', doc: 'Labels grow when they appear and shrink when they disappear, the others give way smoothly. `0`: off.' },
            hoverTransition: { kind: 'boolean', when: (m, a) => a.transition > 0 && highlighting(m), note: 'with a transition and a highlight only', doc: 'The highlighted node\'s label animated like the others. Off: it is there and gone at once.' },
        },
        'labels-placed': {
            text:       { kind: 'function', returns: 'string', doc: 'The text of a node. Default: `precalc.label`.' },
            background: { kind: 'function', returns: 'boolean', doc: 'A background box behind the label: on, off, or per node.' },
            scale:      { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'The size bound to the data (default `1`), times `draw.caption.shrinkAtRim`.' },
            maxLabels:  { kind: 'number', min: 0, max: 200, step: 1, doc: 'At most this many labels, the highest score first.' },
            hoverLabel: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Always a label for the highlighted node. It counts in `maxLabels`.' },
            hoverPathLabels: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'Labels on the path from the highlighted node to the root, nearest first. They take `maxLabels` first, the other labels get the rest.' },
            rootLabel:  { kind: 'boolean', doc: 'The root\'s label always while the root is visible, first in `maxLabels` (like the hover label), also when the root has `precalc.labelOnHover`.' },
            leaderLines: { kind: 'enum', values: ['auto', 'always', 'never'], doc: 'A line from a label to its node.',
                           valueDocs: { auto: 'for labels placed away from their node', always: 'always', never: 'never' } },
            transition: { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', doc: 'Labels grow and shrink; a label that changes its place glides there. `0`: off.' },
        },
        'emoji-backgrounds': {
            emojiLayer: { kind: 'string', doc: 'The emoji layer it lies under: its scale and the size of its emojis.' },
            padding:    { kind: 'number', min: .8, max: 2, step: .05, when: (m, a, layer) => !layer(a.emojiLayer).invisible, note: 'the emoji layer is off', doc: 'The radius of a disk: half the emoji\'s larger side, times this.' },
            fill:       { kind: 'function', returns: 'color', when: (m, a, layer) => !layer(a.emojiLayer).invisible, note: 'the emoji layer is off', doc: 'The fill of a disk (default: the theme).' },
            stroke:     { kind: 'function', returns: 'color', when: (m, a, layer) => !layer(a.emojiLayer).invisible, note: 'the emoji layer is off', doc: 'The border of a disk (default: the theme).' },
        },
        'interaction': {
            pointerRadius: { kind: 'number', min: .3, max: 1, step: .01, doc: 'Where the pointer acts: the capture circle, the clamp of a drag point and of the pinch center. Default: `navigation.bounds.pointerRadius`.' },
        },
        'traces': {},
        'highlight-marker': {
            r:          { kind: 'function', returns: 'number', min: .002, max: .1, step: .001, when: highlighting, note: 'nothing is highlighted', doc: 'The radius of the marker in the middle of the disk (a number or a function of the layer context, e.g. of `draw.caption.height`), times the rim factor of `draw.caption.shrinkAtRim` where it is.' },
            duration:   { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', when: highlighting, note: 'nothing is highlighted', doc: 'The way from the old to the new highlighted node, along the tree. `0`: it jumps.' },
            fill:       { kind: 'function', returns: 'color', when: highlighting, note: 'nothing is highlighted', doc: 'The fill of the marker, a function of the highlighted node (default: the theme).' },
            stroke:     { kind: 'function', returns: 'color', when: highlighting, note: 'nothing is highlighted', doc: 'The border of the marker, a function of the highlighted node (default: the theme).' },
        },
    }
    // hideOnDrag has no effect on these layer types (drawn once, not per frame)
    const noHideOnDrag = ['background']
    layerOptions.paths = layerOptions.arcs
    // the emojis: a label layer of kind 'emoji' without the label limit (every icon is drawn)
    layerOptions.emojis = Object.fromEntries(['kind', 'text', 'delta', 'color', 'background', 'scale', 'asImage'].map(k => [k, layerOptions.labels[k]]))
    layerOptions.emojis.text = { kind: 'function', returns: 'string', doc: 'The icon of a node. Default: `precalc.icon`.' }

    // what a layer type draws
    const layerDocs = {
        'background':    'The background of the projection: the disk, the half-plane, the rectangle.',
        'cells':         'The voronoi cells of the visible nodes: the click areas.\n\nThey are always computed (hover and click find the node under the pointer with them); this layer only draws them.',
        'focus':         'An indicator circle in the disk: a radius of the filter or the pointer, the zoom λ.',
        'nodes':         'The disks of the nodes.',
        'arcs':          'The links of the tree, as curves of the projection (`draw.link.curvature`).',
        'paths':         'The hover and selection paths, drawn over the links: thicker, in the path\'s color.',
        'stem':          'The root\'s stem: from the root into the gap of the root wedge.',
        'symbols':       'A star for the root and for the start node of the filter\'s path.',
        'images':        'Images of the nodes with `precalc.imageHref`, centered on the node.',
        'labels':        'Labels at their node, without placing them against each other.',
        'emojis':        'The icons (`precalc.icon`) centered on their node, as bitmaps. The slowest layer to render.',
        'emoji-backgrounds': 'A disk with a border under every emoji, as large as the emoji (off by default).',
        'labels-force':  'Labels moved by a relaxation: pulled to their rest place (above the node in the center, outward toward the rim) and pushed apart where they overlap; their positions are kept between frames.',
        'labels-placed': 'Labels placed on candidate positions like on a map: never overlapping; a label without a free place is left out.',
        'interaction':   'Mouse, touch and wheel: hover, drag, pinch, zoom, click and hold.',
        'traces':        'The touch traces while touching.',
        'highlight-marker': 'A marker on the highlighted node. When the highlight moves on, it travels there along the tree: up to the common ancestor and down (off by default).',
    }

    /** The descriptor of a core option path: the longest described prefix (undefined if none). */
    function optionInfo(path) {
        let p = path
        while (p) {
            if (options[p]) return options[p]
            const i = p.lastIndexOf('.')
            p = i < 0 ? '' : p.slice(0, i)
        }
        return undefined
    }
    /** The descriptors of a layer type's options: the common ones and the type's own. */
    const layerOptionInfos = type => Object.assign({}, layerOptions['*'], layerOptions[type] || {})
    // the descriptor of a layer option; for a layer of unknown type the first type that has the option
    const layerOptionInfo = (type, option) => layerOptionInfos(type)[option]
        || (!type && Object.values(layerOptions).map(o => o[option]).find(Boolean))

    // ---------------------------------------------------------------------------------
    // named function values: what cannot be a constant or a scale, by path pattern
    // ('*' matches one segment); the overlay holds "@name"

    const palette = ['#e53935', '#43a047', '#1e88e5', '#fb8c00', '#8e24aa', '#00acc1']
    const byDepth = n => palette[((n && n.depth) || 0) % palette.length]
    const isLeaf = n => !n.children || !n.children.length
    const libNodeRadius = () => hyt.coreDefaults().draw.node.radius
    const named = {
        'layout.weight': {
            'uniform':     n => 1,
            'leaves':      n => (isLeaf(n) ? 1 : 0),
        },
        'filter.culling.weightFilter.weight': {
            'uniform':     n => 1,
            'height²':     n => (isLeaf(n) ? 1 : n.height * n.height),
        },
        'filter.labels.score': {
            'shallow first': n => 1 / (n.depth + 1),
            'data.value':    n => (n.data && typeof n.data.value === 'number' ? n.data.value : undefined),
        },
        'draw.node.radius': {
            // leaves a constant, inner nodes the library default
            'leaves 0.015':      (ud, n) => (isLeaf(n) ? .015 : libNodeRadius()(ud, n)),
            // inner nodes like the leaves (1.5 × the link width)
            'inner like leaves': (ud, n) => libNodeRadius()(ud, Object.assign({}, n, { children: null })),
        },
        'draw.node.scale': {
            'distance only': d => d.distScale,
        },
        'draw.node.filter': {
            'leaves only': n => isLeaf(n),
            'all':         n => true,
        },
        'draw.link.width': {
            'thin':  d => .01 * d.distScale * d.precalc.weightScale,
            'by distance only': d => .025 * d.distScale,
        },
        'layers.options.*.fill':   { 'by depth': byDepth },
        'layers.options.*.stroke': { 'by depth': byDepth },
        'layers.options.*.color':  { 'by depth': byDepth },
        'layers.options.*.background': { 'root only': n => !n.parent, 'inner nodes': n => !isLeaf(n) },
    }
    const matches = (pattern, path) => {
        const a = pattern.split('.'), b = path.split('.')
        return a.length === b.length && a.every((s, i) => s === '*' || s === b[i])
    }
    /** The named values of a path: name → function (empty if none). */
    function namedFor(path) {
        const out = {}
        for (const [pattern, values] of Object.entries(named))
            if (matches(pattern, path)) Object.assign(out, values)
        return out
    }

    // ---------------------------------------------------------------------------------
    // scale specs: { "@scale": { value, scale, interpolator, opacity } } (colors) or
    // { "@scale": { value, scale, range } } (numbers) -> hyt.colorBy / hyt.sizeBy

    const interpolators = ['Viridis', 'Inferno', 'Magma', 'Plasma', 'Cividis', 'Turbo', 'Warm', 'Cool', 'Rainbow', 'Sinebow',
        'Blues', 'Greens', 'Greys', 'Oranges', 'Purples', 'Reds', 'BuGn', 'BuPu', 'GnBu', 'OrRd', 'PuBu', 'PuRd', 'RdPu', 'YlGn', 'YlOrRd',
        'BrBG', 'PRGn', 'PiYG', 'PuOr', 'RdBu', 'RdYlBu', 'RdYlGn', 'Spectral']
    const scaleTypes = ['linear', 'sqrt', 'log']
    const valueNames = () => Object.keys(hyt.nodeValues)
    /** The node value of a scale spec: a name of hyt.nodeValues or data.<key>. */
    function nodeValue(name) {
        if (hyt.nodeValues[name]) return hyt.nodeValues[name]
        if (typeof name === 'string' && name.startsWith('data.')) {
            const key = name.slice(5)
            return n => (n && n.data && typeof n.data[key] === 'number' ? n.data[key] : NaN)
        }
        return hyt.nodeValues.weight
    }
    function scaleFunction(spec, returns, info) {
        const value = nodeValue(spec.value)
        const scale = scaleTypes.includes(spec.scale) ? spec.scale : 'sqrt'
        if (returns === 'color') {
            const interpolator = (typeof d3 !== 'undefined' && d3['interpolate' + (spec.interpolator || 'Viridis')]) || (t => `rgb(${Math.round(t * 255)},80,${Math.round((1 - t) * 255)})`)
            return hyt.colorBy(value, interpolator, spec.opacity === undefined ? 1 : spec.opacity, scale)
        }
        const range = Array.isArray(spec.range) && spec.range.length === 2 ? spec.range
            : [info && info.min !== undefined ? info.min : 0, info && info.max !== undefined ? info.max : 1]
        return hyt.sizeBy(value, range, scale)
    }
    const isScaleSpec = v => v && typeof v === 'object' && !Array.isArray(v) && '@scale' in v

    // own source: a string that is a function expression (an arrow function or
    // function ...), compiled with new Function (playground 2 stores edited functions so;
    // docs/dev/PLAYGROUND-2.md, the injection point). A color constant ("#e53935") is not one.
    const isSource = v => typeof v === 'string' && /^\s*(async\s+)?(function\b|\(?\s*[\w$]*(\s*,\s*[\w$]+)*\s*\)?\s*=>)/.test(v)
    const compiled = new Map()
    function compileSource(src) {
        if (!compiled.has(src)) compiled.set(src, new Function(`return (${src})`)())
        return compiled.get(src)
    }

    /**
     * The function of a function option from its mode in the overlay: a function as
     * is, "@name" from the registry, own source (a function expression as text), a
     * scale spec, a constant (a boolean stays one).
     */
    function resolveValue(path, v, info) {
        if (v === null || v === undefined || typeof v === 'function') return v
        if (isSource(v)) return compileSource(v)
        if (typeof v === 'string' && v.startsWith('@')) {
            const f = namedFor(path)[v.slice(1)]
            if (!f) console.warn(`playground: no named value ${v} for ${path}`)
            return f
        }
        if (isScaleSpec(v)) return scaleFunction(v['@scale'], info && info.returns, info)
        if (typeof v === 'boolean' && info && info.returns === 'boolean') return v
        return () => v
    }

    const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype

    /**
     * A copy of an overlay with the modes of its function options resolved to
     * functions (resolveValue); the layer options by the layer's type
     * (layerTypeOf(name)) and the specs of layers.stack by their own type.
     */
    function resolveNamed(overlay, layerTypeOf = () => undefined) {
        const typeOf = name => layerTypeOf(name) || defaultTypeOf(name)
        const walk = (node, path) => {
            if (!isPlain(node)) return node
            const out = {}
            for (const [k, v] of Object.entries(node)) {
                const p = path ? `${path}.${k}` : k
                if (p === 'layers.stack' && Array.isArray(v)) { out[k] = v.map(resolveSpec); continue }
                if (path === 'layers.options' && isPlain(v)) { out[k] = resolveLayerOptions(v, typeOf(k), p); continue }
                const info = optionInfo(p)
                out[k] = info && info.kind === 'function' ? resolveValue(p, v, info)
                    : info && info.kind === 'callback' && isSource(v) ? compileSource(v)
                    : isScaleSpec(v) ? resolveValue(p, v, info)
                    : walk(v, p)
            }
            return out
        }
        const resolveLayerOptions = (opts, type, path) => {
            const out = {}
            for (const [k, v] of Object.entries(opts)) {
                const info = layerOptionInfo(type, k)
                out[k] = (info && info.kind === 'function') || isScaleSpec(v) || (!info && typeof v === 'string' && (v.startsWith('@') || isSource(v)))
                    ? resolveValue(`${path}.${k}`, v, info) : v
            }
            return out
        }
        const resolveSpec = spec => typeof spec === 'string' || !isPlain(spec) ? spec
            : Object.assign({}, spec, spec.options ? { options: resolveLayerOptions(spec.options, spec.type, `layers.options.${spec.name || spec.type}`) } : {})
        return walk(overlay, '')
    }
    const defaultTypeOf = name => { const s = hyt.defaultLayers().find(s => s.name === name); return s && s.type }

    // what the sections and groups of the model are for (the editor's details; the
    // options themselves are described above)
    const groupDocs = {
        'data':                         'The hierarchy: where it comes from (the loader) and what each node gets once it is loaded: icon, image, clickable, cell.',
        'lang':                         'The labels\' language: the language map (node name → text), its loader, and what each node gets from it: its label and its Wikipedia title.',
        'layout.rootWedge':             'The wedge the root\'s children go into. The gap opposite is where the stem goes.',
        'navigation':                   'How the view moves and where it may be.\n\n- `transformation`: the map of the disk that the gestures change\n- `start`: where the tree starts (fit, overview or a view)\n- `zoom`: where the zoom λ may be\n- `bounds`: where the view\'s center and the pointer may act',
        'navigation.zoom':              'Where the zoom λ may be, for every zoom (the start, the wheel, pinch, `gotoλ`): fixed bounds, or bounds from the tree (`minFill`, `maxLinkLength`).',
        'navigation.bounds':            'Where the view may go: never beyond the tip of the tree nor into the stem\'s gap (dragging, pinching, the wheel), and where the pointer acts.',
        'filter':                       'Which nodes are drawn.\n\n- `culling`: beyond a radius, and by weight (the number of visible nodes)\n- `focus`: the circle in which nothing is hidden\n- `labels`: which nodes get a label\n- `relatedness`: weights by the relation to the middle of the view (experimental)',
        'filter.culling':               'Culling: nodes beyond the radius are hidden; the weight filter keeps the number of visible nodes within a range.',
        'filter.focus':                 'The focus circle around the center: inside it the weight filter hides nothing. It grows when you zoom in.',
        'filter.labels':                'Which nodes get a label: their score (default the subtree weight), lowered by the distance from the center of the view (`centerDistance`).',
        'view':                         'How the plane is shown on the screen: the projection, the growth direction, the disk\'s size and its clip circle.',
        'draw':                         'What several layers draw with: the node disks, the links, the labels\' size, the root\'s stem.',
        'draw.node':                    'The node disks: their radius, their scale, and which nodes get one.',
        'draw.link':                    'The links: their width and curvature (a layer can override the curvature).',
        'draw.caption':                 'The labels\' size: the font, the line height in disk units or in screen pixels, how they shrink toward the rim.',
        'draw.stem':                    'The root\'s stem: how far its end may move from the middle of the edge.',
        'layers':                       'The layers in drawing order, and the options of each layer: visible, hidden while dragging, its own options.',
        'interaction':                  'What the pointer, the wheel and touch do.\n\n- `highlight`: the highlighted node\n- `selection`: the selected nodes\n- `hold`, `click`: a long press, a click\n- `wheelFactor`: the zoom step of the wheel\n- `animation`: the animations of `goto` and its kin',
        'interaction.highlight':        'The highlighted node (its hover path, cell and label): the node under the mouse or the center node, when it is set, and the label fallback.',
        'interaction.selection':        'The selected nodes: none, one or several, at most how many, and the callback on every change.',
        'interaction.hold':             'Holding the pointer on a node: after how long, and the callback (none: a long press is a click).',
        'interaction.click':            'A click on a node: what it does (select it, move it to the center, follow its link, nothing), and the callback.',
        'interaction.animation':        'The animations of `goto` and its kin: their duration and easing curve.',
    }

    // what the library's presets (and the playground's own) are for
    const presetDocs = {
        'defaults':         'The library\'s defaults as a preset: changes nothing, for reading them.',
        'infovis':          'Information visualization: values of the nodes as sizes and colors of nodes, links, cells and label backgrounds, with d3 scales; a click toggles the selection.\n\nOptions: `value`, `colorValue`, `interpolator`, …',
        'infovis.emoji':    'Information visualization with emojis: their size bound to the value, labels without a background, links and disks colored by the value.',
        'infovis.files':    'A file system tree: the size as cell color and node size, the number of files as link width and color, folders labeled with their size.',
        'highlight.cell':   'The highlighted node shown by its voronoi cell, no moving marker.',
        'highlight.marker': 'The highlighted node shown by a marker that travels along the tree to the next one (layer `highlight-marker`).',
        'playground':       'The playground\'s own settings: more visible nodes (150–750), no emojis (the slowest layer), a click moves the node to the center.',
    }

    window.hytOptions = {
        groupDocs, presetDocs,
        options, layerOptions, layerDocs, noHideOnDrag, optionInfo, layerOptionInfos, layerOptionInfo,
        named, namedFor, interpolators, scaleTypes, valueNames, isScaleSpec, isSource, resolveValue, resolveNamed, defaultTypeOf, palette,
    }
})()
