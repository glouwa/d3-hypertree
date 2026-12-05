import { ILayer, ILayerArgs, LayerContext, LayerType } from '../view/layer'
import { D3UpdatePattern }    from '../view/d3-join'
import { GLContext, recordAttrs, widthOf } from '../webgl/draw'

export interface BackgroundLayerArgs extends ILayerArgs
{
}

// The background of the plane: what the projection draws (the disk with its gradient,
// the half-plane with a grid).
export class BackgroundLayer implements ILayer
{
    static type : LayerType<BackgroundLayerArgs> = {
        defaults: ()=> ({ invisible: false, hideOnDrag: false }),
        create:   (ctx, name, args)=> new BackgroundLayer(ctx, name, args),
    }

    view:            LayerContext
    args:            BackgroundLayerArgs
    d3updatePattern: D3UpdatePattern
    name:            string
    needs = <const>['data']
    update = {
        parent:         ()=> this.attach(),
        data:           ()=> this.d3updatePattern.update.data(),
        transformation: ()=> this.d3updatePattern.update.transformation(),
        style:          ()=> this.d3updatePattern.update.style()
    }

    constructor(view:LayerContext, name:string, args:BackgroundLayerArgs) {
        this.view = view
        this.args = args
        this.name = name
    }

    // WebGL (view.renderer 'webgl'): the projection's background shape (a circle, maybe
    // with its gradient, or a rect, maybe turned) with the theme's paint
    public drawGL(gl:GLContext) : boolean {
        const bg = this.view.projection.background(), a = recordAttrs(bg.create), b = gl.batch
        const paint = gl.styles.paint(this.d3updatePattern.group, bg.elementType, bg.className, undefined, undefined, undefined, { fill: a.fill, stroke: a.stroke })
        const n = (k:string)=> +(a[k] || 0), sw = widthOf(paint.width, 1)
        if (bg.elementType === 'circle') {
            if (paint.fillUrl) b.gradientDisk(n('cx'), n('cy'), n('r'), gl.styles.gradient(gl.svg, paint.fillUrl, paint.fillOpacity))
            else b.disk(n('cx'), n('cy'), n('r'), paint.fill, null, 0)
            if (paint.stroke) b.disk(n('cx'), n('cy'), n('r'), null, paint.stroke, sw, paint.px)
        }
        else if (bg.elementType === 'rect') {
            const rot = +(((a.transform || '').match(/rotate\(\s*(-?[\d.e+-]+)/) || [])[1] || 0) * Math.PI / 180
            const c = Math.cos(rot), s = Math.sin(rot), x = n('x'), y = n('y'), w = n('width'), h = n('height')
            const pts = [x, y, x + w, y, x + w, y + h, x, y + h].map((v, i, arr)=> i % 2 ? arr[i - 1] * s + v * c : v * c - arr[i + 1] * s)
            b.polygon(pts, paint.fill)
            if (paint.stroke) b.polyline(pts, sw, paint.px, paint.stroke, true)
        }
        return false
    }

    private attach() {
        const bg = this.view.projection.background()
        this.d3updatePattern = new D3UpdatePattern({
            parent:            this.view.parent,
            layer:             this,
            data:              [1],
            name:              this.name,
            className:         bg.className,
            elementType:       bg.elementType,
            create:            bg.create,
            updateColor:       s=> {},
            updateTransform:   s=> {},
        })
    }
}
