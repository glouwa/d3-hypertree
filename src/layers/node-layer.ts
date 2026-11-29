import { N }               from '../data/n'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { StateLayerArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { setClass, setStyle } from '../view/dom-write'
import { showsState, StateDisplay } from './state-display'

export interface NodeLayerArgs extends StateLayerArgs
{
    className?:  string,
    r?:          (d:N)=> number,       // the radius; default draw.node.radius
    transform?:  (d:N)=> string,       // default: the node's position, scaled by draw.node.scale
    fill?:       (d)=> any,
    stroke?:     (d)=> any,
    strokeWidth?:(d)=> any,
    // which nodes get a disk: the common choices by name, a function for anything else
    // (NodeShow; until 2026-11-29 'leaves' meant innerleaves and its test was the core
    // option draw.node.filter)
    show?:       NodeShow,
    // nodes with hidden children (the filter hid some of them: n.hasOutChildren, class
    // lazy, red in the themes) are drawn this much larger (the only factor for them: until
    // 2026-11-29 1.5 here and × .8 in draw.node.scale's default)
    lazyScale?:  number,
}

/**
 * Which nodes get a disk (layer nodes, option show) among the visible ones:
 * 'all' every node; 'leaves' the leaves of the data; 'innerleaves' (default) the ends of
 * the tree as drawn: the leaves, the root and the inner nodes whose children the filter
 * hid (n.hasOutChildren beyond the zoom: they end the drawn tree, their disk says there
 * is more); or a function of the node.
 */
export type NodeShow = 'all' | 'leaves' | 'innerleaves' | ((n:N)=> boolean)

const isLeaf = (n:N)=> !n.children || !n.children.length
const showTests : { [name:string]: (n:N)=> boolean } = {
    all:         ()=> true,
    leaves:      isLeaf,
    innerleaves: n=> isLeaf(n) || !n.parent || (n.hasOutChildren && n.isOutλ),
}

// The node disks.
export class NodeLayer implements ILayer
{
    static type : LayerType<NodeLayerArgs> = {
        defaults: (ctx)=> ({
            invisible:   false,
            hideOnDrag:  false,
            className:   'node',
            show:        'innerleaves',
            r:           (d:N)=> ctx.model.draw.node.radius(ctx.unitdisk, d),
            transform:   (d:N)=> d.transformStrCache + ` scale(${ctx.model.draw.node.scale(d)})`,
            fill:        n=> undefined,
            stroke:      n=> undefined,
            strokeWidth: n=> undefined,
            hover:       'path',
            selection:   'path',
            lazyScale:   1.2,
        }),
        create: (ctx, name, args)=> new NodeLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            NodeLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:NodeLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    // the nodes to draw: option data (a channel or a function), else by option show
    private data() : N[] {
        if (this.args.data) return layerData(this.view, this.args.data, this)
        const show = this.args.show, nodes = this.view.cache.unculledNodes
        if (show === 'all') return nodes
        const test = typeof show === 'function' ? show : showTests[show]
        if (!test) throw new Error(`layer ${this.name}: unknown show '${show}' (all, leaves, innerleaves or a function)`)
        return nodes.filter(test)
    }

    // the radius: the layer's r, larger for nodes with hidden children (lazyScale)
    private radius(d:N) {
        const r = this.args.r(d)
        return d.hasOutChildren ? r * this.args.lazyScale : r
    }

    private attach() {
        const $this = this
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> this.data(),
            name:              this.name,
            className:         this.args.className,
            elementType:       'circle',
            create:            s=> s.attr("r",            d=> this.radius(d))
                                    .classed("root",      d=> !d.parent)
                                    .classed("lazy",      d=> !!d.hasOutChildren)
                                    .classed("leaf",      d=> d.parent)
                                    .classed("exit",      d=> (!d.children || !d.children.length)
                                                              && d.data && d.data.numLeafs)
                                    .style("stroke",       d=> (d.pathes && d.pathes.labelcolor) || this.args.stroke(d))
                                    .style("stroke-width", d=> (d.pathes && d.pathes.labelcolor) || this.args.strokeWidth(d)),

            // (on every frame while dragging: written only when changed, dom-write.ts)
            updateColor:       s=> s.each(function(d) {
                                    setClass(this, 'hovered',  showsState($this.args.hover, d, 'hover'))
                                    setClass(this, 'selected', showsState($this.args.selection, d, 'selection'))
                                    setStyle(this, 'fill', (d.pathes && d.pathes.labelcolor) || $this.args.fill(d))
                                }),

            updateTransform:   s=> s.attr("transform",    d=> this.args.transform(d))
                                    // r and lazy rarely change: write them only when they do
                                    // (lazy was set only when a disk was created: a node that
                                    // got or lost hidden children kept its color)
                                    .each(function(d) {
                                        const r = $this.radius(d)
                                        if (this.__r !== r) { this.setAttribute('r', String(r)); this.__r = r }
                                        const lazy = !!d.hasOutChildren
                                        if (this.__lazy !== lazy) { this.classList.toggle('lazy', lazy); this.__lazy = lazy }
                                    }),
        })
    }
}
