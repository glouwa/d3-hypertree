import { shownLabelLen } from '../layers/label-geometry'
import { compositing } from './planes'
import { N } from '../data/n'
import { ILayer } from './layer'
import { paddingsFor, labelHeight } from '../layers/label-geometry'
import { captionBox } from '../layers/label-measure'
import { setAttr, setStyle } from './dom-write'

export interface D3UpdatePatternArgs
{
    parent:          any,
    layer:           ILayer,

    name:            string,
    className:       string,
    elementType:     string,
    data:            any,
    clip?:           string,

    create:          (s)=> any,
    updateTransform: (s)=> any,
    updateColor:     (s)=> any,
}

// The d3 join of a layer's elements: one group per pattern, the elements keyed by
// the node's mergeId; data() joins, transformation() and style() update in place.
//
// the key: the node itself, or a datum wrapping a node (the cells layer's voronoi
// polygons, voronoi.ts: p.data is the node). Without the key, every cell was
// recreated on every frame (removeChild + appendChild per cell)
const mergeKey = (d:any)=> d && (d.mergeId !== undefined ? d.mergeId : d.data && d.data.mergeId)

export class D3UpdatePattern
{
    args                 : D3UpdatePatternArgs
    data                 : any
    update = {
        parent:         ()=> this.updateParent(),
        data:           ()=> this.updateData(),
        transformation: ()=> this.elements.call(this.args.updateTransform),
        style:          ()=> this.elements.call(this.args.updateColor)
    }

    private mainSvgGroup : d3.Selection<SVGElement, N, SVGElement, undefined>
    /** The pattern's group (with the WebGL renderer empty: its layer's style probes measure in it). */
    get group() : SVGGElement { return <any>this.mainSvgGroup.node() }
    private elements     : any

    constructor(args : D3UpdatePatternArgs) {
        this.args = args
        this.updateParent()
    }

    private updateParent() {
        this.mainSvgGroup = this.args.parent.append('g')
            .attr('id', this.args.name)
            .attr('clip-path', (this.args.clip ? `url(${this.args.clip})` : undefined))
            // a compositor layer per layer group only in the old mode; normally the
            // layer stack's planes are the compositor layers (planes.ts)
            .style('transform', compositing.mode === 'layers' ? 'translateZ(0)' : null)

        this.elements =
            this.mainSvgGroup
                .selectAll(this.args.elementType)
    }

    private mayEval = d=> typeof d === 'function' ? d() : d
    private updateData() {
        this.data = []
        var isAnimating = this.args.layer.view.hypertree.isAnimationRunning()
        // hidden hides the layer always, hideOnDrag additionally while dragging or animating
        const layerArgs = this.args.layer.args
        if (!layerArgs.hidden && !(isAnimating && layerArgs.hideOnDrag))
        {
            this.data = this.mayEval(this.args.data)
        }

        this.elements = this.elements.data(this.data, mergeKey)
        this.elements
            .exit()
                .remove()

        const newElements = this.elements
            .enter().append(this.args.elementType)
                .attr("class", this.args.className)
                .call(this.args.create)

        this.elements = this.elements
            .merge(newElements)
                .call(this.args.updateTransform)
                .call(this.args.updateColor)
    }

    // background: true (every label, color from the CSS) or a function of the node:
    // falsy = no background, a color string = filled with it, true = CSS color
    // A join keyed by the node (since 2026-12-02): a rect stays while its label is drawn,
    // its attributes are written only when they change (dom-write.ts). Until then every
    // data frame removed all rects and inserted new ones, also on every drag frame of a
    // layer that shows its labels while dragging.
    public addTextBackgroundRects(paddingLeftRight, paddingTopBottom, height, layername, background:any = true)
    {
        const svgRootHere = this.mainSvgGroup
        const layerView = this.args.layer.view
        const hypertree = layerView.hypertree
        // every label gets a background (an older version limited it to the center node
        // and nodes with r < 0.6); nodes without a measured label get none
        const ch = labelHeight(layerView)
        // the room around the text grows with the caption height (paddingsFor); the box is
        // centered on the text (captionBox: measured), not on a point a fixed .01 above
        // the baseline: a font larger than the one that was calibrated for sat high
        // in its box (the main page of the Tree of Life: 2.5 px above, 5 below)
        const pad = paddingsFor(ch)
        const box = captionBox(hypertree) || { center: -pad.tb / 2, line: 0 }
        const items:{ d:N, text:SVGTextElement, b:any, w:number }[] = []
        svgRootHere.selectAll('text').each(function(d:N) {
            const w = shownLabelLen(d, layername + 'len') || 0
            const b = typeof background === 'function' ? background(d) : background
            if (w && b) items.push({ d, text: <SVGTextElement><unknown>this, b, w })
        })
        svgRootHere.selectAll('rect.caption-background')
            .data(items, (it:any)=> it.d.mergeId)
            .join((enter:any)=> enter.append('rect').classed('caption-background', true))
            .each(function(it:{ d:N, text:SVGTextElement, b:any, w:number }) {
                const rect = <Element><unknown>this
                const lines = it.text.childElementCount || 1          // multi-line labels: one tspan per line
                const H = ch * lines + pad.tb
                const middle = box.center + (lines - 1) * box.line / 2
                setAttr(rect, 'x', -pad.lr / 2)
                setAttr(rect, 'y', middle - H / 2)
                setAttr(rect, 'rx', .01 * ch / .05)
                setAttr(rect, 'ry', .03 * ch / .05)
                setAttr(rect, 'width', it.w + pad.lr)
                setAttr(rect, 'height', H)
                setAttr(rect, 'transform', it.text.getAttribute('transform'))
                // a label fading in or out (layers/label-transition.ts): its background too
                setStyle(rect, 'opacity', it.text.style.opacity || null)
                setStyle(rect, 'fill', typeof it.b === 'string' ? it.b : null)
                // before the text, and before the label's box (rect.caption-hover,
                // layers/label-style.ts styleLabels), which covers the background
                const prev = it.text.previousElementSibling
                const before = prev && prev.classList.contains('caption-hover') ? prev : it.text
                if (rect.nextSibling !== before) before.parentNode.insertBefore(rect, before)
            })
    }
}
