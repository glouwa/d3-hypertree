import { attrs } from '../view/dom-write'
import { N }               from '../data/n'
import { ILayer, ILayerArgs, LayerContext, LayerType, layerData } from '../view/layer'
import { D3UpdatePattern } from '../view/d3-join'
import { sizeFactorOf }    from './shrink-at-rim'
import type { ShrinkAtRim } from '../config/schema'

export interface ImageLayerArgs extends ILayerArgs
{
    width?:     number,                 // in the middle of the disk
    height?:    number,
    href?: (d:N)=> string,
    // the images toward the rim (shrink-at-rim.ts); null: draw.node.shrinkAtRim
    shrinkAtRim?: ShrinkAtRim | null,
}

// Images of nodes with precalc.imageHref, centered on the node, smaller toward the rim like
// the node disks (shrinkAtRim).
export class ImageLayer implements ILayer
{
    static type : LayerType<ImageLayerArgs> = {
        defaults: ()=> ({
            hidden:  false,
            hideOnDrag: false,
            data:       'images',
            width:      .05,
            height:     .05,
            href:  (d:N)=> d.precalc.imageHref,
            shrinkAtRim: null,
        }),
        create: (ctx, name, args)=> new ImageLayer(ctx, name, args),
    }

    view:             LayerContext
    args:             ImageLayerArgs
    d3updatePattern:  D3UpdatePattern
    name:             string
    needs = <const>['data', 'transform']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:ImageLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    private attach() {
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              ()=> layerData(this.view, this.args.data, this),
            name:              this.name,
            className:         'node',
            elementType:       'image',
            create:            s=> s.attr('xlink:href', d=> this.args.href(d))
                                    .attr('width', this.args.width)
                                    .attr('height', this.args.height),
            updateColor:       s=> {},
            updateTransform:   s=> attrs(s, "transform", (d:N)=> {
                // centered on the node: half the image size back, scaled by the rim factor
                const k = sizeFactorOf(this.view, 'node', d, this.args.shrinkAtRim)
                const dx = -this.args.width * k / 2, dy = -this.args.height * k / 2
                return ` translate(${dx} ${dy})`
                    + ` translate(${d.cache.re} ${d.cache.im})`
                    + ` scale(${k})`
            })
        })
    }
}
