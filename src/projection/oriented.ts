import { N }                          from '../data/n'
import { C }                          from '../geometry/hyperbolic-math'
import { keepDiskPos }                from '../geometry/cayley'
import { Projection, ArcCurvature, ViewBox, Growth } from './projection'
import type { Curve }                 from './bend'

// The view turned: view.growth says in which screen direction the tree grows
// from the root ('up', 'down', 'left', 'right'); every projection draws it in its own
// direction (Projection.growth: 'up', the band and the half band 'right'). This
// decorator turns the inner projection's view by the difference, a rotation R by 0,
// ±90° or 180° (never a mirror: a mirror reverses the order of the children and the
// sweep of the arcs). It is the one place that knows about the turn
// (docs/dev/projection/VIEW-ORIENTATION.md):
//   - positions: the inner view position rotated (project, toView); the pointer
//     unrotated before the inner map (toDisk)
//   - paths (geodesic): the inner's path for the unrotated endpoints, its coordinates
//     rotated (the paths use absolute M, L, Q and A; a rotation keeps radii and flags)
//   - circles, outward, rim: rotated or unrotated accordingly
//   - the box: the inner's for the box turned by R, its transform with rotate(R)
//   - the clip shapes and the background: the inner's with a transform attribute
// The layout stays as it is (layout.rootWedge), the text layers place their glyphs
// upright by the rotated positions, nothing inside the pipeline changes.

const ANGLE : { [g in Growth]: number } = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 }

/** The rotation (radians, one of 0, ±π/2, π) that turns a view growing `from` into one growing `to`. */
export function rotationBetween(from:Growth, to:Growth) : number {
    let r = ANGLE[to] - ANGLE[from]
    while (r > Math.PI) r -= 2 * Math.PI
    while (r <= -Math.PI) r += 2 * Math.PI
    return Math.abs(r) < 1e-9 ? 0 : r
}

type ViewPos = C & { disk?:C }

export class OrientedProjection implements Projection
{
    readonly inner:Projection
    readonly growth:Growth
    readonly rotation:number       // radians
    private readonly cos:number
    private readonly sin:number
    private readonly quarter:boolean   // ±90°: width and height change places

    constructor(inner:Projection, growth:Growth) {
        this.inner = inner
        this.growth = growth
        this.rotation = rotationBetween(inner.growth || 'up', growth)
        this.cos = Math.round(Math.cos(this.rotation))          // exact 0, ±1
        this.sin = Math.round(Math.sin(this.rotation))
        this.quarter = this.cos === 0
    }

    get kind() : string { return this.inner.kind }
    get followsSize() : boolean { return this.inner.followsSize }
    get maxDistScale() : number | undefined { return this.inner.maxDistScale }

    private rot(v:C) : C   { return { re: v.re * this.cos - v.im * this.sin, im: v.re * this.sin + v.im * this.cos } }
    private unrot(v:C) : C { return { re: v.re * this.cos + v.im * this.sin, im: -v.re * this.sin + v.im * this.cos } }
    // a view position keeps the disk position it carries (the curve projections read it)
    private rotPos(v:ViewPos) : ViewPos   { const r = <ViewPos>this.rot(v);   if (v.disk) r.disk = v.disk; return r }
    private unrotPos(v:ViewPos) : ViewPos { const r = <ViewPos>this.unrot(v); if (v.disk) r.disk = v.disk; return r }

    project(nodes:N[]) : N[] {
        this.inner.project(nodes)
        for (const n of nodes) {
            // the disk projection leaves n.cache the disk position: keep it (diskPos)
            if (!n.cacheDisk) keepDiskPos(n)
            // turned in place (no object per node and frame); its radius in n.cachep stays
            const c = n.cache, re = c.re
            c.re = re * this.cos - c.im * this.sin
            c.im = re * this.sin + c.im * this.cos
        }
        return nodes
    }
    toDisk(view:C) : C { return this.inner.toDisk(this.unrot(view)) }
    toView(disk:C) : C { return this.rotPos(this.inner.toView(disk)) }

    geodesic(a:ViewPos, b:ViewPos, curvature:ArcCurvature) : string {
        return rotatePath(this.inner.geodesic(this.unrotPos(a), this.unrotPos(b), curvature), this.cos, this.sin)
    }
    // the inner's curve with its three points rotated (a rotation keeps an arc's angle)
    geodesicCurve(a:ViewPos, b:ViewPos, curvature:ArcCurvature) : Curve | null {
        const k = this.inner.geodesicCurve ? this.inner.geodesicCurve(this.unrotPos(a), this.unrotPos(b), curvature) : null
        if (!k) return null
        const cos = this.cos, sin = this.sin
        return [k[0] * cos - k[1] * sin, k[0] * sin + k[1] * cos, k[2] * cos - k[3] * sin, k[2] * sin + k[3] * cos,
                k[4] * cos - k[5] * sin, k[4] * sin + k[5] * cos, k[6]]
    }
    circle(center:C, r:number) {
        const c = this.inner.circle(center, r)
        if (!c) return c
        const p = this.rot({ re: c.cx, im: c.cy })
        return { cx: p.re, cy: p.im, r: c.r }
    }
    outward(view:C) : C { return this.rot(this.inner.outward(this.unrot(view))) }
    rim(view:ViewPos) : number { return this.inner.rim(this.unrotPos(view)) }

    // the inner's box for the drawn box turned back by R (a quarter turn: width and
    // height change places), its translation turned about the box's center. The
    // plane's group is not rotated (the positions are): the text stays upright.
    viewBox(width:number, height:number, diskSize:number) : ViewBox {
        const v = this.inner.viewBox(this.quarter ? height : width, this.quarter ? width : height, diskSize)
        const box = /^0 0 (\S+) (\S+)$/.exec(v.viewBox)
        const tr = /translate\(\s*([^,\s]+)\s*,\s*([^)\s]+)\s*\)\s*scale\(\s*([^)]+)\)/.exec(v.transform)
        if (!box || !tr) return v                                 // an own projection with another form: not turned
        const W = +box[1], H = +box[2], tx = +tr[1], ty = +tr[2], k = tr[3]
        const W2 = this.quarter ? H : W, H2 = this.quarter ? W : H
        const c = this.rot({ re: tx - W / 2, im: ty - H / 2 })
        return { viewBox: `0 0 ${W2} ${H2}`, transform: `translate(${c.re + W2 / 2},${c.im + H2 / 2}) scale(${k})` }
    }
    private readonly transformAttr = ()=> `rotate(${Math.round(this.rotation * 180 / Math.PI)})`
    // the inner's shapes with a transform (a <g> is not allowed inside a <clipPath>)
    clip(clipPath:any, clipRadius:number) {
        const before = new Set<Element>(clipPath.node().childNodes)
        this.inner.clip(clipPath, clipRadius)
        for (const e of clipPath.node().childNodes) if (!before.has(e) && e.setAttribute) e.setAttribute('transform', this.transformAttr())
    }
    voronoiExtent() : [[number, number], [number, number]] {
        const [[x0, y0], [x1, y1]] = this.inner.voronoiExtent()
        const ps = [this.rot({ re: x0, im: y0 }), this.rot({ re: x1, im: y0 }), this.rot({ re: x0, im: y1 }), this.rot({ re: x1, im: y1 })]
        return [[Math.min(...ps.map(p=> p.re)), Math.min(...ps.map(p=> p.im))], [Math.max(...ps.map(p=> p.re)), Math.max(...ps.map(p=> p.im))]]
    }
    background() {
        const b = this.inner.background()
        return { elementType: b.elementType, className: b.className, create: (s:any)=> { b.create(s); s.attr('transform', this.transformAttr()) } }
    }
    overviewClamp(P:C) : C { return this.inner.overviewClamp(P) }
}

/**
 * An svg path with its coordinates rotated: absolute M, L, Q (every number pair) and A
 * (its radii, the x-axis rotation and the flags kept, its end point rotated); other
 * commands pass through unchanged.
 */
export function rotatePath(d:string, cos:number, sin:number) : string {
    const tokens = d.match(/[MLQAZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi)
    if (!tokens) return d
    const out:string[] = []
    const rot = (x:number, y:number)=> `${x * cos - y * sin} ${x * sin + y * cos}`
    let i = 0
    while (i < tokens.length) {
        const t = tokens[i++]
        if (t === 'A') {
            const n = tokens.slice(i, i + 7).map(Number); i += 7
            out.push(`A ${n[0]} ${n[1]}, ${n[2]}, ${n[3]}, ${n[4]}, ${rot(n[5], n[6])}`)
        }
        else if (t === 'M' || t === 'L' || t === 'Q') {
            const pairs:string[] = []
            while (i + 1 < tokens.length + 1 && /^[-\d.]/.test(tokens[i] || '')) { pairs.push(rot(+tokens[i], +tokens[i + 1])); i += 2 }
            out.push(`${t} ${pairs.join(t === 'Q' ? ', ' : ' L ')}`)
        }
        else out.push(t)
    }
    return out.join(' ')
}
