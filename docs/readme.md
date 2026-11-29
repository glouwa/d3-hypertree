<iframe width="590" height="590" src="https://glouwa.github.io/d3-hypertree-examples/demo/" frameborder="0" allowfullscreen></iframe>
A Scalable Intercative Web Component for Hyperbolic Tree Visualisations

# Installation

## Downlaod
If no packaging tool is used, the imports can be replaced by adding the following 
lines to your html:
```html
<link  href="index-browser-light.css" rel="stylesheet">
<script src="d3-hypertree.js"></script>
```
Adding the bundle exposes the global vaiable 'hyt'.
Use it to access the module, as shown in [Component Embedding](#component).
For working examples (full HTML) see [Example Repository](https://github.com/glouwa/d3-hypertree-examples).

## Embedding in HTML

## Embedding in HTML with Typescript/Webpack 
```bash
npm install d3-hypertree --save
```
The d3-hypertree component is build with Webpack and exposes a prebuild CommonJS
module (dist/index.js). For custom builds please import 
"dist/js/components/hypertree/hypertree". 
```typescript
import * as hyt from 'd3-hypertree'
```
Add one of the css files to your site. Each css file is a theme.
- node_modules/d3-hypertree/dist/index-browser-light.css
- node_modules/d3-hypertree/dist/index-browser-dark.css 
 
and instantiate the Component as shown in [Component Embedding](#component). 
For working examples see [Example Repository]

# <a name="component"></a> Component Instantiation

list of used classes
- Hypertree
- loaders
- layouts
- transformations
- layers
- interactionmodel
- labeloffsets
- precalctools

- json config construcktor
- promise modificatins
- d3 for layers
- layout part of transformations

The core class of the API is the Hypertree Class. 
Constructor arguments are used for configuration, see []()
the 'api' member exposes functonis and Promises for animations and other featrues.
The initPromise member may be used to call api functinos, 
like animations after initialisation.

The Hypertree component constructor takes two arguments: 
Parent element, and hypertree [component configuration](HypertreeViewModel). 
The Hypertree Component will attach to `parent` and overwrite all previous children.

See [Hypertree Configuration](#apireference) for more options.

```typescript
// hyt is declared by import or global variable in bundle
const component = new hyt.Hypertree(
    {
        parent: document.body,
        preserveAspectRatio: "xMidYMid meet"
    },
    {
        model: hyt.loaders.fromFile('data/LDA128-ward.d3.json')
    }
);
```

For more examples see [Example Repository](https://github.com/glouwa/d3-hypertree-examples).

## <a name="apireference"></a> Constructor Arguments

The configuration is passed as second argument to the Hypertree constructor: an
overlay over the library defaults (every option is optional), or a stack of named
overlays `[{ name, overlay }]` applied in order (presets first, then the
application's own options). `ht.args` is the resolved model, `ht.provenance` says
which entry set each value, `ht.configure(overlay)` changes options at runtime. The
complete list of options with their types is the
[options cheat sheet](../readme.md#options-cheat-sheet).

Predefined overlays are found in `d3-hypertree.presets`.

```typescript
export interface HypertreeArgs
{
    data:        { loader, initBFS, iconmap },
    lang:        { loader, initBFS, map },
    layout:      { ... },
    filter:      { ... },
    view:        { projection, growth, diskSize, clipRadius },
    layers:      { stack, options },
    draw:        { node, link, caption, stem },
    navigation:  { transformation, start },
    interaction: { ... },
}
```

| Name            | Default       | Description            |
|-----------------|---------------|------------------------|
| data.loader     | -             | Loads the hierarchy (`hyt.loaders`). See section [Data Model](#hierarchymodel). |
| layout          |               | The layout and its weights. |
| filter          |               | Scalability is achieved by perimeter culling and weight culling. Perimeter culling removes small nodes near the unit circle, weight culling removes nodes with small weight. See section [Filter](#filter) for details. |
| view            |               | The projection and the disk's size and clip circle. |
| layers          |               | The layer stack and the options per layer. See section [Layers and drawing](#geometry). |
| draw            |               | What the layers draw with: node size, link width and curvature, the labels' size, the stem. |
| navigation      |               | The transformation (how the view navigates) and the start. |
| interaction     |               | Events and the interaction strategies. See section [Interaction](#interaction). |

## <a name="hierarchymodel"></a> Data Model

```typescript
{
    data: { loader: LoaderFunction, iconmap: {} },
    lang: { map: {} },
}
```

| Name            | Default       | Description            |
|-----------------|---------------|------------------------|
| data.loader     | -             | Delivers the hierarchy: `N` is derived from d3-hierarchy node. See [D3 documentation](https://github.com/d3/d3-hierarchy/blob/master/README.md#hierarchy). It requires an additional member id, which is used as key in data.iconmap and lang.map to identify a node. |
| lang.map        | `{}`          | If data files should be language independent this translation map may be used to translate node labels: the base of the language map, lang.loader's labels over it (the default `lang.initBFS` uses it as label). |
| data.iconmap    | `{}`          | Supports only unicode emojis. Node name (or id) → emoji, applied once at initialization. |

The state, apart from the configuration, is `ht.state`: the view
(`ht.state.transformation`, its `{ P, θ, λ }`), the selected nodes
(`ht.state.selections`, changed by `api.toggleSelection` / `select` / `deselect`), the
hover and selection paths (`ht.state.pathes`) and the touch traces.

###  <a name="filter"></a> Filter Options

```typescript
filter: {
    culling: {
        radius:       number,
        weightFilter: { rangeNodes: { min:number, max:number }, weight: (n)=> number, alpha: number } | null,
    },
}
layout: {
    type:            'berge' | 'buchheim' | 'spiral' | 'unitLines' | 'unitVectors' | string | LayoutFunction,
    weight:          (n)=> number,
}
navigation: {
    start:           { type: 'fit', size: number, position: C | null } | { type: 'overview' } | { type: 'view', P: C, λ: number },
}
```

| Name            | Default       | Description            |
|-----------------|---------------|------------------------|
| filter.culling.radius   | `.99`  | Nodes outside the circle with center 0,0 and radius `culling.radius` will be hidden. |
| filter.culling.weightFilter.rangeNodes | `{ min:150, max:500 }` | The range of the number of visible nodes: the weight threshold is calculated automatically. `culling.weightFilter: null`: no weight culling. |
| filter.culling.weightFilter.weight | leaves 1, inner nodes height² | The culling weight of a node, summed over the subtree. |
| layout.type     | `'berge'`     | The layout, a typed option (`{ type, ...members }`; a switch of the type keeps the other type's members in `layout.inactive`). Bergé is currently the only one which supports efficient node culling; its own members `multirow`, `rootLinkLength`, `rootLinkRamp`, `linkDecay` and the fan members. Own layouts: `registerLayout(cls)` or a bare function as the type. |
| layout.weight   | leaves 1      | The layout weight of a node, summed over the subtree: the share of the wedge (every layout type). |
| navigation.start | `{ type: 'fit' }` | Where the tree starts, a typed option: `fit` as loaded (its `size`, default `.97`: the outermost visible node within this part of the disk radius; its `position`: the initial translation), `overview` or `view` (`P`, `λ`): the tree zooms up to it, `api.gotoStart()` goes back. |


###  <a name="geometry"></a> Layers and Drawing Options

```typescript
layers: {
    options:         { [layer:string]: { invisible?:boolean, hideOnDrag?:boolean, ... } },
}
draw: {
    node:            { radius: (ud, n)=> number, scale: (n)=> number },
    link:            { width: (n)=> number, curvature: number },
}
view: {
    clipRadius:      number,
}
```

| Name            | Default       | Description            |
|-----------------|---------------|------------------------|
| layers.options  | `{}`          | Options per layer name; `invisible: false` enables an optional layer, `invisible: true` hides a default one. See [Layers](#layers) for details. |
| draw.node.radius | relative to the link width | Defines the node size for a node. |
| draw.link.width | `.025 × distScale × weightScale` | Defines the link width for a node. |
| draw.link.curvature | `1`           | The curvature the links are drawn with, the constant of the arcs' formula: `1` the hyperbolic geodesic, `-1` a great circle of a sphere (the links arch outward like flight routes over a planet), `0` straight, any real number. |
| view.clipRadius | `1`           | Component clipping circle radius. Circle center at 0,0. |
### <a name="interaction"></a> Interaction Options

```typescript
interaction: {
    highlight:   { node, update, delay, labelFallback, onChange },
    selection:   { mode, max, onChange },
    hold:        { duration, onHold },
    wheelFactor,
    animation:   { duration, easing },
    click:       { action, onClick },
    onCenterNodeChange,
}
navigation: {
    zoom:        { min, max, minFill },
    bounds:      { keepTreeInView, pointerRadius },
}
```

| Name            | Default       | Description            |
|-----------------|---------------|------------------------|
| selection.onChange | `()=> {}`  | Will be called when the user selects or deselects a node given by parameter `n`, with its new state. |
| highlight.onChange | `()=> {}`  | The highlighted node changed (the node under the mouse, or the center node). |
| navigation.zoom.min | `1/40` | The lower bound of the zoom λ (every zoom: the start, the wheel, pinch, gotoλ): how far out. |
| navigation.zoom.max | `.65` | The upper bound of the zoom λ: how far in; λ is the length of a link whose parent is in the middle, so max is the longest such link. |
| interaction.wheelFactor | `1.175` | The zoom step per wheel notch. |


## Default Configration

```typescript
import { Hypertree } from 'd3-hypertree'
import { layouts } from 'd3-hypertree'

const hypertree = new Hypertree(
    { parent: document.body },
    {
        data: { loader: hyt.loaders.fromFile('data/tree.d3.json'), iconmap: {} },
        lang: { map: {} },
        layout: {
            type:            layouts.layoutBergé,
        },
        filter: {
            culling:         { radius: .98, weightFilter: { rangeNodes: { min: 200, max: 400 } } },
        },
        view: {
            clipRadius:      1,
        },
        layers: {
            options:         { traces: { invisible: false }, images: { invisible: false }, 'stem-arc': { invisible: true } },
        },
        draw: {
            link:            { width: n=> Math.log(n.precalc.layoutWeight) * .002 },
        },
        navigation: {
            start:           { position: { re: 0, im: 0 }, size: .7 },
        },
        interaction: {
            selection: { onChange: (n:N, selected:boolean)=> {} },
        },
    }
)
```

Every option can be omitted: the library's default is used.

## <a name="layers"></a> Available Layers

| Name            | Default Visibility  | Description                        |    
|-----------------|---------|------------------------------------------------|
| cell-layer      |         | Renders voronoi cells of nodes. Cell defines mouse area of a node. |
| center-node     |    ✓    | Gray circle background for node next to 0,0    |
| path-arcs       |    ✓    | Hyperbolic arc links for pathes                |
| link-arcs       |    ✓    | Hyperbolic arc links                           |
| nodes           |    ✓    | Circle nodes                                   |
| images          |         | Renders a image for each node with a imgref member. Imgref must be a valid image url. The image is centered at the node position |
| emojis          |    ✓    | Renders a emoji for each node occurring in data.iconmap |
| labels          |         | Renders labels nex to node                     |
| labels-force    |    ✓    | Avoids label overlapping by a force directed layout. |
| traces          |         | Shows touch interaction by rendering a polyline for each touch  |

# Component Modification 

Modification operations like animations or navigating to nodes are implemented as Promises, 
zu simplify concatenation of such operations. 

## Transformation Animations 
### Zoom
### Viewport
## Path highlighting
## Node highlighting
## Search

<!--
## Ignore it

```typescript
export interface DecoModel
{  
    pathbuttons?: boolean,
    metabuttons?: boolean            
    navigation?: boolean | UnitdiskModel,  
    meta?: boolean,  
}
```
Youtube:
- Visualizing the sphere and the hyperbolic plane: five projections of each
  David Madorevivi
- Hyperbolic Geometry: An Introduction
  Uncommon Nonsense
- Illuminating hyperbolic geometry
  Henry Segerman
- What Is The Shape of Space? (ft. PhD Comics)
  minutephysics
-->

---

Created 2017-11-01 · Last edit 2026-11-29
