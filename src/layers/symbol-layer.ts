import { attrs, setClass } from '../view/dom-write'
import * as d3             from 'd3'
import { N }               from '../data/n'
import { ILayer, LayerContext, LayerType, layerData }             from '../view/layer'
import { StateLayerArgs } from './layer-args'
import { D3UpdatePattern } from '../view/d3-join'
import { showsState }               from './state-display'

export interface SymbolLayerArgs extends StateLayerArgs
{
    transform?: (d:N)=> string,
}

var symbol = d3.symbol().size(.0012)
var d_star = symbol.type(d3['symbolStar'])()

// A star for the special nodes (the root and the start node of the filter's path).
export class SymbolLayer implements ILayer
{
    static type : LayerType<SymbolLayerArgs> = {
        defaults: ()=> ({
            hidden:  false,
            hideOnDrag: false,
            data:       'spezialNodes',
            transform:  (d:N)=> ` translate(${d.cache.re} ${d.cache.im}) scale(${d.dampedDistScale})`,
            highlight:      'path',
            selection:  'path',
        }),
        create: (ctx, name, args)=> new SymbolLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            SymbolLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data', 'transform', 'style']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:SymbolLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    private attach() {
        const $this = this
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> layerData(this.view, this.args.data, this),
            name:              this.name,
            className:         'node',
            elementType:       'path',
            create:            s=> s.classed("root",      d=> !d.parent)
                                    .classed("lazy",      d=> d.hasOutChildren)
                                    .classed("leaf",      d=> d.parent)
                                    .classed("exit",      d=> (!d.children || !d.children.length)
                                                              && d.data && d.data.numLeafs),
            // (written only when changed, dom-write.ts)
            updateColor:       s=> s.each(function(d) {
                                        setClass(this, 'highlighted',  showsState($this.args.highlight, d, 'highlight') && d.parent)
                                        setClass(this, 'selected', showsState($this.args.selection, d, 'selection') && d.parent)
                                    }),
            updateTransform:   s=> attrs(attrs(s, "transform", d=> this.args.transform(d)), "d", d_star),
        })
    }
}
