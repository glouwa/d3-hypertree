# Changelog

## 2.0.0 (unreleased)

The 2.x line of d3-hypertree, rewritten in TypeScript. Not compatible with 1.x: a new
configuration model (one overlay over documented defaults, `ht.configure()` at run time),
new options and layers, an optional WebGL renderer, touch gestures (drag and pinch) and
new projections. The options are listed in [readme.md](readme.md) (Options Cheat Sheet),
the API in [docs/readme.md](docs/readme.md).

License: PolyForm Small Business License 1.0.0 ([LICENSE](LICENSE)); free for
individuals, non-commercial use and small businesses, commercial licenses for everyone
else (readme.md, License). d3-hypertree 1.x (npm 1.1.3 and earlier) remains MIT.

### Added

- `interaction.matchers`, named predicates the library tracks like the center node, each
  independently. Per matcher, the visible node with the smallest `cachep.r` for which
  `match(n)` is true is held in `cache.matchers[name]`. The matcher's
  `onChange(node | undefined)` fires with these rules:
  - at rest: at once when the min node changed from the last fire;
  - during an active drag or wheel: on change, but at most once every `timeout` ms
    (`timeout: 0` default suppresses dispatches during active input);
  - during a post-release glide (inertia): no dispatch at all; the final article comes
    with the at-rest fire.

  Shape: `{ [name]: { match: (n) => boolean, onChange?: (n) => void, timeout?: number } }`.
  One extra comparison per visible node per matcher (negligible). Example: an app's
  Wikipedia panel follows the nearest visible node with an article; `timeout: 300` updates
  the panel at most three times a second while dragging.
- `shrinkAtRim`, one setting for how much smaller everything gets toward the rim: a number from 0
  (not at all) over .5 (to half its size) to 1 (down to nothing), or a function of the node. It
  stands at three places, the more specific one counts: `draw.shrinkAtRim` (everything, default
  1), `draw.node.shrinkAtRim` / `draw.link.shrinkAtRim` / `draw.label.shrinkAtRim` (the layers of
  that kind; labels and emojis default .5) and the option
  `shrinkAtRim` of a layer (`nodes`, `links`,
  `paths`, `stem`, `images`, the label layers, `emojis`, `highlight-marker`). `null`: nothing own
  at that place; a function may say `null` for a node, then the next place counts for it. Labels
  at their full size toward the rim: `layers.options.labels.shrinkAtRim: n => n.selected ? 0 : null`.
  How it combines with the sizes of every part, with tables and recipes: `docs/shrink-at-rim.md`.
- The `emojis` layer's option `size`: the icons (emojis and image icons) have a size of their own,
  the font size an emoji is drawn with, a CSS size in screen pixels in the middle of the disk
  (default `'24px'`) or a function of the node. The layer's `shrinkAtRim` shrinks the icons and
  the disks under them toward the rim apart from the labels (default `null`: like the labels,
  `draw.label.shrinkAtRim`).
- `draw.link.minStrokeWidth`: the smallest width of a link after the shrinking toward the rim, a
  number or a function of the node (default `null`: none).
- `ht.isGliding()`: whether the view glides on by itself after a drag or pinch was released
  (`interaction.inertia`); `false` while a pointer is down.
- `Projection.geodesicCurve(a, b, curvature)`, optional: a link's curve as numbers beside the path
  of `geodesic`. The built-in projections have it; with `view.renderer: 'webgl'` the links of every
  projection other than the disk are drawn from it, faster than through their path (a projection of
  your own without it is drawn as before).
- Calmer icons while the view moves, three options, all off by default:
  the layer `emojis` option `transition` (ms): icons fade in and out as the labels do, the disks
  of `emoji-backgrounds` with them, in svg and WebGL; `filter.icons.keepPriority`: an icon that
  is shown takes its place before a new one of about its rank; `filter.nodes.keep` also as a
  function of the node (or a scale), e.g. the nodes with an icon held longer.
- `ht.api.resize()`: the tree follows its element's size now, for an application that rearranges
  its page itself (a turned phone) and wants the tree's frame in the same picture as the new page.
- `ht.state.pxPerUnit`: the screen pixels of one unit of the disk (its radius in pixels), for
  sizes given in pixels.
- A node without a label of its own that `filter.labels.quotas.pinned.nodes` pins shows its
  `precalc.labelDetail` (as a highlighted one does); `pinned.nodes` may return such nodes too.
- Label cells: `\t` in a label's text separates the cells of a line; the cells of a column
  stand one below the other at one edge (a mark before names, the names aligned), an empty
  cell leaves its column empty. The label style's `fill` function is also asked per cell
  (`(n, { line, column })`). In svg and WebGL.
- With the WebGL renderer the labels of `labels-force` (text, background, box and leader lines) are
  drawn on the canvas too, in the theme's font, colors and halo; the svg keeps no label elements
  then. Much faster while the view moves, above all with labels of two lines. With `view.renderer:
  'svg'` nothing changes.
- A fourth entry, `d3-hypertree/layout`: the layout functions (until now in `d3-hypertree/math`) and
  `childOrderOf(data, childOrder)`, the order `layout.childOrder` gives a tree's children, without a
  tree and also in Node: to write it into the data and draw it with `childOrder: 'data'`.
- The layer `nodes` options `shape` (`disk`, `square`, `diamond`, `triangle`) and `symbol` (`arrow`,
  `plus`, `minus`, `cross`, `star`, painted into the shape in the color of the class `node-symbol`):
  a name, a drawing `{ d }`, `null` or a function of the node; own drawings by name in
  `nodeShapes` and `nodeSymbols`. In svg and WebGL. Default: a star on the root, as before.
- Another page of the same tree can open on a node where it stood: `ht.api.view(n)` gives a drawn
  node's `{ path, P, λ }`, and `navigation.start` `node` takes `P` and `animate: false` (also
  `view`): the first frame shows the node there, without the start animation.
- The layer `nodes` method `nodeAt(v, minPx)`: the node whose disk is under a view position (e.g.
  `onClick`'s), at least `minPx` css px around its middle; in svg and WebGL.
- `filter.nodes.filters` and `filter.labels.filters` take a function in place of the object: `({
  branchWeight, importance, relatedness, centerDistance, angle }, n)=> number`, the weight or the score
  computed from the plain values. The same form for both; it replaces `filter.labels.combine`.
- `interaction.click.onClick` gets the mouse button as its fourth argument (0 left or a touch, 1
  middle, 2 right). A middle click is handled in its mouse event, so a window opened in it is a
  tab in the background, as for a link; the click action `link` opens a new window for it.
- `view.inset` `{ top, right, bottom, left }` (px, default 0): what the page covers of the tree's
  element at its edges, e.g. with links; the root's label at the rim (`labels-force`, `rootAt:
  'rim'`) stays clear of it.
- The `labels-force` layer's option `rootAt`: the root's label beside the root (`'node'`, as
  before), at the other end of the root's stem, at the rim (`'stemEnd'`), or centered where the
  line from the middle through the stem's end meets the rim, inside the window (`'rim'`; the
  other labels give way to it).
- An icon may be an image: `precalc.icon` (and `data.icons`) `{ href }` besides an emoji. The
  emojis layer draws it like an emoji: once as a bitmap at an emoji's size, prepared by
  `api.prepareImages`, in svg and WebGL, with its `emoji-backgrounds` disk. Type `Icon`.
- The disk of the `emoji-backgrounds` layer belongs to its node for the pointer (hover, click,
  hold), also where another node lies nearer to the pointer; its new options `r`, a
  radius independent of the emoji's size (a CSS size, `'20px'`), and `strokeDasharray`, the
  border in dashes.
- `filter.icons`: only the icons with room are drawn, by an own `priority`, so they do not pile up
  in a dense part of the tree; `keep` holds a shown one a little longer. Default off.
- `filter.labels.quotas.areas` type `ringSectors`: rings cut into sectors, e.g. a label per
  direction around the rim. `filter.labels.quotas.pinned.countInAreas`: the pinned labels take
  places of the area they lie in.
- `filter.labels.quotas.pinned.avoidIcons`: with `false` the pinned labels may lie over an icon
  (`filter.labels.avoidIcons` holds for the others).
- The emoji layer's option `fontFallback`: the emojis in the page's emoji font (class
  `caption-icon`) `'always'`, only when the system's font cannot draw one of the tree's emojis
  (`'missing'`, so a large emoji font is downloaded only where it is needed), or never (`null`);
  in code also a function of the tree's emojis. The default stays as before: always on desktop
  Linux, otherwise never.
- Scale inputs for the filter's values of a frame: `relatedness`, `eff`, `minWeight`,
  `aboveThreshold`, `angleGap`, `angleFactor`, `labelScore`, and the prepared `angleWeight`,
  `angleShare`, `fanRun`, `linkFactor`, `linkStretch`, `importanceMax`, `cullBase`, `labelBase`
  (e.g. a cell colored by the culling weight); a value of the frame without a domain takes its
  own range, not the tree's at the first frame.
- `valueScaleOf(spec)`: the function a filter's scale description becomes (the value in, the
  factor out), as the filters build it.
- `d3-hypertree/meta`: the option catalog names the options that are a scale by their type,
  `nodeScale` (a node to a length, factor or color; `output`) and `valueScale` (a filter's
  value to a factor; `value`: which value); `scaleType(descriptor)` gives the type with its
  modes, start values and `check(value)`, which lists what breaks the type's rules and at which
  values; `SCALE_VALUES`, `scaleSpecOf(value)`. Before, a node scale was a function option with
  `scale: 'length' | 'factor' | 'color'`.

- `filter.nodes.filters.centerDistance`: a filter of the culling on the node's distance from
  the center of the view (`filter.weights.centerDistance`, a function of its distance `r` in the
  disk, by default `√(1 − r²)`; the labels' filter reads it too), so nodes near the rim
  weigh less and the count filter spends its nodes in the middle. Default: the middle of the
  view weighs up to 10 times more (rising from r .35 of the disk to its center), so the
  neighborhood of what you look at is complete, within the count.
- `filter.nodes.filters.angle` with `filter.weights.angle.minAngle` (default 10 degrees): of two
  siblings whose links leave their parent closer than the angle, which look like one line, the
  lighter one loses weight: its gap over the angle to the power of the filter's `weight`. The
  count filter's threshold decides whether it is drawn, so without the count filter the angle
  hides nothing. Default `null`: off. `minAngle` is a number, a function of the parent or a
  scale. The lighter sibling is the one with the smaller branch weight
  (`filter.weights.branchWeight` summed), whatever the filters are.
- `filter.nodes.keep`: a node shown in the last frame counts this much heavier, at the count
  filter's threshold and against a sibling closer than `minAngle`, so nodes do not come and go
  with every step of the filter. Default `1.5`; `1` as before.
- The scale input `r`: a node's distance from the center of the disk.
- `ht.api.suspendResize()` / `ht.api.resumeResize()`: the tree stops following its element's
  size (e.g. while a splitter is dragged) and follows it once at the end. A resize draws at
  most one frame per browser frame.
- `n.precalc.labelDetail`: a second text of a node, set like `n.precalc.label` (in
  `lang.initBFS`), shown instead of the label while the node is highlighted (e.g. more lines,
  or for a node without a label its ancestor's name). It replaces
  `interaction.highlight.labelFallback`; the label layers no longer have an option `text`.
- The `emojis` layer is a layer class of its own, `hyt.layers.EmojiLayer` (options
  `EmojiLayerArgs`: `offset`, `size`, `shrinkAtRim`), always drawn as bitmaps: its options `asImage`,
  `fill` and `background` are gone (no emojis as svg text). The label layer draws text only
  and no longer has the option `kind`.
- `layout.squeeze` (Bergé), a typed entry: more room for the small children of a node beside
  a big sibling, which in proportion to their size are squeezed into thin slivers. Default
  `null`: none, as before. The type says with what: `'angle'` gives them a wider part of the
  wedge, `'link'` keeps the angles in proportion and gives them a longer link. `exponent`:
  their room as if the children shared the wedge by their weight to this power (default
  `.75`; also a function of the node, the exponent at that node). `at`: where (`'all'`,
  `'dominant'`: only where one child outweighs all its siblings together, or a function of
  the node).
- `layout.fan` (Bergé), a typed entry for the leaf children of a node with many of them:
  `{ type: 'multirow', min, step, runDivisor }` lays them out as a staircase (on in the
  default configuration), `null` in one row (Bergé's own default). It replaces `multirow`, `fanMin`, `fanStep` and `fanRunDivisor`.
- `layout.childOrder: 'balanced-leaves-outside'`: balanced, with the leaf children of a node
  on the outer ends, half on each side, so a large fan does not push the branches aside;
  `'balanced-leaves-inside'`: the leaf children between the two heaviest branches.
- `data.progress`: the initialization of a loaded tree reported step by step (`tree`,
  `weights`, `nodes`, `labels`, `zoom`, `done`; a language change: `labels`). With it set the
  tree yields to the browser between the steps, so a loading screen can show the progress.
- Trees of any depth, zoomed in as far as one likes: the view is kept relative to a node near
  its middle, the origin (`ht.origin`), no longer to the root. Until now a tree was drawn
  wrong beyond about 20 link lengths from the root (at the zoom .3 some 30 levels).
  `navigation.origin`: `'center'` (default: the origin follows the middle of the view),
  `'root'` (it stays the root, as before), or a function `(center, origin)=> node`. The
  picture is the same with every origin.
- A view as data: `ht.api.view()` gives `{ path, P, λ }` (a node as its path of child
  indices from the root, where it is shown, the zoom), `ht.api.goto({ node | path, P, λ })`
  goes to a node at a position, `navigation.start` type `view` takes a `path`. Also
  `ht.api.pathOf(n)`, `ht.api.nodeAt(path)`, `ht.api.find(test)`.
- `interaction.animation.speed` (default 3 hyperbolic units per second): the animations move
  the tree at a constant speed, their duration follows from the way's length (`null`: every
  animation takes `duration`, as before). `duration` is now the time of a zoom alone.
- `interaction.animation.far`: how an animation reaches a node out of view, `'stages'`
  (default: along the tree path, node by node) or `'geodesic'` (straight), or a function.
  Animations to far nodes and to the root from deep in the tree are exact at any depth.
- Node members `n.isCenterNode` (the node nearest to the middle of the view) and
  `n.underMouse` (the node under the mouse, also when the highlight follows the center), for
  drawing functions that depend on them.
- `navigation.start` type `node`: the tree starts zoomed in on a node, e.g. one named in a
  shared link (`find`, `λ`).
- Layer `cells` option `gap`: a gap between the cells (disk units or `'2px'`, or per cell),
  where the disk's background shows.
- Layer `highlight-marker` option `easing` (also in the preset `highlight.marker`): the curve of
  the marker's way to the next node.
- Layer `highlight-marker` option `update`: `'settled'` hides the marker while the view
  moves; when it rests the marker moves on to the highlighted node (cheaper on phones);
  default `'live'`.
- `filter.labels.spacing` (experimental, `{ on, em }`): a least distance between labels in em
  of their font, so a dense part of the tree does not take all of them.
- `filter.labels.avoidIcons` (experimental, `{ margin }`, default `null`): labels keep off the
  icons of the emoji layers; a label that would cover an icon gives its place to another one,
  and the `labels-force` layer pushes its labels off icons.
- **One label choice for every label layer**, `filter.labels`:
  - `quotas` say where labels are and how many: `root`, `highlighted`, `selected`, `pinned`
    (with `nodes`, the application's function), `path` (the highlight path), `focus` (the
    middle of the view) and `areas` (the rest by score: `rings` of the radius or `sectors` of
    the direction, each with its own max; `unusedTo` gives the places one area leaves to
    another; `registerLabelAreas` adds geometries). Their sum is the most labels a frame
    shows; `max: 0` switches a quota off; `show: 'evenIfNotVisible'` shows the label also
    while its node is not visible.
  - `filters` (`subtree`, `importance`, `relatedness`, `centerDistance`, each `{ on, weight }`)
    give the score, multiplied, or a function in their place.
  - Replaces the label layers' `maxLabels`, `rootLabel`, `rootLabelHighlight`,
    `highlightLabel`, `highlightPathLabels`, `highlightPathMax`, `selectionLabels` and
    `filter.labels.terms`, `rings`, `pinned`.
- **One label layer** `labels`; its option `type` chooses the placement: `'labels-fixed'`
  (beside the node, default), `'labels-force'` or `'labels-placed'`. The default stack has no
  layers `labels-force` and `labels-placed` any more.
- The label layer's option `style` (`fill`, `box`, `boxStroke`, `className`),
  each a constant or a function of the node: e.g. a box behind the root's and the selected
  nodes' labels. Boxed labels get the class `caption-boxed` and are drawn above the others.
- Exports `chooseLabels`, `labelScore`, `labelScorer`, `keptInView`, `registerLabelAreas`,
  `defaultLabelStyle`, `layerTypeName`; `labelsFor`, `labelsWithHover`, `labelWeight`,
  `labelPriority`, `DEFAULT_MAX_LABELS` are gone.
- `interaction.inertia` (experimental) and the preset `inertia`: a fast drag or pinch goes on
  after the release and brakes softly, as on a map; a press stops it. The wheel is unchanged.

### Changed

- `draw.link.strokeWidth`, `draw.node.r` and the layers' `strokeWidth` give the size in the middle
  of the disk; the shrinking toward the rim is `shrinkAtRim`. A function that multiplied by
  `n.distScale` itself drops that factor.
- `draw.label.shrinkAtRim` is a number (or a function) instead of the names: `'none'` is `0`,
  `'damped'` is `.5`, `'full'` is `1`. It shrinks the labels, the highlight marker and the emojis
  (unless the `emojis` layer has a `shrinkAtRim` of its own).
- An emoji's size is the `emojis` layer's option `size`, in screen pixels, no longer twice the
  label font: a tree with another label font than 12 px sets its icons' size itself.
- The outline of the path links (layer `paths`) shrinks toward the rim like the link below it; it
  shrank half as much before.
- When the tree's element changes its size (a window, a splitter, a turned phone), the labels'
  measured widths are scaled to the new size; the labels are no longer measured again. On a tree
  of 150 000 nodes a resize blocked the page for seconds on a phone.
- The layout functions (`layoutBergé`, `layoutBuchheim`, `layoutSpiral`, `layoutUnitLines`,
  `layoutUnitVectors`, `layoutLamping`, `setZ`) moved from `d3-hypertree/math` to `d3-hypertree/layout`.
- Labels kept by `show: 'evenIfNotVisible'` stand beside their node like every other label; they
  are no longer moved toward the middle.

- The root's stem is drawn like the links, in the projection's arcs from the root to its end on
  the rim (in the rectangle and the other mapped projections quadratic curves, within a few
  thousandths of the view's height of the exact curve).
- The rectangle (`view.projection.type: 'schwarz-christoffel'`) computes its positions and its
  links' curves faster (about a quarter less script time per frame on a large tree with the WebGL
  renderer). `carlsonRF` and the positions keep their values (differences in the last digits).
- `api.prepareImages` also prepares the nodes' `shape` and `symbol` drawings for the WebGL
  renderer: the frame that first shows such a node no longer waits for it.
- A pinch is computed once per frame for both fingers, no longer once per finger. With
  `interaction.pinch.mode` `'nodes'` and `'points'` the zoom's limit per step (× 1.3) so counts per
  frame.
- While the view moves (a drag, a pinch, the wheel, a glide, an animation) the labels are chosen
  in every second frame; the frame between keeps the labels that are still drawn. A new label
  may so appear one frame later. A frame in which the center node or the highlighted node changed
  chooses at once, and so does every frame at rest. A function given as
  `filter.labels.quotas.pinned.nodes` is called once per choice.
- WebGL: a label that fades in (the label layer's `transition`) is drawn from the frame after the
  one that chose it; its bitmap is made then. Without a fade (`transition: 0`) as before, at once.

- The filter's sections say what is filtered: `filter.culling` is `filter.nodes` (`radius`,
  `count`, `keep`, `filters`).
- The culling's terms are **filters** (`filter.nodes.filters`), shaped like the label
  filters: each is `null` (off) or `{ weight, scale? }`: the value to the power of `weight`,
  through `scale` first where one is given (a scale description or a function of the value).
  `{ scale: 'pow', exponent: 2 }` is now `{ weight: 2 }`; the default `subtree: { weight: 1 }`.
- The label filters (`filter.labels.filters`) have no `on`: `null` switches a filter off
  (`importance: null`), an object switches it on (`importance: { weight: 1 }`). The defaults
  `subtree: { weight: 1 }`, `centerDistance: { weight: 2 }`, the others `null`, as before.

- The label layer's types `labels-force` and `labels-placed` (option `transition`): a label
  that appears fades in and one that disappears fades out, at its full size, with its box
  and its background (before: it grew from size 0 and shrank to 0), by default in 500 ms (before:
  250). In `labels-force` a new label stands at its place from the start and only the labels
  around it give way; one that disappears keeps its place until it is gone; where a label
  takes the place of another, the two cross-fade. Leader lines do not fade: they are on or
  off with their label, and not drawn while the view moves.
- `ht.configure` keeps the node in the middle of the view at its place, as `ht.reconfigure`
  does (before, a change of the layout moved it).
- Text labels are scaled in steps of 1/64 of their size (a fraction of a pixel), so a moving
  label keeps its size over many frames and the browser lays its text out less often.
- `ht.state.transformation.state.P` and `θ` are relative to `ht.origin`: P is where the origin
  is shown. Where the root is shown, what P was: `ht.stats().P`. `api.goto(P, λ)`,
  `ht.startView()`, `api.overview()` and `navigation.start` `view` take and give that as
  before. Code that writes `state.P` itself sets `navigation.origin: 'root'`. A node's
  `n.layout.z` is in the origin's coordinates, and current only for the nodes a frame showed.
- `api.gotoNode(n)`: a node in view goes to the middle on a straight line, eased over its
  hyperbolic way (`interaction.animation.easing`), at any depth. (Before, the root's place
  moved on a straight line: how fast the node approached depended on where the root was.) A
  node out of view: `interaction.animation.far`. With `navigation.origin: 'root'` as before.
- `ht.startView()` gives `{ node, P, λ }`: with `navigation.start` type `node` the node and
  `P` `{ 0, 0 }` (before: where the root is shown then).
- The labels' halo (the stroke behind the letters) is relative to the label's font: the theme's
  `.2em`, and `draw.label.strokeWidth` in em (before: disk units, so the halo was thinner on a
  small disk and thicker on a large one than the same labels' letters). The offset of the
  `labels` layer (`bboxOval`, `bboxCenter`, `labelOffset`) is relative to the font as well, and
  so are the placed labels' distance from their node, the free space between them and the speed
  at which a label glides to another place (`labels-force`, `labels-placed`).
- The filters' weights are **terms**: `filter.weights` defines the values (`subtree`,
  `importance`, `relatedness`), `filter.nodes.filters` and `filter.labels.filters` say with
  which scale each one enters (a scale description such as `{ scale: 'pow', exponent: 2 }`
  or `{ scale: 'symlog' }`, a function, or `null`); the product of the terms is the weight
  the culling compares and the priority the labels are ranked by. Replaces
  `filter.culling.weightFilter.weight` (now `weights.branchWeight`), `filter.labels.score` (now
  `weights.importance` with the filter `labels.filters.importance`), `filter.labels.centerDistance`
  (now the filter `labels.filters.centerDistance`) and `filter.relatedness` (now
  `weights.relatedness` with the term and filter `relatedness` of the culling and the labels).
- `filter.nodes.count` (was `weightFilter`) holds only the count controller
  (`visibleNodes`, `alpha`); `null` switches the culling by weight off while the weights
  stay (the labels, the angle culling and the link widths keep them). `alpha` defaults to
  `1.2` (was `1.05`): the visible set settles in fewer frames.
- `precalc.visWeight` is gone (it was a second copy of `layoutWeight`; the scale input too).
- Faster frames, mostly in the filter and when zooming (about half the script time per frame on a large
  tree). What you may notice:
  - Code that changes `n.precalc.label`, `labelOnHover`, `icon`, `imageHref` or `clickable`
    while the tree runs calls `ht.api.refreshNodeFlags(n)` afterwards (new).
  - Fields of your own in `n.precalc` are set by name, the same ones in the same order for
    every node.
  - A change of `filter.nodes.filters.branchWeight` / `importance` or
    `filter.labels.filters.branchWeight` at runtime lays the tree out again.
  - `cache.angleCulled` counts the siblings `filter.nodes.filters.angle` hid, no longer the
    nodes of their subtrees.
  - `n.layout.zp` is gone (use `n.layout.z`), and `n.cachep.θ` is not computed any more, in
    any view (`NaN`; the angle is `Math.atan2(n.cache.im, n.cache.re)`).
  - A projection writes a node's view position into the node's own objects: `n.cache`,
    `n.cacheDisk` and `n.cachep` stay the same objects from frame to frame, so copy a
    position that is to be kept.
  - A node the filter drops without looking at its place keeps the position of an earlier
    zoom in `n.layout.z`; only nodes of `cache.unculledNodes` are laid out for the frame.
  - With the WebGL renderer the cells layer asks `fill`, `stroke` and `strokeWidth` with
    `{ data: node }` before the cell's polygon exists: read `d.data` there, not the points.
  - A layout class may tell the filter a link's length without placing the node
    (`linkRadius(n, λ)`, optional); the built-in Bergé layout does.

### Renamed

The options take the names of CSS properties and SVG attributes where they correspond
to one, and one word per thing:

- `draw.caption` → `draw.label`: `font` → `fontFamily`, `size` → `fontSize`, `ratio` →
  `lineHeight`, `halo` → `strokeWidth`; `ht.state.captionHeight` → `labelHeight`
- `draw.link.width` → `draw.link.strokeWidth`, the stem layer's `width` → `strokeWidth`;
  `draw.node.radius` → `draw.node.r` (as the layers' `r`)
- the label layers' `color` → `fill`, `delta` → `offset`; `images.imagehref` → `href`;
  `data.iconmap` → `icons`; `highlight-marker.duration` → `transition`
- every layer's `invisible` → `hidden`
- *hover* → *highlight*: the node state `n.highlighted` (was `hovered`), the CSS classes
  `.highlighted` and `.highlighted-path`, the layer option `highlight` (was `hover`; the
  label options of the highlighted node are now `filter.labels.quotas`); the
  highlighted node may come from the center, not only from the mouse
- the default layer `interaction-2` → `interaction`
- `view.growth`: `'auto'` instead of `null` for the projection's own direction

### Fixed

- WebGL renderer: the tree's svg follows a stylesheet that positions it also when that stylesheet
  arrives after the renderer was made (a page's CSS still loading). The renderer's own inline
  `position: relative` stayed over it, and the tree was drawn in its element's content box.
- `emoji-backgrounds` (SVG): the disk of an icon given as an image (`{ href }`) gets the icon's size
  also when it was drawn before the image was ready. It kept the size of a missing image until its
  node left the picture or the window's size changed.
- The WebGL renderer follows CSS that selects by any attribute of `<html>` (a data attribute for an
  application's mode or view, `lang`), not only by its class or `data-theme`: the canvas kept the
  colors it had read first.
- With the WebGL renderer the labels of `labels-force` no longer flicker while the tree's size is
  held (`ht.api.suspendResize()`, e.g. a splitter dragged): they keep their bitmaps and scale with
  the picture.
- `d3-hypertree/meta` `resolveNamed`: source text is compiled also for an option that takes a name or
  a function (`nodes.show`, `nodes.shape`, `nodes.symbol`, `layout.squeeze.at`) and for a member of a
  typed option (`navigation.start.find`, `layout.squeeze.at`); before, it reached the tree as text.
- With `interaction.highlight.node: 'center'` the center node is always drawn, also when the count
  filter would hide it: its label (`filter.labels.quotas.highlighted`) is always there.
- Dark theme: the labels' outline is 90 % opaque instead of fully. With the opaque one all labels
  flickered in Chrome on an Android phone while the tree was dragged.
- The node a `goto`, a click or a search moves to the middle is the center node
  (`onCenterNodeChange`, `highlight.node` `'center'`): a neighbor passed on the way, less than .02 of
  the disk's radius beside it, stayed the center before.
- The root's stem with the root near the rim: it was not drawn, and its end (where the
  `labels-force` layer's `rootAt` puts the root's label) was about the root itself, outside
  `draw.stem.range`. A gap turned to the far edge counts as out of that range now.
- The emojis' images wait for a font the page gives by `@font-face` (the class of the emoji
  layer's `className`): drawn before it had loaded, they showed the system's emoji font for the
  whole session. With WebGL, too, and without a gesture: `api.prepareImages` draws the tree
  again when it drew such images anew.
- Android: emojis are drawn in the system's emoji font, no longer in the font of the class
  `caption-icon` (that stays for desktop Linux). A font a page gives there may be older than
  the system's and draws newer emoji sequences as their parts (🐦‍⬛ as 🐦 and ⬛).
- The start zoom of `navigation.start` type `fit` no longer depends on `filter.nodes.count.alpha`:
  it is measured with the visible set the view shows at rest at each tried zoom, as the zoom
  bounds of `navigation.zoom.minFill` are. The other start types (`overview`, `view`, `node`)
  no longer search a start zoom they do not use: a tree loads faster with them.
- A culling term or label filter scale changed by `ht.configure` (e.g. a new exponent on an
  existing `filter.nodes.filters.branchWeight`) is in force at once; before, the old one stayed.
- With `navigation.zoom.minFill`, a change of the zoom bounds, the layout or the filter weights
  by `ht.configure` keeps the view where it is (before, it put the root in the middle).
- With the WebGL renderer, the tree is drawn again after the browser lost the WebGL context
  (a phone may take it from a page in the background): when the browser gives it back, or,
  for a browser that never does, when the page is visible again. Before, the canvas stayed
  empty until the page was loaded again.
- Layer `highlight-marker` with `update: 'settled'`: after an animation to a far node the
  marker started at, and ran through, places of the picture before the animation. It now runs
  the tree path from the node it was at to the highlighted one as the resting picture shows
  it.
- With the WebGL renderer, the hover and selection paths are clipped to the disk like the
  links.
- `filter.nodes.filters.angle`: two siblings closer than the angle both stayed when their
  links pointed to the left of the view; they compete like all others now.
- `layout.rootWedge.angle` of the whole circle (2π) put every node on one line; the tree
  spreads over the whole circle now.
- A hidden `cells` layer (`hidden: true`) no longer costs time while dragging: its voronoi
  diagram was still computed on every frame unless `hideOnDrag` was set too.

### Removed

- `draw.node.scale` (the node disks' factor toward the rim): `draw.node.shrinkAtRim`, or the
  option `shrinkAtRim` of a `nodes` layer, says it now.
- The `emojis` layer's option `scale` (a factor on twice the label font): the layer's option
  `size` says the icons' size now.
- The layer `symbols` (a star on the root and the filter's start node, svg only): the layer
  `nodes` option `symbol` draws it now, also with WebGL (class `node-symbol on-root`).
- The focus circle (`filter.focus`, inside which nothing was hidden) and its indicator layer
  `focus-r`: its nodes were drawn beyond `visibleNodes` (a fan near the center filled the
  view); the default `filter.nodes.filters.centerDistance` weighs the middle instead.
- `filter.culling.angleWeightRatio` and `angleRatioAbove` (two siblings within the angle
  whose weights were within a ratio both stayed): on real pages they changed a few per cent
  of the nodes; `filter.nodes.filters.angle` covers the case.
- `n.layoutReference` (a copy of every node's layout at loading, used by nothing).

---

Created 2026-12-04 · Last edit 2026-12-30
