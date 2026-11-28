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
<link  href="index-browser-light.css" rel="stylesheet">
<script src="d3-hypertree.js"></script>
```

### Webpack
D3-hypertree is tested with webpack. 
Remember to add one of the hypertree css files to your projects.
To make the example snippets compatible to the prebuilt bundle,
the following usage examples will assume an import like this:  
```typescript
import * as hyt from 'd3-hypertree'
```
Experts might prefer to import specific classes like `d3-hypertree/components/hypertree` to optimize bundle size.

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
containing configuration groups `layout`, `filter`, `interaction`, `geometry`.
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
        dataloader: hyt.loaders.fromFile('data/LDA128-ward.d3.json'),
        //dataloader: ok=> ok(d3.hierarchy(...)),
        //dataloader: ok=> ok(d3.stratify()...(table)),        
    }
)
```
You can also use `d3-hierarchy` object as data source, as shown in the comments.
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

See [TypeScript interface](https://github.com/glouwa/d3-hypertree/blob/master/src/models/n/n.ts) for a complete list of node properties, 
and [d3-hierarchy]() for base functionality.
Keep in mind, usually its the most simple way to print the object `n` to the console when working with data driven functions.

#### User defined Node Initialization
`dataInitBFS` and `langInitBFS` are called at startup in Breath first order.
Use this functions to calculate static properties. 
Some layers expect specific properties in `n.precalc` like `label`, `icon`, `imageHref`, `clickable`, `cell`.
Label dimensions and layout weight will be stored by the hypertree component 
in `n.precalc`.
```typescript
    // dataInitBFS is called when data set changes.
    // node properties which do not change during runtime 
    // should be set in this function.
    // this way calculations are not necessary for each frame.
    dataInitBFS: (ht, n)=> {
        if (n.mergeId == 12)
            n.precalc.imageHref = 'img/example.png'   
    }, 
    // is called when data or language is changed, 
    // otherwise similar to dataInitBFS.
    // typically node labels are calculated in this function.
    langInitBFS: (ht, n)=> {                        
        n.precalc.label = `Label ${n.mergeId} / ${n.precalc.layoutWeight}`
    }
```

### Layer Configuration 
This example shows how to add labels and images to nodes by
enabling the according layers, 
and providing necessary node properties `n.precalc.label` and `n.precalc.imageHref`.

All Layers have the prperties `invisible` and `hideOnDrag`. 
Use invisible to deactivate a layer, use hideOnDrag to increase framerate 
if necessary. hideOnDrag will hide the layer only when animations or interactions are active.
Layers might contain additional configuration properties, 
see [Cheat Sheet](#options-cheat-sheet) for a complete list of options.
```typescript
const mytree = new hyt.Hypertree(
    { parent: document.body },
    { 
        dataloader: hyt.loaders.generators.nT1,
        dataInitBFS: (ht, n)=> {
            if (n.mergeId == 12)
                n.precalc.imageHref = 'img/example.png'         
        }, 
        langInitBFS: (ht, n)=> {                        
            n.precalc.label = `Label ${n.mergeId} / ${n.precalc.layoutWeight}`
        },        
        geometry: {                        
            layerOptions:       {                
                'cells':       { invisible: true, hideOnDrag: true },                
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
It is possible to write [custom layer sets](https://github.com/glouwa/d3-hypertree/blob/master/src/models/hypertree/preset-layers.ts), and apply it by setting the `geometry.layers` property. 


### Non blocking API for Animations and Data updates
This example shows how to attach an annimation to the load process.
The Hypertree compoenent provides a JavaScript `Promise` for initialisation.
Attach promises to handle asyncronouse execution.
To start animations use the promise returning functions in `mytree.api` whereby `mytree` is your hypertree component variable.
```typescript
const mytree = new hyt.Hypertree(
    { parent: document.body }, 
    { dataloader: hyt.loaders.generators.nT1 }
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
- update path like root-hover path, or root-centernode path
- got animaion
```typescript
mytree = new hyt.Hypertree(
    { parent: document.body },
    { 
        dataloader: hyt.loaders.generators.nT1,
        interaction: {

            // the node click area is the voronoi cell in euclidean space.
            // this way, wherever the user clicks, a node can be associated.
            onNodeClick: (n, m, l)=> { 
                console.log(`#onNodeClick: Node=${n}, click coordinates=${m}, source layer=${l}`)

                mytree.api.goto({ re:-n.layout.z.re, im:-n.layout.z.im }, null)
                    .then(()=> l.view.hypertree.drawDetailFrame())       
                /*
                var s = n.ancestors().find(e=> true)                
                ud.view.hypertree.api.toggleSelection(s)
                ud.view.hypertree.args.interaction.onNodeSelect(s)
                */
            },
            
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

```typescript
new hyt.Hypertree(
    {
        id:                     string
        classes:                string
        parent:                 HTMLElement        
        preserveAspectRatio:    'xMidYMid meet' | ...
    },
    {
        dataloader?:            (ok:(root:N, t0:number, dl:number)=>void, err:(err)=>void)=> void   
        dataInitBFS:            (ht:Hypertree, n:N)=> void
        langInitBFS:            (ht:Hypertree, n:N)=> void         
        langmap:                { [name:string]: string }  // labels by node name, applied once at initialization
        iconmap:                { [name:string]: string }  // emojis by node name (or id), applied once
        layout: {
            type:               (root:N, t?:number, noRecursion?:boolean) => void
            weight:             (n:N)=> number
            initSize:           number                     // the start zoom fits the tree into this radius (default .97)
            rootWedge: {
                orientation:    number
                angle:          number
            }
        }
        filter: {
            cullingRadius:      number
            weightFilter:       null | {                   // null: no culling by weight
                weight:         (n)=> number
                rangeNodes:     { min:number, max:number }       // number of visible nodes (target)
                alpha:          number                           // adaptation step per update
            }
            focusExtension:     number
            maxFocusRadius:     number            
            labelScore?:        (n:N)=> number               // which nodes get a label (default: the subtree weight)
            labelNearness:      number                       // score = labelScore × distScale^labelNearness: 2 (default) prefers the middle, 0 the weight alone (more labels at the rim)
        }       
        geometry: {
            projection:         'poincare' | 'cayley' | 'schwarz-christoffel' | 'glatzhofer' | 'band' | 'half-band' | 'klein' | 'equal-area' | 'equidistant' | 'gans' | 'stretch' | 'squircle' | 'sector' | Projection   // how the plane is drawn (default 'poincare')
            growth:             'up' | 'down' | 'left' | 'right' | null   // the screen direction the tree grows in: the view turned (default null: as the projection draws it, up; band and half-band to the right)
            diskSize:           number                     // the disk's diameter in the square view (default .96)
            stemRange:          number | null              // the stem's end at most this share of the rim's half width from the middle, then it stays (default null: free; 0: always the middle)
            layers:             LayerSpec[]                // { type, name, data, options }, see hyt.defaultLayers()
            layerOptions: {
                layerbase: {
                    invisible:  false
                    hideOnDrag: false                    
                },
                cells: {
                    invisible:         false
                    hideOnDrag:        false
                    fill:              (n:N)=> color
                    stroke:            (n:N)=> color
                    strokeWidth:       (n:N)=> number
                },
                links: {
                    stroke:            (n:N)=> color
                    strokeWidth:       (n:N)=> number
                    linkCurvature:     '-' | '+' | '0' | 'l'   // '-' default (hyperbolic geodesic), '+' other side, '0' and 'l' straight
                },
                nodes: {
                    fill:              (n:N)=> color
                    stroke:            (n:N)=> color
                    strokeWidth:       (n:N)=> number
                },
                labels: {                                        
                    rootLabel:         boolean                   // the root's label always (also labels-force, labels-placed; default false)
                    rootLabelHighlight: boolean                  // labels-force, with rootLabel: like the highlighted label, full size, kept in the view (default false)
                    font:              string                    
                    delta:             (n:N)=> C
                    color:             (n:N)=> color
                    background:        (n:N)=> (undefined | color)
                    backgroundHeight:  number                    
                },
                /*
                'cells',
                'culling-r', 'mouse-r', 'focus-r', 'labels-r-𝐖', 'λ', 'zerozero-circle',
                'center-node', 'path-arcs', 'stem-arc', 'nodes', 'symbols', 'images', 'emojis',  
                'labels', 'labels-force', 
                'traces',
                */
            }
            nodeRadius:        (ud:IUnitDisk, n:N)=> number
            nodeScale:         (n:N)=> number
            nodeFilter:        (n:N)=> boolean
            addLayer:          string[]                    // layer names to show, e.g. ['traces', 'labels']
            removeLayer:       string[]                    // layer names to remove, e.g. ['stem-arc']
            startPosition:     C                           // initial translation, e.g. { re:.3, im:0 }
        }
        interaction: {            
            // strategies: they set the node state n.hovered / n.selected; layers only show it
            // (layer options hover / selection: 'path' default, 'node' or 'none'; cells: true / false)
            // the highlighted node (n.hovered, hover path and label, onNodeHover):
            // default 'mousehover': the node under the mouse; 'center': the node nearest
            // to the center, also while dragging (touch screens); 'none'
            highlightNode:      'mousehover' | 'center' | 'none'
            highlightUpdate:    'live' | 'settled'           // default 'live'; 'settled': when the view stands still
            highlightDelay:     number                       // 'settled': ms of rest before it is set (default 0)
            highlightLabelFallback: 'none' | 'ancestor'      // a node without a label: its nearest ancestor's (hover label only)
            selection:          'none' | 'single' | 'multi'  // default 'multi'; 'single' replaces the old selection
            maxSelections:      number                       // 'multi': the oldest is dropped beyond this (default 10)
            clickAction:        'select' | 'goto' | 'none'   // besides onNodeClick (default 'none')
            onNodeClick:        (n:N, m:C, l:ILayer)=> void
            onNodeHold:         (n:N, m:C, l:ILayer)=> void  // pressed for holdDuration ms without moving; no click follows
            holdDuration:       number                       // default 500
            onNodeHover:        (n:N)=> void                 // highlighted node changed (mouse or center); undefined when leaving
            onHoverNodeChange:  (n:N)=> void                 // same as onNodeHover
            onNodeSelect:       (n:N, selected:boolean)=> void // every selection change, also replaced or dropped ones
            onCenterNodeChange: (n:N)=> void 
            λbounds:            [ number, number ]           // [min, max] zoom; start zoom, wheel, pinch and gotoλ stay inside
            keepTreeInView:     boolean                      // default true: dragging, pinching and the wheel never leave the tree behind
            wheelFactor:        number                       // zoom step per wheel notch (was wheelSensitivity)
            mouseRadius:        number
        }
    }
)
```

Selection API (all go through `interaction.selection`): `api.toggleSelection(n)`,
`api.select(n)`, `api.deselect(n)`, `api.clearSelection()`.

Runtime configuration: `ht.configure(overlay)` merges an overlay into the model and
updates what it affects; `ht.reconfigure(overlay | [{ name, overlay }])` replaces the
configuration (resolved again from the defaults, e.g. another view's presets: what the
old overlay set and the new one does not returns to its default) and keeps the data,
the view (the node in the center stays where it was) and the selection. Both return the strongest effect (`'data'`, `'layout'`,
`'layers'`, `'labels'`, `'bounds'`, `'frame'`, `'style'`, `'none'`).

---

Created 2017-11-01 · Last edit 2026-11-28
