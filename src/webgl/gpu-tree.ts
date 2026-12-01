// The whole tree on the GPU (view.webgl.nodes 'all'): every node and link of the tree, not
// only the ones the weight filter shows. Their positions are uploaded once ("base"), a
// frame only sets the Möbius transformation that takes the base to the current view as
// uniforms; the vertex shader transforms, scales by the distance (distScale) and projects
// (the disk; the rectangle by the Schwarz–Christoffel map), every vertex in parallel.
//
// Precision: the GPU computes in 32 bit. The base is the tree as seen at the last rebase
// (the CPU maps the layout by the transformation of then, in 64 bit), so the nodes near the
// view's center are exact; when the view moves far from it (or the zoom, the layout or the
// data change) the base is computed again.

import { N } from '../data/n'
import { C } from '../geometry/hyperbolic-math'
import { diskArc } from '../projection/bend'
import { arcPoints } from './path-points'
import type { WebGLRenderer, ClipShape, RGBA } from './renderer'

type Cx = [number, number]
const cm = (a:Cx, b:Cx) : Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const cd = (a:Cx, b:Cx) : Cx => { const n = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / n, (a[1] * b[0] - a[0] * b[1]) / n] }
const ca = (a:Cx, b:Cx) : Cx => [a[0] + b[0], a[1] + b[1]]
/** A Möbius map (a z + b) / (c z + d). */
type Mob = [Cx, Cx, Cx, Cx]
/** The navigation's map z ↦ (θ z + P) / (P̄ θ z + 1) (hyperbolic-math.ts h2e). */
const mobOf = (P:C, θ:C) : Mob => { const t:Cx = [θ.re, θ.im]; return [t, [P.re, P.im], cm([P.re, -P.im], t), [1, 0]] }
const mobApply = (m:Mob, z:Cx) : Cx => cd(ca(cm(m[0], z), m[1]), ca(cm(m[2], z), m[3]))
const mobInverse = (m:Mob) : Mob => [m[3], [-m[1][0], -m[1][1]], [-m[2][0], -m[2][1]], m[0]]
const mobCompose = (f:Mob, g:Mob) : Mob => [ca(cm(f[0], g[0]), cm(f[1], g[2])), ca(cm(f[0], g[1]), cm(f[1], g[3])),
                                            ca(cm(f[2], g[0]), cm(f[3], g[2])), ca(cm(f[2], g[1]), cm(f[3], g[3]))]

// --- GLSL: complex numbers, the Möbius map, the projections ------------------------------------
const GLSL_MAP = `
uniform vec2 u_ma; uniform vec2 u_mb; uniform vec2 u_mc; uniform vec2 u_md;
uniform int u_proj;          // 0 the disk, 1 the rectangle (Schwarz–Christoffel), 2 a radial map, 3 stretch
uniform vec2 u_rot;          // the view's turn (view.growth): cos, sin
uniform vec2 u_g;            // the rectangle: the disk direction to its bottom edge; radial: x the map
                             // (0 klein, 1 equal-area, 2 equidistant, 3 gans); stretch: x the aspect A
uniform vec4 u_sc;           // the rectangle's map: k, K, K', a
uniform float u_scale0;      // the sizes' factor (the rectangle: its scale at the center)
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cdiv(vec2 a, vec2 b) { float n = dot(b, b); return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / n; }
vec2 csqrt(vec2 a) { float r = length(a); float re = sqrt(max(0.0, (r + a.x) * 0.5)), im = sqrt(max(0.0, (r - a.x) * 0.5)); return vec2(re, a.y < 0.0 ? -im : im); }
vec2 mob(vec2 w) { return cdiv(cmul(u_ma, w) + u_mb, cmul(u_mc, w) + u_md); }
float dscale(vec2 z) { return sqrt(max(0.0, 1.0 - dot(z, z))); }
// Carlson's RF(x, y, 1) for complex x, y (geometry/schwarz-christoffel.ts carlsonRF)
vec2 carlsonRF(vec2 x, vec2 y, vec2 z) {
    for (int i = 0; i < 24; i++) {
        vec2 sx = csqrt(x), sy = csqrt(y), sz = csqrt(z);
        vec2 l = cmul(sx, sy) + cmul(sy, sz) + cmul(sz, sx);
        x = (x + l) * 0.25; y = (y + l) * 0.25; z = (z + l) * 0.25;
    }
    vec2 mu = (x + y + z) / 3.0;
    vec2 X = cdiv(mu - x, mu), Y = cdiv(mu - y, mu), Z = -X - Y;
    vec2 XY = cmul(X, Y), E2 = XY - cmul(Z, Z), E3 = cmul(XY, Z);
    vec2 s = vec2(1.0, 0.0) - E2 / 10.0 + E3 / 14.0 + cmul(E2, E2) / 24.0 - 3.0 * cmul(E2, E3) / 44.0;
    return cdiv(s, csqrt(mu));
}
vec2 scmap(vec2 z) {
    float k = u_sc.x, K = u_sc.y, Kp = u_sc.z, a = u_sc.w;
    float d = (1.0 - z.x) * (1.0 - z.x) + z.y * z.y;
    vec2 zt = vec2(-2.0 * a * z.y / d, a * (1.0 - dot(z, z)) / d);
    if (length(zt) > 1e6) return vec2(0.0, Kp / (2.0 * K));
    vec2 z2 = cmul(zt, zt);
    vec2 w = cmul(zt, carlsonRF(vec2(1.0, 0.0) - z2, vec2(1.0, 0.0) - k * k * z2, vec2(1.0, 0.0)));
    return vec2(w.x / K, (w.y - Kp * 0.5) / K);
}
// the radial maps f(r) (projection/euclidean.ts RADIAL) as the factor f(r)/r, and their
// local scale relative to the center √(f′(r)·f(r)/r) / f(0)′
float atanh_(float x) { return 0.5 * log((1.0 + x) / (1.0 - x)); }
float radialK(float r) {
    int m = int(u_g.x + 0.5);
    r = min(r, 0.999999);
    if (m == 0) return 2.0 / (1.0 + r * r);
    if (m == 1) return 2.0 / sqrt(1.0 + 3.0 * r * r);
    if (m == 2) return r < 1e-6 ? 0.5 : tanh(atanh_(r) * 0.5) / r;
    return 0.5 / (1.0 - r * r);
}
float radialScale(float r) {
    int m = int(u_g.x + 0.5);
    r = min(r, 0.999999);
    float q = 1.0 + r * r, p = 1.0 - r * r;
    if (m == 0) return sqrt(p / (q * q * q));
    if (m == 1) return 1.0 / (1.0 + 3.0 * r * r);
    if (m == 2) { float f = tanh(atanh_(r) * 0.5), k = r < 1e-6 ? 0.5 : f / r; return sqrt((1.0 - f * f) / (2.0 * p) * k) / 0.5; }
    return sqrt(q / (p * p * p));
}
vec2 project(vec2 z) {
    vec2 v = z;
    if (u_proj == 1) v = scmap(vec2(z.x * u_g.x + z.y * u_g.y, z.y * u_g.x - z.x * u_g.y));
    else if (u_proj == 2) v = z * radialK(length(z));
    else if (u_proj == 3) v = vec2(z.x * u_g.x, z.y);
    return vec2(v.x * u_rot.x - v.y * u_rot.y, v.x * u_rot.y + v.y * u_rot.x);
}
// the sizes at z (dscale times the map's local scale relative to the center, at most 1:
// projection/mapped.ts project)
float sizeAt(vec2 z) {
    if (u_proj == 2) return min(dscale(z) * radialScale(length(z)), 1.0) * u_scale0;
    return dscale(z) * u_scale0;
}
`

export const GPU_SEGMENT_VS = `#version 300 es
precision highp float;
uniform mat3 u_m; uniform float u_px;
` + GLSL_MAP + `
in vec2 a_corner;
in vec4 a_seg; in float a_hw0; in vec4 a_color;
out vec2 v_p; out vec2 v_p0; out vec2 v_p1; out float v_hw; out vec4 v_color;
void main() {
    vec2 z0 = mob(a_seg.xy), z1 = mob(a_seg.zw);
    float s = 0.5 * (sizeAt(z0) + sizeAt(z1));
    vec2 p0 = project(z0), p1 = project(z1);
    float hw0 = a_hw0 * s;
    vec2 d = p1 - p0; float len = length(d);
    vec2 dir = len > 1e-12 ? d / len : vec2(1.0, 0.0), nrm = vec2(-dir.y, dir.x);
    float hw = max(hw0, 0.5 / u_px) + 1.0 / u_px;
    vec2 p = (a_corner.x < 0.0 ? p0 - dir * hw : p1 + dir * hw) + nrm * a_corner.y * hw;
    v_p = p; v_p0 = p0; v_p1 = p1; v_hw = hw0; v_color = a_color;
    // (a link whose ends are far out: below a pixel, not drawn)
    gl_Position = hw0 * u_px < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4((u_m * vec3(p, 1.0)).xy, 0.0, 1.0);
}`

export const GPU_DISK_VS = `#version 300 es
precision highp float;
uniform mat3 u_m; uniform float u_px;
` + GLSL_MAP + `
in vec2 a_corner;
in vec2 a_c; in float a_r; in vec4 a_fill; in vec4 a_stroke; in float a_sw;
out vec2 v_p; out vec2 v_c; out float v_r; out vec4 v_fill; out vec4 v_stroke; out float v_sw;
void main() {
    vec2 z = mob(a_c);
    float s = sizeAt(z);
    vec2 c = project(z);
    float r = a_r * s, sw = a_sw * s;
    float e = r + sw * 0.5 + 1.5 / u_px;
    vec2 p = c + a_corner * e;
    v_p = p; v_c = c; v_r = r; v_fill = a_fill; v_stroke = a_stroke; v_sw = sw;
    gl_Position = r * u_px < 0.1 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4((u_m * vec3(p, 1.0)).xy, 0.0, 1.0);
}`

/** What the GPU tree needs of the projection: which map, its parameters, the turn. */
export interface GPUProjection { kind:0 | 1 | 2 | 3, rot:Cx, g:Cx, sc:[number, number, number, number], scale0:number }
// the radial maps by their index in the shader (radialK, radialScale)
const RADIAL_MAPS = ['klein', 'equal-area', 'equidistant', 'gans']

/** The projection's parameters for the shader, or null when it has no GPU form (then 'filtered'). */
export function gpuProjection(p:any) : GPUProjection | null {
    let rot:Cx = [1, 0], inner = p
    if (p && p.inner) { rot = [p.cos, p.sin]; inner = p.inner }
    if (!inner) return null
    if (inner.kind === 'poincare') return { kind: 0, rot, g: [1, 0], sc: [0, 0, 0, 0], scale0: 1 }
    if (inner.kind === 'schwarz-christoffel' && inner.map && inner.g)
        return { kind: 1, rot, g: [inner.g.re, inner.g.im], sc: [inner.map.k, inner.map.K, inner.map.Kp, inner.map.a], scale0: inner.scale0 }
    if (RADIAL_MAPS.includes(inner.kind)) return { kind: 2, rot, g: [RADIAL_MAPS.indexOf(inner.kind), 0], sc: [0, 0, 0, 0], scale0: 1 }
    if (inner.kind === 'stretch' && inner.aspect > 0) return { kind: 3, rot, g: [inner.aspect, 0], sc: [0, 0, 0, 0], scale0: 1 }
    return null
}

/** A link at distScale 1: color and half width (view units); null: not drawn. */
export type GPULinkStyle = (n:N)=> { color:RGBA, hw0:number } | null
/** A node's disk at distScale 1: radius, fill, stroke, stroke width; null: none. */
export type GPUNodeStyle = (n:N)=> { r0:number, fill:RGBA, stroke:RGBA, sw0:number } | null

/**
 * The tree on the GPU: the base (every node's position in the view of the last rebase) and
 * the links' and the nodes' instance buffers built from it; a frame draws them with the
 * delta from the base to the current view.
 */
export class GPUTree
{
    private base:Mob | null = null
    private pos = new Map<N, Cx>()
    private builtFor:{ data:N, λ:number } | null = null
    private linksDirty = true
    private nodesDirty = true
    private segs = 0
    private disks = 0
    private segBuf:WebGLBuffer
    private diskBuf:WebGLBuffer
    private segVao:WebGLVertexArrayObject | null = null
    private diskVao:WebGLVertexArrayObject | null = null

    constructor(private r:WebGLRenderer) {
        this.segBuf = r.gl.createBuffer()!
        this.diskBuf = r.gl.createBuffer()!
    }

    /**
     * A frame starts: the base again when another tree or zoom is shown (place: lays the
     * whole tree out at λ first), when the view moved far from the base (the delta moves the
     * center more than .5), or when asked (rebuild: a data frame).
     */
    prepare(data:N, λ:number, P:C, θ:C, place:(λ:number)=> void, rebuild:boolean) {
        const now = mobOf(P, θ), b = this.builtFor
        const changed = !b || b.data !== data || b.λ !== λ
        let far = !this.base
        if (this.base) { const d = mobCompose(now, mobInverse(this.base)), o = cd(d[1], d[3]); far = Math.hypot(o[0], o[1]) > .5 }
        if (!changed && !far && !rebuild) return
        if (changed) place(λ)
        this.base = now
        this.pos.clear()
        data.each((n:N)=> { const z = n.layout && n.layout.z; if (z) this.pos.set(n, mobApply(now, [z.re, z.im])) })
        this.builtFor = { data, λ }
        this.linksDirty = this.nodesDirty = true
    }

    /** The links of this frame (restyle: their colors and widths again, e.g. a style frame). */
    drawLinks(root:N, style:GPULinkStyle, curvature:number, restyle:boolean, P:C, θ:C, proj:GPUProjection, clip:ClipShape | null) {
        if (!this.base) return
        const gl = this.r.gl
        if (this.linksDirty || restyle) {
            const seg:number[] = []
            root.each((n:N)=> {
                const w = this.pos.get(n), p = n.parent && this.pos.get(n.parent)
                if (!w || !p) return
                const l = style(n)
                if (!l || !l.color) return
                const c = l.color, pts = geodesicPoints(w, p, curvature)
                for (let i = 0; i + 3 < pts.length; i += 2) seg.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], l.hw0, c[0], c[1], c[2], c[3])
            })
            gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf)
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(seg), gl.STATIC_DRAW)
            this.segs = seg.length / 9
            this.linksDirty = false
        }
        if (!this.segs) return
        const p = this.r.useProgram('gseg', clip)
        this.uniforms(p, P, θ, proj)
        if (!this.segVao) this.segVao = this.r.instanceVao(p, this.segBuf, [['a_seg', 4, 0], ['a_hw0', 1, 16], ['a_color', 4, 20]], 36)
        gl.bindVertexArray(this.segVao)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.segs)
        gl.bindVertexArray(null)
    }

    /** The nodes' disks of this frame. */
    drawNodes(root:N, style:GPUNodeStyle, restyle:boolean, P:C, θ:C, proj:GPUProjection) {
        if (!this.base) return
        const gl = this.r.gl
        if (this.nodesDirty || restyle) {
            const disk:number[] = []
            root.each((n:N)=> {
                const w = this.pos.get(n)
                if (!w) return
                const d = style(n)
                if (!d || (!d.fill && !d.stroke)) return
                const f = d.fill || [0, 0, 0, 0], s = d.stroke || [0, 0, 0, 0]
                disk.push(w[0], w[1], d.r0, f[0], f[1], f[2], f[3], s[0], s[1], s[2], s[3], d.stroke ? d.sw0 : 0)
            })
            gl.bindBuffer(gl.ARRAY_BUFFER, this.diskBuf)
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(disk), gl.STATIC_DRAW)
            this.disks = disk.length / 12
            this.nodesDirty = false
        }
        if (!this.disks) return
        const p = this.r.useProgram('gdisk', null)
        this.uniforms(p, P, θ, proj)
        if (!this.diskVao) this.diskVao = this.r.instanceVao(p, this.diskBuf, [['a_c', 2, 0], ['a_r', 1, 8], ['a_fill', 4, 12], ['a_stroke', 4, 28], ['a_sw', 1, 44]], 48)
        gl.bindVertexArray(this.diskVao)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.disks)
        gl.bindVertexArray(null)
    }

    private uniforms(p:{ u:{ [k:string]: WebGLUniformLocation | null } }, P:C, θ:C, proj:GPUProjection) {
        const gl = this.r.gl, d = mobCompose(mobOf(P, θ), mobInverse(this.base!))
        gl.uniform2f(p.u.u_ma, d[0][0], d[0][1]); gl.uniform2f(p.u.u_mb, d[1][0], d[1][1])
        gl.uniform2f(p.u.u_mc, d[2][0], d[2][1]); gl.uniform2f(p.u.u_md, d[3][0], d[3][1])
        gl.uniform1i(p.u.u_proj, proj.kind)
        gl.uniform2f(p.u.u_rot, proj.rot[0], proj.rot[1])
        gl.uniform2f(p.u.u_g, proj.g[0], proj.g[1])
        gl.uniform4f(p.u.u_sc, proj.sc[0], proj.sc[1], proj.sc[2], proj.sc[3])
        gl.uniform1f(p.u.u_scale0, proj.scale0)
    }

    destroy() { const gl = this.r.gl; gl.deleteBuffer(this.segBuf); gl.deleteBuffer(this.diskBuf) }
}

// a link's geodesic in the base (bend.ts diskArc: the curvature's circle), sampled
function geodesicPoints(a:Cx, b:Cx, curvature:number) : number[] {
    const A = { re: a[0], im: a[1] }, B = { re: b[0], im: b[1] }
    const arc = diskArc(A, B, curvature)
    if (!arc) return [a[0], a[1], b[0], b[1]]
    const cross = (b[0] - a[0]) * (arc.c.im - a[1]) - (b[1] - a[1]) * (arc.c.re - a[0])
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(2, Math.min(12, Math.round(chord * 60)))
    return [a[0], a[1], ...arcPoints(a[0], a[1], b[0], b[1], arc.r, false, cross >= 0, n)]
}

