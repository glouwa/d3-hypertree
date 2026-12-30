import { N }                          from '../data/n'
import { C, CktoCp }                  from '../geometry/hyperbolic-math'
import { Projection, ArcCurvature, ViewBox } from './projection'
import { line, quadThrough, diskArcMiddle, lineCurve, quadCurve, Curve } from './bend'
import { infinityOf }                 from '../geometry/cayley'

// The base of the projections given by a closed-form map of the disk into the plane
// (projection/euclidean.ts): a subclass supplies the map, its inverse and the local
// scale; this class maps the nodes, draws the primitives and sets the box. A view
// position carries its disk position (disk), so links, the stem and the rim need no
// inverse map. Links are quadratic curves through the image of the midpoint of their
// disk arc (exact for conformal maps up to the curve's shape, an approximation
// otherwise); nodes stay circles sized by the local scale √|det J| (the circle
// approximation of non-conformal maps).
export type ViewPos = C & { disk?:C }

export abstract class MappedProjection implements Projection
{
    abstract readonly kind:string
    readonly followsSize:boolean = false
    protected g:C                  // the direction of the root wedge's gap (the stem)
    A = 1                          // the aspect ratio of the drawn box (followsSize)

    constructor(rootWedge:{ orientation:number, angle:number }) {
        this.g = infinityOf(rootWedge)
    }

    /** The view position of a disk position. */
    protected abstract map(z:C) : C
    /** The disk position of a view position. */
    protected abstract unmap(v:C) : C
    /** The local scale of the map at a disk position (√|det J|). */
    protected abstract scaleAt(z:C) : number
    /** Whether a view position is in the picture (else the node gets outOfView). */
    protected inView(v:C) : boolean { return true }

    get aspect() : number { return this.A }

    toView(disk:C) : ViewPos {
        const v = this.map(disk)
        return { re: v.re, im: v.im, disk: { re: disk.re, im: disk.im } }
    }
    toDisk(view:C) : C { return this.unmap(view) }

    project(nodes:N[]) : N[] {
        const s0 = this.scaleAt({ re: 0, im: 0 })
        for (const n of nodes) {
            const z = { re: n.cache.re, im: n.cache.im }
            const v = this.map(z)
            n.cacheDisk = z
            n.outOfView = !this.inView(v)
            n.cache = <ViewPos>{ re: v.re, im: v.im, disk: z }
            n.cachep = CktoCp(n.cache)
            // sizes by the local scale relative to the center, never bigger than there
            const s = this.scaleAt(z)
            n.distScale = Math.max(1e-6, Math.min(n.distScale * (isFinite(s) ? s : 0) / s0, 1))
            n.dampedDistScale = n.distScale * (.5 / n.distScale + .5)
        }
        return nodes
    }

    protected diskOf(v:ViewPos) : C { return v.disk || this.unmap(v) }

    // a quadratic curve through the image of the disk arc's midpoint for the curvature
    // (1: the image of the geodesic; projection/bend.ts)
    geodesic(a:ViewPos, b:ViewPos, curvature:ArcCurvature) : string {
        if (curvature === 0) return line(a, b)
        return quadThrough(a, b, this.map(diskArcMiddle(this.diskOf(a), this.diskOf(b), curvature)))
    }
    geodesicCurve(a:ViewPos, b:ViewPos, curvature:ArcCurvature) : Curve {
        if (curvature === 0) return lineCurve(a.re, a.im, b.re, b.im)
        return quadCurve(a, b, this.map(diskArcMiddle(this.diskOf(a), this.diskOf(b), curvature)))
    }

    // small circles (the focus, the λ circle): the image of the center, the radius by the local scale
    circle(center:C, r:number) {
        if (!(r > 0) || r > .5) return null
        const v = this.map(center), s = this.scaleAt(center)
        return isFinite(v.re) && isFinite(s) ? { cx: v.re, cy: v.im, r: r * s } : null
    }

    outward(view:C) : C {
        const r = Math.hypot(view.re, view.im)
        return r > 1e-9 ? { re: view.re / r, im: view.im / r } : { re: 0, im: -1 }
    }
    rim(view:ViewPos) : number {
        if (view.disk) return Math.hypot(view.disk.re, view.disk.im)
        return Math.min(1, Math.hypot(view.re, view.im))
    }

    // the disk's square box, as the Poincaré disk
    viewBox(width:number, height:number, diskSize:number) : ViewBox {
        return { viewBox: '0 0 1000 1000', transform: `translate(500,500) scale(${500 * diskSize})` }
    }
    clip(clipPath:any, clipRadius:number) { clipPath.append('circle').attr('r', clipRadius) }
    voronoiExtent() : [[number, number], [number, number]] { return [[-2, -2], [2, 2]] }
    background() {
        return { elementType: 'circle', className: 'background-circle',
                 create: (s:any)=> s.attr('r', 1).attr('fill', 'url(#exampleGradient)') }
    }
    overviewClamp(P:C) : C { return P }
}

/** The box of a wide projection: y ∈ ±1 fills the height, x ∈ ±aspect the width. */
export function wideViewBox(self:{ A:number }, width:number, height:number, diskSize:number) : ViewBox {
    const aspect = width > 0 && height > 0 ? width / height : 1.6
    self.A = Math.max(.2, Math.min(5, aspect))
    const w = Math.round(1000 * aspect)
    return { viewBox: `0 0 ${w} 1000`, transform: `translate(${w / 2},500) scale(${500 * (diskSize || 1)})` }
}
