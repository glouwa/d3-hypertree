# Sizes and `shrinkAtRim`

How large the tree's parts are drawn, and how much smaller they get toward the rim of the
disk. This page is for configuring both together: which setting gives a thing its size,
which one shrinks it, and how to pick values that fit. It belongs to the
[API reference](readme.md); all options with their types are in the
[options cheat sheet](../readme.md#options-cheat-sheet).

- [The idea](#idea)
- [How much is left](#left)
- [The value](#value)
- [The three places](#places)
- [Every part: its size and its `shrinkAtRim`](#parts)
- [Units](#units)
- [The defaults](#defaults)
- [A worked example](#example)
- [Choosing the values](#choosing)
- [Recipes](#recipes)
- [Other projections](#projections)
- [What does not follow `shrinkAtRim`](#limits)
- [When it does not do what you expect](#expect)

## <a name="idea"></a> The idea

A hyperbolic tree shows what is in the middle of the disk large and everything else closer
and closer together toward the rim. The positions do that by themselves. For the sizes of
what is drawn, you set two things, apart from each other:

- **A size in the middle.** How large a part is when its node is in the center of the
  disk: a radius, a width, a font size. Every kind of part has its own setting for it,
  such as `draw.node.r`, `draw.label.fontSize` or the `emojis` layer's `size`. It carries
  the meaning: a thicker link for a heavier branch, a larger disk for a leaf.
- **`shrinkAtRim`.** How much smaller the part is at the rim than in the middle, a number
  from 0 to 1. It is one setting, the same for every kind of part, and it carries no
  meaning of the data: it only fits the sizes to the crowded rim.

```
drawn size = size in the middle × (1 − shrinkAtRim × (1 − x))        x = √(1 − r²)
```

`r` is the node's distance from the middle of the disk, 0 in the middle and 1 at the rim.
So `x` is 1 in the middle and 0 at the rim, and the part has its full size in the middle
whatever `shrinkAtRim` says.

| `shrinkAtRim` | In the middle | At the rim |
|---|---|---|
| `0` | the full size | the full size: no shrinking |
| `.5` | the full size | half the size |
| `1` | the full size | nothing |

A size function gives the size in the middle only. It never multiplies by the distance
itself: a part whose size function does shrinks twice.

## <a name="left"></a> How much is left

What is left of the size in the middle, in percent of it, by the node's distance from the
middle and by `shrinkAtRim`:

| Distance from the middle (% of the disk's radius) | `0` | `.25` | `.5` | `.75` | `1` |
|---|---|---|---|---|---|
| 0 (the middle) | 100 % | 100 % | 100 % | 100 % | 100 % |
| 50 | 100 % | 97 % | 93 % | 90 % | 87 % |
| 70 | 100 % | 93 % | 86 % | 79 % | 71 % |
| 80 | 100 % | 90 % | 80 % | 70 % | 60 % |
| 90 | 100 % | 86 % | 72 % | 58 % | 44 % |
| 95 | 100 % | 83 % | 66 % | 48 % | 31 % |
| 98 | 100 % | 80 % | 60 % | 40 % | 20 % |
| 100 (the rim) | 100 % | 75 % | 50 % | 25 % | 0 % |

Two things to read from it:

- Up to half the radius almost nothing happens (87 % is left even with `1`). The shrinking
  happens in the outer fifth.
- Most of the nodes a frame draws are out there. The rows from 80 % on decide how the
  picture looks, so judge a value by them, not by the rim itself.

## <a name="value"></a> The value

`shrinkAtRim` takes one of these, at every place it stands:

| Value | Meaning |
|---|---|
| a number `0` … `1` | the amount, for every node |
| a function of the node, `(n)=> number` | the amount per node: some nodes shrink less than others |
| a function that returns `null` for a node | nothing own for this node: the next place counts for it (see [below](#places)) |
| a [scale](readme.md#scales) | a function written as data: a value of the node (`input`) mapped onto the amount |
| `null` | nothing own at this place (not at `draw.shrinkAtRim`, the last place) |

Functions are called for every visible node in every frame: keep them cheap and compute
ahead in `data.initBFS` what does not change.

## <a name="places"></a> The three places

The same setting stands at three places. The more specific one counts.

| Place | Reaches |
|---|---|
| `draw.shrinkAtRim` | everything |
| `draw.node.shrinkAtRim`, `draw.link.shrinkAtRim`, `draw.label.shrinkAtRim` | the layers of one kind |
| `layers.options.<layer>.shrinkAtRim` | one layer |

For a node in a layer the library asks the layer first, then the layer's kind, then
`draw.shrinkAtRim`, and takes the first place that says a number. A place says nothing
when it is `null`, or when its function returns `null` or `undefined` for this node.

The three kinds and their layers:

| Kind | Its place | Layers of the kind | Default |
|---|---|---|---|
| node | `draw.node.shrinkAtRim` | `nodes`, `images` | `null`: `draw.shrinkAtRim` counts, which is `1` |
| link | `draw.link.shrinkAtRim` | `link-arcs`, `path-arcs`, `stem-arc` | `null`: `draw.shrinkAtRim` counts, which is `1` |
| label | `draw.label.shrinkAtRim` | `labels`, `highlight-marker`, `emojis` with the disks of `emoji-backgrounds` | `.5` |

So by default node disks and links shrink down to nothing, and labels, emojis and the
marker to half their size: text that shrinks further cannot be read long before the rim.
The emojis are of the kind label, so they shrink like the text unless the `emojis` layer
has a value of its own: with one, the icons step back toward the rim more than the text
does, or less.

A function at a specific place names only its exceptions and leaves the rest to the place
behind it:

```ts
{
    draw: {
        label: {
            shrinkAtRim: .5,                              // the rule for every label
        },
    },
    layers: {
        options: {
            labels: {
                shrinkAtRim: n=> !n.parent ? 0 : null,    // the exception: the root's label keeps its size
            },
        },
    },
}
```

## <a name="parts"></a> Every part: its size and its `shrinkAtRim`

| Part | Layer | Size in the middle | Unit of the size | `shrinkAtRim` is looked up in |
|---|---|---|---|---|
| Node disks and other node shapes | `nodes` | `draw.node.r` | disk units, the radius | `nodes` → `draw.node` → `draw` |
| Images | `images` | the layer's `width` and `height` | disk units | `images` → `draw.node` → `draw` |
| Links | `link-arcs` | `draw.link.strokeWidth` | disk units, the width | `link-arcs` → `draw.link` → `draw` |
| Hover and selection paths | `path-arcs` | the layer's `strokeWidth` | disk units, the width | `path-arcs` → `draw.link` → `draw` |
| The root's stem | `stem-arc` | the layer's `strokeWidth` | disk units, the width | `stem-arc` → `draw.link` → `draw` |
| Labels | `labels` | `draw.label.fontSize` | a CSS size, in screen pixels | `labels` → `draw.label` → `draw` |
| Emojis and image icons | `emojis` | the layer's `size` | a CSS size, in screen pixels | `emojis` → `draw.label` → `draw` |
| Disks under the emojis | `emoji-backgrounds` | the layer's `padding` or `r` | a share of the emoji, or a CSS size, in screen pixels | `emojis` → `draw.label` → `draw` |
| Highlight marker | `highlight-marker` | the layer's `r` | disk units, the radius | `highlight-marker` → `draw.label` → `draw` |

The layer names are those of the default stack. A stack of your own (`layers.stack`) uses
the names you give its layers; a layer's kind comes with its type.

### Node disks

- `draw.node.r` is a function `(ud, n)=> number` or a [scale](readme.md#scales): the radius
  with the node in the middle. The `nodes` layer's own `r` (`(n)=> number`) replaces it for
  that layer.
- The shape (`shape`) and the symbol in it (`symbol`) are drawn at the disk's size.
- A node whose children the filter hid is drawn larger by the layer's `lazyScale`
  (default 1.2), before the shrinking.
- With labels of the type `labels-fixed`, a label's distance from its node follows the
  disk's drawn radius, as `draw.node` gives it.

### Links, paths and the stem

- `draw.link.strokeWidth` is a function `(n)=> number` or a scale: the width of the link
  from `n` to its parent, with `n` in the middle. A link has one width along its whole
  length, taken at the place of `n`.
- The paths over the links (`path-arcs`) have their own `strokeWidth`. Its default is the
  link's width plus an edge of .013, so the path shows beside its link. The edge shrinks
  with the link. If you want another edge, set the layer's `strokeWidth` with your link
  width in it.
- The stem takes `draw.link.strokeWidth` of the root and shrinks by the root's place.
- **`draw.link.minStrokeWidth`** is the smallest width a link is drawn with, a number or a
  function of the node, in disk units, `null` for none. It is applied after the shrinking
  and holds for the links, the paths and the stem. This is how thin links stay visible at
  the rim while the thick ones still shrink.

### Labels

- `draw.label.fontSize` is a CSS size (`'13px'`, `'0.9rem'`) or a function `(n, css)=>
  string` for single labels. The label has this size on the screen with its node in the
  middle, whatever the size of the tree's element.
- The label's box, its halo (`draw.label.strokeWidth`, in em) and its line height
  (`draw.label.lineHeight`) are relative to the font and shrink with it.
- The drawn size changes in steps of 1/64 of the font, so a moving label keeps its size
  over many frames.

### Emojis and the disks under them

- The `emojis` layer's `size` (`layers.options.emojis.size`) is a CSS size (`'24px'` by
  default, `'1.5rem'`) or a function `(n, css)=> string` for single icons: the font size an
  emoji is drawn with, on the screen with its node in the middle. An emoji's picture is
  about as high as its font size. An image icon (`{ href }`) is as large as an emoji.
- The icons have their own size: it does not follow the label font. A smaller label font
  leaves the icons as they are.
- A function is called for every drawn icon in every frame. Let it return one of a few
  fixed strings: each distinct string is resolved once.
- The layer's `shrinkAtRim` (`layers.options.emojis.shrinkAtRim`) is the icons' own amount.
  Without one (`null`, the default) the emojis take `draw.label.shrinkAtRim`, as the text
  does.
- A disk of `emoji-backgrounds` has the radius of half its emoji times `padding` (default
  1.2), or `r(n)`, a CSS size, in screen pixels in the middle, whatever the emoji's size.
  It is always drawn with the factor of its emoji, so it has no `shrinkAtRim` of its own:
  set it on `emojis` and the disks follow.

### Highlight marker

- The layer's `r` is the radius in disk units, a number or a function of the layer
  context. The preset `highlight.marker({ size })` sets it from the label font: the marker
  is `size` times the font high in the middle (default 3), so it follows the font.
- While the marker moves from one node to the next, it shrinks by the place it is at.

### Images

- The `images` layer's `width` and `height` are in disk units (default .05 each). The
  images are of the kind node: without a value of their own they shrink like the disks.

## <a name="units"></a> Units

| Unit | What it is | Used by |
|---|---|---|
| disk unit | the disk's radius is 1 | node radii, link widths, image sizes, the marker's radius |
| CSS size | screen pixels, whatever the tree's size | the label font, the icons' size, the radius `r` of the disks under them |
| share of the label font | a factor on the font | the label's halo, its line height |

Converting between them, for the tree as it is drawn now:

- `ht.state.pxPerUnit` is the number of screen pixels of one disk unit, which is the
  disk's radius in pixels (0 before the first frame). A radius of .012 on a disk of 400 px
  radius is 4.8 px. One screen pixel is `1 / ht.state.pxPerUnit` disk units.
- `ht.state.labelHeight` is the height of a label line in disk units (the font times
  `draw.label.lineHeight`).

What this means when the tree's element changes its size: node disks and links grow and
shrink with the disk, labels and icons keep their pixels. On a small disk the labels and
icons are large against the tree, on a large one small. Sizes that must hold in pixels (a link at
least one pixel wide) are written with `ht.state.pxPerUnit`.

## <a name="defaults"></a> The defaults

```ts
// d3-hypertree: the defaults
{
    draw: {
        shrinkAtRim:        1,          // everything: down to nothing at the rim
        node: {
            r:              (ud, n)=> ud.args.model.draw.link.strokeWidth(n) * (n.children ? .5 : 1.5),   // of its link's width: a leaf 1.5 times, an inner node half
            shrinkAtRim:    null,       // nothing own: draw.shrinkAtRim
        },
        link: {
            strokeWidth:    (n)=> .025 * n.precalc.weightScale,   // by the weight of n's subtree, 0 … 1
            minStrokeWidth: null,       // no smallest width
            shrinkAtRim:    null,       // nothing own: draw.shrinkAtRim
        },
        label: {
            fontSize:       '12px',
            shrinkAtRim:    .5,         // labels, the marker, emojis and the disks under them: half their size at the rim
        },
    },
    layers: {
        options: {
            'nodes':            { shrinkAtRim: null },      // draw.node
            'images':           { shrinkAtRim: null },      // draw.node
            'link-arcs':        { shrinkAtRim: null },      // draw.link
            'path-arcs':        { shrinkAtRim: null },      // draw.link
            'stem-arc':         { shrinkAtRim: null },      // draw.link
            'labels':           { shrinkAtRim: null },      // draw.label
            'highlight-marker': { shrinkAtRim: null },      // draw.label
            'emojis': {
                size:           '24px',                     // emojis and image icons
                shrinkAtRim:    null,                       // draw.label
            },
        },
    },
}
```

## <a name="example"></a> A worked example

One configuration with a size and a `shrinkAtRim` for every part:

```ts
{
    draw: {
        shrinkAtRim:        1,
        node: {
            r:              ()=> .012,
        },
        link: {
            strokeWidth:    ()=> .006,
            minStrokeWidth: .0025,
        },
        label: {
            fontSize:       '16px',
            shrinkAtRim:    .5,
        },
    },
    layers: {
        options: {
            emojis: {
                size:        '22px',
                shrinkAtRim: .75,
            },
        },
    },
}
```

What is drawn, in screen pixels, on a disk with a radius of 400 px
(`ht.state.pxPerUnit` 400):

| Part | `shrinkAtRim` that counts | In the middle | At 70 % of the radius | At 90 % | At 95 % | At 98 % |
|---|---|---|---|---|---|---|
| Node disk, radius | `1` from `draw` | 4.8 px | 3.4 px | 2.1 px | 1.5 px | 1.0 px |
| Link, width | `1` from `draw`, at least .0025 (1 px) | 2.4 px | 1.7 px | 1.05 px | 1 px (the smallest width) | 1 px (the smallest width) |
| Label, font size | `.5` from `draw.label` | 16 px | 13.7 px | 11.5 px | 10.5 px | 9.6 px |
| Emoji, font size | `.75` from the `emojis` layer | 22 px | 17.3 px | 12.7 px | 10.7 px | 8.8 px |

In the middle the emoji is about 1.4 times the label font, at 95 % of the radius about as
large as the font: the icons step back behind the text where the tree gets crowded.

## <a name="choosing"></a> Choosing the values

1. **Set the sizes in the middle first.** Bring a typical node to the center and set
   `draw.node.r`, `draw.link.strokeWidth`, `draw.label.fontSize` and the `emojis` layer's
   `size` until the middle looks right. With `draw.shrinkAtRim: 0` and `null` at
   `draw.label.shrinkAtRim` for a moment (and no more specific value set), every part
   shows its size in the middle everywhere.
2. **Decide what a part should be at a distance you can judge**, 90 % of the radius is a
   good one, and compute the amount:

   ```
   shrinkAtRim = (1 − share that should be left) / (1 − x)
   ```

   | Distance from the middle (% of the disk's radius) | 1 − x |
   |---|---|
   | 80 | .40 |
   | 90 | .56 |
   | 95 | .69 |
   | 98 | .80 |

   A label of 16 px that should have 9 px at 90 % of the radius: 9 / 16 = .56 is left, so
   `shrinkAtRim` = (1 − .56) / .56 ≈ .78.
3. **Check the outermost parts.** A link thinner than a screen pixel turns pale and can
   vanish: give the links a `minStrokeWidth`. Where the text gets too small to read, take
   a smaller amount for the labels.
4. **Use a more specific place only for an exception.** Start with `draw.shrinkAtRim` and
   the three kinds; a layer's own value is for the one layer that differs (the emojis
   beside the labels), a function for the nodes that differ.

What the kinds do to each other:

| If | then |
|---|---|
| the nodes shrink less than the links | toward the rim the disks get large against their links |
| the icons shrink more than the labels | toward the rim the text stands out, the icons step back |
| labels or icons do not shrink at all (`0`) | they are as large at the rim as in the middle, where the nodes are closest: each needs the room of several nodes |
| the icons shrink more | with `filter.icons` on, more icons are drawn at the rim: it draws the ones that have room, by their drawn size |
| a size shows a value of the data | shrinking mixes the distance into what the size says: take `0` for it, as the preset `infovis.emoji` does for its emojis and their labels |

## <a name="recipes"></a> Recipes

Each block is one overlay: pass it to `new hyt.Hypertree(…)`, put it into a stack of
overlays, or apply it to a running tree with `ht.configure(overlay)`. A change shows with
the next frame. Where a block reads `ht`, that is the tree (`const ht = new
hyt.Hypertree(…)`): apply such a block with `ht.configure` once the tree exists.

**Everything shrinks to half its size.** The labels already do by default.

```ts
{
    draw: {
        shrinkAtRim: .5,
    },
}
```

**One amount for everything, the labels and icons too.**

```ts
{
    draw: {
        shrinkAtRim: .75,
        label: {
            shrinkAtRim: null,      // nothing own: labels, the marker and the emojis take draw.shrinkAtRim
        },
    },
}
```

**The icons shrink more than the labels.** The disks under them follow.

```ts
{
    layers: {
        options: {
            emojis: {
                shrinkAtRim: .75,
            },
        },
    },
}
```

**Icons in two sizes.** A function gives each node's icon its size in the middle; the
shrinking stays what it is.

```ts
{
    layers: {
        options: {
            emojis: {
                size: n=> n.children ? '28px' : '18px',     // inner nodes' icons larger than the leaves'
            },
        },
    },
}
```

**Some labels keep their size.** The root's and the selected nodes' labels; all others
take `draw.label.shrinkAtRim`.

```ts
{
    layers: {
        options: {
            labels: {
                shrinkAtRim: n=> !n.parent || n.selected ? 0 : null,
            },
        },
    },
}
```

**The way to the middle stays wide.** The links from the root to the node in the middle of
the view keep their width out to the rim, all others shrink to nothing. The paths over the
links and the stem take the value too.

```ts
{
    draw: {
        link: {
            shrinkAtRim: n=> n.onCenterPath ? 0 : 1,
        },
    },
}
```

**No link thinner than a screen pixel.** A function, so it follows the tree's size.

```ts
{
    draw: {
        link: {
            minStrokeWidth: ()=> ht.state.pxPerUnit > 0 ? 1 / ht.state.pxPerUnit : 0,
        },
    },
}
```

**A wider edge on the paths.** The path's width is the link's width plus the edge.

```ts
{
    layers: {
        options: {
            'path-arcs': {
                strokeWidth: n=> ht.args.draw.link.strokeWidth(n) + .02,
            },
        },
    },
}
```

**Shrink only in the outer part.** The amount itself grows with the distance: a
[scale](readme.md#scales) with the input `r`, the node's distance from the middle. Here
nothing shrinks up to 60 % of the radius, then the amount rises to .5 at the rim.

```ts
{
    draw: {
        label: {
            shrinkAtRim: {
                scale:  'linear',
                input:  'r',
                domain: [.6, 1],
                range:  [0, .5],
                clamp:  true,
            },
        },
    },
}
```

| Distance from the middle (% of the disk's radius) | Amount | Left of the size, this scale | Left of the size, a plain `.5` |
|---|---|---|---|
| 60 and less | 0 | 100 % | 90 % and more |
| 70 | .125 | 96 % | 86 % |
| 80 | .25 | 90 % | 80 % |
| 90 | .375 | 79 % | 72 % |
| 95 | .44 | 70 % | 66 % |
| 100 (the rim) | .5 | 50 % | 50 % |

A curve instead of the straight rise: `scale: 'curve'` with `curve: 'ease-in'` (or any CSS
easing curve) in place of `scale: 'linear'`. The emojis take the value too, as long as
the `emojis` layer has none of its own.

**Never smaller than a share.** A function can read the distance too:
`hyt.SCALE_INPUTS.r.of(n)` is the same value the scale input `r` uses. This one shrinks
like `1`, but leaves at least 60 % of the size.

```ts
{
    draw: {
        node: {
            shrinkAtRim: n=> {
                const r = hyt.SCALE_INPUTS.r.of(n)                  // 0 in the middle, 1 at the rim
                return Math.min(1, (1 - .6) / (1 - Math.sqrt(1 - r * r)))
            },
        },
    },
}
```

**By the kind of node.** A function decides by anything the node holds; here the leaves'
disks keep their size and the inner nodes' take `draw.node.shrinkAtRim`.

```ts
{
    layers: {
        options: {
            nodes: {
                shrinkAtRim: n=> n.children ? null : 0,
            },
        },
    },
}
```

**Other values in another view.** There is no setting per projection. The overlay that
chooses the projection carries the values that belong to it:

```ts
{
    view: {
        projection: {
            type: 'schwarz-christoffel',
        },
    },
    draw: {
        label: {
            shrinkAtRim: .25,
        },
    },
}
```

## <a name="projections"></a> Other projections

The distance that counts is always the one in the disk, before the projection. A
projection other than the Poincaré disk also has a scale of its own at every place: the
rectangle (`schwarz-christoffel`) shows its corners at another scale than its middle.

| Parts | Follow the projection's own scale |
|---|---|
| node disks, images, links, paths, the stem (sizes in disk units) | yes: they stay in proportion to the tree around them |
| labels, the marker, icons and the disks under them | no: the same size at the same distance in every projection |

With `shrinkAtRim: 0` the first group still shows the projection's scale, and nothing of
it is drawn larger than the projection draws it in its middle.

## <a name="limits"></a> What does not follow `shrinkAtRim`

- **The whole tree on the GPU.** With `view.renderer: 'webgl'` and `view.webgl.nodes:
  'all'` the links and node disks always shrink down to nothing: the shader scales them
  and `shrinkAtRim` is not asked for them. `draw.link.minStrokeWidth` is applied to the
  width in the middle there, so it shrinks too. Labels and emojis behave as everywhere.
- **A `transform` of your own on the `nodes` layer.** The option returns the whole
  transform of a disk, its place and its scale. A function of your own supplies the scale
  itself, and `shrinkAtRim` is not asked for that layer.
- **The stem on a highlight or selection path** is drawn wider by a fixed .015 disk units,
  added after the shrinking.
- **Parts without a size**: the cells and the indicator layers (`λ`, `(0,0)`, `culling-r`,
  `mouse-r`, `center-node`, `traces`).

## <a name="expect"></a> When it does not do what you expect

| What you see | Why | What to do |
|---|---|---|
| `draw.shrinkAtRim` changes the links and disks, the labels and icons stay | `draw.label.shrinkAtRim` is `.5` by default and counts before it | set it, or `null` there |
| `draw.label.shrinkAtRim` changes the labels, the emojis stay | the `emojis` layer has a value of its own | set the layer's to `null` |
| `draw.label.shrinkAtRim` changes the emojis too | the emojis are of the kind label | give the `emojis` layer its own `shrinkAtRim` |
| a layer's value has no effect on some nodes | its function returns `null` for them: the next place counts | return a number for them |
| a kind's value has no effect on one layer | that layer has a value of its own | set the layer's to `null` |
| a part shrinks much more than the table says | its size function multiplies by the distance itself (`n.distScale`) | return the size in the middle only |
| thin links vanish toward the rim | their width falls below a pixel | `draw.link.minStrokeWidth` |
| the disks under the emojis ignore `shrinkAtRim` on `emoji-backgrounds` | they take the value of the `emojis` layer | set it on `emojis` |
| a larger label font leaves the emojis as they are | the icons have a size of their own | the `emojis` layer's `size` |
| the same radius is another size in another projection | sizes in disk units follow the projection's own scale | intended; set the size in the overlay of that view |
| the links and disks ignore the value | `view.webgl.nodes: 'all'` | use the filtered nodes (`'filtered'`, the default) |

---

Created 2026-12-30 · Last edit 2026-12-30
