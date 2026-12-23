// The catalog of the d3-hypertree options: what kind of value an option takes, its
// bounds and its documentation, for tools (the playground builds its controls from it,
// the tests keep it complete). Part of the entry d3-hypertree/meta, not of the library's
// bundle: no application needs it at run time.
//
// when(model, layer): whether the option takes effect in the model (a tool disables its
// control otherwise, with `note` as the reason); layer(name) gives a layer's effective
// options. A layer option's when(model, args, layer) gets the layer's own options too.
//
// A test (test/tests/options.spec.mjs) keeps the catalog complete: every default of the
// library has a descriptor, every descriptor describes an existing option.
// (Until 2026-11-30 playground/options.js, a script with the global hytOptions.)

/** What the catalog says about an option. */
export interface OptionInfo {
    kind:       string                          // 'number', 'boolean', 'enum', 'string', 'color', 'range', 'function', 'callback', 'typed', 'nodeScale', 'valueScale' (scales.ts), ...
    doc?:       string                          // Markdown
    min?:       number
    max?:       number
    step?:      number
    unit?:      string
    values?:    any[]                           // enum: the values
    valueDocs?: { [value:string]: string }
    returns?:   string                          // function: what it returns ('number', 'color', 'string', 'boolean', 'point'; a callback 'void')
    params?:    string[]                        // function, callback: its parameters as TypeScript writes them, e.g. ['n: N'], ['t: number']
    output?:    'length' | 'factor' | 'color'   // nodeScale (scales.ts NodeScale): what it puts out
    value?:     string                          // valueScale (scales.ts ValueScale): the value it reads, a name of SCALE_VALUES
    format?:    string                          // string: what the text is (JSON Schema format), e.g. 'font-size' (a CSS size)
    types?:     { [type:string]: string }       // typed: a doc per type
    when?:      (model:any, ...more:any[])=> boolean   // whether the option takes effect now
    note?:      string                          // why not (with when)
    [more:string]: any
}

const π = Math.PI
const stateDisplay = { kind: 'enum', values: ['path', 'node', 'none'],
                       valueDocs: { path: 'the path from the node to the root', node: 'the node only', none: 'not at all' } }
const curvature = { kind: 'number', min: -5, max: 5, step: .1 }
// conditions shared by several options
const countOn = m => !!m.filter.nodes.count
const highlighting = m => m.interaction.highlight.node !== 'none'
const selecting = m => m.interaction.selection.mode !== 'none'
// the label layer is shown: the label choice (filter.labels) and the labels' size act through it
const labelsShown = (m, layer) => !(layer('labels') || {}).hidden
const NO_LABELS = 'the label layer is hidden'
const angleOn = m => !!m.filter.nodes.filters.angle && countOn(m)
const ANGLE_OFF = 'the filter nodes.filters.angle or the count filter is off'
// a scale of the model reads this input (a node scale's description, or a built one's fn.scale: draw, the layers' options)
const scaleReads = (m, input:string) : boolean => {
    const seen = (o, depth:number) : boolean => {
        if (!o || depth > 6 || (typeof o !== 'object' && typeof o !== 'function')) return false
        const spec = typeof o === 'function' ? o.scale : o
        if (spec && typeof spec.scale === 'string' && spec.input === input) return true
        return typeof o === 'object' && !Array.isArray(o) && Object.keys(o).some(k => seen(o[k], depth + 1))
    }
    return seen(m.draw, 0) || seen(m.layers && m.layers.options, 0)
}
// a filter of the culling or of the labels reads the relatedness, or a node scale
const relatednessOn = m => !!m.filter.nodes.filters.relatedness || !!m.filter.labels.filters.relatedness || scaleReads(m, 'relatedness')

// a filter of the culling's weight (filter.nodes.filters.<name>) or of the label score
// (filter.labels.filters.<name>; filter/terms.ts): `{ weight, scale? }` or null (off); its
// members the weight and, where the filter reads its value through one, the scale
const WEIGHT_DOC = 'How much the filter counts: the exponent of its value in the product.\n\n- `1`: the value as it is\n- larger: the filter decides more\n- `0`: no influence'
const SCALE_DOC = 'A scale of the value before the weight: a scale description (`{ scale: \'symlog\' }`, `{ scale: \'linear\', domain, range, clamp }`) or a function of the value; none: the value as it is.\n\n- a scale without a domain and range maps the value as it is\n- the output must stay positive and keep the order of the value; the library keeps it above `1e-9`'
// (scale: its doc and the value it reads, scales.ts SCALE_VALUES)
const FILTER = (doc:string, o:{ scale?:{ doc:string, value:string }, when?:(m, layer)=> boolean, note?:string } = {}) : OptionInfo => Object.assign(
    { kind: 'object', nullable: true, doc: `${doc}\n\n\`null\`: the filter is off, its factor 1 for every node.`,
      members: Object.assign({ weight: { kind: 'number', min: 0, max: 5, step: .1, doc: WEIGHT_DOC } },
                             o.scale ? { scale: { kind: 'valueScale', value: o.scale.value, returns: 'number', nullable: true, params: ['value: number'], doc: `${o.scale.doc}\n\n${SCALE_DOC}` } } : {}) },
    o.when ? { when: o.when, note: o.note } : {})
// a filter of the label score: active only while the label layer is shown
const labelFilter = (doc:string, o:{ scale?:{ doc:string, value:string }, needs?:(m)=> boolean, needsNote?:string } = {}) : OptionInfo =>
    FILTER(doc, { scale: o.scale, when: (m, layer) => labelsShown(m, layer) && (!o.needs || o.needs(m)), note: o.needs ? `${o.needsNote}, or ${NO_LABELS}` : NO_LABELS })
// a quota of the label choice that follows a rule (filter.labels.quotas.<name>): max, show
const labelQuota = (name:string, most:number, max:string, show:string, needs?:(m)=> boolean, needsNote?:string) : { [path:string]: OptionInfo } => {
    const p = `filter.labels.quotas.${name}`
    const shown = (m, layer) => labelsShown(m, layer) && (!needs || needs(m))
    const note = needs ? `${needsNote}, or ${NO_LABELS}` : NO_LABELS
    return {
        [`${p}.max`]:  { kind: 'number', min: 0, max: most, step: 1, when: shown, note, doc: `${max}\n\n\`0\`: the quota is off.` },
        [`${p}.show`]: { kind: 'enum', values: ['ifVisible', 'evenIfNotVisible'], when: (m, layer) => shown(m, layer) && m.filter.labels.quotas[name].max > 0, note: `the quota is off (max 0), ${note}`, doc: show,
                         valueDocs: { ifVisible: 'only while the node is visible, the label at its node',
                                      evenIfNotVisible: 'the label is shown also while its node is not visible (it stands beside its node like every other label), as far as the frame has the node\'s position: the root always, another node while the filter keeps it (the selected nodes are kept)' } },
    }
}
// the members of a type of filter.labels.quotas.areas
const labelAreas = (type:string, bounds:OptionInfo, areas:string) : { [path:string]: OptionInfo } => {
    const p = `filter.labels.quotas.areas@${type}`
    return {
        [`${p}.bounds`]:   bounds,
        [`${p}.max`]:      { kind: 'numbers', min: 0, max: 200, step: 1, doc: `The labels per ${areas}, in the order of the ${areas}s: at most this many of the candidates that lie in it, the best score first.` },
        [`${p}.unusedTo`]: { kind: 'number', min: 0, max: 20, step: 1, nullable: true, doc: `The index of the ${areas} that also gets the places the middle (\`quotas.focus\`) and the other ${areas}s leave unused, e.g. where the view shows little of the tree on one side: the total stays about the same.\n\n\`null\` (default): unused places stay unused.` },
    }
}
const wedgeLayout = m => m.layout.type === 'berge' || m.layout.type === 'buchheim'
const projectionIs = (m, ...kinds) => kinds.includes(m.view.projection.type)
const CLIP_CIRCLE = ['poincare', 'klein', 'equal-area', 'equidistant', 'stretch']   // the projections that clip with clipRadius

// ---------------------------------------------------------------------------------
// the core options, by path (the longest described prefix of a path describes it)
//
// typed options (config/typed.ts: { type, ...members }): kind 'typed' at the option's
// path with a doc per type (types); the members every type has as path.member, a
// type's own members as path@type.member (their defaults in the type's class)

const options : { [path:string]: OptionInfo } = {
    'lang.map':                 { kind: 'object',   doc: 'Labels by node name: the **base** of the language map, e.g. `{ Felidae: \'Katzen\' }`.\n\nThe labels the language loader delivers (`lang.loader`) go over it: a name in both takes the loader\'s text. Useful for a few fixed names that every language shares.\n\nA change applies live: the labels are made again (`lang.initBFS`), the tree stays where it is.' },
    'data.icons':             { kind: 'object',   doc: 'An emoji per node name (or id), e.g. `{ Felidae: \'🐈\' }`, or an image `{ href: \'icons/cat.svg\' }` (drawn once as a bitmap at the size of an emoji, like one).\n\nApplied once when the tree is initialized: it sets `precalc.icon`, which the `emojis` layer draws (and `emoji-backgrounds` puts a disk under). A node without an entry has no emoji.\n\nA change re-initializes the tree without loading it again.' },
    'data.loader':              { kind: 'callback', doc: 'Loads the data and calls back with a d3 hierarchy: `(ok)=> ok(root)`.\n\nReady-made:\n- `loaders.fromData(json)`: a hierarchy you already have\n- `loaders.fromFile(url)`: a `.d3.json` file (children arrays), also CSV with dot paths, SKOS, TreeML\n- the generators (`nTree`, `star`, `path`, `deepStar`): trees for tests\n\nA new loader loads a new tree: the only change that does.' },
    'lang.loader':              { kind: 'callback', doc: 'Loads the language map (node name → text) and calls back with it: `(ok)=> ok(map)`.\n\n`lang.initBFS` turns it into the labels. A language switch is a new loader (`api.setLangloader`): the tree stays, only the labels change; a loader that comes back after a newer one was set is ignored.' },
    'data.progress':            { kind: 'callback', doc: 'The initialization of a loaded tree, step by step: `(step, index, count)=> …`, called before each step starts.\n\nThe steps: `tree` (the hierarchy), `weights` (the layout weights), `nodes` (`data.initBFS`, the child order, the icons), `labels` (`lang.initBFS`, the labels measured), `zoom` (the zoom bounds and the start zoom); then once `done`. A language change reports `labels` alone.\n\nWith a function the tree yields to the browser before every step, so a loading screen can draw (a large tree takes seconds to initialize); `null` (default): one synchronous run.' },
    'data.initBFS':             { kind: 'callback', doc: 'Called for **every node** once after loading, breadth first: `(ht, n)=> …`.\n\nSets what the node shows besides its label, e.g.\n- `n.precalc.icon`: its emoji, or an image `{ href }`\n- `n.precalc.imageHref`: an image (the `images` layer)\n- `n.precalc.clickable`: whether a click acts on it\n\nRuns before the layout, so it may set data the weights read. A change re-initializes the tree (no new loading).' },
    'lang.initBFS':             { kind: 'callback', doc: 'Called for every node after both loaders, and again on every language change: `(ht, n)=> …`.\n\nSets the texts the label layers draw:\n- `n.precalc.label`: the label (`\\n` gives several lines)\n- `n.precalc.labelDetail`: optional, a second text shown instead of the label while the node is highlighted, e.g. more lines, or for a node without a label of its own its ancestor\'s name (`n.parent.precalc.label || n.parent.precalc.labelDetail`: the parent comes first)\n\nA node without either gets no label drawn.' },

    'layout':                   { kind: 'typed', doc: 'The layout: where the nodes go in the disk. It runs on every zoom step (λ changes the link length), so it decides much of what you see while zooming.\n\n- `weight`, `childOrder` and `rootWedge` belong to **every** type\n- every type has its own members (shown under the type)\n- a switch of the type keeps the old type\'s values in `layout.inactive` and brings them back when you switch back; "show inactive" shows them\n\nA change applies live: the tree is laid out again, the zoom bounds measured again, the view stays where it is. An own `Layout` class or a plain function `(root, λ)=> void` can be the type too.',
                                  types: {
                                      berge:       '**Bergé** (default): each child gets a part of its parent\'s wedge by its weight, every link has the length λ (shorter near the root, `rootLinkLength`).\n\nThe only layout that suits the weight filter: a subtree keeps its wedge whether its children are drawn or not. Fans of many leaves can form a staircase (`fan: \'multirow\'`).',
                                      buchheim:    '**Tidy tree** (Buchheim, the algorithm of `d3.tree`) bent into the root wedge: the levels on rings of `depth × λ`, the subtrees packed without overlap.\n\nRegular and compact for balanced, shallow trees (e.g. `flare.csv`); a large tree gets crowded at the rim.\n\n**Not suited to deep, uneven trees.** The tidy rule centers every parent between its first and its last child, not above its main child (the child with the most leaves). How far the main child then lies beside its parent depends on its share of the leaves and on where its siblings are (measured on the Open Tree\'s insects, as a share of the main child\'s own width):\n\n- main child with 90 % or more: almost straight (about 7 %)\n- main child with 50–90 %, its siblings on one side: 30–50 % beside its parent\n- the same with siblings on both sides: about half of that\n- below 50 % there is no main line, the parent between similar children is normal\n\nWhen the side of the siblings changes from level to level, a line of descent zigzags; over many levels it becomes a slalom, and the small siblings that push it aside are often hidden by the filter. On Insecta 77 % of the branchings are of that kind over up to 71 levels, on `flare.csv` none (4 levels). For such trees use `berge`: there the main child gets almost its parent\'s whole wedge and its line runs straight.',
                                      spiral:      '**Spiral**: the nodes in breadth-first order on a spiral around the root.\n\nA view for many nodes of similar importance, e.g. a flat list. Independent of λ unless `zoom` is on.',
                                      unitLines:   '**Unit lines**: a test layout, the nodes on straight lines. For checking projections and the drawing, not for real data.',
                                      unitVectors: '**Unit vectors**: a test layout, the children on the four unit directions. For checking the transformation and the projections.' } },
    'layout.weight':            { kind: 'function', returns: 'number', doc: 'The layout weight of a node. Summed over the subtree, it is the subtree\'s share of its parent\'s wedge.\n\n- default: leaves `1`, inner nodes `0`: a subtree takes the room of its leaves\n- `n => 1`: every node counts, deep chains get more room\n- a value of the data, e.g. `n => n.data.size`: room by size, as in a treemap\n\nThe weights are computed once per tree (and on a change of this option); the layout and `weightScale` (link width) use them.' },
    'layout.childOrder':        { kind: 'enum', values: ['data', 'balanced', 'balanced-leaves-outside', 'balanced-leaves-inside', 'alternating'], when: wedgeLayout, note: 'this layout places its nodes in its own order', doc: 'The order of the children in their parent\'s wedge, by their subtree weight.\n\n`balanced` gives the calmest picture for real trees: the main line of descent runs straight through the middle.',
                                  valueDocs: { data: 'as in the data', balanced: 'the heaviest child in the middle, the others on the lighter side: the heaviest path runs straight, like a spruce', 'balanced-leaves-outside': 'balanced, the leaf children (a fan) on the outer ends, half on each side: a fan does not push the branches aside', 'balanced-leaves-inside': 'balanced, the leaf children (a fan) between the two heaviest branches, which flank it', alternating: 'as in the data, reversed on every second level (even heights)' } },
    'layout@berge.fan':         { kind: 'typed', nullable: true, doc: 'The leaf children of a node with many of them (a **fan**): how they are laid out.\n\n`null` (Bergé\'s own default): one row, every leaf its own angle: a big fan squeezes its siblings into thin slivers. The default configuration turns `multirow` on. Try it with the star generator (a root with hundreds of leaves).',
                                  types: {
                                      multirow: '**Multirow** (on in the default configuration): the leaf children in several rows, a **staircase** of columns. The node needs only the angle of its columns. `step` and `runDivisor` shape the staircase.' } },
    'layout@berge.fan.min':     { kind: 'number', min: 2, max: 50, step: 1, doc: 'From this many leaf children on, a node\'s leaves are a fan; fewer stay in one row.\n\nDefault `3`. Higher values keep small families in a row and lay out only big fans as one.' },
    'layout@berge.fan@multirow.step': { kind: 'number', min: 0, max: .5, step: .01, doc: 'The step of the staircase: each further row lies this many link lengths further out.\n\nLarger: rows farther apart, the fan reaches deeper; `0`: all rows at one distance (columns side by side). Default `.15`.' },
    'layout@berge.fan@multirow.runDivisor': { kind: 'number', min: .5, max: 8, step: .1, doc: 'How many leaves go into one column of the staircase: `k / ln k / runDivisor` of `k` leaf children.\n\n- larger: shorter columns, more of them: a wider fan\n- smaller: longer columns, fewer: a narrower, deeper fan\n\nDefault `2`.' },
    'layout@berge.rootLinkLength': { kind: 'number', min: .01, max: 1, step: .01, doc: 'The link length of the root\'s children, as a share of λ.\n\n- default `.5`: the root\'s children half as far as the other links, the rest of the tree gets more room\n- `1`: every link the same length\n- small values (`.1`) with `rootLinkRamp`: the first levels close together, the outer tree gets the room; the Tree of Life\'s rectangle view used `.1`' },
    'layout@berge.rootLinkRamp':   { kind: 'boolean', when: m => m.layout.rootLinkLength < 1, note: 'rootLinkLength is 1 (nothing to ramp)', doc: 'Off (default): only the root\'s children get `rootLinkLength`, every other link is whole.\n\nOn: the links grow linearly from `rootLinkLength` at the root\'s children to whole ones at the leaves (by a node\'s place between the root and its deepest leaf).' },
    'layout@berge.linkDecay':   { kind: 'number', min: .7, max: 1.1, step: .01, doc: 'The link length changes by this factor per level: a link at depth `d` is `λ × linkDecay^(d−1)` long (times `rootLinkLength` for the root\'s children, or its ramp with `rootLinkRamp`).\n\n- `1` (default): every link λ, as before\n- below `1`: deeper links shorter, the subtrees more compact toward the rim, deep trees show more levels at once\n- above `1`: deeper links longer, the tree reaches the rim sooner\n\nUseful: `.7`–`1.1`. Measured on a ternary tree of depth 7: at `.65` and below the tree no longer reaches the rim, the weight filter cannot hide anything and every node is drawn (slow); from `1.15` on the deep levels are pushed onto the rim and a third of the visible nodes is left.\n\nThe zoom bounds are measured again after a change.' },
    'layout@berge.squeeze':     { kind: 'typed', nullable: true, doc: 'The squeeze compensation: in proportion to their size a big child takes nearly all of the wedge and its small siblings become thin slivers. This gives the small children more room: where (`at`), how much (`exponent`) and, by the type, with what.\n\n`null` (default): none, the parts in proportion to the size.',
                                  types: {
                                      angle: '**Angle**: a wider part of the parent\'s wedge; the big child\'s part gets narrower.',
                                      link:  '**Link**: the parts stay in proportion (the angles as without compensation) and the child\'s link gets longer instead, which widens its own wedge by the same gain: room further out, the forks unchanged; its first stretch leaves the parent at the narrow angle.' } },
    'layout@berge.squeeze.at': { kind: 'enum', values: ['all', 'dominant'], doc: 'Where the squeeze compensation applies: the common choices by name, in code also a function of the node (`n => …`: the nodes where it applies as with `all`).\n\n`dominant` helps the small branches beside one big one, and leaves the forks of similar branches as they are.',
                                  valueDocs: { all: 'at every node, to each child (the fan as one child); default', dominant: 'only at a node where one child weighs more than all its siblings together: that child against the others as one group; inside the group, and at every other node, in proportion' } },
    'layout@berge.squeeze.exponent': { kind: 'number', min: .2, max: 1, step: .05, doc: 'How much room the small children get: their room as if the children shared their parent\'s wedge by their angle weight to this power.\n\n- `1`: none, in proportion to their size; a big child takes nearly all, its small siblings are thin slivers\n- below `1`: the small siblings get more than their size (`.5`: the square root); the fan of a node (its leaves, and many tiny subtrees) counts together as one child\n\nIn code also a function of the node (`n => …`): the exponent at that node, for its children\'s parts (read once when the layout is prepared). Default `.75`.' },
    'layout@buchheim.cousinSeparation': { kind: 'number', min: 1, max: 4, step: .1, doc: 'The gap between neighboring subtrees with different parents, in siblings\' gaps (siblings have `1`).\n\nLarger: families stand apart more clearly, the tree gets wider. Default `2`, as in `d3.tree`.' },
    'layout@buchheim.depthDivides': { kind: 'boolean', doc: 'The gaps divided by the depth (the radial variant of `d3.tree`): the deep levels, which have more room on their larger rings, get narrower gaps (default on).\n\nOff: the same gaps on every ring, the inner rings get crowded.' },
    'layout@spiral.nodesPerTurn': { kind: 'number', min: 4, max: 200, step: 1, doc: 'How many nodes make one turn of the spiral.\n\nDefault `24`. Fewer: a tight spiral with many turns; more: an open spiral with few turns.' },
    'layout@spiral.zoom':       { kind: 'boolean', doc: 'The spiral follows the zoom λ: node `i` at the hyperbolic radius `λ × √i`, the area per node about constant.\n\nOff (default): a fixed spiral, `r = 2^(i/n) − 1` (`n` = `nodesPerTurn`); the wheel then changes nothing.' },
    'navigation.start':         { kind: 'typed', doc: 'Where the tree starts after loading.\n\n- with a start view (`overview`, `view`, `node`) the tree zooms up from a point and moves there\n- `api.gotoStart()` goes back to it, e.g. for a home button\n- a switch of the type keeps the other type\'s values (`inactive`)\n\nA change applies live: the view goes to the new start.',
                                  types: {
                                      fit:      '**Fit** (default): the tree as loaded, its outermost visible node within `size` of the disk radius, the root at `position` (the center without one). No animation.',
                                      overview: '**Overview** (as `api.overview()`): the root at the bottom, the main branchings in the middle, the branches filling the disk. Computed per tree, a good start for unknown data.',
                                      view:     '**View**: a given view `{ P, λ }`: the root at `P`, the zoom λ. For a fixed, hand-picked start (the app\'s start views per branch page).',
                                      node:     '**Node**: the first node `find` accepts in the middle, at the zoom λ. For a start on a given node, e.g. one named in a shared link; without one, the overview.' } },
    'navigation.start@fit.size':     { kind: 'number', min: .3, max: .98, step: .01, doc: 'The start zoom: the outermost visible node lies within this share of the disk radius.\n\nDefault `.97`: the tree almost fills the disk. Smaller: room around the tree.' },
    'navigation.start@fit.position': { kind: 'point', min: -.9, max: .9, step: .01, nullable: true, doc: 'The translation at the start: where the root sits in the disk, e.g. `{ re: 0, im: .5 }` (below the center).\n\nOff (default): the root in the center.' },
    'navigation.start@view.P':       { kind: 'point', min: -.95, max: .95, step: .005, doc: 'The translation of the start view: where the root sits in the disk (`re` to the right, `im` down; the rim at 1).\n\nThe playground\'s state display shows the current `P` while you navigate: navigate to a view you like and copy it here.' },
    'navigation.start@view.path':    { kind: 'numbers', min: 0, max: 1000, step: 1, doc: 'The node of the start view: its path of child indices from the root, in the order the data gave (`api.pathOf(n)`; `[]` the root, default). `P` is then where this node sits in the disk.\n\n`api.view()` gives `{ path, P, λ }` of the current view: e.g. for a shared link. A path that names no node: the start is the overview.' },
    'navigation.start@view.λ':       { kind: 'number', min: .005, max: .6, step: .005, doc: 'The zoom of the start view: the link length λ (larger: zoomed in, longer links).\n\nKept within `navigation.zoom` bounds. Default `.3`.' },
    'navigation.start@node.find':    { kind: 'function', returns: 'boolean', nullable: true, doc: 'Which node the start view puts in the middle: the first node for which it returns `true`, e.g. `n => n.data.id === idFromTheLink` (a node named in a shared link).\n\nOff (default) or no such node: the start is the overview.' },
    'navigation.start@node.λ':       { kind: 'number', min: .005, max: .6, step: .005, doc: 'The zoom of the start view on the node: the link length λ (larger: zoomed in).\n\nKept within `navigation.zoom` bounds. Default `.3`.' },
    'layout.rootWedge.orientation': { kind: 'angle', min: 0, max: 2 * π, step: π / 180, doc: 'The direction of the root wedge: where the root\'s children go, in radians.\n\nDefault `3π/2` (270°): the tree grows upward from the root. The stem leaves the root in the opposite direction, through the wedge\'s gap.' },
    'layout.rootWedge.angle':   { kind: 'angle', min: π / 18, max: 2 * π, step: π / 180, doc: 'The opening angle of the root wedge: how much of the circle around the root the tree may use.\n\n- default `3π/2` (270°): the gap of 90° opposite is where the stem goes\n- `2π`: the full circle, no gap, no room for the stem\n- small angles: a narrow tree, as on the app\'s main page' },

    'filter.nodes.radius':     { kind: 'number', min: .5, max: .995, step: .005, doc: 'Nodes beyond this radius of the disk are hidden (`isOut99`), whatever their weight.\n\nDefault `.99`: the last sliver at the rim, where nodes are tiny, stays empty. Smaller values leave a ring around the tree.' },
    'filter.weights.angle.minAngle':   { kind: 'number', min: 0, max: 60, step: .5, when: angleOn, note: ANGLE_OFF, doc: 'Siblings whose links leave their parent in directions that differ by less than this angle (degrees; the drawn arcs, `draw.link.curvature`) look like one line: the **lighter one** (by the branch weight, `precalc.cullingWeight`, whatever the filters are) loses weight by the filter `nodes.filters.angle`, which switches it on and off.\n\n- default `10`; `1`: lines that can not be told apart\n- a scale or a function of the parent for an angle per parent, e.g. by its distance from the center: `{ scale: \'linear\', input: \'r\', domain: [.4, .9], range: [0, 30], clamp: true }`; `0` (a function also `null`): none there' },
    'filter.nodes.count':      { kind: 'object', nullable: true, doc: 'The **count filter**: a target number of visible nodes decides how many are drawn, the filters (`nodes.filters`) which: the lightest subtrees are hidden first.\n\n- it keeps the drawing cost about constant however large the tree is\n- what is hidden depends on the view: zoom in and more of the local tree appears\n- every visible node counts; the filter `centerDistance` keeps the middle of the view complete\n\nOff: every node within `nodes.radius` is visible: fine for small trees, large trees get slow.' },
    'filter.nodes.count.visibleNodes': { kind: 'range', min: 10, max: 8000, step: 10, when: countOn, note: 'the count filter is off', doc: 'The number of visible nodes the filter aims at: above `max` it hides more, below `min` it shows more.\n\n- default `150–500`; a page with one large tree may take `750–1000`, a phone `250–400`\n- more nodes: more detail, slower frames (every visible node costs in every layer)\n- useful: `100`–`3000`; above about `1500` dragging gets noticeably slower on a desktop, on a phone above about `500`\n\nThe filter adapts its threshold a little on every update, so the visible set settles over a few frames (see `alpha`).' },
    'filter.nodes.keep':       { kind: 'number', min: 1, max: 5, step: .1, when: countOn, note: 'the count filter is off', doc: 'Against flicker: a node **shown in the last frame counts this much heavier** (default `1.5`; `1`: no preference).\n\n- at the threshold: a shown node is hidden only under threshold / keep, so nodes do not come and go with every step of the count filter; the filter still reaches its range, it hides the next nodes instead\n- among siblings closer than `weights.angle.minAngle` (`nodes.filters.angle`): the shown ones are placed first, a newcomer fills a gap wide enough or displaces a shown one only when heavier by this factor, so the shown children of a fan stay' },
    'filter.nodes.count.alpha': { kind: 'number', min: 1.005, max: 1.3, step: .005, when: countOn, note: 'the count filter is off', doc: 'How fast the filter adapts its weight threshold per update: the factor of one step (default `1.2`).\n\nLarger: the visible set settles in fewer frames but may overshoot and flicker; smaller: smoother, slower. Useful: `1.01`–`1.3`.' },
    'filter.weights.branchWeight':     { kind: 'function', returns: 'number', doc: 'The own weight of a node, **summed over its subtree** once per tree (`precalc.cullingWeight`): the **branch weight** the filters `branchWeight` of the culling and of the labels read (the culling\'s threshold compares it, the labels rank by it).\n\n- default: leaves `1`, inner nodes `height²`: tall subtrees weigh most\n- `n => 1`: the number of nodes alone\n- a value of the data: the important parts of the tree weigh most\n\nSummed again when it changes (the effect `layout`).' },
    'filter.weights.importance':  { kind: 'function', returns: 'number', nullable: true, doc: 'An **importance per node** from the data, not summed: e.g. how well known a node is (a popularity score of your data).\n\n- the culling\'s filter `importance` (`filter.nodes.filters`) reads the largest importance in the subtree (`precalc.importanceMax`, once per tree), so a subtree is as important as its most important node\n- the labels\' filter `importance` (`filter.labels.filters`) reads the node\'s own value, expected in 0 … 1\n- `undefined`, `null` or `NaN` for a node: its filter is 1\n\nThe second argument: the node `weights.relatedness` measures from in this frame (the region the user explores), e.g. to weigh a node relative to it; `undefined` without relatedness. Off (default): no importance; the filters that read it are left out.' },
    'filter.weights.relatedness':  { kind: 'object', nullable: true, when: relatednessOn, note: 'nothing reads the relatedness (nodes.filters.relatedness, labels.filters.relatedness, a scale with the input relatedness)', members: {
                                      up:           { kind: 'numbers', min: 0, max: 1, step: .05, doc: 'The factor of a branch by how many levels above the reference it leaves the path: `0` the path itself, `1` siblings, `2` cousins, … e.g. `[1, .8, .6, .4]`.' },
                                      beyond:       { kind: 'number', min: 0, max: 1, step: .05, doc: 'Beyond the `up` table: its last value × `beyond` per further level (e.g. `.3`).' },
                                      min:          { kind: 'number', min: 0, max: 1, step: .005, doc: 'The floor of the factor: far relatives get less likely, never impossible (e.g. `.05`).' },
                                      below:        { kind: 'numbers', min: 0, max: 10, step: .1, when: m => !!m.filter.weights.relatedness && !m.filter.weights.relatedness.boostRadius, note: 'boostRadius is set (the boost replaces the levels)', doc: 'The reference\'s subtree by levels: a factor for the reference, its children, grandchildren, … (deeper: 1). Not used with `boostRadius`.' },
                                      boost:        { kind: 'number', min: 1, max: 10, step: .1, when: m => !!m.filter.weights.relatedness && !!m.filter.weights.relatedness.boostRadius, note: 'boostRadius is not set', doc: 'With `boostRadius`: the reference\'s subtree × `boost` in the middle of the view, fading to × 1 at `boostRadius` (e.g. `2`).' },
                                      boostRadius:  { kind: 'number', min: 0, max: 1, step: .05, doc: 'The boost by the distance from the center of the view instead of by levels, e.g. `.5`: what you look at counts more.' },
                                      reference:    { kind: 'enum', values: ['center', 'middle', 'majority'], doc: 'What the relation is measured from.',
                                                      valueDocs: { center: 'the center node', middle: 'the common ancestor of the visible nodes within `middleRadius` (steadier: a small move does not switch it between tiny side branches)',
                                                                   majority: 'the deepest node below which more than half of the visible nodes within `middleRadius` lie: steady like `middle`, and a few nodes of another branch in the middle no longer pull it far up' } },
                                      middleRadius: { kind: 'number', min: .1, max: .95, step: .05, when: m => !!m.filter.weights.relatedness && (m.filter.weights.relatedness.reference === 'middle' || m.filter.weights.relatedness.reference === 'majority'), note: 'reference is the center node', doc: 'For `reference: middle` and `majority`: the radius of the nodes that count (default `.5`).' },
                                      named:        { kind: 'boolean', doc: '`up` counts only the named levels: for trees with many unnamed levels, like the Open Tree (most of its inner nodes are unnamed).' },
                                      ancestors:    { kind: 'boolean', when: m => !!m.filter.weights.relatedness && !!m.filter.labels.filters.relatedness, note: 'the labels\' relatedness filter is off', doc: 'The labels of the reference\'s ancestors weakened too (the culling keeps the path drawn).' } },
                                  doc: '**Experimental.** A factor ρ per node and frame by the **relation in the tree** to the middle of the view (its common ancestor, or the center node): the filters `relatedness` of the culling and of the labels read it.\n\nThe effect: while you look at a group, its relatives keep their nodes and labels, distant branches fade into stubs, but never vanish completely (`min`).\n\nAn example for a large tree: `{ up: [1, .8, .6, .4], beyond: .3, min: .05, below: [1], boost: 2, boostRadius: .5, reference: \'middle\', named: true, ancestors: true }` with `nodes.filters.relatedness` and `labels.filters.relatedness` set to `{ weight: 1 }`.\n\nOff (default): ρ is 1.' },
    'filter.nodes.filters':     { kind: 'object', doc: 'The **filters of the culling**: the weight the threshold compares is the product of the filters that are on (docs/dev/filter/FILTER-CONCEPT.md). Each filter is `{ weight, scale? }` or `null` (off): its value, through the scale where it has one, to the power of `weight`.\n\n- weight `1` without a scale: the value as it is; weight `2`: its square (both run without d3)\n- a scale (`{ scale: \'symlog\' }`, `{ scale: \'linear\', domain, range, clamp }`, a function of the value) shapes the value first' },
    'filter.nodes.filters.branchWeight':     FILTER('Of the branch weight (`weights.branchWeight` summed, `precalc.cullingWeight`).\n\n- `{ weight: 1 }` (default): the weight as it is\n- a larger weight: heavy subtrees win more clearly, light ones vanish sooner\n- `{ weight: 1, scale: { scale: \'symlog\' } }`: compresses weights spanning many orders of magnitude (a leaf keeps a positive weight, log(1 + w))\n- `null`: the branch weight does not count', { scale: { doc: 'The scale of the branch weight.', value: 'cullingWeight' }, when: countOn, note: 'the count filter is off: no weight is compared' }),
    'filter.nodes.filters.importance':  FILTER('Of the largest `weights.importance` in the subtree (`precalc.importanceMax`): a subtree is as important as its most important node.\n\n`null` (default): the importance does not count in the culling.', { scale: { doc: 'The scale of the importance maximum.', value: 'importanceMax' }, when: m => !!m.filter.weights.importance && countOn(m), note: 'no weights.importance, or the count filter is off' }),
    'filter.nodes.filters.relatedness': FILTER('Of the relatedness ρ (`weights.relatedness`): unrelated branches weigh less and are hidden earlier.\n\n`{ weight: 1 }`: ρ as it is (the app\'s branch pages); `null` (default): off.', { scale: { doc: 'The scale of ρ.', value: 'relatedness' }, when: m => !!m.filter.weights.relatedness && countOn(m), note: 'no weights.relatedness, or the count filter is off' }),
    'filter.nodes.filters.centerDistance': FILTER('Of the node\'s **distance from the center of the view**, as `distScale = √(1 − r²)` (1 in the center, 0 at the rim; the value the labels\' filter `centerDistance` reads): a node weighs less the nearer the rim it is drawn, so the count filter spends its nodes in the middle of the view instead of on heavy groups at the rim.\n\nThe filter must not grow toward the rim (the walk\'s pre-test relies on it).\n\n- default `{ weight: 1, scale: { scale: \'linear\', domain: [.937, 1], range: [1, 10], clamp: true } }`: the **middle of the view weighs up to 10 times more** (rising from r .35 of the disk to its center), elsewhere the weight as it is: the neighborhood of what you look at is complete, within the count\n- `{ weight: 1, scale: { scale: \'linear\', domain: [.243, .8, .937, 1], range: [.05, 1, 1, 10], clamp: true } }`: the same middle, and a twentieth of the weight from r .97 outward (the app\'s pages; weights in one view span orders of magnitude, so a mild floor moves little)\n- `null`: off', { scale: { doc: 'The scale of `distScale`: the floor\'s shape.', value: 'distScale' }, when: countOn, note: 'the count filter is off: no weight is compared' }),
    'filter.nodes.filters.angle': FILTER('Of the **angle to a heavier sibling**: siblings whose links leave their parent closer together than `weights.angle.minAngle` look like one line. The value is the gap to the heavier one over that angle, `0` … `1` (`1`: none within the angle), so the lighter one keeps only a part of its weight. It is hidden with its subtree where the threshold says so; its parent then shows hidden children, and the count filter shows other nodes instead: where two lines lay on each other, a longer chain appears.\n\n- `{ weight: 2 }`: at half the angle a quarter of the weight is left; `{ weight: 4 }`: a sixteenth, crowded siblings go earlier\n- the nodes on the way to the center node always stay\n- without the count filter the angle hides nothing\n\n`null` is the default.', { scale: { doc: 'The scale of the gap over the angle.', value: 'angleValue' }, when: countOn, note: 'the count filter is off: no weight is compared' }),
    // the label choice (filter/labels.ts): the score (filters, combine), the spacing, the quotas
    'filter.labels.filters.branchWeight':    labelFilter('The **branch weight** counts in the label score: the summed `weights.branchWeight` of the node (`precalc.cullingWeight`) over the root\'s, 0 … 1. Big groups get their labels first. Default `{ weight: 1 }`.',
        { scale: { doc: 'The scale of the subtree weight, applied to the node\'s and the root\'s before the division; `{ scale: \'symlog\' }` compresses weights that span many orders of magnitude. Applied once per tree: a change lays the tree out again.', value: 'cullingWeight' } }),
    'filter.labels.filters.importance': labelFilter('The node\'s own **importance** counts in the label score (`weights.importance`, expected in 0 … 1; its second argument the relatedness reference): the well-known nodes first. Default `null`.',
        { scale: { doc: 'The scale of the importance.', value: 'importance' }, needs: m => !!m.filter.weights.importance, needsNote: 'weights.importance is not set' }),
    'filter.labels.filters.relatedness': labelFilter('The **relatedness** ρ counts in the label score (`weights.relatedness`, over its largest value: 0 … 1): the relatives of what is in the middle of the view get the labels. Default `null`.',
        { needs: m => !!m.filter.weights.relatedness, needsNote: 'weights.relatedness is not set' }),
    'filter.labels.filters.centerDistance': labelFilter('The **distance from the center of the view** counts in the label score: `distScale = √(1 − r²)`, `r` the node\'s distance from the center of the disk (1 in the center, 0 at the rim). The center of the view is a point of the picture, not the center node.\n\nDefault `{ weight: 2 }`: heavy nodes near the center first. No effect with the Euclidean transformation (distScale 1).'),
    'filter.labels.combine':      { kind: 'enum', values: ['product'], when: labelsShown, note: NO_LABELS, doc: 'How the filters\' values become the score of a node.\n\nIn code also a function `(n, values, weights) => number`: `values` and `weights` hold a number per filter (`subtree`, `importance`, `relatedness`, `centerDistance`; a filter that is off has the value 1 and the weight 0), e.g. for a weighted sum.',
                                    valueDocs: { product: 'the product of value^weight over the filters that are on (default)' } },
    'filter.labels.spacing.on':   { kind: 'boolean', when: labelsShown, note: NO_LABELS, doc: 'A **least distance between labels**: a candidate nearer than `em` to a label already taken is left out, and its place goes on to the next one. A dense part of the tree then gets a few labels and the others go around it.\n\n- the root\'s, the highlighted and the selected nodes\' labels are always there\n- the pinned ones keep the distance from each other (the first always stays)\n- the path\'s and the areas\' candidates keep it from every label taken before them\n\nDefault off: the score alone.' },
    'filter.labels.avoidIcons':   { kind: 'object', nullable: true, when: labelsShown, note: NO_LABELS, doc: 'Experimental: **labels keep off the icons** the emoji layers draw (those not hidden). Where icons are, fewer labels: the icons show where you are.\n\n- a candidate whose label at its rest place would cover another node\'s icon is left out, and its place goes on to the next one\n- the root\'s, the highlighted and the selected nodes\' labels are always there\n- the labels-force layer pushes its labels off the icons and sets a node\'s label above its own icon\n\n`{ margin }`: the free space between a label and an icon, in em of the labels\' font, e.g. `{ margin: .15 }`. Off (`null`, default): labels and icons are placed without each other.' },
    'filter.labels.spacing.em':   { kind: 'number', min: 0, max: 20, step: .1, unit: 'em', when: (m, layer) => labelsShown(m, layer) && !!m.filter.labels.spacing.on, note: `spacing is off, or ${NO_LABELS}`, doc: 'The least distance between the nodes of two labels, in em of the labels\' font: the same on every screen and disk size. Default `2`.' },
    ...labelQuota('root', 1, 'The **root\'s label**: with `1` the root has its label before every other quota, also when it has `precalc.labelOnHover`.',
        'Whether the root needs to be visible for its label. `evenIfNotVisible`: the label is shown also while the root is not and says where one is, also deep in the tree (with the labels-force layer\'s rootAt \'rim\' it stays in the window).'),
    ...labelQuota('highlighted', 1, 'The **highlighted node\'s label** (`interaction.highlight.node`: the node under the pointer or the center node): with `1` it has its label whatever its score.',
        'Whether the highlighted node needs to be visible for its label.', highlighting, 'nothing is highlighted (interaction.highlight.node none)'),
    ...labelQuota('selected', 50, 'At most this many labels of the **selected nodes**, the oldest selection first.',
        'Whether a selected node needs to be visible for its label. The filter keeps the selected nodes and their paths, so with `evenIfNotVisible` a selected node is always to be seen, however far the view moves away.', selecting, 'nothing can be selected (interaction.selection.mode none)'),
    ...labelQuota('pinned', 50, 'At most this many labels of the nodes the application pins (`nodes`), in its order.',
        'Whether a pinned node needs to be visible for its label.', m => !!m.filter.labels.quotas.pinned.nodes, 'pinned.nodes is not set'),
    'filter.labels.quotas.pinned.nodes': { kind: 'function', returns: 'N[]', nullable: true, when: labelsShown, note: NO_LABELS, doc: 'The nodes an application **always labels**, chosen from the candidates of the frame (the drawn nodes with a permanent label that have none yet, the best score first): e.g. the strongest fork in view, so a crossing where the viewer has to decide is never left unnamed.\n\nThe second argument: the relatedness reference, as for `weights.importance`; the third: the node in the center of the view (its ancestors are the stem, e.g. to label every thick branch off it).\n\nOff (default): none.' },
    ...labelQuota('path', 50, 'At most this many labels on the **path from the highlighted node to the root**, the nearest first: they say where the node belongs. The highlighted node itself counts in `quotas.highlighted`.',
        'Whether a node on the path needs to be visible for its label.', highlighting, 'nothing is highlighted (interaction.highlight.node none)'),
    'filter.labels.quotas.focus.max': { kind: 'number', min: 0, max: 200, step: 1, when: labelsShown, note: NO_LABELS, doc: 'At most this many labels in the **middle of the view**: the candidates within `r` of the disk\'s center, the best score first; the others go to `areas`.\n\n`0` (default): the middle is no area of its own.' },
    'filter.labels.quotas.focus.r':   { kind: 'number', min: .05, max: .95, step: .05, when: (m, layer) => labelsShown(m, layer) && m.filter.labels.quotas.focus.max > 0, note: `focus.max is 0, or ${NO_LABELS}`, doc: 'The radius of the middle, in disk units (0 center, 1 rim). Default `.35`.' },
    'filter.labels.quotas.areas':     { kind: 'typed', nullable: true, when: labelsShown, note: NO_LABELS, doc: 'The labels of the **rest of the view, by area**: every candidate without a label yet, the best score first, belongs to the area it lies in and gets a label while that area has a place left (`max`: a number per area).\n\n`null`: no labels by score outside the middle. An own geometry: `registerLabelAreas`.',
                                        types: {
                                            rings:   '**Rings** of the distance from the center of the disk. Without bounds the whole view is one area (the default: 24 labels).',
                                            sectors: '**Sectors** seen from the center of the disk, e.g. the lower and the upper half of the view.' } },
    ...labelAreas('rings', { kind: 'numbers', min: 0, max: 1, step: .05, doc: 'The rings\' bounds: radii in disk units, ascending (0 center, 1 rim). `n` bounds give `n + 1` rings, the innermost first, the last one from the last bound to the rim: `[.5, .8]` gives three rings.\n\n`[]` (default): one area.' }, 'ring'),
    ...labelAreas('sectors', { kind: 'numbers', min: 0, max: 360, step: 5, unit: 'degrees', doc: 'The sectors\' bounds: directions seen from the center of the disk, in degrees, ascending in 0 … 360 (0 right, 90 down, 270 up, as `layout.rootWedge.orientation`). Sector `i` reaches from `bounds[i]` to the next bound, the last one around to the first.\n\n`[0, 180]` (default): the lower half, then the upper half.' }, 'sector'),

    'view.projection':      { kind: 'typed',
                                  types: {
                                      poincare:              '**Disk** (Poincaré).',
                                      cayley:                '**Half-plane** (Cayley transform): the disk\'s rim becomes the top edge, the gap of the root wedge goes to infinity below, links are arcs centered on the edge.',
                                      'schwarz-christoffel': '**Rectangle**, the conformal image of the whole disk: the rim becomes the rectangle\'s edge, every node and the path to the root stay in the picture, the aspect ratio follows the element.',
                                      glatzhofer:            '**Compressed half-plane**: the half-plane squeezed into the rectangle with a tanh, the rim on the top edge only, the gap of the root wedge on the other three; every node in the picture, the stem to the bottom middle.',
                                      band:                  '**Band** (strip): the half-plane under the complex logarithm, a horizontal strip, the rim on its top and bottom edges, the gap at the left end, the stem along the axis. Conformal, infinitely long.',
                                      'half-band':           '**Half band**: the half-plane under arccosh, the strip closed at the right end, the rim on its top, bottom and right edges, the gap at the open left end. Conformal.',
                                      klein:                 '**Klein disk**: geodesics are straight lines (Beltrami–Klein).',
                                      'equal-area':          '**Ball** (equal-area disk, radial): drawn area = hyperbolic area for small areas around the center, saturating at the rim; the middle twice as large as in the Poincaré disk, the rim more compressed.',
                                      equidistant:           '**Equidistant disk**: the hyperbolic distance from the center halved, more context at the rim.',
                                      gans:                  '**Gans plane**: the orthographic image of the hyperboloid, unbounded.',
                                      stretch:               '**Stretched disk**: the disk stretched to an ellipse that fills the box.',
                                      squircle:              '**Squircle**: a rectangle with the rim on all four edges (elliptic grid map, not conformal).',
                                      sector:                '**Sector**: a 120° wedge, the root at the apex (conformal).' },
                                  doc: 'How the hyperbolic plane is drawn on the screen.\n\n- layout, filter and navigation stay the same: only the picture changes\n- nodes stay circles, links follow the projection\'s image of the geodesics (`draw.link.curvature`)\n- the label and emoji sizes do not depend on it (`draw.label.fontSize`)\n\nThe disk-like maps from `klein` on are closed-form (`projection/euclidean.ts`). An own `Projection` object can be the type too. A switch applies live, the view keeps its center node.' },
    'view.growth':          { kind: 'enum', values: ['up', 'down', 'left', 'right'], nullable: true, doc: 'The screen direction the tree grows in from the root (the stem opposite): the whole picture turned.\n\nOff (default): as the projection draws it, up (the band and the half band to the right). With `layout.rootWedge.orientation` you turn the tree inside the disk instead.',
                              valueDocs: { up: 'the root at the bottom, the tree grows upward (the disk\'s and the rectangle\'s own direction)', down: 'the root at the top, the tree grows downward, like an org chart', left: 'the root on the right, the tree grows to the left', right: 'the root on the left, the tree grows to the right (the band\'s and the half band\'s own direction), like a file browser' } },
    'view.diskSize':        { kind: 'number', min: .5, max: 1.5, step: .01, when: m => !projectionIs(m, 'cayley'), note: 'the half-plane view is on (it has a fixed scale)', doc: 'The diameter of the disk relative to the view\'s shorter side (default `.96`: a thin margin).\n\nAbove `1` the disk reaches beyond the view and its empty rim is cut off: e.g. `1.05` on a phone. In the rectangle (Schwarz–Christoffel) the edges are the rim, above `1` cuts off tree.' },
    'layers.stack':          { kind: 'layers', doc: 'The layers in drawing order, bottom first: specs `{ type, name, data, options }`, or the name of a default layer.\n\nThe default stack has cells, links, nodes, labels, emojis and the indicators; `layers.options` sets each layer\'s options by name.' },
    'layers.options':    { kind: 'object', doc: 'The options of each layer, by layer name, over the specs\' options, e.g. `{ labels: { type: \'labels-force\', hideOnDrag: false } }`.\n\nEvery layer has `hidden` and `hideOnDrag`; the rest depends on its type (described per layer in the tree).' },
    'view.clipRadius':      { kind: 'number', min: .5, max: 1.5, step: .01, when: m => projectionIs(m, ...CLIP_CIRCLE), note: 'the projection clips with its own shape (only the disk-like projections use a clip circle)', doc: 'The radius of the circle the disk is clipped to (default `1`: the rim).\n\nSmaller: the outer ring of the disk is cut off; larger: drawing beyond the rim (labels, the stem) stays visible.' },
    'view.renderer':        { kind: 'enum', values: ['svg', 'webgl'], doc: 'How the layers are drawn: every layer as svg, or one WebGL canvas under the svg for the layers that can (background, cells, links, paths, stem, nodes, emoji disks, emojis); the labels, the highlight marker and the mouse stay svg. Without WebGL2: svg.\n\nWebGL is faster while dragging and pinching: no svg elements to write, restyle and paint.',
                              valueDocs: { svg: 'every layer an svg group (the default)', webgl: 'one canvas for the geometric layers, the text in svg above it' } },
    'view.webgl.nodes':     { kind: 'enum', values: ['filtered', 'all'], when: m => m.view.renderer === 'webgl', note: 'the svg renderer is on', doc: 'Which nodes and links the WebGL canvas draws: the ones the weight filter shows, as svg; or every node and link of the tree, transformed on the GPU (the filter still chooses the cells, labels, emojis and paths).',
                              valueDocs: { filtered: 'what the weight filter shows (as svg)', all: 'every node and link of the tree' } },
    'draw.node.r':      { kind: 'function', returns: 'number', min: .002, max: .06, step: .001, when: (m, layer) => !(layer('nodes') || {}).hidden, note: 'the nodes layer is hidden', doc: 'The radius of a node\'s disk, in disk units, before `draw.node.scale`.\n\nDefault: relative to the width of its link, leaves `1.5 ×` (a disk three times as wide as the link), inner nodes `.5 ×` (never wider than the link; shown with Layers › nodes › show `all`).' },
    'draw.node.scale':       { kind: 'function', returns: 'number', min: .1, max: 3, step: .05, when: (m, layer) => !(layer('nodes') || {}).hidden, note: 'the nodes layer is hidden', doc: 'The scale of a node\'s disk: how it shrinks toward the rim.\n\nDefault: the display scale `distScale` (`√(1 − r²)`, 1 in the center, 0 at the rim). Nodes with hidden children are made larger by the nodes layer\'s `lazyScale`.' },
    'draw.link.strokeWidth':       { kind: 'function', returns: 'number', min: .0005, max: .03, step: .0005, when: (m, layer) => !(layer('link-arcs') || {}).hidden || !(layer('stem-arc') || {}).hidden, note: 'the links and the stem are hidden', doc: 'The width of a link, in disk units: it scales with the picture (a smaller window, thinner links).\n\n- default: `.025 × distScale × weightScale`: thinner toward the rim and for small subtrees\n- `weightScale` is the subtree weight relative to the root\'s (log), 1 at the root\n- an example: `.02 × distScale × weightScale × 3^weightScale`, the main lines stronger' },
    'draw.link.curvature':   Object.assign({ doc: 'The curvature of links, paths and the stem: the constant in the formula of the arcs. A layer can override it.\n\n- `1` (default): the hyperbolic geodesic, arcs orthogonal to the rim\n- `0`: straight\n- `-1`: a great circle of a sphere, arcs through two opposite rim points: the links arch outward like flight routes over a planet, the long ones most\n- values between: a blend (`.5` half as bent as the geodesic)\n- beyond `1` / `-1`: stronger bends; from about `±5` on hardly any change (the arcs approach right-angled bends), so the range ends there\n\nThe app draws the stem with `-1`.' }, curvature),
    'draw.stem.range':       { kind: 'number', min: 0, max: 1, step: .05, nullable: true, when: (m, layer) => !(layer('stem-arc') || {}).hidden, note: 'the stem layer is hidden', doc: 'How far the end of the root\'s stem may move from the middle of the edge: its offset across the growth direction at most this share of the rim\'s half width (the rectangle\'s, the disk\'s radius).\n\n- beyond, the stem stays at that point of the rim while you navigate further\n- `0`: always the middle of the edge\n- off (default): free, the geodesic into the gap wherever it is\n\nThe app: `.8`, in the disk `sin 10°`.' },
    'draw.label.shrinkAtRim':     { kind: 'enum', values: ['none', 'damped', 'full'], when: labelsShown, note: NO_LABELS, doc: 'How labels, force labels and emojis shrink toward the rim, by the distance in the disk (the same in every projection). A layer binds its own size to the data with its option `scale`, times this factor.',
                                  valueDocs: { none: 'constant: every label at full size', damped: 'from 1 in the center to .5 at the rim (default)', full: 'like the links, to 0 at the rim' } },
    'draw.label.fontFamily':     { kind: 'string', when: () => false, note: 'only without an SVG to measure in; the playground measures in the SVG', doc: 'The font **family** the labels are measured in, only while there is no SVG to measure in (e.g. in a test without a page); default `Roboto`. The size comes from `size`.\n\nNormally the widths come from a caption measured in the tree\'s own SVG, in the font the CSS gives it.' },
    'navigation.origin':        { kind: 'enum', values: ['center', 'root'], doc: 'The node at the center of the layout\'s coordinates, the origin (`ht.origin`). The view is relative to it, and the positions near it are exact.\n\n- `center` (default): it follows the node in the middle of the view. A tree can be as deep, and zoomed in as far, as one likes.\n- `root`: it stays the root. `transformation.state.P` is then where the root is shown in every view; the tree may reach about 20 link lengths from the root.\n\nIn code also a function `(center, origin)=> node` that decides (`null`: the root). The picture is the same with every origin. Only a layout that places its nodes relative to their parents can move it (Bergé); with another layout the origin is the root.' },
    'navigation.transformation':  { kind: 'typed', doc:'How the view navigates: the map of the disk onto itself that dragging, pinching, the wheel and the animations change.\n\nIts state is `{ P, θ, λ }`: the translation, the rotation, the zoom (link length). An own factory `(start)=> Transformation` can be the type too; the running transformation is `ht.state.transformation`.',
                                    types: {
                                        hyperbolic: '**Hyperbolic** (default): the Möbius transformation, an isometry of the hyperbolic plane: dragging moves the plane under the pointer, the rim stays infinitely far away.' } },

    'draw.label.fontSize':     { kind: 'string', format: 'font-size', when: labelsShown, note: NO_LABELS, doc: 'The labels\' font size as a CSS size, in **screen pixels whatever the projection and the window size**: `12px` (default), `0.9rem`, `1.2em` (resolved in the tree\'s element). Toward the rim it shrinks by `shrinkAtRim`.\n\nIn code also a function of the node, `(n, css)=> string`:\n- some labels larger, bound to the data: `n => n.data.important ? \'16px\' : \'12px\'`\n- `css.var(name, fallback)` reads a CSS variable of the tree\'s element as a number, e.g. a factor per script set by `:lang` rules\n\nThe playground edits it as a string. Emojis follow the same font (twice the label size).' },
    'draw.label.strokeWidth':     { kind: 'number', min: 0, max: .5, step: .005, unit: 'em', nullable: true, when: labelsShown, note: NO_LABELS, doc: 'The width of the labels\' halo, the stroke behind their letters that keeps them readable over the tree, in em of the label\'s font: the same share of the letters on every screen (it scales with the label toward the rim). Its color is the theme\'s (`.caption` stroke).\n\nOff (default): the theme\'s CSS decides (`.2em`). In code also a function of the node, `n => number`.' },
    'draw.label.lineHeight':    { kind: 'number', min: 1, max: 2, step: .05, when: labelsShown, note: NO_LABELS, doc: 'The height of a label line (its box) this many times the font size (default `1.25`; the measured height in disk units is `ht.state.labelHeight`).\n\nLarger: more room between placed labels and thicker backgrounds; smaller: denser labels.' },

    'navigation.bounds.pointerRadius': { kind: 'number', min: .3, max: .97, step: .01, doc: 'Where the pointer acts, as a share of the disk radius (default `.9`):\n\n- the capture circle of clicks, hover and drag\n- the clamp of a drag point and of the pinch center: beyond it, a hyperbolic shift grows without bound and the tree would jump\n\nLayers › Indicators › `mouse-r` draws it. Takes effect when the layers are built again (the effect `layers`).' },
    'interaction.highlight.node': { kind: 'enum', values: ['mousehover', 'center', 'none'], doc: 'Which node is highlighted (`n.highlighted`): it gets its highlight path to the root, its cell, its label (also when it has no permanent one).\n\nThe strategies only set the node state; the layers decide how they show it (cells, `highlight-marker`, the label layers\' `highlightLabel` and `highlightPathLabels`). The app\'s phone version uses `center`.',
                                  valueDocs: { mousehover: 'the node under the mouse (default)', center: 'the node nearest to the center, also while dragging: for touch screens without a mouse', none: 'none' } },
    'interaction.highlight.update': { kind: 'enum', values: ['live', 'settled'], when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'When the highlight is set.\n\n`settled` saves work while dragging (no new highlight path and labels in every frame) and avoids a flickering highlight.',
                                  valueDocs: { live: 'at once: every mouse move, every frame while dragging (default)', settled: 'when the view stands still and the mouse or the center rested `delay` ms' } },
    'interaction.highlight.delay': { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', when: m => highlighting(m) && m.interaction.highlight.update === 'settled', note: 'interaction.highlight.update is not settled', doc: 'With `update: settled`: how long the mouse or the center must rest before the highlight is set (default `0`).' },
    'interaction.selection.mode':    { kind: 'enum', values: ['none', 'single', 'multi'], doc: 'How nodes are selected (`n.selected`): by a click with `click.action: select`, or by `api.toggleSelection(n)`.\n\nSelected nodes get their path to the root drawn in their own color (`selection` paths) and `selection.onChange` is called.',
                                  valueDocs: { none: 'no selection', single: 'a new selection replaces the old one', multi: 'several, at most `selection.max` (the oldest goes; default)' } },
    'interaction.selection.max': { kind: 'number', min: 1, max: 100, step: 1, when: m => m.interaction.selection.mode === 'multi', note: 'interaction.selection.mode is not multi', doc: 'With `mode: multi`: beyond this many the oldest selection is dropped (default `10`).' },
    'interaction.click.action':  { kind: 'typed', doc: 'What a click on a node does; `onClick` is called after it.\n\nNo click acts while an animation runs. A switch of the type keeps the other type\'s values (`inactive`).',
                                   types: {
                                       select: '**Select**: toggles the selection of the node (`interaction.selection`).',
                                       goto:   '**Goto**: animates the node to the center (`interaction.animation`). The usual navigation for exploring.',
                                       link:   '**Link**: follows the address in the node\'s data (`field`) like a link, in this window or a new one. The preset tree of the playground uses it.',
                                       none:   '**None** (default): nothing besides `onClick`; the application decides.' } },
    'interaction.click.action@link.field':     { kind: 'string', doc: 'The member of the node\'s data with the address (default `href`). A node without one: nothing happens.' },
    'interaction.click.action@link.newWindow': { kind: 'boolean', doc: 'Opens the address in a new window (tab) instead of this one (default off).' },
    'interaction.click.onClick':  { kind: 'callback', doc: 'Called on every click in the tree, after the `click.action`: `(node, position, layer)`; `node` is `undefined` for a click beside the tree.\n\nThe app opens a group\'s branch page here, if it has one.' },
    'interaction.selection.onChange': { kind: 'callback', when: selecting, note: 'nothing can be selected (interaction.selection.mode none)', doc: 'Called on every selection change: `(node, selected)`; `selected` false when it was deselected (also when `max` drops the oldest).' },
    'interaction.hold.onHold':   { kind: 'callback', nullable: true, doc: 'Called when the pointer is pressed on a node for `hold.duration` ms without moving: `(node)`; no click follows.\n\nFor a second action on touch screens (a context menu, details).\n\nOff (default): a long press is a click.' },
    'interaction.hold.duration': { kind: 'number', min: 100, max: 3000, step: 50, unit: 'ms', when: m => !!m.interaction.hold.onHold, note: 'there is no hold.onHold callback', doc: 'How long the pointer must rest on a node before `onHold` (default `500`).' },
    'interaction.highlight.onChange': { kind: 'callback', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'Called when the highlighted node changes (by the mouse or the center): `(node)`, `undefined` when the pointer leaves the tree.' },
    'interaction.onCenterNodeChange': { kind: 'callback', doc: 'Called when the node in the center changes, while dragging and animating too: `(node, path string)`.\n\nThe app shows the center node\'s Wikipedia article on a branch page.' },
    'interaction.onZoomChange': { kind: 'callback', doc: 'Called after a frame in which λ or the zoom bounds changed (wheel, pinch, an animation, `configure`), and once after the first frame: `(λ, { min, max, atMin, atMax })`.\n\nFor zoom buttons that are disabled at a bound.' },
    'navigation.bounds.keepTreeInView': { kind: 'boolean', when: m => !projectionIs(m, 'cayley') && wedgeLayout(m), note: 'the half-plane view is on (its focus is no visible point) or the layout does not spread in wedges', doc: 'The center of the view stays at the tree: within the convex hull of its nodes, or beside it by at most .4 of the disk radius. Dragging against that boundary stops, along it the tree slides (default on).\n\n- you cannot lose the tree in empty hyperbolic space\n- only the tree\'s outline bounds the view; leaves in the middle of the tree do not\n- the view is never pulled back: zooming in at a node keeps it under the pointer\n- the zoom and the animations are not limited\n- layouts that do not spread in wedges (spiral, own functions) are not checked' },
    'navigation.zoom.min':           { kind: 'number', min: .005, max: .3, step: .005, when: m => m.navigation.zoom.minFill === null, note: 'minFill is set (it replaces min)', doc: 'The lower bound of the zoom λ: how far you can zoom out (default `1/40`). Every zoom stays within `min`–`max`: the start, the wheel, pinch, `gotoλ`.\n\nλ is the length of a normal link whose parent is in the middle of the disk (share of the radius).\n\n- useful: `.005`–`.1`\n- below `.005` the zoomed-out tree is a dot\n\n`minFill` replaces it with a bound measured on the loaded tree.' },
    'navigation.zoom.max':           { kind: 'number', min: .02, max: .8, step: .005, doc: 'The upper bound of the zoom λ: how far you can zoom in, i.e. how long a normal link whose parent is in the middle of the disk may get (share of the radius; default `.65`).\n\n- useful: `.05`–`.7`; e.g. `.25` for a tree with many short branches, `.08` for one with long chains\n- small values: you cannot zoom in far, long chains stay compact\n- above `.7` links in the middle reach most of the way to the rim: the tree falls apart into few huge links; at `1` every node lies on the rim' },
    'navigation.zoom.minFill':       { kind: 'number', min: .3, max: .95, step: .01, nullable: true, doc: 'The tree never fills less than this share of the disk radius when you zoom out: the lower λ bound, measured per tree after loading (replaces `min`).\n\nE.g. `.9`: zoomed out completely, the tree still fills 90 % of the disk. A tree that never reaches it gets a relative bound (`fill × its largest reach`).\n\n- useful: `.5`–`.95` (e.g. `.9`)\n- `1` is never reached by a tree (the rim is infinitely far away): the lower bound would meet the upper one and the zoom would freeze, so the range ends at `.95`\n\nOff (default): `min`.' },
    'interaction.animation.duration': { kind: 'number', min: 0, max: 3000, step: 25, unit: 'ms', doc: 'The duration of an animation without a way, a zoom alone (`gotoλ`, the start\'s zoom), and the least duration of one that also zooms (default `750`). With `speed` off: the duration of every animation.\n\n`0`: no animations, the view jumps.' },
    'interaction.animation.speed':  { kind: 'number', min: .5, max: 20, step: .5, unit: 'units/s', nullable: true, when: m => m.interaction.animation.duration > 0, note: 'the animations are off (duration 0)', doc: 'How fast the tree moves on an animation\'s way (`goto`, `gotoNode`, `gotoHome`, `gotoOverview`, `gotoStart`): hyperbolic units per second. An animation takes its way\'s length divided by it: a near node quickly, a far one longer, always the same speed (`easing` shapes it within).\n\nDefault `3`: a node at .8 of the disk radius (2.2 units) comes to the middle in about 0.7 s. Off: every animation takes `duration`.' },
    'interaction.animation.far':    { kind: 'enum', values: ['stages', 'geodesic'], when: m => m.interaction.animation.duration > 0, note: 'the animations are off (duration 0)', doc: 'How an animation reaches a node out of view (`gotoNode`, `goto`, a start view on a node; `gotoHome` and the other views of the root when the root is beyond about 15 hyperbolic units).\n\n- `stages` (default): along the tree path, one node in view after the other to the middle, the target last. The picture turns a little at each stage.\n- `geodesic`: the middle of the view moves on the straight (hyperbolic) way toward the target, until it is in view.\n\nIn code also a function `(origin, target)=> \'stages\' | \'geodesic\'` that decides per animation. Only with a layout whose origin moves (Bergé, `navigation.origin` not `root`); otherwise the animations go through the root\'s view position.' },
    'interaction.animation.easing': { kind: 'function', returns: 'number', when: m => m.interaction.animation.duration > 0, note: 'the animations are off (duration 0)', doc: 'The curve of the animations: the share of the way at the share `t` of the time, both 0..1.\n\n- default: a symmetric tanh sigmoid that starts and stops softly\n- `t => t`: linear, constant speed\n- a sigmoid centered earlier: the start feels quicker' },
    'interaction.pinch.mode':        { kind: 'enum', values: ['ratio', 'nodes', 'points'], doc: '**Experimental** (2026-12-02): what the two-finger pinch keeps under the fingers. The rotation stays locked in every mode.\n\n- `ratio` (default): λ × (finger distance / its start)^γ, γ from the fingers\' start distance (.5 close together … 1.6 far apart, measured against `nodes`); the node under the fingers\' midpoint moves with the midpoint. An approximation: the picture under the fingers still drifts a little, because λ is not a scale\n- `nodes`: the node under each finger is an anchor; λ is solved so that the two anchors are as far apart as the fingers, P puts them under the fingers\n- `points`: the picture point under each finger is the anchor, as a mix of its three nearest nodes that moves with them when λ changes (a finger on a node: as `nodes`; on a link: it stays on the link)\n\n`docs/dev/interaction/PINCH.md`.' },
    'interaction.pinch.anchor':      { kind: 'enum', values: ['midpoint', 'first'], when: m => m.interaction.pinch.mode !== 'ratio', note: 'pinch.mode ratio has one anchor', doc: 'With `nodes` and `points`: where P puts the two anchors.\n\n- `midpoint` (default): their midpoint under the fingers\' midpoint; what the locked rotation cannot follow is split on both fingers\n- `first`: the first anchor exactly under the first finger, the second carries the rest' },
    'interaction.wheelGlide':        { kind: 'number', min: 0, max: 600, step: 10, unit: 'ms', doc: 'How long the zoom of a wheel notch glides (default `150`): at a constant speed, reached this long after the latest notch; quick notches add up to one target, the node under the pointer stays in place.\n\n`0`: each notch jumps (the behavior until 2026-12-03). Longer glides draw more frames per notch (about one per display frame while gliding).' },
    'interaction.inertia':           { kind: 'object', nullable: true, members: {
                                      deceleration:      { kind: 'number', min: 500, max: 20000, step: 100, unit: 'px/s²', doc: 'How fast the glide after a drag brakes at first (default `1500`); the braking fades out, so the view comes to rest softly: a release at v px/s glides 2 · v / deceleration seconds over 2 · v² / (3 · deceleration) px. Smaller: longer, farther glides.' },
                                      pinchDeceleration: { kind: 'number', min: 500, max: 50000, step: 500, unit: 'px/s²', doc: 'How fast each finger\'s continuation after a pinch brakes (default `5000`): both fingers released together (within twice `window`) go on apart or together for a short moment from their common middle: the zoom goes on, the view does not pan. The braking is this strong at first and fades out, so the zoom comes to rest softly: 2 · v / pinchDeceleration seconds.' },
                                      maxSpeed:          { kind: 'number', min: 100, max: 20000, step: 100, unit: 'px/s', doc: 'The fastest glide (default `3000`): a faster release glides as fast as this.' },
                                      minSpeed:          { kind: 'number', min: 0, max: 2000, step: 10, unit: 'px/s', doc: 'Slower releases stop at once (default `100`): a slow, careful drag stays where it was left.' },
                                      window:            { kind: 'number', min: 20, max: 500, step: 10, unit: 'ms', doc: 'The speed of the release is measured over this time before it (default `100`). A pointer that rested longer than half of it before the release stops at once. The second finger of a pinch lifted within twice of it after the first: the pinch goes on; later, it glides as a drag with its speed since the first one lifted.' },
                                  },
                                  doc: '**Experimental** (2026-12-05): a fast drag or pinch goes on after the release in the last direction, with the speed of the release, and brakes like an object under friction, softly at the end (as maps do).\n\n`null` (default): the view stops when the pointer is released. The preset `inertia` switches it on (Google Maps\' feel); members not given take their defaults. The wheel is not affected (`wheelGlide`).' },
    'interaction.wheelFactor':       { kind: 'number', min: 1.02, max: 1.5, step: .005, doc: 'The zoom step per wheel notch: λ × factor per notch in, ÷ factor out (default `1.175`).\n\nLarger: fewer notches from overview to detail; smaller: finer steps (touchpads send many small notches). Useful: `1.05`–`1.5`; above, one notch jumps so far that the view loses its place.' },
}

// ---------------------------------------------------------------------------------
// the layer options, by layer type ('*': every layer) and option name

const layerOptions : { [layerType:string]: { [option:string]: OptionInfo } } = {
    '*': {
        hidden:  { kind: 'boolean', doc: 'The layer is not drawn. It stays in the stack and keeps its options; switching it on again costs nothing extra.\n\n`removed` takes it out completely.' },
        hideOnDrag: { kind: 'boolean', doc: 'The layer is not drawn while dragging, pinching or animating, and comes back when the view stands still.\n\nMakes gestures faster with expensive layers (many labels, emojis); the price is that they blink off during every move.' },
        plane:      { kind: 'enum', values: ['disk', 'content', 'overlay'], doc: 'The compositor plane the layer is drawn in (default by the layer\'s name). Layers in one plane are drawn in stack order; the planes in the order disk, content, overlay.',
                      valueDocs: { disk: 'with the disk: background, indicators', content: 'the tree: cells, links, nodes', overlay: 'above the tree: labels, emojis, markers' } },
        data:       { kind: 'data', doc: 'What the layer draws: a channel of the frame cache (`links`, `paths`, `cells`, `emojis`, …) or a function of the layer.\n\nThe channels are filled once per frame by the filter (the visible nodes, their links, their cells), so every layer draws the same visible tree.' },
        className:  { kind: 'string', doc: 'The CSS class of the layer\'s elements: the theme styles them by it (colors, strokes).' },
        removed:    { kind: 'boolean', doc: 'The layer is taken out of the stack (`hidden` only hides it): its elements are deleted, its options kept for when it comes back.' },
    },
    'background': {},
    'cells': {
        highlight:       { kind: 'boolean', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'Highlights the cell of the highlighted node (the theme\'s `.highlighted` cell). The events and callbacks fire either way.\n\nThe preset `highlight.cell` switches it on; `highlight.marker` shows the highlight with the marker instead.' },
        selection:   { kind: 'boolean', when: selecting, note: 'nothing can be selected (interaction.selection.mode none)', doc: 'Highlights the cells of the selected nodes, in the theme\'s selection color.' },
        fill:        { kind: 'function', returns: 'color', doc: 'The fill of a cell, a function of the cell (its `data` is the node): `undefined` keeps the theme\'s.\n\nE.g. groups with a page of their own in a pale color, nodes hidden by the filter lighter.' },
        stroke:      { kind: 'function', returns: 'color', doc: 'The border color of a cell (`undefined`: the theme\'s).' },
        strokeWidth: { kind: 'function', returns: 'number', min: 0, max: .02, step: .0005, doc: 'The border width of a cell, in disk units (`undefined`: the theme\'s thin line, `0`: no border).' },
        gap:         { kind: 'number', min: 0, max: .03, step: .001, doc: 'The gap between the cells: each cell shrunk by half of it on every side, so what lies under the cells (the disk\'s background) shows between them.\n\n- a number in disk units, or a CSS pixel size like `\'2px\'` (the same on the screen at every size)\n- a function of the cell (its `data` is the node) for either, e.g. a gap only between colored cells\n- `0` (default): none\n\nA cell narrower than the gap is not drawn. With a gap, a border (`strokeWidth`) follows the shrunk cell.' },
    },
    'focus': {
        r:      { kind: 'function', returns: 'number', min: .004, max: .5, step: .004, doc: 'The radius of the circle: a number or a function of the layer context (e.g. the focus circle\'s radius, the zoom λ).' },
        center: { kind: 'function', returns: 'point', doc: 'The center of the circle in disk coordinates: a function of the layer context (default the disk\'s center).' },
    },
    'nodes': {
        show:        { kind: 'enum', values: ['innerleaves', 'leaves', 'all'], doc: 'Which nodes get a disk: the common choices by name, in code also a function of the node for anything else, e.g. `n => n.depth < 3`.\n\n`innerleaves` (default) keeps the picture calm: inner nodes are visible as the forks of their links, the ends of the drawn tree get a disk.',
                       valueDocs: { innerleaves: 'the ends of the tree as drawn: the leaves, the root and the nodes whose children the filter hid (their disk says: there is more here, zoom in); default', leaves: 'only the leaves of the data', all: 'every node' } },
        r:           { kind: 'function', returns: 'number', min: .002, max: .06, step: .001, doc: 'The radius of a disk, in disk units. Default: `draw.node.r` (relative to the link width).' },
        transform:   { kind: 'function', returns: 'string', doc: 'The SVG transform of a disk. Default: the node\'s position, scaled by `draw.node.scale` (smaller toward the rim).' },
        fill:        { kind: 'function', returns: 'color', doc: 'The fill of a disk (`undefined`: the theme\'s). E.g. a color by a value of the data (the `infovis` presets).' },
        stroke:      { kind: 'function', returns: 'color', doc: 'The border color of a disk (`undefined`: the theme\'s).' },
        strokeWidth: { kind: 'function', returns: 'number', min: 0, max: .02, step: .0005, doc: 'The border width of a disk, in disk units.' },
        highlight:       Object.assign({ doc: 'How the highlighted node is shown in this layer: its disk, its whole path to the root, or not at all.', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)' }, stateDisplay),
        selection:   Object.assign({ doc: 'How the selected nodes are shown in this layer.', when: selecting, note: 'nothing can be selected (interaction.selection.mode none)' }, stateDisplay),
        lazyScale:   { kind: 'number', min: 1, max: 3, step: .1, when: countOn, note: 'the count filter is off: no node has hidden children', doc: 'Nodes with hidden children (class `lazy`, red in the themes) are drawn this much larger (default `1.2`): they say "zoom in here, there is more".' },
    },
    'arcs': {
        role:        { kind: 'enum', values: ['links', 'paths'], internal: true, doc: 'What the layer draws.',
                       valueDocs: { links: 'the links of the tree', paths: 'the hover and selection paths over them' } },
        curvature:   Object.assign({ doc: 'The curvature of this layer\'s arcs, over `draw.link.curvature`:\n\n- `1`: the hyperbolic geodesic\n- `0`: straight lines\n- `-1`: a sphere\'s great circle, arching outward' }, curvature),
        stroke:      { kind: 'function', returns: 'color', doc: 'The color of an arc (`undefined`: the theme\'s). E.g. by a value of the data (`infovis.files` colors by the number of files).' },
        strokeWidth: { kind: 'function', returns: 'number', min: .001, max: .05, step: .0005, doc: 'The width of an arc, in disk units. Default: `draw.link.strokeWidth` (thinner toward the rim and for small subtrees).' },
        highlight:       Object.assign({ doc: 'How the highlighted node is shown in this layer (`node`: its own link only, `path`: every link up to the root).', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)' }, stateDisplay),
        selection:   Object.assign({ doc: 'How the selected nodes are shown in this layer.', when: selecting, note: 'nothing can be selected (interaction.selection.mode none)' }, stateDisplay),
    },
    'stem': {
        curvature: Object.assign({ doc: 'The curvature of the stem.\n\n- `1`: the geodesic into the gap of the root wedge\n- `0`: a straight line\n- other values: the projection\'s arc for that curvature to the same end (`-1` a sphere\'s great circle, bent to the other side)\n\nDefault: `draw.link.curvature`. The app\'s disk view uses `-1`.' }, curvature),
        strokeWidth: { kind: 'function', returns: 'number', min: .001, max: .05, step: .0005, doc: 'The width of the stem, in disk units. Default: `draw.link.strokeWidth` of the root (the thickest link).' },
    },
    'symbols': {
        transform: { kind: 'function', returns: 'string', doc: 'The SVG transform of a symbol (default: at the node, scaled like its disk).' },
        highlight:     Object.assign({ doc: 'How the highlighted node is shown in this layer.', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)' }, stateDisplay),
        selection: Object.assign({ doc: 'How the selected nodes are shown in this layer.', when: selecting, note: 'nothing can be selected (interaction.selection.mode none)' }, stateDisplay),
    },
    'images': {
        width:     { kind: 'number', min: .01, max: .3, step: .005, doc: 'The width of an image, in disk units (scaled toward the rim like the nodes).' },
        height:    { kind: 'number', min: .01, max: .3, step: .005, doc: 'The height of an image, in disk units.' },
        href: { kind: 'function', returns: 'string', doc: 'The image URL of a node. Default: `precalc.imageHref`, set in `data.initBFS` (the playground\'s data sets none, so the layer stays empty there).' },
    },
    // the label layer's types (LABELS below: what they share)
    'labels-fixed': {
        offset:     { kind: 'function', returns: 'point', doc: 'The offset of the text from its node, in disk units at full size (default: beside the node, on the side away from the center).' },
        asImage:    { kind: 'boolean', doc: 'Every distinct text drawn once as a cached bitmap and reused: much faster with many labels (the browser does not lay out text in every frame), a little blurry when the browser zooms in.' },
    },
    'labels-force': {
        leaderLines: { kind: 'enum', values: ['auto', 'always', 'never'], doc: 'A thin line from a label to its node, so a label pushed aside still points at its node. On or off with its label, without fading; none while the view moves (dragging, pinching, the wheel, an animation).',
                       valueDocs: { auto: 'when the label was pushed away from its node', always: 'always', never: 'never' } },
        transition: { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', doc: 'Labels fade in when they appear and fade out when they disappear, at their full size: no labels popping in and out while you navigate. A new label stands at its place from the start and the others give way smoothly; one that disappears keeps its place until it is gone; where a label takes the place of another, the two cross-fade. For every label.\n\n`0`: off, labels appear and vanish at once.' },
        rootAt:     { kind: 'enum', values: ['node', 'stemEnd', 'rim'], doc: 'Where the root\'s label rests.',
                      valueDocs: { node: 'beside the root, like every label beside its node (default)', stemEnd: 'at the other end of the root\'s stem, inside the rim; no leader line', rim: 'centered where the line from the middle through the end of the root\'s stem meets the rim, moved only as far as the window needs; it keeps that place, the other labels give way; no leader line' } },
    },
    'labels-placed': {
        leaderLines: { kind: 'enum', values: ['auto', 'always', 'never'], doc: 'A thin line from a label to its node. On or off with its label, without fading; none while the view moves (dragging, pinching, the wheel, an animation).',
                       valueDocs: { auto: 'for labels placed away from their node', always: 'always', never: 'never' } },
        transition: { kind: 'number', min: 0, max: 1000, step: 10, unit: 'ms', doc: 'Labels fade in and out at their full size; a label that changes its place glides there. For every label. `0`: off.' },
    },
    'emoji-backgrounds': {
        emojiLayer: { kind: 'string', doc: 'The emoji layer it lies under (default `emojis`): it takes that layer\'s scale and the size of its emojis.' },
        padding:    { kind: 'number', min: .8, max: 2, step: .05, when: (m, a, layer) => !layer(a.emojiLayer).hidden, note: 'the emoji layer is off', doc: 'The radius of a disk: half the emoji\'s larger side, times this (default `1.2`; the app `1.4`: more room around the emoji).' },
        fill:       { kind: 'function', returns: 'color', when: (m, a, layer) => !layer(a.emojiLayer).hidden, note: 'the emoji layer is off', doc: 'The fill of a disk (`undefined`: the theme\'s).' },
        stroke:     { kind: 'function', returns: 'color', when: (m, a, layer) => !layer(a.emojiLayer).hidden, note: 'the emoji layer is off', doc: 'The border of a disk (`undefined`: the theme\'s; the app: `none`).' },
    },
    'interaction': {},
    'traces': {},
    'highlight-marker': {
        update:     { kind: 'enum', values: ['live', 'settled'], when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'When the marker moves.',
                      valueDocs: { live: 'with the view in every frame (default)', settled: 'hidden while the view moves (a drag, a pinch, the wheel, a glide, an animation); when the view rests it appears where it was and moves along the tree to the highlighted node (`transition`). Every move of the marker draws the svg with all labels again (on a phone about 20 ms per frame)' } },
        r:          { kind: 'function', returns: 'number', min: .002, max: .1, step: .001, when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'The radius of the marker in the middle of the disk: a number or a function of the layer context, e.g. of `draw.label.height` (the preset `highlight.marker`: 3 label lines high), times the rim factor of `draw.label.shrinkAtRim` where it is.' },
        transition: { kind: 'number', min: 0, max: 2000, step: 10, unit: 'ms', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'The time of the marker\'s way from the old to the new highlighted node, along the tree (default `250`). `0`: it jumps.' },
        easing:     { kind: 'function', returns: 'number', when: (m, a) => highlighting(m) && a.transition > 0, note: 'nothing is highlighted or transition is 0', doc: 'The curve of the marker\'s way: the share of the way at the share `t` of the time (0 at 0, 1 at 1). Default: fast at first, stopping softly (`1 − (1 − t)³`); e.g. an ease-in-out `t < .5 ? 4t³ : 1 − (−2t + 2)³ / 2` starts and stops softly.' },
        fill:       { kind: 'function', returns: 'color', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'The fill of the marker, a function of the highlighted node (`undefined`: the theme\'s).' },
        stroke:     { kind: 'function', returns: 'color', when: highlighting, note: 'nothing is highlighted (interaction.highlight.node none)', doc: 'The border of the marker, a function of the highlighted node (`undefined`: the theme\'s).' },
    },
}
// hideOnDrag has no effect on these layer types (drawn once, not per frame)
const noHideOnDrag = ['background']
layerOptions.paths = layerOptions.arcs
// what the label layer's types share: the type (the placement), the text, the background, the style
const LABEL_TYPES = ['labels-fixed', 'labels-force', 'labels-placed']
const LABELS : { [option:string]: OptionInfo } = {
    // (layerTypes: the values are layer types, each with its own options; a tool shows the options of the type in effect)
    type:       { kind: 'enum', values: LABEL_TYPES, layerTypes: true, doc: 'How the labels are placed: the layer type that draws them. Which nodes get a label is the label choice\'s matter (`filter.labels`), the same for every type.\n\nA switch builds the layer again. An option only another type has keeps the value you set and takes effect again when you switch back.',
                  valueDocs: { 'labels-fixed': 'at their node, with a fixed offset: the fastest, overlaps possible (default)',
                               'labels-force': 'pulled to their rest place and pushed apart where they overlap; they move smoothly while you navigate',
                               'labels-placed': 'on free places around their node: never overlapping, a label without a free place is left out' } },
    background: { kind: 'function', returns: 'boolean', doc: 'A translucent background box behind the label: on for every label, off, or per node (a function; a CSS color instead of `true` fills it).\n\nBoxes make labels readable over links and cells, and cost a little per label. Default: off; `labels-force`: behind the root\'s label.' },
    style:      { kind: 'object', doc: 'How the labels look: every member a constant or a function of the node. The node says what it is (`n.highlighted`, `n.selected`, `!n.parent` for the root, `n.isCenterNode`, `n.pathes.isPartOfAnyHighlightPath`, its data), so one function decides per label.\n\n`undefined`, also as a function\'s result: the theme\'s CSS decides. The layer sets the classes `caption-highlighted` (the highlighted node\'s label) and `caption-boxed` (a label with a box) for it.\n\nDefault: the highlighted node\'s label in a box; a selected node\'s text, and the border of its box, in the selection\'s color.',
                  members: {
                      fill:      { kind: 'function', returns: 'color', nullable: true, params: ['n: N'], doc: 'The color of the text.' },
                      box:       { kind: 'function', returns: 'boolean', params: ['n: N'], doc: 'An opaque box with a border behind the label (the theme\'s `rect.caption-hover`): `true`, or a CSS color for its fill.' },
                      boxStroke: { kind: 'function', returns: 'color', nullable: true, params: ['n: N'], doc: 'The color of the box\'s border.' },
                      fullSize:  { kind: 'function', returns: 'boolean', params: ['n: N'], doc: 'The label keeps its full size toward the rim (no `draw.label.shrinkAtRim`).' },
                      className: { kind: 'function', returns: 'string', nullable: true, params: ['n: N'], doc: 'One more CSS class on the label\'s text.' } } },
}
for (const t of LABEL_TYPES) layerOptions[t] = Object.assign({}, LABELS, layerOptions[t])
// the emojis: their own layer class (emoji-layer.ts): every icon is drawn, no label choice, no style
layerOptions.emojis = {
    offset:     { kind: 'function', returns: 'point', doc: 'The offset of the emoji\'s middle from its node, in disk units at full size (default: none, centered on the node).' },
    fontFallback: { kind: 'enum', values: ['always', 'missing'], nullable: true, doc: 'When the emojis are drawn in the page\'s emoji font (the class `caption-icon`, `font-family: NotoColorEmoji`; the page defines the font with `@font-face`) instead of the system\'s: `always`; `missing`, only when the system\'s font cannot draw one of the tree\'s emojis (checked once per tree: nothing drawn, a box, or a sequence split into its parts); off (`null`): never. In code also a function of the tree\'s distinct emojis, `(emojis) => boolean`.\n\nThe browser downloads a font only when it is used, so with `missing` a large emoji font is loaded only where it is needed. Default: `always` on desktop Linux, otherwise off.' },
}
layerOptions.emojis.scale = { kind: 'function', returns: 'number', min: .2, max: 3, step: .05, doc: 'The emojis\' size (twice the label font) times this: a constant or a function of the node, bound to the data (default `1`; `infovis.emoji` by a value), times `draw.label.shrinkAtRim`.\n\nText labels have no factor of their own: their size is `draw.label.fontSize`, a CSS size or a function of the node.' }

// the options of the node that also take a scale (docs/dev/config/SCALES.md): the type
// NodeScale (scales.ts), by what they put out
for (const [path, out] of Object.entries({ 'draw.node.r': 'length', 'draw.node.scale': 'factor', 'draw.link.strokeWidth': 'length', 'filter.weights.angle.minAngle': 'factor' }))
    options[path] = Object.assign({}, options[path], { kind: 'nodeScale', output: out })
for (const [type, opts] of Object.entries({
    'nodes':  { r: 'length', strokeWidth: 'length', fill: 'color', stroke: 'color' },
    'cells':  { strokeWidth: 'length', fill: 'color', stroke: 'color' },
    'arcs':   { strokeWidth: 'length', stroke: 'color' },
    'stem':   { strokeWidth: 'length' },
    'emoji-backgrounds': { fill: 'color', stroke: 'color' },
    'highlight-marker':  { r: 'length', fill: 'color', stroke: 'color' },
    'emojis': { scale: 'factor' },
}))
    for (const [k, out] of Object.entries(opts))
        if (layerOptions[type] && layerOptions[type][k]) layerOptions[type][k] = Object.assign({}, layerOptions[type][k], { kind: 'nodeScale', output: out })

// what a function or callback is called with, as TypeScript would write the parameters
// (src/config/schema.ts, the layers' option interfaces): a function option of the node
// by default; the tools show the signature `(n: N) => color` (params, returns)
const PARAMS : { [path:string]: string[] } = {
    'draw.node.r':               ['ud: IUnitDisk', 'n: N'],
    'interaction.animation.easing':   ['t: number'],
    'filter.weights.importance':      ['n: N', 'reference?: N'],
    'filter.weights.branchWeight':         ['n: N'],
    'filter.labels.quotas.pinned.nodes': ['candidates: N[]', 'reference?: N', 'center?: N'],
    'data.loader':                    ['ok: (root: N) => void'],
    'lang.loader':                    ['ok: (map: object) => void'],
    'data.initBFS':                   ['ht: Hypertree', 'n: N'],
    'data.progress':                  ['step: string', 'index: number', 'count: number'],
    'lang.initBFS':                   ['ht: Hypertree', 'n: N'],
    'interaction.click.onClick':      ['n: N | undefined', 'position: C', 'layer: string'],
    'interaction.selection.onChange': ['n: N', 'selected: boolean'],
    'interaction.hold.onHold':        ['n: N'],
    'interaction.highlight.onChange': ['n: N | undefined'],
    'interaction.onCenterNodeChange': ['n: N', 'path: string'],
    'interaction.onZoomChange':       ['λ: number', 'zoom: { min, max, atMin, atMax }'],
}
const LAYER_PARAMS : { [type:string]: { [k:string]: string[] } } = {
    'cells':            { fill: ['c: Cell'], stroke: ['c: Cell'], strokeWidth: ['c: Cell'] },
    'focus':            { r: ['ctx: LayerContext'], center: ['ctx: LayerContext'] },
    'highlight-marker': { r: ['ctx: LayerContext'], easing: ['t: number'] },
}
const withParams = (info:OptionInfo, params?:string[]) : OptionInfo =>
    info.kind === 'function' || info.kind === 'nodeScale' ? Object.assign({}, info, { params: params || ['n: N'] })
    : info.kind === 'callback' ? Object.assign({}, info, { params: params || [], returns: 'void' })
    : info
for (const path of Object.keys(options)) options[path] = withParams(options[path], PARAMS[path])
for (const [type, opts] of Object.entries(layerOptions))
    for (const k of Object.keys(opts)) opts[k] = withParams(opts[k], (LAYER_PARAMS[type] || {})[k])

// what a layer type draws
const layerDocs = {
    'background':    'The background of the projection: the disk, the half-plane, the rectangle, the band. Drawn once, not per frame.',
    'cells':         'The **voronoi cells** of the visible nodes: every point of the picture belongs to its nearest node.\n\nThey are always computed (hover and click find the node under the pointer with them); this layer only draws them. With `hover` on, the highlighted node\'s cell lights up (preset `highlight.cell`).',
    'focus':         'An indicator circle in the disk: a radius of the filter or the pointer, the zoom λ. Off by default; useful for understanding the filter and the zoom bounds.',
    'nodes':         'The disks of the nodes: by default the leaves, the root and nodes with hidden children (red, a little larger: zoom in there).',
    'arcs':          'The links of the tree, as curves of the projection (`draw.link.curvature`), thinner toward the rim and for small subtrees (`draw.link.strokeWidth`).',
    'paths':         'The hover and selection paths, drawn over the links: thicker, in the path\'s color, from the node up to the root.',
    'stem':          'The root\'s stem: from the root into the gap of the root wedge, toward the edge (`draw.stem.range`). It shows where the root of the tree is when the root itself is far away.',
    'symbols':       'A star for the root and for the start node of the filter\'s path.',
    'images':        'Images of the nodes with `precalc.imageHref`, centered on the node.',
    'labels-fixed':  'The labels the label choice gives (`filter.labels`), at their node, without placing them against each other: the fastest type of the label layer, overlaps possible.',
    'emojis':        'The icons (`precalc.icon`: an emoji, or an image `{ href }`) centered on their node, as cached bitmaps, **twice the label size** in screen pixels. The most expensive layer to render.',
    'emoji-backgrounds': 'A disk under every emoji, as large as the emoji (off by default): emojis stay readable over links and cells.',
    'labels-force':  'The labels the label choice gives (`filter.labels`), moved by a **relaxation**: pulled to their rest place (above the node in the center, outward toward the rim) and pushed apart where they overlap. Their positions are kept between frames, so labels move smoothly while you navigate.',
    'labels-placed': 'The labels the label choice gives (`filter.labels`), placed on candidate positions like on a map: **never overlapping**; a label without a free place is left out.',
    'interaction':   'Mouse, touch and wheel: hover, drag, pinch, zoom, click and hold. Not drawn; turning it off makes the tree a still picture.',
    'traces':        'The touch traces while touching (for checking gestures).',
    'highlight-marker': 'A **marker** on the highlighted node. When the highlight moves on, it travels there along the tree: up to the common ancestor and down. Off by default; the preset `highlight.marker` turns it on (instead of the highlighted cell).',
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

// what the sections and groups of the model are for (the editor's details; the
// options themselves are described above)
const groupDocs = {
    'data':                         'The hierarchy: where it comes from (`loader`) and what each node gets once it is loaded (`initBFS`, `icons`): icon, image, clickable.\n\nA new loader loads a new tree; everything else here applies to the loaded tree without loading it again.',
    'lang':                         'The labels\' language: the language map (node name → text), its loader, and what each node gets from it (`initBFS`): its label.\n\nA language switch changes only the labels; the tree, the layout and the view stay.',
    'layout.rootWedge':             'The wedge the root\'s children go into: its direction and its opening angle. The gap opposite is where the stem goes.\n\nA change re-initializes the tree (no new loading).',
    'navigation':                   'How the view moves and where it may be.\n\n- `transformation`: the map of the disk that the gestures change\n- `start`: where the tree starts (fit, overview or a view)\n- `zoom`: where the zoom λ may be\n- `bounds`: where the view\'s center and the pointer may act',
    'navigation.zoom':              'Where the zoom λ (the link length) may be, for every zoom: the start, the wheel, pinch, `gotoλ`.\n\n- `min`, `max`: the range; `max` is the longest link in the middle when zoomed in\n- `minFill`: the lower bound measured on the loaded tree (zoomed out, the tree fills at least this much of the disk), instead of `min`\n\nThe bounds in effect are measured again after a layout change.',
    'navigation.bounds':            'Where the view may go and where the pointer acts:\n\n- `keepTreeInView`: never beyond the tip of the tree nor into the stem\'s gap (dragging, pinching, the wheel)\n- `pointerRadius`: the circle where clicks, hover and drag act',
    'filter':                       'Which nodes are drawn and which get a label: the filter runs on every frame, so it decides the cost of the picture.\n\n- `weights`: the values the filters read (the subtree weight, an importance, the relatedness) and the angle culling\n- `nodes`: which nodes are drawn: beyond a radius, by weight (the count and the filters), the focus circle in which nothing is hidden\n- `labels`: which nodes get a label (the score\'s filters, the quotas)',
    'filter.weights':               'The values the filters read, each defined once: the own weight summed over the subtree (`subtree`), an importance per node (`importance`), the relation to the center node per frame (`relatedness`). `nodes.filters` and `labels.filters` say how each enters. `angle`: the culling of siblings that leave their parent almost parallel.',
    'filter.nodes':               'Which nodes are drawn: nodes beyond the radius are hidden; the count filter keeps the number of visible nodes within a range, hiding the lightest subtrees first, where the weight is the product of `filters`; the filter `centerDistance` weighs the middle of the view, so it is complete.',
    'filter.labels':                'Which nodes get a label, chosen after the nodes are filtered, among the visible nodes with a label:\n\n- `quotas`: **where** labels are and **how many**\n- `filters`, `combine`: the score, which says **which** candidates get them within a quota\n- `spacing`: a least distance between labels\n\nThe label layer (`layers.options.labels`) draws and places them; its type is the placement.',
    'filter.labels.filters':        'The **score** of a label candidate: each filter that is on gives a value in 0 … 1 (the subtree weight, an importance, the relatedness, the distance from the center of the view), `combine` makes the score of them. Every filter is `{ weight, scale? }` or `null` (off).',
    'filter.labels.spacing':        'A least distance between labels, in em of the labels\' font, over all quotas.',
    'filter.labels.quotas':         'The **label quotas**: where labels are and how many. They are served from top to bottom, and a label counts in exactly one quota, the first its node belongs to; their sum is the most labels a frame shows.\n\n- `root`, `highlighted`, `selected`, `pinned`, `path` follow a rule: each has `max` (`0`: off) and `show` (whether the node needs to be visible)\n- `focus` and `areas` share out the other candidates by their place in the view, the best score first: the middle, then rings or sectors\n\nA node with `precalc.labelOnHover` is no candidate of `pinned`, `focus` and `areas`.',
    'filter.labels.quotas.root':        'The root\'s label.',
    'filter.labels.quotas.highlighted': 'The label of the highlighted node: the node under the pointer or the center node (`interaction.highlight.node`).',
    'filter.labels.quotas.selected':    'The labels of the selected nodes.',
    'filter.labels.quotas.pinned':      'The labels of the nodes the application chooses (`nodes`), e.g. the strongest fork in view.',
    'filter.labels.quotas.path':        'The labels on the path from the highlighted node to the root.',
    'filter.labels.quotas.focus':       'The labels in the middle of the view, a circle of its own radius around the disk\'s center.',
    'view':                         'How the plane is shown on the screen: the projection, the growth direction, the disk\'s size and its clip circle.\n\nOnly the picture changes: the layout, the filter and the navigation stay the same.',
    'draw':                         'What several layers draw with: the node disks, the links, the labels\' size, the root\'s stem.\n\nA layer can override some of it with its own options (e.g. `curvature`, `strokeWidth`).',
    'draw.node':                    'The node disks: their radius, their scale toward the rim, and which nodes get one.',
    'draw.link':                    'The links: their width (in disk units, it scales with the picture) and their curvature (a layer can override it).',
    'draw.label':                 'The labels\' size:\n\n- `size`: the font size, a CSS size or a function of the node, in screen pixels whatever the projection and the window\n- `ratio`: the line box relative to the font\n- `shrinkAtRim`: how they shrink toward the rim\n\nEmojis follow the same font.',
    'draw.stem':                    'The root\'s stem: how far its end may move from the middle of the edge while you navigate.',
    'layers':                       'The layers in drawing order, and the options of each layer: visible, hidden while dragging, its own options.\n\nThe tree shows the layers in groups (Indicators, Labels, Links, Nodes, …); the checkboxes in a layer\'s row switch it on and off.',
    'interaction':                  'What the pointer, the wheel and touch do.\n\n- `highlight`: the highlighted node\n- `selection`: the selected nodes\n- `hold`, `click`: a long press, a click\n- `pinch`: what the two-finger pinch keeps under the fingers (experimental)\n- `wheelFactor`, `wheelGlide`: the zoom step of the wheel, how long it glides\n- `animation`: the animations of `goto` and its kin',
    'interaction.highlight':        'The highlighted node (its highlight path, cell and label): the node under the mouse or the center node, when it is set (at once or when the view rests), and what it shows without a label of its own.',
    'interaction.selection':        'The selected nodes: none, one or several, at most how many, and the callback on every change. A click selects with `click.action: select`.',
    'interaction.hold':             'Holding the pointer on a node: after how long, and the callback (none: a long press is a click).',
    'interaction.click':            'A click on a node: what it does (select it, move it to the center, follow its link, nothing), and the callback after it.',
    'interaction.pinch':            'The two-finger pinch: what stays under the fingers (experimental, `docs/dev/interaction/PINCH.md`): the midpoint\'s node with λ by the finger distance (`ratio`, the default), the two nodes under the fingers (`nodes`), or the two picture points (`points`); and where the anchors are put (`anchor`).',
    'interaction.animation':        'The animations of `goto` and its kin (`gotoNode`, `gotoHome`, `gotoλ`, `gotoOverview`, a click with `goto`): their duration and easing curve.',
}

// what the library's presets are for (registerPresets adds those of others, stack.ts)
const presetDocs : { [preset:string]: string } = {
    'defaults':         'The library\'s defaults as a preset: changes nothing, for reading them (the `defaults` row of the tree shows the same).',
    'infovis':          '**Information visualization**: values of the nodes as sizes and colors, with d3 scales:\n\n- node size and color, link width and color, cell color and label backgrounds by `value` and `colorValue`\n- a click toggles the selection\n\nOptions: `value`, `colorValue`, `interpolator`, …',
    'infovis.emoji':    '**Information visualization with emojis**: the emojis\' size bound to the value, labels without a background, links and disks colored by the value.',
    'highlight.cell':   'The highlighted node shown by its **voronoi cell** (the theme\'s highlighted cell), no moving marker. The app\'s choice.',
    'highlight.marker': 'The highlighted node shown by a **marker** that travels along the tree to the next one (layer `highlight-marker`, 3 label lines high, 250 ms); the cells keep their colors.\n\nOptions: `size` (label lines), `duration` (ms).',
    'renderer.svg':     'The **svg renderer** (`view.renderer: svg`, the default): every layer an svg group.',
    'renderer.webgl.filtered': 'The **WebGL renderer** (`view.renderer: webgl`): background, cells, links, paths, stem, nodes and emojis on one canvas under the svg, the labels and the mouse in the svg. The CPU filters the nodes as with svg (`view.webgl.nodes: filtered`). Faster while dragging and pinching.',
    'renderer.webgl.all': 'The **WebGL renderer with the whole tree on the GPU** (`view.webgl.nodes: all`): every node and link is drawn, the shader moves them (disk and rectangle; other projections draw the filtered nodes). The labels still follow the filter.',
}

export { options, layerOptions, layerDocs, noHideOnDrag, optionInfo, layerOptionInfos, layerOptionInfo, groupDocs, presetDocs }
