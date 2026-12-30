import { N }                          from '../data/n'
import { C, CktoCp }                  from '../geometry/hyperbolic-math'
import { Projection, ArcCurvature, ViewBox } from './projection'
import { line, quadThrough, diskArcMiddle, lineCurve, quadCurve, Curve } from './bend'
import { RectangleMap }               from '../geometry/schwarz-christoffel'
import { infinityOf }                 from '../geometry/cayley'

// The rectangular view as a conformal image of the whole disk (the Schwarz–Christoffel
// map, geometry/schwarz-christoffel.ts): the rim of the disk becomes the edge of the
// rectangle, so every node, the root and the path to it are always in the picture, as
// in the disk; fans keep their angles. The disk is rotated first so that the gap of
// the root wedge (the stem) goes to the middle of the bottom edge and the tree grows
// up, like the disk. Geodesics are no circles here: a link is drawn as a quadratic
// curve through the image of the midpoint of its disk arc. The aspect ratio of the
// rectangle follows the drawn element (viewBox); the map's modulus is set from it.
//
// A view position carries its disk position (disk), so the primitives (links, the
// stem, the rim of a label) need no inverse map.
type ViewPos = C & { disk?:C }

const rotate   = (z:C, g:C) : C => ({ re: z.re * g.re - z.im * g.im, im: z.re * g.im + z.im * g.re })
const unrotate = (z:C, g:C) : C => ({ re: z.re * g.re + z.im * g.im, im: z.im * g.re - z.re * g.im })

export class SchwarzChristoffelProjection implements Projection
{
    readonly kind = 'schwarz-christoffel'
    readonly followsSize = true
    private g:C                    // the direction of the disk that goes to the bottom edge
    private map:RectangleMap
    private scale0:number          // the map's scale at the center

    constructor(rootWedge:{ orientation:number, angle:number }, aspect = 1.6) {
        this.g = infinityOf(rootWedge)
        this.setAspect(aspect)
    }

    /** The map for an aspect ratio (width : height) of the drawn box. */
    private setAspect(aspect:number) {
        const a = Math.max(.2, Math.min(5, aspect || 1.6))
        if (this.map && this.map.aspect === a) return
        this.map = new RectangleMap(a)
        this.scale0 = this.map.scale({ re: 0, im: 0 })
    }
    /** The rectangle: width 2, this height (view units). */
    get height() : number { return this.map.height }
    /** The largest n.distScale project gives: the map's scale at the center (Projection.maxDistScale). */
    get maxDistScale() : number { return this.scale0 }

    toView(disk:C) : ViewPos {
        const v = this.map.map(unrotate(disk, this.g))
        return { re: v.re, im: v.im, disk: { re: disk.re, im: disk.im } }
    }
    toDisk(view:C) : C { return rotate(this.map.unmap(view), this.g) }

    project(nodes:N[]) : N[] {
        for (const n of nodes) {
            const z = { re: n.cache.re, im: n.cache.im }
            const zr = unrotate(z, this.g)
            const v = this.map.map(zr)
            n.cacheDisk = z
            n.outOfView = false
            n.cache = <ViewPos>{ re: v.re, im: v.im, disk: z }
            n.cachep = CktoCp(n.cache)
            // sizes as in the disk (its shrink toward the rim), times the map's scale at
            // the center: a view unit is the half width of the rectangle, about twice the
            // disk's radius in pixels. The local scale of the map is left out: it stretches
            // the rim toward the middle of the long edges, and links and nodes there were
            // as thick as in the center (relative to the center they were also 1.5 times
            // too thick there)
            n.distScale = n.distScale * this.scale0
            n.dampedDistScale = n.distScale * (.5 / n.distScale + .5)
        }
        return nodes
    }

    private diskOf(v:ViewPos) : C { return v.disk || this.toDisk(v) }

    // a quadratic curve through the image of the disk arc's midpoint for the curvature
    // (1: the image of the geodesic; projection/bend.ts)
    geodesic(a:ViewPos, b:ViewPos, curvature:ArcCurvature) : string {
        if (curvature === 0) return line(a, b)
        return quadThrough(a, b, this.toView(diskArcMiddle(this.diskOf(a), this.diskOf(b), curvature)))
    }
    geodesicCurve(a:ViewPos, b:ViewPos, curvature:ArcCurvature) : Curve {
        if (curvature === 0) return lineCurve(a.re, a.im, b.re, b.im)
        return quadCurve(a, b, this.map.map(unrotate(diskArcMiddle(this.diskOf(a), this.diskOf(b), curvature), this.g)))
    }

    // small circles (the focus, the λ circle) approximately: the image of the center
    // and the radius by the local scale; large ones are no circles any more
    circle(center:C, r:number) {
        if (!(r > 0) || r > .5) return null
        const v = this.toView(center)
        return { cx: v.re, cy: v.im, r: r * this.map.scale(unrotate(center, this.g)) }
    }

    outward(view:C) : C {
        const r = Math.hypot(view.re, view.im)
        return r > 1e-9 ? { re: view.re / r, im: view.im / r } : { re: 0, im: -1 }
    }
    // how far out: the disk radius of the position (a view position carries it)
    rim(view:ViewPos) : number {
        if (view.disk) return Math.hypot(view.disk.re, view.disk.im)
        return Math.min(1, Math.max(Math.abs(view.re), Math.abs(view.im) * 2 / this.height))
    }

    // the rectangle with the aspect ratio of the drawn box, as wide as diskSize of it
    // (x ∈ ±1, y ∈ ±K'/2K); the map's modulus follows the aspect ratio
    viewBox(width:number, height:number, diskSize:number) : ViewBox {
        const aspect = width > 0 && height > 0 ? width / height : 1.6
        this.setAspect(aspect)
        const w = Math.round(1000 * aspect)
        return { viewBox: `0 0 ${w} 1000`, transform: `translate(${w / 2},500) scale(${500 * aspect * (diskSize || 1)})` }
    }
    clip(clipPath:any, clipRadius:number) { clipPath.append('rect').attr('x', -1.01).attr('y', -3).attr('width', 2.02).attr('height', 6) }
    voronoiExtent() : [[number, number], [number, number]] { return [[-2, -3], [2, 3]] }
    background() {
        return { elementType: 'rect', className: 'background-rectangle',
                 create: (s:any)=> s.attr('x', -1).attr('y', -3).attr('width', 2).attr('height', 6).attr('fill', 'rgba(128,128,128,.07)') }
    }
    // the whole disk is in the picture: the overview's P as it is
    overviewClamp(P:C) : C { return P }
}
