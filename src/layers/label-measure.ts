// The widths of the labels (precalc.<layer>len): measured on a canvas in the font the
// labels are drawn with, for the label layers' boxes and placement.

import { N } from '../data/n'
import { LabelCell, cellsOf, hasCells } from './label-cells'

/** What the measuring needs of the hypertree. */
export interface MeasureHost {
    data:  N
    view_: { html?: HTMLElement }
    args:  { draw: { label: { fontFamily: string, lineHeight: number } } }
    state: { labelHeight: number }
    frames: { request: (reason:'data')=> void }
}

const canvases = new WeakMap<object, CanvasRenderingContext2D>()
const waiting = new WeakSet<object>()
// per tree the canvas font and the factor to label units of the last measuring (labelWidth)
const scales = new WeakMap<object, { font:string, factor:number }>()

// per tree the cells of the texts with cells (label-cells.ts), by text; a new map with every
// measuring (another font: other places)
const cellCache = new WeakMap<object, Map<string, LabelCell[]>>()

// the width of a text (canvas pixels): the longest line, or with cells the table
function textWidth(context:CanvasRenderingContext2D, text:string) : number {
    const measure = (t:string)=> context.measureText(t).width
    return hasCells(text) ? cellsOf(text, measure).width : Math.max(...String(text).split('\n').map(measure))
}

/**
 * The width of a text as a label of this tree (label units, the longest line or the table of
 * its cells), measured like measureLabels did the labels; undefined before the first measuring.
 */
export function labelWidth(ht:object, text:string) : number | undefined {
    const context = canvases.get(ht), s = scales.get(ht)
    if (!context || !s) return undefined
    context.font = s.font
    return textWidth(context, text) * s.factor
}

/**
 * The cells of a label text with cells ('\t', label-cells.ts), their columns' places in label
 * units; undefined: the text has none, or the labels were not measured yet. The same array for
 * the same text until the labels are measured again.
 */
export function labelCells(ht:object, text:string) : LabelCell[] | undefined {
    if (!hasCells(text)) return undefined
    const context = canvases.get(ht), s = scales.get(ht), cache = cellCache.get(ht)
    if (!context || !s || !cache) return undefined
    let cells = cache.get(text)
    if (!cells) {
        context.font = s.font
        cells = cellsOf(text, t=> context.measureText(t).width * s.factor).cells
        cache.set(text, cells)
    }
    return cells
}

/**
 * The canvas font and the factor from canvas pixels to the units of the SVG labels,
 * from a caption measured in this tree's SVG: the font the labels are drawn with
 * (family, weight and size from the CSS, e.g. the larger :lang(zh) size), so the
 * widths fit for every language and screen scaling. Until v1 the widths came from
 * draw.label.fontFamily divided by devicePixelRatio: too narrow on scaled screens
 * (125 %, 150 %) and with the CSS weight 300 vs 400, so label backgrounds were too
 * small for their text.
 */
// The vertical middle of a caption's text relative to its baseline and the distance of
// its lines (label units at scale 1), per tree: measured with the widths
// (captionMetrics); the label backgrounds are centered on it (captionBox).
const centers = new WeakMap<object, { center:number, line:number, height:number }>()

/**
 * Where a caption's text sits: center (the middle of its first line's box above the
 * baseline, negative), line (the distance of its lines) and height (the box of one
 * line, as getBBox gives it), in label units. undefined until the labels were measured
 * in an SVG.
 */
export function captionBox(ht:object) : { center:number, line:number, height:number } | undefined { return centers.get(ht) }

function captionMetrics(ht:MeasureHost, context:CanvasRenderingContext2D) : { font:string, factor:number, probe:string } | null {
    const html = ht.view_ && ht.view_.html
    const svg = html && (html.querySelector('.unitdisk-nav svg') || html.querySelector('svg'))
    if (!svg) return null
    const sample = 'Hyperbolic tree labels 0123456789'
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    text.setAttribute('class', 'caption')
    text.textContent = sample
    const parent = svg.querySelector('.unitDisc') || svg
    parent.appendChild(text)
    // the computed style is live: read while the probe is in the document (read after
    // removing it, every value was '': the canvas font '  100px ' was invalid, so the
    // widths were measured in the canvas default 10px sans-serif, not the labels' font,
    // and the fallback for scripts Roboto lacks (Chinese, ...) was another one)
    let width = 0, bb:DOMRect, cs:{ fontStyle:string, fontWeight:string, fontFamily:string, fontSize:string }
    try {
        bb = text.getBBox(); width = bb.width
        const s = getComputedStyle(text)
        cs = { fontStyle: s.fontStyle, fontWeight: s.fontWeight, fontFamily: s.fontFamily, fontSize: s.fontSize }
    } catch { width = 0 }
    parent.removeChild(text)
    if (!width || !cs || !cs.fontFamily) return null
    // label-layer setLabelText: the lines of a label 1.2em apart
    centers.set(ht, { center: bb.y + bb.height / 2, line: 1.2 * parseFloat(cs.fontSize), height: bb.height })
    const font = `${cs.fontStyle} ${cs.fontWeight} 100px ${cs.fontFamily}`
    context.font = font
    const canvasWidth = context.measureText(sample).width
    return canvasWidth ? { font, factor: width / canvasWidth, probe: `${cs.fontStyle} ${cs.fontWeight} 16px ${cs.fontFamily}` } : null
}

/**
 * The labels at another size (the tree's element resized, draw.label.fontSize: caption-px.ts
 * sizeCaptions): a width is its text's canvas width times the factor to label units and only
 * the factor is another, so the measured widths are scaled, not measured again (150 000
 * labels: 3 s on a phone). False when that is not enough (another font: a language's family
 * or weight; not measured in an SVG yet): measureLabels then.
 */
export function rescaleLabels(ht:MeasureHost) : boolean {
    const context = canvases.get(ht), was = scales.get(ht)
    const metrics = ht.data && context && was && captionMetrics(ht, context)
    if (!metrics || metrics.font !== was.font) return false
    const k = metrics.factor / was.factor
    scales.set(ht, { font: metrics.font, factor: metrics.factor })
    cellCache.set(ht, new Map())
    if (k !== 1) ht.data.each(n=> {
        const p = n.precalc
        if (p.labelslen) p.labelslen *= k
        if (p.emojislen) p.emojislen *= k
        if (p.labelDetaillen) p.labelDetaillen *= k
    })
    return true
}

/**
 * Measures every label and emoji of the tree (precalc.labelslen for the layer labels,
 * emojislen for the layer emojis). When the web font is not loaded yet, it is loaded and
 * the labels are measured again and redrawn when it is there.
 */
export function measureLabels(ht:MeasureHost) : void {
    let context = canvases.get(ht)
    if (!context) canvases.set(ht, context = document.createElement("canvas").getContext("2d"))
    const metrics = captionMetrics(ht, context)
    // no SVG yet: the family draw.label.fontFamily at a canvas size of 100 px, scaled to the
    // label font in disk units (the line height / ratio; until 2026-11-29 the option
    // held a size too, '6.5px Roboto', with a factor 1/200 calibrated by hand)
    const font = metrics ? metrics.font : `100px ${ht.args.draw.label.fontFamily}`
    const factor = metrics ? metrics.factor : ht.state.labelHeight / ht.args.draw.label.lineHeight / 100
    context.font = font
    scales.set(ht, { font, factor })
    cellCache.set(ht, new Map())
    // the web font (e.g. Roboto) not loaded yet: measured with a fallback; loaded now
    // (the canvas does not request it, the SVG text may not have yet) and measured
    // again when it is there. Before, a page measured with Roboto or the fallback,
    // depending on the cache, and the labels sat a few pixels apart.
    const fonts = document.fonts
    if (metrics && fonts && !waiting.has(ht)) {
        let missing = false
        try { missing = !fonts.check(metrics.probe) } catch { missing = false }
        if (missing) {
            waiting.add(ht)
            fonts.load(metrics.probe).catch(()=> {}).then(()=> {
                waiting.delete(ht)
                if (!ht.data) return
                let still = false
                try { still = !fonts.check(metrics.probe) } catch {}
                if (still) return                  // not available: the fallback stays
                measureLabels(ht)
                ht.frames.request('data')
            })
        }
    }

    const measure = (txtprop:string, lenprop:string, linesprop?:string)=> {
        ht.data.each(n=> {
            if (n.precalc[txtprop]) {
                // multi-line labels ('\n'): the width of the longest line; with cells ('\t') the table's
                const text = String(n.precalc[txtprop]), lines = text.split('\n')
                n.precalc[lenprop] = textWidth(context, text) * factor
                console.assert(typeof n.precalc[lenprop] === 'number')
                if (linesprop) n.precalc[linesprop] = lines.length
            }
            else {
                n.precalc[lenprop] = undefined
                if (linesprop) n.precalc[linesprop] = undefined
            }
        })
    }
    measure('label', 'labelslen', 'labelLines')
    measure('icon', 'emojislen')
    // a detail's width: measured when its node is highlighted (state/highlight.ts measureDetail),
    // the highlighted one again now (another font, other texts)
    ht.data.each(n=> {
        const p = n.precalc
        p.labelDetaillen = (n.highlighted || n.showsDetail) && p.labelDetail ? labelWidth(ht, p.labelDetail) : undefined
    })
}
