// The colors and widths of the WebGL renderer from the theme's CSS: the SVG layers get
// them from CSS classes (.arc, .node.leaf, .highlighted, …) and inline styles (a fill
// function's value, also var(--…)). Here a hidden probe element with the same tag, class
// and inline style, in the layer's own group (so the theme's selectors match), is asked
// once per combination (getComputedStyle); the result is kept until the styles change
// (a theme switch: clear()). At render time a lookup in a map, nothing is computed.

/** A color as r, g, b, a in 0..1 (straight alpha), or null: none. */
export type RGBA = [number, number, number, number] | null

export interface Paint {
    fill:     RGBA
    /** a gradient: the id of an element in the svg's defs (fill: url(#id)) */
    fillUrl:  string | null
    /** opacity × fill-opacity (in fill already; a gradient's stops are multiplied by it) */
    fillOpacity: number
    stroke:   RGBA
    /**
     * the stroke width the CSS or the inline style sets (it wins over the element's
     * stroke-width attribute, as in svg), or null: the element's own width counts
     */
    width:    number | null
    /** vector-effect: non-scaling-stroke: widths in screen pixels */
    px:       boolean
}

const NS = 'http://www.w3.org/2000/svg'
const SENTINEL = '0.0123457'       // the probe's stroke-width attribute: still there = no CSS width

/** A CSS color as RGBA (null: none or transparent; unknown formats: null). */
export function parseColor(c:string, opacity = 1) : RGBA {
    if (!c || c === 'none' || c === 'transparent') return null
    const m = c.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/)
    if (!m) return null
    let a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]
    a *= opacity
    return a <= 0 ? null : [+m[1] / 255, +m[2] / 255, +m[3] / 255, a]
}

const none = (v:any)=> v === undefined || v === null || v === ''

export class StyleResolver
{
    private cache = new Map<string, any>()
    private ids = new WeakMap<Element, string>()
    private n = 0
    // the paints by group, tag, classes and the inline part ('' without inline styles):
    // nested maps, so the frequent lookup (a node, a link, a cell per frame) builds no key
    // string (until 2026-12-02 one template string of six parts per element and frame,
    // 4.7 ms of a phone's frame on the Tree of Life)
    private paints = new WeakMap<Element, Map<string, Map<string, Map<string, Paint>>>>()

    /** Forgets everything (the theme's CSS changed). */
    clear() { this.cache.clear(); this.paints = new WeakMap() }

    /**
     * The paint of an element of this tag and class in group, with these inline styles
     * (null / undefined: none). group: the layer's own group (the theme's selectors).
     */
    paint(group:Element, tag:string, classes:string, fill?:any, stroke?:any, strokeWidth?:any, attrs?:{ [k:string]: string }) : Paint {
        let byTag = this.paints.get(group)
        if (!byTag) this.paints.set(group, byTag = new Map())
        let byClasses = byTag.get(tag)
        if (!byClasses) byTag.set(tag, byClasses = new Map())
        let byInline = byClasses.get(classes)
        if (!byInline) byClasses.set(classes, byInline = new Map())
        // (a fill alone, the frequent case of a layer's fill function: the string is the key,
        // no template string per element and frame; a color contains no '|')
        const k = attrs ? `${fill}|${stroke}|${strokeWidth}|` + JSON.stringify(attrs)
                : none(strokeWidth) && none(stroke) ? (none(fill) ? '' : typeof fill === 'string' ? fill : String(fill))
                : `${fill}|${stroke}|${strokeWidth}`
        let p = byInline.get(k)
        if (p) return p
        p = this.probe(group, tag, classes, fill, stroke, strokeWidth, attrs)
        byInline.set(k, p)
        return p
    }

    // the paint measured on a probe element in the group
    private probe(group:Element, tag:string, classes:string, fill?:any, stroke?:any, strokeWidth?:any, attrs?:{ [k:string]: string }) : Paint {
        const e = document.createElementNS(NS, tag)
        if (classes) e.setAttribute('class', classes)
        // presentation attributes (the CSS wins over them, as on the svg element)
        for (const [a, v] of Object.entries(attrs || {})) if (v !== undefined && a !== 'transform') e.setAttribute(a, v)
        e.setAttribute('stroke-width', SENTINEL)
        if (fill !== undefined && fill !== null && fill !== '') e.style.setProperty('fill', String(fill))
        if (stroke !== undefined && stroke !== null && stroke !== '') e.style.setProperty('stroke', String(stroke))
        if (strokeWidth !== undefined && strokeWidth !== null && strokeWidth !== '') e.style.setProperty('stroke-width', String(strokeWidth))
        group.appendChild(e)
        const s = getComputedStyle(e)
        // the element's own opacity (its groups' opacity: groupOpacity, the renderer
        // composites a layer as one group with it, as svg does)
        const opacity = +s.opacity || 0
        const fillUrl = (s.fill.match(/url\(["']?#([^"')]+)["']?\)/) || [])[1] || null
        // hidden by the theme (a rule for the class), not by a hidden plane (api.startAfter:
        // the probe inherits that, it must not be cached as the class's paint)
        const hidden = s.display === 'none' || (s.visibility === 'hidden' && getComputedStyle(group).visibility !== 'hidden')
        const sw = parseFloat(s.strokeWidth)
        const p:Paint = {
            fill:    hidden || fillUrl ? null : parseColor(s.fill, opacity * (+s.fillOpacity || 0)),
            fillUrl: hidden ? null : fillUrl,
            fillOpacity: opacity * (+s.fillOpacity || 0),
            stroke:  hidden ? null : parseColor(s.stroke, opacity * (+s.strokeOpacity || 0)),
            width:   Math.abs(sw - +SENTINEL) < 1e-7 ? null : (sw || 0),
            px:      s.vectorEffect === 'non-scaling-stroke',
        }
        group.removeChild(e)
        return p
    }

    /**
     * The opacity of a group and its ancestors up to the svg (the theme's #path-arcs,
     * #stem-path: .3). CSS opacity is not inherited and applies to the group as a whole:
     * in svg the group is drawn first, then laid over the rest once with it, so where two
     * of its elements overlap nothing adds up. The renderer does the same with it
     * (WebGLRenderer.beginGroup / endGroup).
     */
    groupOpacity(group:Element) : number {
        let id = this.ids.get(group)
        if (!id) this.ids.set(group, id = 'g' + (this.n++))
        const k = `opacity|${id}`
        let o = this.cache.get(k) as number
        if (o !== undefined) return o
        o = 1
        for (let g:Element | null = group; g && g.tagName.toLowerCase() !== 'svg'; g = g.parentElement) o *= +getComputedStyle(g).opacity
        this.cache.set(k, o)
        return o
    }

    /** The stops of a gradient in the svg's defs: offset (0..1) and color (× opacity: the element's fill opacity). */
    gradient(svg:SVGSVGElement, id:string, opacity = 1) : { offset:number, color:RGBA }[] {
        const k = `gradient|${id}|${opacity}`
        let stops = this.cache.get(k)
        if (stops) return stops
        stops = [...svg.querySelectorAll(`[id="${id}"] stop`)].map(st=> {
            const s = getComputedStyle(st)
            const o = st.getAttribute('offset') || '0'
            return { offset: o.endsWith('%') ? parseFloat(o) / 100 : +o, color: parseColor(s.stopColor, +s.stopOpacity * opacity) }
        })
        this.cache.set(k, stops)
        return stops
    }
}
