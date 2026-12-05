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

- `navigation.start` type `node`: the tree starts zoomed in on a node, e.g. one named in a
  shared link (`find`, `λ`).
- Layer `cells` option `gap`: a gap between the cells (disk units or `'2px'`, or per cell),
  where the disk's background shows.
- `filter.culling.minAngle`: siblings at a smaller angle from their parent than this
  (degrees) are drawn once: the lighter one is hidden. `angleWeightRatio` keeps both when
  their weights are within the ratio (never leaves); `angleRatioAbove` limits that to the
  branches above the weight filter's threshold; `angleKeep` lets the siblings shown stay
  against newcomers.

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
  `.highlighted` and `.highlighted-path`, the layer options `highlight` (was `hover`),
  `highlightLabel`, `highlightPathLabels`, `highlightPathMax`, `highlightTransition`; the
  highlighted node may come from the center, not only from the mouse
- the default layer `interaction-2` → `interaction`
- `view.growth`: `'auto'` instead of `null` for the projection's own direction

### Fixed

- With the WebGL renderer, the hover and selection paths are clipped to the disk like the
  links.

---

Created 2026-12-04 · Last edit 2026-12-05
