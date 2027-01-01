# d3-hypertree API reference

How to use the library: creating a tree, its data, its configuration, changing it at
run time, and extending it. The complete list of options with their types is the
[options cheat sheet](../readme.md#options-cheat-sheet). This page describes version 2
(branch `modernize`, not yet published).

- [Install](#install)
- [Create a tree](#create)
- [Data](#data)
- [Configuration](#configuration)
- [The `Hypertree` object](#hypertree)
- [Navigation and animation](#navigation)
- [Selection and highlight](#selection)
- [Events](#events)
- [Layers](#layers)
- [Presets](#presets)
- [Extending](#extending)
- [Other exports](#exports)
- [For layouts and projections: `d3-hypertree/math`](#math)
- [For layouts and data tools: `d3-hypertree/layout`](#layout)
- [For tools: `d3-hypertree/meta`](#meta)

## <a name="install"></a> Install

```bash
npm install d3-hypertree
```

The package contains `dist/`:

| File | Use |
|---|---|
| `d3-hypertree.mjs` | ES module, for bundlers: `import * as hyt from 'd3-hypertree'` |
| `d3-hypertree.js` | UMD, for a `<script>` tag: defines the global `hyt` |
| `d3-hypertree-light.css`, `d3-hypertree-dark.css` | the themes; load exactly one |
| `d/` | TypeScript declarations |
| `d3-hypertree-math.mjs`, `d3-hypertree-math.js` | the hyperbolic geometry, `import … from 'd3-hypertree/math'` ([below](#math)). For those who write layouts or projections. |
| `d3-hypertree-layout.mjs`, `d3-hypertree-layout.js` | the layout functions and the child order, `import … from 'd3-hypertree/layout'` ([below](#layout)), also in Node. For those who write layouts and for tools that prepare a tree's data. |
| `d3-hypertree-meta.mjs`, `d3-hypertree-meta.js` | a second entry for tools, `import … from 'd3-hypertree/meta'` (as a script: the global `hytMeta`): the catalog of all options with their bounds and docs, and configurations written as data ([below](#meta)). Applications do not need it. |

Both bundles contain their dependencies (d3). Without a bundler:

```html
<link  href="d3-hypertree-light.css" rel="stylesheet">
<script src="d3-hypertree.js"></script>
```

The examples below use `hyt` for the module, as the global or as
`import * as hyt from 'd3-hypertree'`.

## <a name="create"></a> Create a tree

```js
const ht = new hyt.Hypertree(
    { parent: document.getElementById('tree') },
    {
        data: { loader: hyt.fromFile('data/tree.d3.json') },
        lang: { initBFS: (ht, n)=> { n.precalc.label = n.data.name } },
    },
)
await ht.initPromise          // the data is loaded and the first frame drawn
```

- The first argument is the place: `parent` (required), and optionally `id`, `classes`,
  `preserveAspectRatio`. The tree fills `parent` and removes its previous children.
- The second argument is the [configuration](#configuration). Every option has a
  default; only `data.loader` is needed.
- Labels need the `lang.initBFS` line above (or a `lang.map`): the default shows a label
  only for nodes whose name is in the language map.

## <a name="data"></a> Data

### Loaders

`data.loader` is a function that delivers the tree: `(ok, err)=> void`, calling
`ok(root)` with a nested object `{ name, children: [...] }` (any other members are your
data). The library offers these:

| Loader | Delivers |
|---|---|
| `fromFile(url)` | a file: `.d3.json` (the nested object as JSON), `.csv` (a column `id` with dotted paths, `a.b.c` is a child of `a.b`), SKOS or TreeML `.xml` |
| `fromData(object)` | the nested object you already have |
| `fromLangFile(url)` | for `lang.loader`: a JSON object `{ name: label }` |
| `generators.nTree(depth, children)` | a full tree: every node has `children` children |
| `generators.star(n)` | a root with n − 1 children |
| `generators.path(n)` | one chain of n nodes |
| `generators.deepStar(arms, depth)` | a root with arms, each a chain |

### Nodes

Every node `n` is a [d3-hierarchy node](https://d3js.org/d3-hierarchy/hierarchy) with
additions. Function-valued options get it as their argument.

| Member | What |
|---|---|
| `n.data` | your object from the loader |
| `n.parent`, `n.children`, `n.depth`, `n.height`, `n.ancestors()`, `n.descendants()`, `n.leaves()` | from d3-hierarchy |
| `n.mergeId` | a number unique in the tree |
| `n.precalc` | what is computed once per tree: `label`, `icon` (an emoji), `imageHref`, `clickable`, `cell`, and the weights (`layoutWeight`, `cullingWeight`, `weightScale`) |
| `n.layout.z` | the position in the hyperbolic plane (the layout's result) |
| `n.cache` | the position in the disk for the current view; `n.distScale` shrinks toward the rim |
| `n.highlighted`, `n.selected` | the interaction state |
| `n.underMouse` | the node under the mouse, whatever `interaction.highlight.node` says (`false` while a button is pressed) |
| `n.isCenterNode`, `n.onCenterPath` | the node nearest to the middle of the view, and the nodes from the root to it |

### Per-node setup

Two callbacks run once per node, breadth first. Set there what does not change per
frame, so the drawing functions stay cheap.

```js
data: { initBFS: (ht, n)=> { n.precalc.imageHref = n.data.image } },        // after loading
lang: { initBFS: (ht, n)=> { n.precalc.label = n.data.name } },             // after loading and on a language change
```

`data.icons` (`{ name: emoji }`) and `lang.map` (`{ name: label }`) do the common
cases without code.

The label layers draw `n.precalc.label` (`\n` gives several lines). `\t` separates the cells
of a line: the cells of a column stand one below the other, left-aligned, the column as wide as
its widest cell, and an empty cell leaves its column empty. `'★ \tName\n\tsecond line'` puts both
lines at one edge, the mark before it; the style's `fill` can give a cell its own color
(`(n, cell)=> cell && cell.column === 0 ? 'red' : undefined`). A node that should show
another text while it is highlighted gets it in `n.precalc.labelDetail`, set in the same
callback, e.g. for a node without a label of its own its ancestor's name (breadth first: the
parent is done before its children). A node without a label of its own shows its
`labelDetail` also while `filter.labels.quotas.pinned.nodes` pins it:

```js
lang: { initBFS: (ht, n)=> {
    n.precalc.label = n.data.name
    n.precalc.labelDetail = n.data.name ? undefined : n.parent && (n.parent.precalc.label || n.parent.precalc.labelDetail)
} },
```

## <a name="configuration"></a> Configuration

The configuration is a tree of options in nine groups: `data`, `lang`, `layout`,
`navigation`, `filter`, `view`, `draw`, `layers`, `interaction`
([cheat sheet](../readme.md#options-cheat-sheet)).

### Overlays

What you pass is an **overlay** over the library's defaults: you write only the options
you change.

- objects merge, member by member;
- arrays and functions replace;
- `null` switches an option off where it allows that (e.g. `filter.nodes.count: null`);
- `undefined` is ignored.

### A stack of overlays

Instead of one overlay you can pass a list of named ones, applied in order. This is how
presets and your own options combine:

```js
new hyt.Hypertree({ parent }, [
    { name: 'infovis', overlay: hyt.presets['infovis']({ value: 'data.size' }) },
    { name: 'app',     overlay: { data: { loader }, view: { projection: 'band' } } },
])
```

`hyt.composeOverlays(a, b, ...)` merges overlays into one.

### Typed options

`layout`, `view.projection`, `navigation.transformation`, `navigation.start` and
`interaction.click.action` are objects `{ type, ...members }`. A name alone stands for
`{ type: name }`. Each type has its own members; when an overlay switches the type, the
old type's members are kept (in `inactive`, without effect) and come back when you
switch back.

### Values per node

An option that chooses among values offers the common cases by name or as a constant,
and always a function for everything else:

```js
layers: { options: { nodes: { show: 'leaves' } } }                       // by name
layers: { options: { nodes: { show: n=> n.data.important } } }           // per node
draw:   { label: { fontSize: '13px' } }                                  // a constant
draw:   { label: { fontSize: (n, css)=> n.depth < 2 ? '16px' : '12px' } }  // per node
```

Functions are called for every visible node in every frame: keep them cheap, compute
ahead in `initBFS`.

### Changing options later

| Call | What |
|---|---|
| `ht.configure(overlay)` | Merges an overlay into the current configuration and updates only what it affects. Keeps the data, the view and the selection. |
| `ht.reconfigure(overlay or stack)` | Replaces the configuration: resolved again from the defaults, so options the old one set and the new one does not return to their default. Keeps the data, the view and the selection. |
| `ht.api.setModel(overlay or stack)` | A new tree: loads the data again, the view starts anew. Returns a promise. |

`ht.api.setLanguage(loader)` sets another label loader (e.g. `hyt.fromLangFile(url)`):
the labels change, the tree and the view stay; its promise resolves when they are drawn.

`ht.api.refreshNodeFlags(n?)`: after your code changed `n.precalc.label`, `labelOnHover`,
`icon`, `imageHref` or `clickable` of a node while the tree runs (all nodes without an
argument); the tree draws a frame. Not needed for what `data.initBFS` and `lang.initBFS` set.

`ht.api.startAfter(promise)` keeps the tree invisible (its disk stays) until the promise is done, then it
shows the first frame of its start animation (`navigation.start` overview or view) and
plays it; e.g. until a loading screen is gone. The start view (for `overview` the tree
laid out several times) is computed while the promise still runs, so a loading screen
covers it. Call it right after the constructor or
`setModel` (for that tree):

```js
const ht = new hyt.Hypertree({ parent }, model)
ht.api.startAfter(ht.initPromise.then(() => ht.api.prepareImages()).then(() => hideLoadingScreen()))
```

`ht.api.prepareImages(onProgress)` makes the bitmaps the emojis are drawn with (and
a text label layer with `asImage`) for every node, before they come into view; `onProgress(f)` with f from
0 to 1, the promise resolves when they are there. Without it each bitmap is made the
first time its emoji shows up, inside a frame (on a slow phone a stop of up to 100 ms
while dragging). With `view.renderer: 'webgl'` it also makes their textures (decoded and
uploaded, the last tenth of the progress), which the canvas otherwise makes when they
first show, and what the canvas needs to draw the nodes' `shape` and `symbol` drawings
(one that a function gives only by a node's state in a frame is still made when it first
shows). Behind a loading screen:

```js
ht.initPromise.then(() => ht.api.prepareImages(f => bar(f))).then(() => hideLoadingScreen())
```

The tree follows the size of its element (the label size, and the view box of a projection
that fills its box): at most one frame per browser frame. `ht.api.suspendResize()` holds
that until `ht.api.resumeResize()`, which follows the size once if it changed meanwhile;
the browser scales the picture in between. For a resize the application drives itself,
such as a splitter:

```js
split.onDragStart = () => ht.api.suspendResize()
split.onDragEnd   = () => ht.api.resumeResize()
```

The browser reports a size change only after it has drawn the page once more. An application
that rearranges its page itself (a phone turned, a panel moved) calls `ht.api.resize()` where
it does so, e.g. in the window's `resize` event: the tree follows now, and its frame is in
the same picture as the new page.

```js
window.addEventListener('resize', () => { rearrangeThePage(); ht.api.resize() })
```

`configure` and `reconfigure` return what they had to do: `'data'`, `'layout'`,
`'layers'`, `'labels'`, `'bounds'`, `'frame'`, `'style'` or `'none'` (the strongest).

### <a name="scales"></a> Scales

An option that maps a node to a value (a radius, a width, a factor, a color: e.g.
`draw.node.r`, `draw.link.strokeWidth`, the nodes layer's `fill`) takes, besides a function,
a **scale**: a plain object naming a value of the node (`input`) and a d3 scale with its
parameters. The library builds the function with d3-scale itself; the object is JSON, so it
fits presets and URLs.

```js
ht.configure({ draw: { node: { r: { scale: 'sqrt', input: 'leaves', domain: [1, 500], range: [.004, .02], clamp: true } } } })
ht.configure({ layers: { options: { nodes: { fill: { scale: 'sequential', input: 'depth', domain: [0, 12], interpolator: 'Viridis' } } } } })
ht.configure({ draw: { label: { shrinkAtRim: { scale: 'curve', input: 'r', curve: 'ease-in', domain: [0, 1], range: [0, 1] } } } })
```

- `scale`: `linear`, `log` (`base`), `pow` (`exponent`), `sqrt`, `symlog` (`constant`) with
  `domain`, `range` (two or more stops), `clamp`, `nice`; `sequential` (`domain` [min, max])
  and `diverging` ([min, mid, max]) with an `interpolator` (a d3-scale-chromatic name:
  `Viridis`, `Blues`, `RdBu`, …) or colors as `range`; `ordinal` (`domain` the values, `range`
  or a `scheme`: `Category10`, …); and `curve`, a CSS easing curve (`linear`, `ease`,
  `ease-in`, `ease-out`, `ease-in-out`, `cubic-bezier(…)`) from `domain` onto `range`.
- `input`: `depth`, `height`, `children`, `leaves`, `layoutWeight`,
  `cullingWeight`, `weightScale`, `value`; the layout's `angleWeight`, `angleShare`, `fanRun`,
  `linkFactor`, `linkStretch`; the filter's `importanceMax`, `cullBase`, `labelBase`; or
  `data.<field>` (`SCALE_INPUTS`). Default `depth`. These change with every movement, for the
  drawn nodes: `r` (the distance from the center of the disk), `distScale`, `relatedness` (with `filter.weights.relatedness`), `eff` (the
  culling weight), `minWeight` (its threshold), `aboveThreshold` (`eff / minWeight`),
  `angleGap` and `angleFactor` (the angle culling's loss), `labelScore`. Without a `domain`
  such a value takes its own range (`r`, `distScale`, `relatedness`, `angleFactor`: 0 … 1); the
  others need a domain.
- `unknown`: the value for an input the scale cannot take (a log of 0, an unknown category).

`ht.args` holds the function, which keeps its description (`fn.scale`): a later overlay
that sets a part (only `range`) changes that part.

### Sizes and the rim

Every drawn part has a size in the middle of the disk (`draw.node.r`,
`draw.link.strokeWidth`, `draw.label.fontSize`, the `emojis` layer's `size`) and, apart
from it, `shrinkAtRim`: how much smaller it gets toward the rim, a number from 0 to 1 or a
function of the node, at three places (`draw`, `draw.node` / `draw.link` / `draw.label`,
a layer).
How they combine, part by part, with tables and recipes:
[Sizes and `shrinkAtRim`](shrink-at-rim.md).

## <a name="hypertree"></a> The `Hypertree` object

| Member | What |
|---|---|
| `ht.initPromise` | Resolved when the tree is loaded and drawn; rejected when the loader delivered nothing. |
| `ht.startPromise` | Resolved when the start animation is done (`navigation.start` `overview` or `view`). |
| `ht.args` | The resolved configuration: every option with its value, the options of every layer included (`ht.args.layers.options.nodes.show`). Read it; change it with `configure`. |
| `ht.provenance` | `{ 'option.path': name }`: which overlay of the stack set each value (`'defaults'`, your names, `'configure'`). Read it with `hyt.whence(ht.provenance, path)`. |
| `ht.defaultArgs()` | The complete defaults for this tree: what `ht.args` is without any overlay. |
| `ht.stats()` | `{ nodes, visible, λ, P, centerNode, layerMs, frameMs }`: the tree as it is drawn now, for a status line. `P`: where the root is shown (what `api.goto(P, λ)` takes). |
| `ht.data` | The root node. |
| `ht.origin` | The node the view is relative to (`navigation.origin`): by default the one in the middle of the view, so a tree can be as deep as one likes. |
| `ht.state` | What the user changes, apart from the configuration (below). |
| `ht.zoomBounds` | `[min, max]` of the zoom λ in effect for the loaded tree. |
| `ht.highlighted` | The highlighted node, or `undefined`. |
| `ht.element` | The element the tree was created in. |
| `ht.api` | Navigation, selection, data (below). |
| `ht.drawDetailFrame()` | Draws a full frame now (after an animation of your own). |
| `ht.stopAnimation()`, `ht.isAnimationRunning()` | The running `goto…` animation. |
| `ht.isGliding()` | Whether the view glides on by itself after a drag or pinch was released (`interaction.inertia`); `false` while a pointer is down. E.g. to hold back what follows the center node until the view rests. |

`ht.state`:

| Member | What |
|---|---|
| `transformation` | The view. `transformation.state` is `{ P, θ, λ }`: where `ht.origin` is shown in the disk, the rotation around it, the zoom. With `navigation.origin: 'root'` P is where the root is shown in every view; else read that from `ht.stats().P`. |
| `selections` | The selected nodes. |
| `pathes` | The hover and selection paths. |
| `zoomBounds`, `labelHeight` | Measured for the loaded tree: the zoom bounds, a label line's height in disk units. |
| `pxPerUnit` | The screen pixels of one unit of the disk (its radius in pixels), measured with the label size and again when the element's size changes; `0` before. For sizes given in pixels: `1 / ht.state.pxPerUnit` is one pixel in the disk's units. |

## <a name="navigation"></a> Navigation and animation

All return a promise that resolves when the animation is done. They move the tree at a
constant speed, `interaction.animation.speed` (hyperbolic units per second: a far target
takes longer than a near one); a zoom alone takes `interaction.animation.duration`, the easing
is `interaction.animation.easing`.

| Call | Animates to |
|---|---|
| `ht.api.gotoNode(n)` | the node in the center |
| `ht.api.gotoHome()` | the root in the center |
| `ht.api.gotoStart()` | the start view (`navigation.start`), e.g. for a home button |
| `ht.api.gotoOverview()` | a computed overview: the root at the bottom, the branches filling the disk |
| `ht.api.gotoλ(λ)` | a zoom, within `ht.zoomBounds` |
| `ht.api.goto(P, λ)` | the root shown at the disk position P `{ re, im }` (`{ re: 0, im: 0 }`: in the center) and a zoom (`null`: keep it) |
| `ht.api.goto({ node, P, λ })` | the node shown at P (default: the center), at the zoom λ (default: kept); `path` (child indices, below) instead of `node`, e.g. a view saved with `ht.api.view()` |

`ht.api.overview()` only computes its `{ P, λ }`, `ht.startView()` its `{ node, P, λ }`
(`node` undefined: P is where the root is shown).

**A view as data.** `ht.api.view()` returns the current view as `{ path, P, λ }`: the node at
the center of the layout's coordinates (at rest the node in the middle) as its path of child
indices from the root, where it is shown, and the zoom. It survives JSON and a reload of the
same data: `ht.api.goto(view)`, or as the start view (`navigation.start: { type: 'view',
path, P, λ }`), e.g. for a shared link. `ht.api.pathOf(n)` gives a node's path (in the order
the data gave, whatever `layout.childOrder` does; `[]` the root), `ht.api.nodeAt(path)` the
node (`null` when there is none), `ht.api.find(n => …)` the first node a test accepts (it walks
the whole tree).

`ht.api.view(n)` is the same view as a drawn node `n`'s path and the disk position it is
shown at. Another page of the same tree (other data, the same nodes) can open on that node
where it stood, without an animation:

```js
const { P, λ } = ht.api.view(n)            // on the first page, e.g. in onClick
// on the other page, the node found by an id both trees share:
navigation: { start: { type: 'node', find: m => m.data.id === id, P, λ, animate: false } }
```

The other page lays its tree out by its own data: around the node it may look different.

With `animate: false` (`view`, `node`) the first frame shows the start view; without it the
tree zooms up from a point and moves there.

A node far out of view is reached as `interaction.animation.far` says: `'stages'` (default,
along the tree path, one node in view after the other to the middle) or `'geodesic'` (the
middle of the view on the straight way toward it). Both are exact at any depth.

`ht.api.zoomStart(rate)` zooms at a constant speed around the center, λ × `rate` per
second (above 1 in, below 1 out), until `ht.api.zoomStop(afterMs)` or a zoom bound: for
a zoom button that zooms while it is held. A second `zoomStart` while it runs only
changes the rate and lifts a pending stop (presses are not queued); `zoomStop(afterMs)`
lets a short click still be a full step:

```js
let pressed
button.onpointerdown = ()=> { pressed = performance.now(); ht.api.zoomStart(1.6) }
button.onpointerup   = ()=> ht.api.zoomStop(pressed + 750 - performance.now())
```

```js
await ht.initPromise
await ht.api.gotoNode(ht.data.children[0])
await ht.api.gotoλ(.3)
```

## <a name="selection"></a> Selection and highlight

| Call | What |
|---|---|
| `ht.api.select(n)`, `deselect(n)`, `toggleSelection(n)` | Change the selection, as `interaction.selection.mode` allows (`'none'`, `'single'`, `'multi'`). |
| `ht.api.clearSelection()` | Empties it. |

The highlighted node is chosen by `interaction.highlight.node`: `'mousehover'` (the node
under the mouse), `'center'` (the node nearest to the center, for touch screens) or
`'none'`. Layers only show the state; the presets `highlight.cell` and
`highlight.marker` are two ways to show it.

## <a name="events"></a> Events

Events are callbacks in the configuration:

| Option | Called |
|---|---|
| `interaction.click.onClick(n, m, layer, button)` | A click or tap. `n` is the node whose cell was hit (every point of the disk belongs to a node), `m` the point, `button` the mouse's (0 left or a touch, 1 middle, 2 right). |
| `interaction.hold.onHold(n, m, layer)` | Pressed for `hold.duration` ms without moving; no click follows. |
| `interaction.highlight.onChange(n)` | The highlighted node changed; `undefined` when there is none. |
| `interaction.selection.onChange(n, selected)` | A node was selected or deselected. |
| `interaction.onCenterNodeChange(n)` | Another node is nearest to the center. |
| `interaction.onZoomChange(λ, { min, max, atMin, atMax })` | λ or the zoom bounds changed (wheel, pinch, an animation, `configure`), after the frame; once after the first frame. For zoom buttons disabled at a bound. |
| `interaction.matchers` | Named predicates the library tracks like the center node: per matcher, the visible node with the smallest `cachep.r` for which `match(n)` is true, dispatched to the matcher's `onChange(node \| undefined)` on change: at rest at once; during an active drag or wheel at most every `timeout` ms (default 0: only at rest); during a post-release glide (inertia) not at all. `{ [name]: { match, onChange?, timeout? } }`. |

A click can do something without code through `interaction.click.action`: `'select'`,
`'goto'`, `{ type: 'link', field: 'href' }` (follows `n.data[field]`), or `'none'`
(default). For anything that depends on your data, use `onClick`:

```js
interaction: { click: { onClick: (n, m, layer, button)=> {
    if (n.data.url && button === 1) window.open(n.data.url, '_blank', 'noopener')
    else if (n.data.url) location.href = n.data.url
    else layer.view.hypertree.api.gotoNode(n)
} } }
```

## <a name="layers"></a> Layers

The tree is drawn as a stack of SVG layers. `layers.options[name]` sets a layer's
options. Every layer has `hidden` and `hideOnDrag` (hidden while dragging or
animating, for the frame rate).

| Layer | Shown by default | Draws |
|---|---|---|
| `cells` | | the Voronoi cell of each node (the area a click belongs to) |
| `link-arcs` | ✓ | the links |
| `path-arcs` | ✓ | the hover and selection paths |
| `stem-arc` | ✓ | the root's stem to the rim |
| `nodes` | ✓ | a disk per node (`show`: which nodes), or another shape, with a symbol in it ([below](#node-drawings)); by default a star on the root |
| `images` | ✓ | `n.precalc.imageHref`, for the nodes that have one |
| `emojis` | ✓ | `n.precalc.icon` (an emoji, or an image `{ href }` at an emoji's size), centered on the node, each drawn once as a bitmap; `fontFallback`: in the page's emoji font (class `caption-icon`) `'always'`, or only when the system's cannot draw one of the tree's emojis (`'missing'`) |
| `emoji-backgrounds` | | a background behind each emoji |
| `labels` | ✓ | a label for each node that gets one (`filter.labels`); its option `type`: `labels-fixed` beside the node (default), `labels-force` kept apart by a force layout, `labels-placed` placed without overlap |
| `highlight-marker` | | a marker on the highlighted node |
| `λ`, `(0,0)` | ✓ | the zoom circle and the center point |
| `culling-r`, `mouse-r`, `center-node` | | indicators of the filter and the view, for development |
| `traces` | | the touches as polylines |

A layer that is off by default is switched on with `hidden: false`. Which nodes get a
label is `filter.labels`; the layer only draws them, in the place its `type` chooses,
looking as its `style` says (each member a constant or a function of the node):

```js
layers: { options: {
    cells:          { hidden: false, fill: n=> n.data.color },
    'link-arcs':    { stroke: n=> n.selected ? 'orange' : undefined },
    labels:         { type: 'labels-force', hideOnDrag: true,
                      style: { box: n=> n.highlighted || !n.parent },
                      shrinkAtRim: n=> !n.parent ? 0 : null },     // the root's label at its full size toward the rim; null: nothing own for the others
} },
filter: { labels: { quotas: { highlighted: { max: 1 }, path: { max: 3 }, areas: { max: [20] } } } }
```

`layers.stack` replaces the stack itself: a list of `{ type, name, options }`;
`hyt.defaultLayers()` is the default one.

### <a name="node-drawings"></a> Node shapes and symbols

The layer `nodes` draws every node as a disk unless `shape` gives another outline, and
paints `symbol` into it. Both take a name, a drawing `{ d }`, `null`, or a function of
the node that gives one of them. Fill, border, size, highlight and selection stay those
of the node; a symbol has the color of the class `node-symbol` (the theme's fill) and
is left out where the node is too small to read it.

| Option | Names | Default |
|---|---|---|
| `shape` | `disk`, `square`, `diamond`, `triangle` | `null` (the disk) |
| `symbol` | `arrow`, `plus`, `minus`, `cross`, `star` | a `star` on the root and on the filter's start node |

```js
layers: { options: {
    nodes: {
        show:   'all',
        shape:  n=> n.data.type === 'folder' ? 'square' : 'disk',
        symbol: n=> n.hasOutChildren ? 'plus' : null,     // null: none, also no star on the root
    },
} }
```

A drawing is an svg path in the square −1 … 1 (y down; the node's radius is 1), filled,
or with `strokeWidth` drawn as a line of that width (round ends). Added to
`hyt.nodeShapes` or `hyt.nodeSymbols`, its name works like the built-in ones:

```js
hyt.nodeSymbols.check = { d: 'M-.45 0L-.1 .35L.5-.35', strokeWidth: .22 }
hyt.nodeShapes.house = { d: 'M-1 1V-.2L0-1L1-.2V1Z' }
```

With `view.webgl.nodes: 'all'` (below) the nodes drawn on the GPU stay disks without
symbols.

The layer's `nodeAt(position, minPx)` is the node whose drawing lies at a position
(`onClick`'s second argument), within its radius but at least `minPx` screen pixels around
its middle, for a finger; e.g. a click on a symbol:

```js
interaction: { click: { onClick: (n, m, layer)=> {
    const hit = layer.view.layerstack.layers['nodes'].nodeAt(m, 12)
    if (hit && hit.data.more) openMore(hit)
    else if (n) ht.api.gotoNode(n)
} } }
```

### The WebGL renderer

`view.renderer: 'webgl'` draws the geometric layers on one WebGL2 canvas below the
svg: background, cells, links and paths, stem, nodes, emoji backgrounds, and emojis
drawn as images. They are drawn every frame in stack order. Labels, the highlight
marker, own layers and the mouse capture stay in the svg above. Colors and stroke
widths come from the theme's CSS, as with svg; they are read again when a stylesheet
is added, removed or replaced and when an attribute of `<html>` changes (a theme class,
a data attribute). Without WebGL2 the svg layers draw
everything. With `view.webgl.nodes: 'all'` the canvas draws the whole tree, not only
the filter's visible nodes. The links and nodes are uploaded once, and the
transformation and the projection run in the vertex shader (the disk,
`schwarz-christoffel`, `klein`, `equal-area`, `equidistant`, `gans` and `stretch`;
the other projections draw the visible nodes). There the links and node disks
always shrink down to nothing at the rim: the shader scales them, `shrinkAtRim` is
not asked for them.

```js
ht.configure({ view: { renderer: 'webgl', webgl: { nodes: 'all' } } })
```

## <a name="presets"></a> Presets

`hyt.presets[name](options)` returns an overlay.

| Preset | What |
|---|---|
| `infovis` | Size and color by a value of the data. Options: `value`, `radiusValue`, `widthValue`, `colorValue` (`'weight'`, `'data.<field>'` or a function), `interpolator`, `scale` (`'sqrt'`, `'log'`, `'linear'`), `colors`. |
| `infovis.files` | A file system: size and color by file size. |
| `infovis.emoji` | As `infovis`, with emojis. |
| `highlight.cell` | The highlighted node shown as its cell. |
| `highlight.marker` | The highlighted node shown by a marker that moves along the tree. Options: `size`, `transition`. |
| `inertia` | Experimental: a fast drag or pinch goes on after the release and brakes softly, as on a map (`interaction.inertia`; deceleration 1500 px/s², a pinch's fingers 5000 px/s²). Options: the members of `interaction.inertia` to change. |
| `renderer.svg` | The svg renderer (the default): `view: { renderer: 'svg' }`. |
| `renderer.webgl.filtered` | The WebGL renderer with the filtered nodes: `view: { renderer: 'webgl', webgl: { nodes: 'filtered' } }`. |
| `renderer.webgl.all` | The WebGL renderer with the whole tree on the GPU: `webgl: { nodes: 'all' }`. |
| `defaults` | The library's defaults as a whole model. |

`hyt.colorBy(value, interpolator, opacity, scale)` and `hyt.sizeBy(value, [min, max],
scale)` build such functions for single options.

## <a name="extending"></a> Extending

| To add | Use |
|---|---|
| a layout | `hyt.registerLayout(MyLayout)`: a class with `static type` (its name in `layout.type`) and `static defaults` (its own options). Or a bare function `(n, λ, single)=> void` as `layout.type`. Optional in a class: `prepare(root)` (once per tree: what `place` reads from the nodes) and `linkRadius(n, λ)` (how far `place` would put `n` from its parent, as tanh of half the hyperbolic length, without placing it: the filter then places only the nodes it keeps). |
| a projection | an object implementing `Projection` as `view.projection.type`; the built-in ones are classes (`PoincareProjection`, …). Optional: `geodesicCurve(a, b, curvature)` gives a link's curve as numbers, `[ax, ay, bx, by, cx, cy, sweep]` (`sweep` 0: the quadratic curve from a to b with the control point c; else the circular arc around the center c, from a by the angle `sweep` in radians) or `null`; the WebGL renderer then draws the links without reading the path of `geodesic`. |
| a way to navigate | `hyt.registerTransformation(name, class)`, then `navigation.transformation: { type: name }`. |
| a layer | an entry in `layers.stack` whose `type` is registered in `hyt.layerTypes`. |
| a typed option family | `hyt.registerTypedFamily(path, family)`. |

## <a name="exports"></a> Other exports

| Group | Names |
|---|---|
| configuration | `coreDefaults`, `defaults`, `resolveModel`, `composeOverlays`, `mergeInto`, `pathsOf`, `whence(provenance, path)` |
| what an option affects | `effectOf(path)`, `effectsOf`, `effectDocs`, `effectOrder` |
| scales ([below](#scales)) | `SCALE_TYPES`, `SCALE_INPUTS` (the values of a node a scale can take), `scaleOf(spec)` (the d3 scale of a description), `scaleFunction(spec)` (the option's function), `valueScaleOf(spec)` (a filter's scale as a function of the value), `inputOf(spec)`, `cssCurve(name)`, `isScaleSpec(v)` |
| layouts | `layoutTypes`, `registerLayout`, `createLayout`, the classes `Layout`, `BergeLayout`, `BuchheimLayout`, `SpiralLayout`, `UnitLinesLayout`, `UnitVectorsLayout`, `FunctionLayout` |
| projections | `PROJECTION_NAMES`, `createProjection`, the projection classes |
| navigation | `HyperbolicTransformation`, `transformationTypes`, `registerTransformation`, `createTransformation` |
| layers | `layerTypes`, `defaultLayers`, `layerTypeName(spec, options)` (the type a layer is made of: its option `type` over the stack's), `layerData`, the classes in `hyt.layers`, `D3UpdatePattern`, `voronoiLayout` |
| node drawings ([below](#node-drawings)) | `nodeShapes`, `nodeSymbols` (the tables of the layer `nodes`' options `shape` and `symbol`; add own entries), the types `NodeDrawing`, `NodeDrawingValue`, `NodeDrawingOption` |
| labels | `chooseLabels(ud)` (the labels of a frame, by `filter.labels.quotas`), `labelScore(ud, n)`, `labelScorer(ud)` (the score function of a frame), `keptInView(cache, n)`, `registerLabelAreas(name, type)` (an own geometry of `quotas.areas`; the type `LabelAreaType`), `defaultLabelStyle()` (the type `LabelStyle`), `bboxCenter`, `bboxOval` (last argument: the labels' font in disk units, `labelFont`), `labelOffset`, `labelFont`, `iconSizeAt`, `labelSizeAt`, `rimScale` |
| types | `HypertreeArgs` (the resolved configuration), `ModelOverlay` (an overlay), `NamedOverlay`, `LayerSpec`, `N`, `Icon` (a node's icon: an emoji or an image `{ href }`), `HypertreeState`, `Effect`, `Projection`, `LayoutFunction`, `TreeView` (`api.view()`), `ViewTarget` (what `api.goto` takes), `StartView` (`ht.startView()`) |

This list is the whole public API: `src/index.ts` exports these names and nothing
else.

## <a name="math"></a> For layouts and projections: `d3-hypertree/math`

```js
import { CaddC, CmulR, h2e, compose, shift, toHalfPlane, RectangleMap } from 'd3-hypertree/math'
```

The hyperbolic geometry the library is built on, as pure functions: complex numbers
and Möbius transformations (`CaddC`, `CsubC`, `CmulR`, `CktoCp`, `CptoCk`, `h2e`, `h2eInto`,
`e2h`, `compose`, `shift`, `hyperbolicDistance`, `arcCenter`, `πify`), the hyperboloid
model for barycenters (`toHyperboloid`, `fromHyperboloid`, `minkowski`, `hyperboloidWeights`,
`hyperboloidMix`; since 2026-12-02), the half-plane and the view (`toHalfPlane`,
`toView`, `viewToDisk`, `viewScale`, `infinityOf`, `circleToView`), the rectangle
(`RectangleMap`, `ellipticK`, `carlsonRF`). The types of points (`C`, `Ck`, `Cp`, `T`) are in
the main entry too. As a script: `d3-hypertree-math.js`, the global `hytMath`.

## <a name="layout"></a> For layouts and data tools: `d3-hypertree/layout`

```js
import { layoutBergé, childOrderOf } from 'd3-hypertree/layout'
```

The layout functions (`layoutBergé`, `layoutBuchheim`, `layoutSpiral`, `layoutUnitLines`,
`layoutUnitVectors`, `layoutLamping`, `setZ`; in `d3-hypertree/math` until 2026-12-27) and the
child order without a tree: `childOrderOf(data, childOrder, { weight, fan })` gives every node of a
data tree with at least two children (its object) and its children's objects in the order
`layout.childOrder` gives them when the tree is loaded, with the same weights (`layout.weight`,
`layout.fan`; both default to the library's). A tool can write that order into the data and draw
it with `layout.childOrder: 'data'`, e.g. so that several trees that share nodes order them the
same way. Pure functions, also in Node. As a script: `d3-hypertree-layout.js`, the global
`hytLayout`.

## <a name="meta"></a> For tools: `d3-hypertree/meta`

An editor, a documentation generator or a test page needs to know what options exist
and how to store a configuration as data. That is the second entry:

```js
import { optionInfo, layerOptionInfos, parseStack, buildStack } from 'd3-hypertree/meta'

optionInfo('view.diskSize')              // { kind: 'number', min, max, step, doc }
layerOptionInfos('nodes')                // the options of a layer type

// a configuration as data: a list of entries (a preset by name, or an own overlay)
const entries = [{ name: 'infovis', options: { value: 'data.size' } },
                 { name: 'mine', own: true, overlay: { view: { diskSize: .9 } } }]
new hyt.Hypertree({ parent }, [{ name: 'data', overlay: { data: { loader } } }, ...buildStack(entries)])
```

| Name | What |
|---|---|
| `options`, `layerOptions`, `optionInfo(path)`, `layerOptionInfos(type)`, `layerOptionInfo(type, option)` | the catalog: kind, bounds, unit, docs, and `when(model)` (whether the option has an effect now); a function or callback with its signature as TypeScript writes it (`params: ['n: N']`, `returns: 'color'`) |
| `groupDocs`, `layerDocs`, `presetDocs` | Markdown for the option groups, the layer types, the presets |
| `tsTypes` | the TypeScript names of the options' types (`core` by path, `layerMembers` per layer type), among them the names of the choices (`ShrinkAtRim`, `LeaderLines`, …) |
| `parseStack(urlSearchParams)`, `buildStack(entries, { compile })` | the stack: from a URL's `stack=` parameters, and into the named overlays for the constructor |
| `registerPresets(presets, { docs })`, `presetNames()`, `presetFactory(name)`, `entryKind(entry)` | your own presets, by the names entries use |
| `resolveNamed(overlay, layerTypeOf, compile)` | an overlay written as JSON into one with functions: constants, `"@name"` (a named value), source text; a [scale](#scales) stays its description (the library builds it) |
| `interpolators`, `divergingInterpolators`, `schemes`, `scaleTypes`, `valueNames()` | what a tool offers for a scale: the d3 color interpolators and schemes, the scale types, the inputs |
| `scaleType(descriptor)`, `NodeScale`, `ValueScale`, `SCALE_VALUES`, `scaleSpecOf(value)`, `takesFunction(descriptor)` | the types of the options that are a scale (catalog kinds `nodeScale`, `valueScale`): `modes()`, `start(mode)`, `scaleTypes()`, `check(value, { root, model, compile })` (what breaks the type's rules, and at which values); the values the filters' scales read |
| `UNSET`, `applyUnset`, `merge` | helpers for edits on top of a preset |

A function option written as source text (`"n => n.depth"`) is only turned into a
function by the `compile` you pass, e.g. `src => new Function('return (' + src + ')')()`.
The entry itself never evaluates text: without `compile` such an overlay is an error.
Pass one only for text you trust.

---

Created 2017-11-01 · Last edit 2026-12-30
