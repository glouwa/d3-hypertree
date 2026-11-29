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
    const stateDisplay = { kind: 'enum', values: ['path', 'node', 'none'] }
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
        'lang.map':                 { kind: 'object',   doc: 'node name → label text: the base of the language map, the loader\'s labels over it' },
        'data.iconmap':             { kind: 'object',   doc: 'node name (or id) → emoji, applied once at initialization' },
        'data.loader':              { kind: 'callback', doc: 'loads the data and calls back with a d3 hierarchy (loaders: fromData, fromFile, generators)' },
        'lang.loader':              { kind: 'callback', doc: 'loads the language map (node name → text), used by lang.initBFS' },
        'data.initBFS':              { kind: 'callback', doc: 'called for every node after loading: icon, imageHref, clickable, cell' },
        'lang.initBFS':              { kind: 'callback', doc: 'called for every node after both loaders (and on a language change): label, wiki' },

        'layout':                   { kind: 'typed', doc: 'the layout: the positions of the nodes. A switch of the type keeps the other type\'s values (layout.inactive)',
                                      types: {
                                          berge:       '**Bergé** (default): each child a part of its parent\'s wedge by its weight, links of one length λ; the only one that suits the weight filter',
                                          buchheim:    '**tidy tree** (Buchheim, d3.tree) in the root wedge: rings of depth × λ',
                                          spiral:      '**spiral** (independent of λ)',
                                          unitLines:   'unit lines',
                                          unitVectors: 'unit vectors' } },
        'layout.weight':            { kind: 'function', returns: 'number', doc: 'the layout weight of a node, summed over the subtree: the share of the wedge. Default leaves 1, inner nodes 0' },
        'layout.childOrder':        { kind: 'enum', values: ['data', 'balanced', 'alternating'], doc: 'the order of the children in their wedge: as given, the heaviest in the middle so the heaviest path runs straight (like a spruce), or as given and reversed on every second level (even heights)' },
        'layout@berge.multirow':    { kind: 'boolean', doc:'the leaf children of a node with many of them in several rows (a staircase); the node needs only the angle of its columns, a big fan no longer squeezes its siblings. Off: one row, every leaf its own angle. Try the star generator' },
        'layout@berge.rootLinkLength': { kind: 'number', min: .01, max: 1, step: .01, nullable: true, doc:'shorter links near the root: the root children get this part of a link, the leaves the whole one, linear in between. Off: the root children half, all others whole. The Tree of Life\'s rectangular view uses .1' },
        'navigation.start':         { kind: 'typed', doc: 'where the tree starts. A start view (overview, view): the tree zooms up to it and moves there, api.gotoStart() goes back (a home button). A switch of the type keeps the other type\'s values',
                                      types: {
                                          fit:      '**fit** (default): the tree as loaded, its outermost visible node within size of the disk radius, the root at position; no animation',
                                          overview: '**overview** (api.overview): the root at the bottom, the main branchings in the middle, the branches filling the disk',
                                          view:     '**view**: a given view { P, λ }' } },
        'navigation.start@fit.size':     { kind: 'number', min: .3, max: 1, step: .01, doc: 'the start zoom: the outermost visible node within this part of the disk radius' },
        'navigation.start@fit.position': { kind: 'point', min: -.9, max: .9, step: .01, nullable: true, doc: 'the translation at the start: where the root sits in the disk, e.g. { re: 0, im: .5 }. Off: the root in the center' },
        'navigation.start@view.P':       { kind: 'point', min: -.95, max: .95, step: .005, doc: 'the translation of the start view: where the root sits in the disk' },
        'navigation.start@view.λ':       { kind: 'number', min: .001, max: 1, step: .0005, doc: 'the zoom of the start view (the link length λ)' },
        'layout.rootWedge.orientation': { kind: 'angle', min: 0, max: 2 * π, step: π / 180, doc: 'the direction of the root wedge: where the children of the root go' },
        'layout.rootWedge.angle':   { kind: 'angle', min: π / 18, max: 2 * π, step: π / 180, doc: 'the opening angle of the root wedge; the gap is where the stem goes' },

        'filter.culling.radius':     { kind: 'number', min: .5, max: 1, step: .01, doc: 'nodes beyond this radius are hidden' },
        'filter.culling.weightFilter':      { kind: 'object', nullable: true, doc: 'the weight filter: the number of visible nodes decides what is drawn. Off: every node within cullingRadius is visible (fine for small trees, large trees get slow)' },
        'filter.culling.weightFilter.weight': { kind: 'function', returns: 'number', when: weightFilterOn, note: 'the weight filter is off', doc: 'the culling weight of a node, summed over the subtree. Default leaves 1, inner nodes height²' },
        'filter.culling.weightFilter.rangeNodes': { kind: 'range', min: 0, max: 5000, step: 10, when: weightFilterOn, note: 'the weight filter is off', doc: 'the number of visible nodes the filter aims at: it hides more above max, shows more below min. The filter adapts its threshold a little on every update, so the visible set settles over a few frames' },
        'filter.culling.weightFilter.alpha': { kind: 'number', min: 1.001, max: 2, step: .005, when: weightFilterOn, note: 'the weight filter is off', doc: 'how fast the filter adapts its weight threshold per update' },
        'filter.focus.extension':    { kind: 'number', min: .5, max: 4, step: .05, when: weightFilterOn, note: 'the weight filter is off: nothing is hidden anyway', doc: 'focus radius = min(λ × focusExtension, maxFocusRadius), so it grows when you zoom in (Layers › Indicators › focus-r draws it). Inside it the filter hides nothing' },
        'filter.focus.maxRadius':    { kind: 'number', min: .1, max: .99, step: .01, when: weightFilterOn, note: 'the weight filter is off: nothing is hidden anyway', doc: 'the largest focus radius' },
        'filter.labels.score':        { kind: 'function', returns: 'number', nullable: true, doc: 'the weight of a node when the label layers choose which nodes get a label (times distScale^labelNearness). Off: the subtree weight' },
        'filter.labels.rings':        { kind: 'object', nullable: true, members: {
                                          bounds: { kind: 'numbers', min: 0, max: 1, step: .05, doc: 'the rings\' outer bounds, ascending (r: 0 center, 1 rim), e.g. [.5, .75, .9]' },
                                          max:    { kind: 'numbers', min: 0, max: 1000, step: 1, doc: 'the labels per ring, one more than bounds (the last ring beyond the last bound), e.g. [1000, 1000, 2, 1]' } },
                                      doc:'experimental: the hover path\'s labels at most max[i] per ring of the distance from the center of the view, e.g. { bounds: [.5, .75, .9], max: [Infinity, Infinity, 2, 1] }; the most important first. Off: no limit' },
        'filter.relatedness':         { kind: 'object', nullable: true, members: {
                                          up:           { kind: 'numbers', min: 0, max: 1, step: .05, doc: 'the factor of a branch by how many levels above the reference it leaves the path: 0 (1), 1 siblings, 2 cousins …' },
                                          beyond:       { kind: 'number', min: 0, max: 1, step: .05, doc: 'beyond the up table: its last value × beyond per level more' },
                                          min:          { kind: 'number', min: 0, max: 1, step: .005, doc: 'the floor: far relatives less likely, never impossible' },
                                          below:        { kind: 'numbers', min: 0, max: 10, step: .1, doc: 'the reference\'s subtree by levels: the reference, children, grandchildren … (deeper 1); not with boostRadius' },
                                          boost:        { kind: 'number', min: 1, max: 10, step: .1, doc: 'with boostRadius: the reference\'s subtree × boost in the middle of the view, fading to × 1 at boostRadius' },
                                          boostRadius:  { kind: 'number', min: 0, max: 1, step: .05, doc: 'the boost by the distance from the center of the view instead of by levels (e.g. .5)' },
                                          reference:    { kind: 'enum', values: ['center', 'middle'], doc: 'from what: the center node, or the common ancestor of the visible nodes within middleRadius (steadier)' },
                                          middleRadius: { kind: 'number', min: .1, max: 1, step: .05, doc: 'for reference middle (default .5)' },
                                          named:        { kind: 'boolean', doc: 'up counts only the named levels (trees with many unnamed levels, the Open Tree)' },
                                          culling:      { kind: 'boolean', doc: 'the culling weight × the factor' },
                                          labels:       { kind: 'boolean', doc: 'the label score × the factor' },
                                          ancestors:    { kind: 'boolean', doc: 'the labels of the reference\'s ancestors weakened too (the culling keeps the path)' } },
                                      doc: 'experimental: the culling weight and the label score × a factor by the relation in the tree to the middle of the view (its common ancestor, or the center node), e.g. the app\'s { up: [1, .8, .6, .4], beyond: .3, min: .05, below: [1], boost: 2, boostRadius: .5, reference: \'middle\', named: true, culling: true, labels: true, ancestors: true }. Off: as before' },
        'filter.labels.centerDistance':     { kind: 'number', min: 0, max: 4, step: .25, doc: 'how much the distance from the center of the view (a point of the picture, not the center node) lowers the label score: score × distScale^centerDistance, distScale = √(1 − r²), r from the center of the disk (0 center, 1 rim). 2: heavy nodes near the center first; 0: the score alone, more labels at the rim; no effect without a hyperbolic transformation' },

        'view.projection':      { kind: 'typed',
                                      types: {
                                          poincare:              '**disk** (Poincaré)',
                                          cayley:                '**half-plane** (Cayley transform): the disk border becomes the top edge, the gap of the root wedge goes to infinity below, links are arcs centered on the border',
                                          'schwarz-christoffel': '**rectangle**, the conformal image of the whole disk: the rim becomes the edge of the rectangle, every node and the path to the root stay in the picture, the aspect ratio follows the element',
                                          glatzhofer:            '**compressed half-plane**: the Cayley half-plane squeezed into the rectangle with a tanh, the rim on the top edge only, the gap of the root wedge on the other three; every node in the picture, the stem to the bottom middle',
                                          band:                  '**band** (strip): the half-plane under the complex logarithm, a horizontal strip, the rim on its top and bottom edges, the gap of the root wedge at the left end, the stem along the axis; conformal, infinitely long',
                                          'half-band':           '**half band**: the half-plane under arccosh, the strip closed at the right end, the rim on its top, bottom and right edges, the gap at the open left end; conformal',
                                          klein:                 'disk with straight geodesics (Beltrami–Klein)',
                                          'equal-area':          'disk, drawn area = hyperbolic area for small areas, saturating at the rim',
                                          equidistant:           'disk, hyperbolic distance halved (more context at the rim)',
                                          gans:                  'plane, orthographic image of the hyperboloid (unbounded)',
                                          stretch:               'disk stretched to an ellipse filling the box',
                                          squircle:              'rectangle, the rim on all four edges (elliptic grid map, not conformal)',
                                          sector:                '120° wedge, the root at the apex (conformal)' },
                                      doc: 'the projection of the hyperbolic plane onto the screen. Layout, filter and interaction stay the same; nodes stay circles. The last seven are closed-form maps (projection/euclidean.ts); also an own Projection object' },
        'view.growth':          { kind: 'enum', values: ['up', 'down', 'left', 'right'], nullable: true, doc: 'the screen direction the tree grows in from the root (the stem opposite): the whole view turned. Off: as the projection draws it (up; the band and the half band to the right)' },
        'view.diskSize':        { kind: 'number', min: .5, max: 1.5, step: .01, when: m => !projectionIs(m, 'cayley'), note: 'the half-plane view has a fixed scale', doc: 'the diameter of the disk in the square view (.96); > 1: beyond the view' },
        'layers.stack':          { kind: 'layers', doc: 'the layer stack in drawing order: specs { type, name, data, options }, or the name of a default layer' },
        'layers.options':    { kind: 'object', doc: 'options per layer name, over the specs (the layer types describe them)' },
        'view.clipRadius':      { kind: 'number', min: .5, max: 1.5, step: .01, when: m => projectionIs(m, ...CLIP_CIRCLE), note: 'this projection clips with its own shape', doc: 'the radius of the clip circle of the disk' },
        'draw.node.radius':      { kind: 'function', returns: 'number', min: .002, max: .06, step: .001, doc: 'the radius of a node disk (unitdisk, node). Default relative to the width of its link: leaves 1.5 × (a disk three times as wide), inner nodes .5 × (never wider than the link; shown with nodes › show all)' },
        'draw.node.scale':       { kind: 'function', returns: 'number', min: .1, max: 3, step: .05, doc: 'the scale of a node disk: default the distance scale, .8 for nodes with hidden children' },
        'draw.node.filter':      { kind: 'function', returns: 'boolean', when: (m, layer) => layer('nodes').show !== 'all', note: 'the nodes layer shows all nodes', doc: 'which nodes get a disk when the nodes layer shows "leaves": leaves, the root and nodes with hidden children' },
        'draw.link.width':       { kind: 'function', returns: 'number', min: .0005, max: .03, step: .0005, doc: 'the width of a link: default .025 × the distance scale × the weight scale' },
        'draw.link.curvature':   Object.assign({ doc: 'the curvature of links, paths and the stem, the constant of the arcs\' formula; a layer can override it. 1 the hyperbolic geodesic (default, the arcs orthogonal to the rim), −1 a great circle of a sphere (the arcs through two opposite rim points: the links arch outward like flight routes over a planet, the long ones most), 0 straight, any value between and beyond' }, curvature),
        'draw.stem.range':       { kind: 'number', min: 0, max: 1, step: .05, nullable: true, doc: 'how far the end of the root\'s stem may move from the middle of the edge: its offset across the growth direction at most this share of the rim\'s half width (the rectangle\'s, the disk\'s radius); beyond, the stem stays at that point of the rim while you navigate further. 0: always the middle. Off: free, the geodesic into the gap wherever it is' },
        'draw.caption.shrinkAtRim':     { kind: 'enum', values: ['none', 'damped', 'full'], doc: 'the size of labels, force labels and emojis toward the rim: constant, 1 to .5 (default), or like the links (to 0). A layer binds its own size to the data with its option scale, times this factor' },
        'draw.caption.font':     { kind: 'string', when: () => false, note: 'only without an SVG to measure in; the playground measures in the SVG', doc: 'the font the labels are measured in (only without an SVG to measure in)' },
        'draw.caption.height':   { kind: 'number', min: .01, max: .12, step: .005, when: m => m.draw.caption.px === null || m.draw.caption.px === undefined, note: 'captionPx sets it (captionRatio × the font)', doc: 'the height of a label line in disk units' },
        'navigation.transformation':  { kind: 'typed', doc: 'how the view navigates (also an own factory (start)=> Transformation as the type). The running transformation with the view is ht.state.transformation',
                                        types: {
                                            hyperbolic: '**hyperbolic**: the Möbius transformation (default)' } },

        'draw.caption.px':       { kind: 'number', min: 6, max: 30, step: .5, unit: 'px', nullable: true, doc: 'the labels in screen pixels: the font of the labels is scaled so a caption has this size on the screen, kept when the tree\'s element changes its size; captionHeight is set to captionRatio × the font. Off: in the units of the disk (as large as the disk)' },
        'draw.caption.ratio':    { kind: 'number', min: 1, max: 2, step: .05, when: m => m.draw.caption.px !== null && m.draw.caption.px !== undefined, note: 'with captionPx only', doc: 'with captionPx: captionHeight (the label boxes) this many times the font size' },

        'navigation.bounds.pointerRadius': { kind: 'number', min: .3, max: 1, step: .01, doc: 'the radius (share of the disk radius) within which the pointer acts: the capture circle of clicks, hover and drag, the clamp of a drag point and of the pinch center (Layers › Indicators › mouse-r draws it)' },
        'interaction.highlight.node': { kind: 'enum', values: ['mousehover', 'center', 'none'], doc: 'which node is highlighted (hovered: the hover path, cell and label): the node under the mouse, the node nearest to the center (also while dragging; for touch screens), or none. Strategies set the node state (hovered, selected); the layers only decide how they show it' },
        'interaction.highlight.update': { kind: 'enum', values: ['live', 'settled'], when: highlighting, note: 'nothing is highlighted', doc: 'when the highlight is set: live at once (every mouse move, every frame while dragging), settled when the view stands still and the mouse or the center rested highlightDelay ms' },
        'interaction.highlight.delay': { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', when: m => highlighting(m) && m.interaction.highlight.update === 'settled', note: 'with highlight.update settled only', doc: 'settled: the rest before the highlight is set' },
        'interaction.highlight.labelFallback': { kind: 'enum', values: ['none', 'ancestor'], when: highlighting, note: 'nothing is highlighted', doc: 'a highlighted node without a label: ancestor shows the label of its nearest ancestor with one (only as the hover label), none shows no label' },
        'interaction.selection.mode':    { kind: 'enum', values: ['none', 'single', 'multi'], doc: 'the selection strategy: single replaces the old selection, multi keeps up to selection.max' },
        'interaction.selection.max': { kind: 'number', min: 1, max: 100, step: 1, when: m => m.interaction.selection.mode === 'multi', note: 'with selection multi only', doc: 'multi: the oldest selection is dropped beyond this' },
        'interaction.click.action':  { kind: 'typed', doc: 'what a click does besides onClick. A switch of the type keeps the other type\'s values',
                                       types: {
                                           select: '**select**: toggles the selection of the node',
                                           goto:   '**goto**: animates the node to the center',
                                           link:   '**link**: follows the address in the node\'s data (field) like a link',
                                           none:   '**none** (default): nothing' } },
        'interaction.click.action@link.field':     { kind: 'string', doc: 'the member of the node\'s data with the address (a node without one: nothing happens)' },
        'interaction.click.action@link.newWindow': { kind: 'boolean', doc: 'open the address in a new window (tab) instead of this one' },
        'interaction.click.onClick':  { kind: 'callback', doc: 'a click on a node (node, mouse position, layer)' },
        'interaction.selection.onChange': { kind: 'callback', doc: 'every selection change (node, selected)' },
        'interaction.hold.onHold':   { kind: 'callback', nullable: true, doc: 'the pointer pressed on a node for hold.duration ms without moving; no click follows' },
        'interaction.hold.duration': { kind: 'number', min: 100, max: 3000, step: 50, unit: 'ms', when: m => !!m.interaction.hold.onHold, note: 'no hold.onHold callback', doc: 'ms until hold.onHold' },
        'interaction.highlight.onChange': { kind: 'callback', doc: 'the highlighted node changed (mouse or center; undefined when leaving the tree)' },
        'interaction.onCenterNodeChange': { kind: 'callback', doc: 'the node in the center changed (node, path string)' },
        'navigation.bounds.keepTreeInView': { kind: 'boolean', when: m => !projectionIs(m, 'cayley'), note: 'not in the half-plane view (its focus is no visible point)', doc: 'the center of the view never lies beyond the tip of the tree: dragging, pinching and the wheel keep the translation on the boundary (the tree slides along it); the zoom and animations are not limited' },
        'navigation.zoom.bounds':       { kind: 'pair', min: .001, max: 1, step: .005, when: m => m.navigation.zoom.minFill === null || m.navigation.zoom.maxLinkLength === null, note: 'minFill and maxLinkLength replace both bounds', doc: 'the zoom λ stays within [min, max]; minFill replaces min, maxLinkLength max' },
        'navigation.zoom.minFill':       { kind: 'number', min: .3, max: 1, step: .01, nullable: true, doc: 'the tree never fills less than this share of the disk radius: the lower λ bound is computed per tree after loading, replacing zoom.bounds[0]' },
        'navigation.zoom.maxLinkLength': { kind: 'number', min: .1, max: 1, step: .01, nullable: true, doc: 'a normal link with its parent in the middle of the disk is at most this long (share of the radius): the upper λ bound, replacing zoom.bounds[1]' },
        'interaction.animation.duration': { kind: 'number', min: 0, max: 3000, step: 25, unit: 'ms', doc: 'ms of goto, gotoNode, gotoHome, gotoλ, gotoOverview' },
        'interaction.animation.easing': { kind: 'function', returns: 'number', when: m => m.interaction.animation.duration > 0, note: 'the animations are off (duration 0)', doc: 'the curve of those animations: share of the way at share t of the time, 0..1 (default: symmetric tanh sigmoid)' },
        'interaction.wheelFactor':       { kind: 'number', min: 1.01, max: 2, step: .005, doc: 'the zoom per wheel step' },
    }

    // ---------------------------------------------------------------------------------
    // the layer options, by layer type ('*': every layer) and option name

    const layerOptions = {
        '*': {
            invisible:  { kind: 'boolean', doc: 'the layer is not drawn' },
            hideOnDrag: { kind: 'boolean', doc: 'the layer is not drawn while dragging, pinching or animating' },
            plane:      { kind: 'enum', values: ['disk', 'content', 'overlay'], doc: 'the compositor plane (default by layer name)' },
            data:       { kind: 'data', doc: 'what the layer draws: a channel of the frame cache (links, paths, cells, emojis, …) or a function of the layer' },
            className:  { kind: 'string', doc: 'the CSS class of the layer\'s elements' },
            removed:    { kind: 'boolean', doc: 'the layer is taken out of the stack' },
        },
        'background': {},
        'cells': {
            hover:       { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'highlight the cell under the mouse (the events and callbacks fire either way)' },
            selection:   { kind: 'boolean', when: selecting, note: 'nothing is selected (interaction.selection.mode)', doc: 'highlight the cells of the selected nodes' },
            fill:        { kind: 'function', returns: 'color', doc: 'the fill of a cell (the cell\'s data is the node)' },
            stroke:      { kind: 'function', returns: 'color', doc: 'the stroke of a cell' },
            strokeWidth: { kind: 'function', returns: 'number', min: 0, max: .02, step: .0005, doc: 'the stroke width of a cell' },
        },
        'focus': {
            r:      { kind: 'function', returns: 'number', min: .004, max: 1, step: .004, doc: 'the radius of the circle (a function of the layer context)' },
            center: { kind: 'function', returns: 'point', doc: 'the center of the circle in disk coordinates (a function of the layer context)' },
        },
        'nodes': {
            show:        { kind: 'enum', values: ['leaves', 'all'], doc: 'which nodes get a disk: the leaves, the root and nodes with hidden children (draw.node.filter), or all; the API also takes a function of the node' },
            r:           { kind: 'function', returns: 'number', min: .002, max: .06, step: .001, doc: 'the radius; default draw.node.radius' },
            transform:   { kind: 'function', returns: 'string', doc: 'the SVG transform of a disk; default the node position scaled by draw.node.scale' },
            fill:        { kind: 'function', returns: 'color', doc: 'the fill of a disk (default: the theme)' },
            stroke:      { kind: 'function', returns: 'color', doc: 'the stroke of a disk' },
            strokeWidth: { kind: 'function', returns: 'number', min: 0, max: .02, step: .0005, doc: 'the stroke width of a disk' },
            hover:       Object.assign({ doc: 'how hover is shown: the path to the root, the node only, not at all', when: highlighting, note: 'nothing is highlighted' }, stateDisplay),
            selection:   Object.assign({ doc: 'how the selection is shown', when: selecting, note: 'nothing is selected (interaction.selection.mode)' }, stateDisplay),
            lazyScale:   { kind: 'number', min: 1, max: 3, step: .1, when: weightFilterOn, note: 'the weight filter is off: no node has hidden children', doc: 'nodes with hidden children (class lazy, red in the themes) are drawn this much larger' },
        },
        'arcs': {
            role:        { kind: 'enum', values: ['links', 'paths'], internal: true, doc: 'the links of the tree, or the hover and selection paths over them' },
            curvature:   Object.assign({ doc: 'the curvature of the arcs (1 the hyperbolic geodesic, −1 a sphere\'s great circle, 0 straight); default draw.link.curvature' }, curvature),
            stroke:      { kind: 'function', returns: 'color', doc: 'the stroke of an arc (default: the theme)' },
            strokeWidth: { kind: 'function', returns: 'number', min: .001, max: .05, step: .0005, doc: 'the width of an arc; default draw.link.width' },
            hover:       Object.assign({ doc: 'how hover is shown: the path to the root, the node\'s link only, not at all', when: highlighting, note: 'nothing is highlighted' }, stateDisplay),
            selection:   Object.assign({ doc: 'how the selection is shown', when: selecting, note: 'nothing is selected (interaction.selection.mode)' }, stateDisplay),
        },
        'stem': {
            curvature: Object.assign({ doc: 'the stem: 1 the geodesic into the gap, 0 a straight line, any other the projection\'s arc for that curvature to the same end (−1 a sphere\'s great circle; default draw.link.curvature)' }, curvature),
            width:     { kind: 'function', returns: 'number', min: .001, max: .05, step: .0005, doc: 'the width of the stem; default draw.link.width' },
        },
        'symbols': {
            transform: { kind: 'function', returns: 'string', doc: 'the SVG transform of a symbol' },
            hover:     Object.assign({ doc: 'how hover is shown', when: highlighting, note: 'nothing is highlighted' }, stateDisplay),
            selection: Object.assign({ doc: 'how the selection is shown', when: selecting, note: 'nothing is selected (interaction.selection.mode)' }, stateDisplay),
        },
        'images': {
            width:     { kind: 'number', min: .01, max: .3, step: .005, doc: 'the width of an image (disk units)' },
            height:    { kind: 'number', min: .01, max: .3, step: .005, doc: 'the height of an image' },
            imagehref: { kind: 'function', returns: 'string', doc: 'the image URL of a node; default precalc.imageHref (not set by the playground data)' },
        },
        'labels': {
            kind:       { kind: 'enum', values: ['text', 'emoji'], internal: true, doc: 'the labels beside their node, or the emojis centered on it' },
            text:       { kind: 'function', returns: 'string', doc: 'the text of a node; default precalc.label' },
            delta:      { kind: 'function', returns: 'point', doc: 'the offset of the text from the node' },
            color:      { kind: 'function', returns: 'color', doc: 'the color of the text (default: the theme)' },
            background: { kind: 'function', returns: 'boolean', doc: 'a background rect behind the label: on for every label, off, or per node' },
            scale:      { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'the size bound to the data (default 1), times draw.caption.shrinkAtRim' },
            maxLabels:  { kind: 'number', min: 0, max: 200, step: 1, doc: 'at most this many labels: the highest subtree weight × display scale² (big subtrees near the center first; the root always)' },
            hoverLabel: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'always a label for the node under the mouse (it counts in maxLabels)' },
            hoverPathLabels: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'labels on the path from the node under the mouse to the root, nearest first; they take maxLabels first, the other labels get the rest' },
            rootLabel:  { kind: 'boolean', doc: 'the root\'s label always while the root is visible, first in maxLabels (like the hover label), also when the root has precalc.labelOnHover' },
            asImage:    { kind: 'boolean', doc: 'every distinct text once as a cached bitmap (faster with many labels, a little blurry when zoomed by the browser)' },
        },
        'labels-force': {
            text:       { kind: 'function', returns: 'string', doc: 'the text of a node; default precalc.label' },
            color:      { kind: 'function', returns: 'color', doc: 'the color of the text (default: the theme)' },
            background: { kind: 'function', returns: 'boolean', doc: 'a background rect behind the label: on, off, or per node (default: the root)' },
            scale:      { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'the size bound to the data (default 1), times draw.caption.shrinkAtRim' },
            maxLabels:  { kind: 'number', min: 0, max: 200, step: 1, doc: 'at most this many labels' },
            hoverLabel: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'always a label for the node under the mouse (it counts in maxLabels)' },
            hoverPathLabels: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'labels on the path from the node under the mouse to the root, nearest first; they take maxLabels first, the other labels get the rest' },
            rootLabel:  { kind: 'boolean', doc: 'the root\'s label always while the root is visible, first in maxLabels (like the hover label), also when the root has precalc.labelOnHover' },
            rootLabelHighlight: { kind: 'boolean', when: (m, a) => !!a.rootLabel, note: 'with rootLabel only', doc: 'the root\'s label drawn like the highlighted label (box, border), at full size also at the rim, kept inside the view also when the root is filtered out or out of view: it says where one is (e.g. on a phone without a title)' },
            leaderLines: { kind: 'enum', values: ['auto', 'always', 'never'], doc: 'a line from a label to its node: when the label was pushed away from it, always, never' },
            transition: { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', doc: 'labels grow when they appear, shrink when they disappear, the others give way smoothly (0: off)' },
            hoverTransition: { kind: 'boolean', when: (m, a) => a.transition > 0 && highlighting(m), note: 'with a transition and a highlight only', doc: 'the label of the node under the mouse animated like the others (off: there and gone at once)' },
        },
        'labels-placed': {
            text:       { kind: 'function', returns: 'string', doc: 'the text of a node; default precalc.label' },
            background: { kind: 'function', returns: 'boolean', doc: 'a background rect behind the label: on, off, or per node' },
            scale:      { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'the size bound to the data (default 1), times draw.caption.shrinkAtRim' },
            maxLabels:  { kind: 'number', min: 0, max: 200, step: 1, doc: 'at most this many labels' },
            hoverLabel: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'always a label for the node under the mouse (it counts in maxLabels)' },
            hoverPathLabels: { kind: 'boolean', when: highlighting, note: 'nothing is highlighted', doc: 'labels on the path from the node under the mouse to the root, nearest first; they take maxLabels first, the other labels get the rest' },
            rootLabel:  { kind: 'boolean', doc: 'the root\'s label always while the root is visible, first in maxLabels (like the hover label), also when the root has precalc.labelOnHover' },
            leaderLines: { kind: 'enum', values: ['auto', 'always', 'never'], doc: 'a line from a label to its node: for labels placed away from it, always, never' },
            transition: { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', doc: 'labels grow and shrink, a label that changes its place glides there (0: off)' },
        },
        'emoji-backgrounds': {
            emojiLayer: { kind: 'string', doc: 'the emoji layer it lies under: its scale and the size of its emojis' },
            padding:    { kind: 'number', min: .8, max: 2, step: .05, when: (m, a, layer) => !layer(a.emojiLayer).invisible, note: 'the emoji layer is off', doc: 'the radius of a disk: half the emoji\'s larger side times this' },
            fill:       { kind: 'function', returns: 'color', when: (m, a, layer) => !layer(a.emojiLayer).invisible, note: 'the emoji layer is off', doc: 'the fill of a disk (default: the theme)' },
            stroke:     { kind: 'function', returns: 'color', when: (m, a, layer) => !layer(a.emojiLayer).invisible, note: 'the emoji layer is off', doc: 'the border of a disk (default: the theme)' },
        },
        'interaction': {
            pointerRadius: { kind: 'number', min: .3, max: 1, step: .01, doc: 'where the pointer acts: the capture circle, the clamp of a drag point and the pinch center; default navigation.bounds.pointerRadius' },
        },
        'traces': {},
        'highlight-marker': {
            r:          { kind: 'function', returns: 'number', min: .002, max: .1, step: .001, when: highlighting, note: 'nothing is highlighted', doc: 'the radius of the disk in the center of the disk (a number or a function of the layer context, e.g. of draw.caption.height), times the rim factor (draw.caption.shrinkAtRim) where it is' },
            duration:   { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', when: highlighting, note: 'nothing is highlighted', doc: 'the way from the old to the new highlighted node, along the tree (0: it jumps)' },
            fill:       { kind: 'function', returns: 'color', when: highlighting, note: 'nothing is highlighted', doc: 'the fill of the disk, a function of the highlighted node (default: the theme)' },
            stroke:     { kind: 'function', returns: 'color', when: highlighting, note: 'nothing is highlighted', doc: 'the border of the disk, a function of the highlighted node (default: the theme)' },
        },
    }
    // hideOnDrag has no effect on these layer types (drawn once, not per frame)
    const noHideOnDrag = ['background']
    layerOptions.paths = layerOptions.arcs
    // the emojis: a label layer of kind 'emoji' without the label limit (every icon is drawn)
    layerOptions.emojis = Object.fromEntries(['kind', 'text', 'delta', 'color', 'background', 'scale', 'asImage'].map(k => [k, layerOptions.labels[k]]))
    layerOptions.emojis.text = { kind: 'function', returns: 'string', doc: 'the icon of a node; default precalc.icon' }

    // what a layer type draws
    const layerDocs = {
        'background':    'the background of the projection (the disk, the half-plane)',
        'cells':         'the voronoi cells of the visible nodes: the click areas, always computed (hover and click find the node under the pointer with them); this layer only draws them',
        'focus':         'an indicator circle of the disk (a radius of the filter or the interaction, the zoom λ)',
        'nodes':         'the node disks',
        'arcs':          'the links of the tree as geodesics of the projection',
        'paths':         'the hover and selection paths, drawn over the links (thicker, in the path\'s color)',
        'stem':          'the root\'s stem: from the root into the gap of the root wedge',
        'symbols':       'a star for the root and the start node of the filter\'s path',
        'images':        'images of nodes with precalc.imageHref, centered on the node',
        'labels':        'labels at their node, without placement against each other',
        'emojis':        'the icons (precalc.icon) centered on their node, as bitmaps; the slowest layer to render',
        'emoji-backgrounds': 'a disk with a border under every emoji, as large as the emoji (off by default)',
        'labels-force':  'labels moved by a relaxation: pulled to their rest place (above the node in the center, outward toward the rim), pushed apart where they overlap; positions kept between frames',
        'labels-placed': 'labels placed on candidate positions like on a map: never overlapping, a label without a free place is left out',
        'interaction':   'mouse, touch and wheel: hover, drag, pinch, zoom, click and hold',
        'traces':        'touch traces while touching',
        'highlight-marker': 'a disk on the highlighted node; when the highlight moves on it moves there along the tree, up to the common ancestor and down (off by default)',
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
        'data':                         'the hierarchy: where it comes from (the loader) and what each node gets once it is loaded (icon, image, clickable, cell)',
        'lang':                         'the labels\' language: the language map (node name → text), its loader and what each node gets from it (label, wiki)',
        'layout.rootWedge':             'the wedge the root\'s children go into; the gap opposite is where the stem goes',
        'navigation':                   'how the view moves, where it starts and where it may go: the transformation (hyperbolic), the start (fit, overview or a view), where the zoom and the view may go',
        'navigation.zoom':              'where the zoom λ may be: its bounds (fixed or from the tree: min fill, max link length), for every zoom (the start, the wheel, pinch, gotoλ)',
        'navigation.bounds':            'where the view may go: never beyond the tip of the tree nor into the stem gap (dragging, pinching, the wheel)',
        'filter':                       'which nodes are drawn: culling beyond a radius and by weight (the number of visible nodes), the focus circle, which nodes get a label',
        'filter.culling':               'culling: nodes beyond the radius are hidden; the weight filter keeps the number of visible nodes within a range',
        'filter.focus':                 'the focus circle around the center: inside it the weight filter hides nothing; it grows when you zoom in',
        'filter.labels':                'which nodes get a label: their score (default the subtree weight), lowered by the distance from the center of the view (centerDistance)',
        'view':                         'how the plane is shown on the screen: the projection, the growth direction, the disk\'s size and its clip circle',
        'draw':                         'what the layers draw with, shared by several of them: the node disks, the links, the labels\' size, the root\'s stem',
        'draw.node':                    'the node disks: their radius, their scale and which nodes get one',
        'draw.link':                    'the links: their width and curvature (a layer can override the curvature)',
        'draw.caption':                 'the labels\' size: the font, the line height in disk units or in screen pixels, how they shrink toward the rim',
        'draw.stem':                    'the root\'s stem: how far its end may move from the middle of the edge',
        'layers':                       'the layer stack in drawing order and the options of each layer (visible, hide on drag, its own options)',
        'interaction':                  'what the pointer, the wheel and touch do: the highlighted and the selected nodes, hold, click, the wheel step, the animations',
        'interaction.highlight':        'the highlighted node (the hover path, cell and label): the node under the mouse or the center node, when it is set, the label fallback',
        'interaction.selection':        'the selected nodes: none, one or several, at most how many, the callback on every change',
        'interaction.hold':             'holding the pointer on a node: after how long, and the callback (none: a long press is a click)',
        'interaction.click':            'a click on a node: select it, move it to the center or nothing, and the callback',
        'interaction.animation':        'the animations of goto and its kin: duration and easing curve',
    }

    // what the library's presets (and the playground's own) are for
    const presetDocs = {
        modelBase:     'the library\'s defaults as a preset (changes nothing; for reading them)',
        infovis:       'information visualization: values of the nodes as sizes and colors of nodes, links, cells and label backgrounds, with d3-scales; a click toggles the selection (options: value, colorValue, interpolator, ...)',
        infovisEmoji:  'information visualization with emojis: their size bound to the value, labels without background, links and disks colored by the value',
        infovisFiles:  'a file system tree: the size as cell color and node size, the number of files as link width and color, folders labeled with their size',
        highlightCell: 'the highlighted node shown by its voronoi cell, no moving disk',
        highlightDisk: 'the highlighted node shown by a disk that moves along the tree to the next one (layer highlight-marker)',
        playground:    'the playground\'s own settings: more visible nodes (150–750), no emojis (the slowest layer), a click moves the node to the center',
    }

    window.hytOptions = {
        groupDocs, presetDocs,
        options, layerOptions, layerDocs, noHideOnDrag, optionInfo, layerOptionInfos, layerOptionInfo,
        named, namedFor, interpolators, scaleTypes, valueNames, isScaleSpec, isSource, resolveValue, resolveNamed, defaultTypeOf, palette,
    }
})()
