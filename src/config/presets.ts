// The presets of the library: generic overlays over the defaults. An application's
// presets live with the application (hypertree-of-life: src/presets.ts).

import { HypertreeArgs, ModelOverlay, InertiaOptions, INERTIA_DEFAULTS } from './schema'
import { coreDefaults }                from './schema'
import { defaultLayers }               from '../layers'
import { infovisModel, infovisEmojiModel, InfovisOptions } from './infovis'

/** The complete defaults: the core options and the default layer stack (a fresh object). */
export function defaults() : HypertreeArgs {
    const d = coreDefaults()
    d.layers.stack = defaultLayers()
    return d
}

export const presets : { [key:string]: (options?:any)=> ModelOverlay } =
{
    /** the defaults (every option, for reading them; as an overlay it changes nothing) */
    'defaults':         ()=> defaults(),

    // information visualization with d3-scales (options: value, colorValue,
    // interpolator; see infovis.ts)
    'infovis':          (o?:InfovisOptions)=> infovisModel(o),
    'infovis.emoji':    (o?:InfovisOptions)=> infovisEmojiModel(o),
    // a file system tree: size as cell color, number of files as link color

    // how the highlighted node (interaction.highlight.node) is shown: its voronoi cell,
    // or a marker on it that moves along the tree to the next one (layer highlight-marker)
    'highlight.cell':   ()=> highlightCell(),
    'highlight.marker': (o?:HighlightMarkerOptions)=> highlightMarker(o),

    // a fast drag or pinch goes on after the release and brakes (interaction.inertia; the
    // values: INERTIA_DEFAULTS, Google Maps' feel); options: InertiaOptions to change them
    'inertia':          (o?:InertiaOptions)=> ({ interaction: { inertia: { ...INERTIA_DEFAULTS, ...(o || {}) } } }),

    // the renderer (view.renderer): svg, or WebGL (webgl/renderer.ts: the geometric layers
    // on one canvas) with the filtered nodes or with the whole tree on the GPU
    'renderer.svg':            ()=> ({ view: { renderer: 'svg' } }),
    'renderer.webgl.filtered': ()=> ({ view: { renderer: 'webgl', webgl: { nodes: 'filtered' } } }),
    'renderer.webgl.all':      ()=> ({ view: { renderer: 'webgl', webgl: { nodes: 'all' } } }),
}

/** The highlighted node shown by its voronoi cell (the theme's .highlighted.cell), no marker. */
export function highlightCell() : ModelOverlay {
    return {
    layers: {
        options: {
        'cells':            { hidden: false, highlight: true },
        'highlight-marker': { hidden: true },
    },
    },
    }
}

export interface HighlightMarkerOptions {
    size?:     number      // the marker's height in label lines (ht.state.labelHeight / draw.label.lineHeight: the font) in the center; default 3
    transition?: number      // ms of its way to the next node; default 250
    easing?:   (t:number)=> number   // the curve of that way (layer option easing); default the layer's
}

/**
 * The highlighted node shown by a marker on it (layer highlight-marker), size times the
 * label font high in the center of the disk; it moves along the tree to the next
 * highlighted node. The cells do not show it (they keep their own colors).
 */
export function highlightMarker(o:HighlightMarkerOptions = {}) : ModelOverlay {
    const size = o.size || 3
    return {
    layers: {
        options: {
        'cells':            { highlight: false },
        'highlight-marker': { hidden: false, transition: o.transition === undefined ? 250 : o.transition, ...(o.easing ? { easing: o.easing } : {}),
                              r: (ctx)=> size / 2 * ctx.hypertree.state.labelHeight / ctx.model.draw.label.lineHeight },
    },
    },
    }
}
