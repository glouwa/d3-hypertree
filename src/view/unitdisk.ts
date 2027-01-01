import * as d3                     from 'd3'
import { N }                       from '../data/n'
import { voronoiLayout, VoronoiLayout } from '../filter/voronoi'
import { C }                       from '../geometry/hyperbolic-math'
import { TransformationCache }     from '../filter/frame-cache'
import { LayerStack }              from './layerstack'
import { FrameReason }             from './layer'
import { UnitDiskArgs }            from './unitdisk-model'
import { UnitDiskView }            from './unitdisk-model'
import { cacheUpdate, cacheUpdateStyle, originChangedAfterFrame } from '../filter/culling'
import { keepTreeInView }          from '../interaction/view-bounds'
import { followCenter }            from '../navigation/origin'

//----------------------------------------------------------------------------------------

export interface IUnitDisk
{
    view:               UnitDiskView
    args:               UnitDiskArgs

    cache:              TransformationCache
    cacheMeta?          // timings of the last cache update (magic-filter.ts)
    voronoiLayout :     VoronoiLayout<N>
    layerStack:         LayerStack
    pinchcenter?:       C
    isDraging?:         boolean
    isGliding?:         boolean          // the view glides on after a drag or pinch was released (interaction.inertia; isDraging stays true meanwhile)
    isWheeling?:        boolean          // during a wheel burst (low detail, like dragging)

    api: {
        setTransform: (t:string, tn:string)=> void
    }

    /** A frame: the filter (unless style only), then the layers that need the reason. */
    frame(reason:FrameReason, keepInView?:boolean): void
    update: {
        cache:          ()=> void,
        data:           ()=> void,
        layout:         ()=> void,
        transformation: ()=> void,
        pathes:         ()=> void
    }
}

//----------------------------------------------------------------------------------------

// The host of the layer stack: the plane's group in the svg, the clip and the voronoi
// extent of the projection, and the frame.
export class UnitDisk implements IUnitDisk
{
    public view          : UnitDiskView
    public args          : UnitDiskArgs
    public cache         : TransformationCache // the transformation's cache
    public voronoiLayout : VoronoiLayout<N>

    public layerStack    : LayerStack
    public pinchcenter   : C
    public isDraging     : boolean
    public isGliding     : boolean
    public isWheeling    : boolean          // during a wheel burst (low detail, like dragging)
    public cacheMeta

    private mainsvg // d3 select

    constructor(view:UnitDiskView, args : UnitDiskArgs) {
        this.view = view
        this.args = args
        this.cache = args.transformation.cache
        this.update.parent()
    }

    public api = {
        setTransform: (t:string, tn:string)=> this.mainsvg.attr('transform', t)
    }

    /**
     * A frame. 'data' and 'transform': the filter selects the visible nodes (the
     * frame cache), then the layers draw them; 'style': the hover and selection state
     * changed, the filter runs (the paths are part of the visible set) and only the
     * layers that show the state draw. keepInView (default: a transform frame): the
     * view corrected when an interaction left the tree behind.
     */
    public frame(reason:FrameReason, keepInView = reason === 'transform') {
        const ht = this.view.hypertree
        // what was asked for at the scheduler and this frame draws is done
        ht.frames.covered(reason)
        // the layout's origin follows the node in the middle (the picture stays;
        // navigation/origin.ts). While the view moves: before the frame, which computes
        // every position anyway
        const moving = !!(this.isDraging || this.isWheeling)
        if (moving) followCenter(ht, true)
        // a style frame with the view unchanged keeps the visible set (culling.ts)
        if (reason !== 'style' || !cacheUpdateStyle(this, this.cache)) {
            cacheUpdate(this, this.cache)
            // an interaction left the tree behind: P corrected, the filter again (view-bounds.ts)
            if (keepInView && keepTreeInView(this)) cacheUpdate(this, this.cache)
        }
        this.layerStack.frame(reason)
        // At rest: after the frame. Positions computed for another origin differ in their
        // last digits, so a frame drawn after the change would write every position again
        // for the same picture; this one drew what it had, and what it showed is placed
        // for the new origin (culling.ts)
        if (!moving && followCenter(ht, false)) originChangedAfterFrame(this, this.cache)
    }

    public update = {
        parent:         ()=> this.updateParent(),
        cache:          ()=> cacheUpdate(this, this.cache),
        data:           ()=> this.frame('data'),
        layout:         ()=> this.frame('data'),
        transformation: ()=> this.frame('transform'),
        pathes:         ()=> this.frame('style'),
    }

    private updateParent() {
        this.mainsvg = d3.select(this.view.parent).append('g')
            .attr('class', this.view.className)
            .attr('transform', this.view.position)

        const projection = this.args.projection, clipRadius = this.args.model.view.clipRadius
        const clip = this.mainsvg.append('clipPath').attr('id', 'circle-clip' + clipRadius)
        projection.clip(clip, clipRadius)

        this.voronoiLayout = voronoiLayout<N>(d=> d.cache.re, d=> d.cache.im, projection.voronoiExtent())

        this.layerStack = new LayerStack({
            parent: this.mainsvg,
            unitdisk: this
        })
    }
}
