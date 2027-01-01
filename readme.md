<!--
<p align="justify">
<p align="center">
<a href="https://glouwa.github.io/d3-hypertree/">
  <img src="docs/img/screenshot-light-github.png?raw=true">
</a>
</p>
</p>
-->

<!--
<iframe width="590" height="590" src="https://glouwa.github.io/" frameborder="0" allowfullscreen="allowfullscreen"></iframe>

<iframe width="560" height="315" src="http://www.youtube.com/embed/t6kxOXOJj8E" frameborder="0" allowfullscreen="allowfullscreen"></iframe>
-->

# D3-Hypertree
<!--
<p align="justify">
<p align="center">
A Scalable Intercative Web Component for Hyperbolic Tree Visualisations.
</p>
</p>
-->

<a href="https://glouwa.github.io/d3-hypertree/"><img 
src="docs/img/screenshot-light-github.png?raw=true" width="170" align="left" hspace="10" vspace="16"></a>

- Compatible to [d3.hierarchy()](https://github.com/d3/d3-hierarchy#hierarchy) 
- Scalable up to 1000 nodes
- Scalable up to 50k nodes with weight filter and perimeter culling
- Mouse and touch interaction  
- Animation API 
- Compatible with WebKit and Blink browser engines
<br>



## Resources
- [API Reference](https://github.com/glouwa/d3-hypertree/blob/master/docs/readme.md)
- [Tree of Life Demo](https://hyperbolic-tree-of-life.github.io/)
- [API Demo](https://glouwa.github.io/d3-hypertree-examples/examples-html/mouse-events/)
- [HTML Examples](https://github.com/glouwa/d3-hypertree-examples/)
- [Observable Examples](https://observablehq.com/collection/@glouwa/d3-hypertree/)

## Installation
```bash
npm install d3-hypertree --save
```
`node_modules/d3-hypertree/dist/` will contain all necessary files.

<b>Or</b> download the [latest release](https://cdn.jsdelivr.net/npm/d3-hypertree@1.1.0/dist/)
of the prebuilt bundle if npm is not used. 
The prebuilt bundle declares the global variable `hyt`, 
therefore an import as in the Webpack example below is not necessary.

### Plain HTML

And add the following lines to your page:
```html
<link  href="d3-hypertree-light.css" rel="stylesheet">
<script src="d3-hypertree.js"></script>
```
`d3-hypertree-dark.css` is the dark theme; load exactly one of the two.

### With a bundler
The package is an ES module (`dist/d3-hypertree.mjs`, with TypeScript declarations).
Add one of the two css files to your project. The usage examples assume this import,
which gives the same `hyt` as the prebuilt bundle's global:
```typescript
import * as hyt from 'd3-hypertree'
```

### Oservable
See basic example and its forks.

## Usage
The following examples will guide you through the most important concepts, 
beginning with the most simple configuration, followed by more complex configurations.
For a complete list of configurations parameters 
See [API Reference](https://github.com/glouwa/d3-hypertree/blob/master/docs/readme.md) 
or section [Cheat Sheet](#Options-Cheat-Sheet)

The Hypertree constructor takes all configuration parameters, 
and returns a handle for starting animations or updating the data set.
d3 like callbacks are supplied to the constructor to create a data driven visualisation, 
see "Data Driven Configuration".

Guess what: The hypertree configuration is structured like a hierarchy.
The topmost objects component positioning configuration, 
and the visualisation configuration, 
containing configuration groups `data`, `lang`, `layout`, `filter`, `view`, `layers`, `draw`, `navigation`, `interaction`.
See section [Cheat Sheet](#options-cheat-sheet) for the complete structure.
The following examples will only show some selected options.

### Constructing a Component
This first snippet shows the minimal configuration for creating a Hypertree component.
Parent DOM element and data source are required settings.
```typescript
mytree = new hyt.Hypertree(
    {
        parent: document.body,        
    },
    {        
        data: {
            loader: hyt.fromFile('data/LDA128-ward.d3.json'),
            //loader: hyt.fromData({ name: 'root', children: [{ name: 'a' }, { name: 'b' }] }),
            //loader: ok=> ok(myNestedObject),
        },
    }
)
```
You can also pass a nested object you already have, as shown in the comments.
You will see a hypertree without any labels or other features, see [Demo 1](). 
When a Hypertree is attached to a DOM node, all existing child nodes are removed.

### Data Driven Configuration
Visualizing node properties is achieved by using callbacks with the node as parameter.
It is the same concept as d3 uses, and in fact d3 is behind the scenes. 
However, in this case the for d3 typical parameter `d` is a always a node,
named `n` in the following examples.

A typical data driven property configuration looks like this:
```typescript
    fill: function(n, i, v) {          // e.g. layerOptions.nodes.fill
        if (n.data.valueX>30) return 'red'
        else return 'blue'
    }
```
The given function is called by the renderer, for each frame, for each visible node.
JavaScript supports a shorter syntax for functions, called lambda expressions.
Most code snippets will use this syntax equivalent to the function above.
```typescript
    fill: n=> (n.data.valueX>30 ? 'red' : 'blue')
```

#### The Node objects `n`
To calculate colors, or other visual properties, the `n` objects provide 
the following information: 
-   All properties derived from [d3-hierarchy](https://github.com/d3/d3-hierarchy#hierarchy) like: 
    -   User defined data of the node, accessible by `n.data`.
    -   Hierarchy structure derived from d3 like `parent`, `children` and more.
-   Hyperbolic coordinates, euclidean coordinates, layout. 
-   Precalculated properties such as labels, image urls or properties hard to compute.
    See section [User defined Node Initialization](User-defined-Node-Initialization) for a complete list.

See the [TypeScript interface](src/data/n.ts) for a complete list of node properties, 
and [d3-hierarchy]() for base functionality.
Keep in mind, usually its the most simple way to print the object `n` to the console when working with data driven functions.

#### User defined Node Initialization
`data.initBFS` and `lang.initBFS` are called at startup in Breath first order.
Use this functions to calculate static properties. 
Some layers expect specific properties in `n.precalc` like `label`, `icon`, `imageHref`, `clickable`, `cell`.
Label dimensions and layout weight will be stored by the hypertree component 
in `n.precalc`.
```typescript
    // data.initBFS is called when data set changes.
    // node properties which do not change during runtime 
    // should be set in this function.
    // this way calculations are not necessary for each frame.
    data: {
        initBFS: (ht, n)=> {
            if (n.mergeId == 12)
                n.precalc.imageHref = 'img/example.png'
        },
    },
    // is called when data or language is changed, 
    // otherwise similar to data.initBFS.
    // typically node labels are calculated in this function.
    lang: {
        initBFS: (ht, n)=> {
            n.precalc.label = `Label ${n.mergeId} / ${n.precalc.layoutWeight}`
        },
    },
```
Two rules keep the tree fast with many nodes:
- Fields of your own in `n.precalc` are set by name (`n.precalc.wiki = …`), the same ones
  in the same order for every node (set `undefined` where a node has none).
- After changing `label`, `labelOnHover`, `icon`, `imageHref` or `clickable` of a node
  while the tree runs, call `ht.api.refreshNodeFlags(n)` (without an argument: all nodes).
  The tree reads these fields when it is initialized and when the labels are.

### Label Size
The labels' font size is a CSS size, in screen pixels whatever the projection (it shrinks
toward the rim by `draw.label.shrinkAtRim`; how sizes and the shrinking combine for every
part: [Sizes and `shrinkAtRim`](docs/shrink-at-rim.md)). A function of the node sizes single labels,
e.g. by the data; its second argument reads CSS variables of the tree's element, so a
factor per script can live in the CSS and follow the element's `lang`:

```css
#tree:lang(zh), #tree:lang(ja), #tree:lang(ko) { --label-script: 1.15; }
#tree:lang(ar), #tree:lang(fa)                 { --label-script: 1.2; }
```

```js
draw: {
    label: {
        // '12px' (default), '0.9rem', '1.2em', ... or per node:
        fontSize: (n, css)=> `${13 * css.var('--label-script', 1) * (n.data.important ? 1.4 : 1)}px`,
    },
},
```

Setting `lang` on the tree's element (`document.getElementById('tree').lang = 'zh'`)
resizes the labels; so does a new size by `configure`.

### Icon Size
The icons (emojis and image icons) have a size of their own, the `emojis` layer's option
`size`: the font size an emoji is drawn with, a CSS size in screen pixels in the middle of
the disk (`'24px'` by default), or a function of the node. It does not follow the labels'
font. Toward the rim the icons shrink by the layer's `shrinkAtRim`, and without one like
the labels (`draw.label.shrinkAtRim`).

```js
layers: {
    options: {
        emojis: {
            size:        (n)=> n.data.important ? '32px' : '20px',
            shrinkAtRim: .75,
        },
    },
},
```

### Layer Configuration 
This example shows how to add labels and images to nodes by
enabling the according layers, 
and providing necessary node properties `n.precalc.label` and `n.precalc.imageHref`.

All layers have the properties `hidden` and `hideOnDrag`.
Use hidden to deactivate a layer, use hideOnDrag to increase the frame rate
if necessary. hideOnDrag will hide the layer only when animations or interactions are active.
Layers might contain additional configuration properties, 
see [Cheat Sheet](#options-cheat-sheet) for a complete list of options.
```typescript
const mytree = new hyt.Hypertree(
    { parent: document.body },
    { 
        data: {
            loader:  hyt.generators.nTree(6, 3),
            initBFS: (ht, n)=> {
                if (n.mergeId == 12)
                    n.precalc.imageHref = 'img/example.png'
            },
        },
        lang: {
            initBFS: (ht, n)=> {
                n.precalc.label = `Label ${n.mergeId} / ${n.precalc.layoutWeight}`
            },
        },
        layers: {
            options:            {
                'cells':       { hidden: true, hideOnDrag: true },                
                'images':      { width: .1, height: .1 },
                'link-arcs':   { 
                    stroke: n=> {
                        if (n.mergeId == 12) return 'orange'
                        return undefined
                    }
                }, 
                'nodes': {                     
                    fill: n=> {
                        if (n.mergeId == 12) return 'yellow'
                        if (!n.children) return 'red'
                        return '#a5d6a7'
                    }
                }
            },                                               
        }
    }
)
```
It is possible to write a custom layer stack (the default one: `hyt.defaultLayers()`, [src/layers/index.ts](src/layers/index.ts)) and apply it by setting the `layers.stack` property. 


### Non blocking API for Animations and Data updates
This example shows how to attach an annimation to the load process.
The Hypertree compoenent provides a JavaScript `Promise` for initialisation.
Attach promises to handle asyncronouse execution.
To start animations use the promise returning functions in `mytree.api` whereby `mytree` is your hypertree component variable.
```typescript
const mytree = new hyt.Hypertree(
    { parent: document.body }, 
    { data: { loader: hyt.generators.nTree(6, 3) } }
)

var animationNode1 = mytree.data.children[1]
var animationNode2 = mytree.data.children[0].children[1]

mytree.initPromise
    .then(()=> new Promise((ok, err)=> mytree.animateUp(ok, err)))
    .then(()=> mytree.api.gotoNode(animationNode1))
    .then(()=> mytree.api.gotoNode(animationNode2))
    .then(()=> mytree.api.gotoHome())
    .then(()=> mytree.api.gotoλ(.25))
    .then(()=> mytree.api.gotoλ(.5))
    .then(()=> mytree.api.gotoλ(.4))
    .then(()=> mytree.drawDetailFrame())
```


### Interaction Event Handling
Basically some callbacks. 
Typical functions used in them:
- uer action like open view
- toggle path 
- ripple
- update path like root-highlight path, or root-centernode path
- got animaion
```typescript
mytree = new hyt.Hypertree(
    { parent: document.body },
    { 
        data: { loader: hyt.generators.nTree(6, 3) },
        interaction: {

            // the node click area is the voronoi cell in euclidean space.
            // this way, wherever the user clicks, a node can be associated.
            click: { onClick: (n, m, l)=> {
                console.log(`#click: Node=${n}, click coordinates=${m}, source layer=${l}`)

                mytree.api.goto({ re:-n.layout.z.re, im:-n.layout.z.im }, null)
                    .then(()=> l.view.hypertree.drawDetailFrame())
                /*
                var s = n.ancestors().find(e=> true)                
                ud.view.hypertree.api.toggleSelection(s)
                ud.view.hypertree.args.interaction.selection.onChange(s)
                */
            } },
            
            // center node is defined as node with minimal distance to the center.
            onCenterNodeChange: n=> console.log(`#onCenterNodeChange: Node=${n}`)
        }       
    }
)
```

### Coordinate Systems and Transformations

## Options Cheat Sheet

This example shows a component instantiation using all configuration options. 
It uses TypeScript annotations to show parameter types.

For detailed documentation and a complete list of features see 
[API Reference](https://github.com/glouwa/d3-hypertree/blob/master/docs/readme.md).

Typed options (`layout`, `view.projection`, `navigation.transformation`,
`navigation.start`, `interaction.click.action`) are objects `{ type, ...members }`: the
type is a registered name (or an own function or object), the members are those every
type has plus the type's own. A name alone stands for `{ type: name }`. When an overlay
switches the type, the old type's own members are kept in `inactive` (no effect) and come
back when the type is switched back; members the type does not know are reported on the
console. Own layouts: `hyt.registerLayout(MyLayout)` (a class with `static type` and
`static defaults`), or a bare function as the type.

```typescript
new hyt.Hypertree(
    {
        id:                     string
        classes:                string
        parent:                 HTMLElement        
        preserveAspectRatio:    'xMidYMid meet' | ...
    },
    {
        data: {
            loader?:            (ok:(root:N, t0:number, dl:number)=>void, err:(err)=>void)=> void
            initBFS:            (ht:Hypertree, n:N)=> void
            icons:            { [name:string]: string | { href:string } }  // emojis (or images, drawn like an emoji) by node name (or id), applied once
            progress:           null | ((step:'tree' | 'weights' | 'nodes' | 'labels' | 'zoom' | 'done', index:number, count:number)=> void)   // the initialization step by step, for a loading screen: with a function the tree yields to the browser before every step (default null: one synchronous run)
        }
        lang: {
            loader?:            (ok:(langMap)=> void)=> void
            initBFS:            (ht:Hypertree, n:N)=> void
            map:                { [name:string]: string }  // labels by node name: the base, the loader's over it
        }
        // typed options ({ type, ...members }, see below): a name alone stands for { type: name };
        // a switch of the type keeps the old type's members in inactive (no effect, back on switching back)
        layout: {
            type:               'berge' | 'buchheim' | 'spiral' | 'unitLines' | 'unitVectors' | string | (n:N, λ:number, single:boolean)=> void
            weight:             (n:N)=> number             // every type: the layout weight, summed over the subtree
            childOrder:         'data' | 'balanced' | 'balanced-leaves-outside' | 'balanced-leaves-inside' | 'alternating'
            rootWedge: {
                orientation:    number
                angle:          number
            }
            fan: {                                         // berge: many leaf children of a node; null (Bergé's own default): one row
                type:         'multirow'                   // in rows, a staircase (on in the default configuration)
                min:          number                       // from this many leaf children on (default 3)
                step:         number                       // multirow: every further row this many links out (default .15)
                runDivisor:   number                       // multirow: k / ln k / runDivisor leaves per column (default 2)
            } | null
            rootLinkLength:     number                     // berge: the root's children's link length in λ (default .5)
            rootLinkRamp:       boolean                    // berge: the links growing from rootLinkLength to whole ones at the leaves (default false)
            linkDecay:          number                     // berge: the link length × this per level (default 1)
            squeeze: {                                     // berge: more room for small children beside big siblings; null (default): none
                type:         'angle' | 'link'             // with what: a wider angle, or a longer link (the angles in proportion)
                at:           'all' | 'dominant' | (n)=> boolean  // where (default 'all'; 'dominant': only beside one big child)
                exponent:     number | (n)=> number        // how much: room as by weight to this power (default .75; 1: none; .5: square root); a function: per node
            } | null
            cousinSeparation:   number                     // buchheim: the gap of subtrees of different parents (default 2)
            depthDivides:       boolean                    // buchheim: the gaps divided by the depth (default true)
            nodesPerTurn:       number                     // spiral: nodes per turn (default 24)
            zoom:               boolean                    // spiral: follows λ (default false)
        }
        navigation: {
            transformation:     { type: 'hyperbolic' | string | (start)=> Transformation }   // how the view navigates (the running one is ht.state.transformation)
            origin:             'center' | 'root' | (center, origin)=> N | null   // the node the view is relative to (ht.origin): follows the middle of the view (default; any depth), or stays the root
            start:                                         // where the tree starts (default { type: 'fit' })
                  { type: 'fit', size: number, position: C | null }   // as loaded: fits into size (default .97), the root at position
                | { type: 'overview' }                     // zooms up to api.overview(); api.gotoStart() goes back
                | { type: 'view', P: C, λ: number, path: number[], animate: boolean }   // zooms up to that view: the node at path (default [] the root) at P (ht.api.view()); animate false: shown at once
                | { type: 'node', find: (n)=> boolean, λ: number, P: C, animate: boolean }   // zooms up to the first node find accepts, at P (default the middle; ht.api.view(n).P), none: the overview; animate false: shown at once
            zoom: {                                        // where λ may be: the start zoom, the wheel, pinch and gotoλ stay inside
                min:            number                     // how far out (default 1/40)
                max:            number                     // how far in: the longest link in the middle (default .65)
                minFill:        number | null              // the tree never fills less than this share of the disk (replaces min)
            }                                              // the bounds in effect for the loaded tree: ht.zoomBounds
            bounds: {
                keepTreeInView: boolean                    // default true: dragging, pinching and the wheel never leave the tree behind
                pointerRadius:  number                     // where the pointer acts: the capture circle, the clamp of drag and pinch (default .9)
            }
        }
        filter: {                                          // which nodes are drawn and which get a label
            weights: {                                     // the values the filters read
                branchWeight:   (n)=> number               // the own weight, summed over the subtree: the branch weight (precalc.cullingWeight; default leaves 1, inner nodes height²)
                importance:     null | (n, reference?)=> number   // an importance per node, not summed (the culling reads the largest in the subtree); default null
                relatedness:    null | {                   // experimental: a factor ρ per frame by the relation in the tree to the center node (default null)
                    up:             number[]               // the branch leaves the path to the center node 0, 1 (siblings), 2 (cousins) … levels above it
                    beyond:         number                 // beyond the table: its last value × beyond per level more
                    min:            number                 // the floor (e.g. .01): far relatives less likely, never impossible (else visibleNodes may be out of reach on deep trees)
                    below:          number[]               // the center node's subtree: the center, its children, grandchildren …; deeper 1
                    ancestors?:     boolean                // labels: the center's ancestors weakened by their level too (the culling keeps them: the path)
                    named?:         boolean                // up counts only the levels with a name in the data (data.name), not every level (the Open Tree's unnamed MRCA levels)
                    reference?:     'center' | 'middle' | 'majority'   // measured from the center node (default), the common ancestor of the visible nodes within middleRadius (default .5) of the view's center (steadier), or the deepest node below which most of them lie
                    boost?, boostRadius?: number           // the reference's subtree × boost in the middle of the view, fading to × 1 at boostRadius (instead of below)
                }
                angle: {                                   // siblings whose links leave their parent too close together
                    minAngle:   number | (parent)=> number // closer than this angle (degrees) they look like one line (default 10); per parent also by a scale, e.g. { scale: 'linear', input: 'r', domain: [.4, .9], range: [0, 30], clamp: true }. On and off: nodes.filters.angle
                }
                centerDistance: (r)=> number               // what the distance from the center of the view counts, r in the disk: 0 the center, 1 the rim (default Math.sqrt(1 - r * r)); must not grow with r
            }
            nodes: {
                radius:         number                     // nodes beyond it are hidden (default .99)
                count:          null | {                   // the count controller; null: no culling by weight
                    visibleNodes: { min:number, max:number }   // number of visible nodes (target)
                    alpha:      number                       // adaptation step per update
                }
                keep:           number | (n:N)=> number    // against flicker: a node shown in the last frame counts this much heavier, at the threshold and against a sibling closer than minAngle (default 1.5; 1: no preference); a function: per node, read once per tree, a node counts with the largest factor in its subtree
                filters: {                                 // (or a function in place of the object: (values, n)=> number, the weight from the plain values { branchWeight, importance, relatedness, centerDistance, angle }, never falling when one rises)
                                                           // the weight the threshold compares: the product of the filters that are on. A filter: null (off) | { weight, scale? }: its value, through the scale where given (a scale description { scale: 'symlog' }, { scale: 'linear', domain, range, clamp }, or a function of the value), to the power of weight
                    branchWeight:   null | { weight, scale? }   // of precalc.cullingWeight, the branch weight (default { weight: 1 })
                    importance:     null | { weight, scale? }   // of the largest weights.importance in the subtree (default null)
                    relatedness:    null | { weight, scale? }   // of ρ (default null)
                    centerDistance: null | { weight, scale? }   // of weights.centerDistance (default: the middle up to ×10, { weight: 1, scale: { scale: 'linear', domain: [.937, 1], range: [1, 10], clamp: true } })
                    angle:          null | { weight, scale? }   // of the gap to a heavier sibling over weights.angle.minAngle, 0 … 1: the lighter one loses weight and is hidden only under the threshold (default null; { weight: 2 }: a quarter left at half the angle)
                }
            }
            icons:  null | {                               // which visible nodes' icons are drawn: the ones with room (needs a shown emoji-backgrounds layer: its disks are the icons' sizes); null (default): every one
                priority:       (n:N)=> number             // the highest takes its place first
                overlap:        number                     // 0 … 1: how much two may overlap, of the sum of their radii
                keep:           number                     // one shown in the last frame may overlap this much more (against flicker)
                keepPriority:   number                     // one shown in the last frame gets this much more priority: of two that cannot both be shown the shown one stays (not set or 0: by priority alone)
            }
            labels: {                                      // which nodes get a label, for every type of the label layer
                filters: {                                 // the score: each filter that is on gives a value 0 … 1, to the power of its weight, multiplied; null: off (or a function in place of the object, as nodes.filters)
                    branchWeight:   null | { weight, scale? }   // precalc.cullingWeight over the root's, through scale (default { weight: 1 })
                    importance:     null | { weight, scale? }   // weights.importance(n, reference) through scale (default null); undefined for a node: left out
                    relatedness:    null | { weight }           // ρ over its largest value (default null)
                    centerDistance: null | { weight }           // weights.centerDistance (default { weight: 2 }: the middle first; null: more labels at the rim)
                }
                spacing:        { on:boolean, em:number }  // experimental: the least distance between labels in em of the labels' font (default off, 2): a dense part of the tree gets a few, the places go around
                avoidIcons:     null | { margin }          // experimental: labels keep off the emoji layers' icons, margin in em (default null): a label that would cover an icon gives its place to another; labels-force pushes labels off icons
                quotas: {                                  // where labels are and how many: served from top to bottom, a node counts in the first quota it belongs to; their sum is the most labels a frame shows
                    root:           { max, show }          // the root (default 1)
                    highlighted:    { max, show }          // the highlighted node (default 0)
                    selected:       { max, show }          // the selected nodes, the oldest first (default 0)
                    pinned:         { max, show, nodes }   // nodes(candidates, reference, center) => N[]: the nodes the application always labels, e.g. the strongest fork in view (default 5, nodes null)
                    path:           { max, show }          // the highlight path, nearest first (default 0)
                    focus:          { max, r }             // the best scored nodes within r of the center (default 0, .35)
                    areas:          null | { type: 'rings' | 'sectors' | string, bounds, max:number[], unusedTo }  // the rest by score, at most max[i] in area i: rings of the radius (bounds e.g. [.5, .8]), sectors of the direction in degrees (0 right, 90 down); unusedTo: the area that takes the places the others leave; own types: registerLabelAreas (default rings, one area of 24)
                }                                          // max 0: the quota is off; show 'ifVisible' (default) | 'evenIfNotVisible': the label shown also while its node is not (root, highlighted, selected, pinned, path)
            }
        }
        view: {                                            // how the plane is shown
            projection:         { type: 'poincare' | 'cayley' | 'schwarz-christoffel' | 'glatzhofer' | 'band' | 'half-band' | 'klein' | 'equal-area' | 'equidistant' | 'gans' | 'stretch' | 'squircle' | 'sector' | Projection }   // how the plane is drawn (default 'poincare')
            growth:             'auto' | 'up' | 'down' | 'left' | 'right'   // the screen direction the tree grows in: the view turned (default auto: as the projection draws it, up; band and half-band to the right)
            diskSize:           number                     // the disk's diameter in the square view (default .96)
            clipRadius:         number                     // the clip circle of the disk (default 1)
            inset:              { top, right, bottom, left } // px at the edges the page covers (links, buttons): the root's label at the rim stays clear of them (default 0)
            renderer:           'svg' | 'webgl'            // 'webgl': the geometric layers (background, cells, links, nodes, emoji disks, images) on one WebGL2 canvas below the svg, the labels stay svg (default 'svg'; without WebGL2: svg)
            webgl: {
                nodes:          'filtered' | 'all'         // what the canvas draws: the filter's visible nodes (default), or the whole tree on the GPU (the transformation in the shader; disk and Schwarz–Christoffel, other projections: filtered)
            }
        }
        draw: {                                            // what the layers draw with
            shrinkAtRim:        number | (n:N)=> number    // how much smaller everything gets toward the rim: 0 not at all, .5 to half its size, 1 down to nothing (default 1). The same setting in node / link / label (the layers of that kind) and as a layer's option shrinkAtRim (that layer): the more specific one counts, null there: nothing own; a function may say null for a node (the next place counts for it)
            node: {
                r:              (ud:IUnitDisk, n:N)=> number // the radius in the middle of the disk
                shrinkAtRim:    number | (n:N)=> number | null // the node disks toward the rim (default null: draw.shrinkAtRim)
            }                                              // which nodes get a disk: layer nodes, show: 'innerleaves' | 'leaves' | 'all' | (n)=> boolean
            link: {
                strokeWidth:    (n:N)=> number             // the width in the middle of the disk
                minStrokeWidth: number | (n:N)=> number | null // the smallest width, after the shrinking toward the rim, in disk units (default null: none; a screen pixel is 1 / ht.state.pxPerUnit)
                shrinkAtRim:    number | (n:N)=> number | null // the links, the paths over them and the stem toward the rim (default null: draw.shrinkAtRim)
                curvature:      number                     // the arcs' curvature: 1 default (hyperbolic geodesic), −1 a sphere's great circle (arching outward), 0 straight
            }
            label: {                                       // the labels' size
                fontFamily:     string                     // the font family for measuring without an SVG (default 'Roboto')
                fontSize:       string | (n, css)=> string // the font size as a CSS size ('12px' default, '0.9rem', '1.2em'), the same in every projection; a function per node (some labels larger; css.var(name, fallback): a CSS variable of the tree's element as a number)
                lineHeight:     number                     // a label line's height = lineHeight × the font (the measured height: ht.state.labelHeight)
                shrinkAtRim:    number | (n:N)=> number | null // the labels, the highlight marker and the emojis with the disks under them toward the rim (default .5: half their size at the rim; null: draw.shrinkAtRim)
                strokeWidth:    number | (n)=> number | null // the labels' halo width (the stroke behind the letters) in em of the label's font (default null: the theme's CSS, .2em)
            }
            stem: {
                range:          number | null              // the stem's end at most this share of the rim's half width from the middle, then it stays (default null: free; 0: always the middle)
            }
        }
        layers: {
            stack:              LayerSpec[]                // { type, name, data, options }, see hyt.defaultLayers()
            options: {
                layerbase: {
                    hidden:  false
                    hideOnDrag: false                    
                },
                cells: {
                    hidden:         false
                    hideOnDrag:        false
                    fill:              (n:N)=> color
                    stroke:            (n:N)=> color
                    strokeWidth:       (n:N)=> number
                    gap:               number | '2px' | (cell)=> number | string   // a gap between the cells (default 0)
                },
                links: {
                    stroke:            (n:N)=> color
                    strokeWidth:       (n:N)=> number
                    curvature:         number                  // over draw.link.curvature for this layer
                    shrinkAtRim:       number | (n:N)=> number | null   // over draw.link.shrinkAtRim for this layer (default null)
                },
                nodes: {
                    fill:              (n:N)=> color
                    stroke:            (n:N)=> color
                    strokeWidth:       (n:N)=> number
                    shrinkAtRim:       number | (n:N)=> number | null   // over draw.node.shrinkAtRim for this layer (default null); the label layers, the emojis, the stem, the images and the highlight marker have it too
                    shape:             'disk' | 'square' | 'diamond' | 'triangle' | { d } | null | (n:N)=> …   // the outline (default null: the disk; own ones in hyt.nodeShapes)
                    symbol:            'arrow' | 'plus' | 'minus' | 'cross' | 'star' | { d } | null | (n:N)=> …   // a mark in it, class node-symbol (default: a star on the root; own ones in hyt.nodeSymbols)
                },
                labels: {                                        // the one label layer; which nodes: filter.labels
                    type:              'labels-fixed' | 'labels-force' | 'labels-placed'   // how the labels are placed: beside their node (default), kept apart by a force layout, placed without overlap
                    background:        (n:N)=> (boolean | color)
                    style: {                                     // each member a constant or (n:N)=> value; the node says what it is (n.highlighted, n.selected, !n.parent)
                        fill:          color                     // the text's color (default: a selection's color); a function also per cell: (n, { line, column })
                        box:           boolean | color           // an opaque box with a border (rect.caption-hover; default: the highlighted node)
                        boxStroke:     color                     // the box's border (default: a selection's color)
                        className:     string                    // one more CSS class on the text
                    }
                    offset:            (n:N)=> C                 // labels-fixed
                    leaderLines:       'auto' | 'always' | 'never'   // labels-force, labels-placed (on or off, none while the view moves)
                    transition:        number                    // ms of fading in and out, labels-force, labels-placed (default 500)
                    rootAt:            'node' | 'stemEnd' | 'rim' // labels-force: the root's label beside the root, at the end of its stem, or centered where the line from the middle through the stem's end meets the rim (default 'node')
                },
                emojis: {
                    size:              string | (n, css)=> string       // an icon's size on the screen in the middle of the disk: the font size its emoji is drawn with, as a CSS size ('24px' default), whatever the labels' font is; a function per node (some icons larger)
                    shrinkAtRim:       number | (n:N)=> number | null   // over draw.label.shrinkAtRim for this layer and the disks under its emojis (default null)
                    transition:        number                    // ms of fading in and out when an icon appears or disappears, the disks of emoji-backgrounds with it (default 0: at once)
                    fontFallback:      'always' | 'missing' | null | (emojis:string[])=> boolean   // the page's emoji font (class caption-icon): always, only when the system's cannot draw one of the tree's emojis, never (default: 'always' on desktop Linux, else null)
                },
                /*
                'cells',
                'culling-r', 'mouse-r', 'λ', 'zerozero-circle',
                'center-node', 'path-arcs', 'stem-arc', 'nodes', 'images', 'emojis',
                'labels',
                'traces',
                */
            }
        }
        interaction: {            
            // strategies: they set the node state n.highlighted / n.selected; layers only show it
            // (layer options hover / selection: 'path' default, 'node' or 'none'; cells: true / false)
            highlight: {                                     // the highlighted node (n.highlighted, highlight path and label)
                // default 'mousehover': the node under the mouse; 'center': the node nearest
                // to the center, also while dragging (touch screens); 'none'
                node:           'mousehover' | 'center' | 'none'
                update:         'live' | 'settled'           // default 'live'; 'settled': when the view stands still
                delay:          number                       // 'settled': ms of rest before it is set (default 0)
                onChange:       (n:N)=> void                 // highlighted node changed (mouse or center); undefined when leaving
            }
            selection: {
                mode:           'none' | 'single' | 'multi'  // default 'multi'; 'single' replaces the old selection
                max:            number                       // 'multi': the oldest is dropped beyond this (default 10)
                onChange:       (n:N, selected:boolean)=> void // every selection change, also replaced or dropped ones
            }
            hold: {
                duration:       number                       // default 500
                onHold:         (n:N, m:C, l:ILayer)=> void  // pressed for duration ms without moving; no click follows (default null)
            }
            pinch: {                                         // experimental: what the two-finger pinch keeps under the fingers
                mode:           'ratio' | 'nodes' | 'points' // default 'ratio': λ by the finger distance, the midpoint's node moves along; 'nodes': the two nodes under the fingers stay under them; 'points': the two picture points (a mix of their nearest nodes)
                anchor:         'midpoint' | 'first'         // nodes, points: the anchors' midpoint under the fingers' midpoint (default), or the first anchor exactly under the first finger
            }
            wheelFactor:        number                       // zoom step per wheel notch (default 1.175; the zoom's bounds: navigation.zoom)
            wheelGlide:         number                       // ms a notch's zoom glides at a constant speed (default 150; 0: it jumps)
            inertia:            { deceleration, pinchDeceleration, maxSpeed, minSpeed, window } | null
                                                             // experimental: a fast drag or pinch goes on after the release and brakes softly
                                                             // (px/s², px/s, ms; default null: it stops; the preset 'inertia' switches it on)
            animation: {
                duration:       number                       // ms of a zoom alone (gotoλ), the least of one that also zooms; of every animation with speed null (default 750)
                speed:          number | null                // the tree's speed on an animation's way, hyperbolic units per second: duration = way / speed (default 3)
                easing:         (t:number)=> number          // the share of the way at a share of the time
                far:            'stages' | 'geodesic' | (origin, target)=> 'stages' | 'geodesic'
                                                             // how a node out of view is reached: along the tree path, node by node (default), or straight
            }
            click: {
                action:                                      // besides onClick (default { type: 'none' })
                      { type: 'select' | 'goto' | 'none' }
                    | { type: 'link', field: string, newWindow: boolean }   // follows n.data[field] (default 'href') like a link, in this window unless newWindow (or the middle button)
                onClick:        (n:N, m:C, l:ILayer, button)=> void   // button: the mouse's (0 left or a touch, 1 middle, 2 right)
            }
            onCenterNodeChange: (n:N)=> void 
            onZoomChange:   (λ:number, zoom:{ min, max, atMin, atMax })=> void   // λ or the zoom bounds changed (after the frame; once after the first)
            matchers:       { [name:string]:                     // the library tracks per name the visible node with the smallest cachep.r for which match(n) is true; onChange fires on change under these rules: at rest at once; during an active drag/wheel at most every `timeout` ms (default 0 = only at rest); during a post-release glide (inertia) not at all
                { match: (n:N)=> boolean, onChange?: (n:N | undefined)=> void, timeout?: number } }
        }
    }
)
```

Selection API (all go through `interaction.selection.mode`): `api.toggleSelection(n)`,
`api.select(n)`, `api.deselect(n)`, `api.clearSelection()`.

Runtime configuration: `ht.configure(overlay)` merges an overlay into the model and
updates what it affects; `ht.reconfigure(overlay | [{ name, overlay }])` replaces the
configuration (resolved again from the defaults, e.g. another view's presets: what the
old overlay set and the new one does not returns to its default) and keeps the data,
the view (the node in the center stays where it was) and the selection. Both return the strongest effect (`'data'`, `'layout'`,
`'layers'`, `'labels'`, `'bounds'`, `'frame'`, `'style'`, `'none'`).

## License

d3-hypertree 2.x (this branch, `modernize`) is licensed under the
[PolyForm Small Business License 1.0.0](LICENSE). In short (the license text decides):

- free for individuals, noncommercial use, and companies with fewer than 100 people
  (employees and contractors) and less than 1,000,000 USD (2019) revenue in the prior
  tax year
- every other company needs a commercial license: michael.glatzhofer@outlook.com

d3-hypertree 1.x (branch `master`, npm 1.1.3 and earlier) remains under the MIT License.
The bundles in `dist/` contain d3 and its dependencies under their own licenses
(ISC, BSD-3-Clause, Unlicense, MIT): [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).

---

Created 2017-11-01 · Last edit 2026-12-30
