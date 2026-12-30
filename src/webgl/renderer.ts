// The WebGL renderer (view.renderer 'webgl', docs/dev/rendering/WEBGL-RENDERER.md): one canvas under
// the tree's svg, one WebGL2 context for the whole layer stack. The layers that can draw
// themselves here (ILayer.drawGL: the background, cells, links, paths, the stem, nodes,
// emoji disks, emojis and the labels of labels-force) do so in their order, every frame; the
// others (the other label layers, the highlight marker, the mouse capture, …) stay in the svg above.
//
// A layer draws into a batch (GLBatch): convex polygons, polylines (the outlines of the
// background and the cells), curves (links, paths, the stem: one instance per line, quadratic
// or circular arc, the strip computed in the vertex shader), disks, gradient disks and
// sprites and texts (bitmaps of the text atlas, text-atlas.ts) in view units (the plane's coordinates, as the svg layers). After a layer, its
// batch is drawn in that order. Widths and radii are view units or screen pixels; colors
// come from the theme's CSS (webgl/styles.ts). Antialiasing in the fragment shaders
// (distance to the segment, the curve's middle line or the circle).

import { StyleResolver, RGBA, Paint } from './styles'
import { CURVE_VS, CURVE_SEGMENTS, CURVE_VERTICES, GPU_DISK_VS } from './gpu-tree'
import { Curve, curveLength } from './path-points'
import { DrawingAtlas, CELL, EXTENT, PER_ROW } from './drawing-atlas'
import { TextAtlas, TextBitmap } from './text-atlas'

export type { RGBA, Paint }

const VS_HEAD = `#version 300 es
precision highp float;
uniform mat3 u_m;          // view units -> clip space
uniform float u_px;        // device pixels per view unit
`
const CLIP = `
uniform int u_clipKind;    // 0 none, 1 circle (u_clip.x = r), 2 rect (u_clip = x0, y0, x1, y1)
uniform vec4 u_clip;
uniform vec2 u_clipRot;    // the clip shape's rotation (cos, sin)
bool outside(vec2 p) {
    if (u_clipKind == 0) return false;
    vec2 q = vec2(p.x * u_clipRot.x + p.y * u_clipRot.y, -p.x * u_clipRot.y + p.y * u_clipRot.x);
    if (u_clipKind == 1) return dot(q, q) > u_clip.x * u_clip.x;
    return q.x < u_clip.x || q.y < u_clip.y || q.x > u_clip.z || q.y > u_clip.w;
}
`
const FS_HEAD = `#version 300 es
precision highp float;
uniform float u_px;
out vec4 o;
` + CLIP

// a segment of a polyline: a capsule (round ends: the joins of a polyline round too)
const SEGMENT_VS = VS_HEAD + `
in vec2 a_corner;
in vec2 a_p0; in vec2 a_p1; in float a_hw; in vec4 a_color;
out vec2 v_p; out vec2 v_p0; out vec2 v_p1; out float v_hw; out vec4 v_color;
void main() {
    vec2 d = a_p1 - a_p0; float len = length(d);
    vec2 dir = len > 1e-12 ? d / len : vec2(1.0, 0.0), nrm = vec2(-dir.y, dir.x);
    float hw = max(a_hw, 0.5 / u_px) + 1.0 / u_px;
    vec2 p = (a_corner.x < 0.0 ? a_p0 - dir * hw : a_p1 + dir * hw) + nrm * a_corner.y * hw;
    v_p = p; v_p0 = a_p0; v_p1 = a_p1; v_hw = a_hw; v_color = a_color;
    gl_Position = vec4((u_m * vec3(p, 1.0)).xy, 0.0, 1.0);
}`
const SEGMENT_FS = FS_HEAD + `
in vec2 v_p; in vec2 v_p0; in vec2 v_p1; in float v_hw; in vec4 v_color;
void main() {
    if (outside(v_p)) discard;
    vec2 pa = v_p - v_p0, ba = v_p1 - v_p0;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-24), 0.0, 1.0);
    float dpx = length(pa - ba * h) * u_px, hwpx = v_hw * u_px;
    float a = clamp(max(hwpx, 0.5) - dpx + 0.5, 0.0, 1.0) * min(1.0, hwpx * 2.0);
    if (a <= 0.0) discard;
    o = vec4(v_color.rgb * v_color.a, v_color.a) * a;
}`

// a curve (gpu-tree.ts CURVE_VS: a strip along it): the distance from its middle line is
// the strip's cross coordinate (v_d), so no join overlaps (half-transparent paths showed
// beads where the capsules of a polyline overlapped, until 2026-12-01)
const CURVE_FS = FS_HEAD + `
in vec2 v_p; in float v_d; in float v_u; in float v_hw; in vec4 v_color;
void main() {
    if (outside(v_p)) discard;
    float dpx = length(vec2(v_u, v_d)) * u_px, hwpx = v_hw * u_px;     // (v_u: the round ends)
    float a = clamp(max(hwpx, 0.5) - dpx + 0.5, 0.0, 1.0) * min(1.0, hwpx * 2.0);
    if (a <= 0.0) discard;
    o = vec4(v_color.rgb * v_color.a, v_color.a) * a;
}`

// a group laid over the canvas once with its opacity (beginGroup / endGroup): the texture
// it was drawn into, premultiplied, times the opacity
const COMPOSITE_VS = `#version 300 es
precision highp float;
in vec2 a_corner;
out vec2 v_uv;
void main() { v_uv = a_corner * 0.5 + 0.5; gl_Position = vec4(a_corner, 0.0, 1.0); }`
const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex; uniform float u_opacity;
out vec4 o;
void main() { o = texture(u_tex, v_uv) * u_opacity; }`

// a disk with a stroke (centered on the radius, as in svg); a_dash: the stroke in that many
// dashes around the circle, each as long as its gap (0: a whole line)
const DISK_VS = VS_HEAD + `
in vec2 a_corner;
in vec2 a_c; in float a_r; in vec4 a_fill; in vec4 a_stroke; in float a_sw; in float a_dash;
out vec2 v_p; out vec2 v_c; out float v_r; out vec4 v_fill; out vec4 v_stroke; out float v_sw; out float v_dash;
void main() {
    float e = a_r + a_sw * 0.5 + 1.5 / u_px;
    vec2 p = a_c + a_corner * e;
    v_p = p; v_c = a_c; v_r = a_r; v_fill = a_fill; v_stroke = a_stroke; v_sw = a_sw; v_dash = a_dash;
    gl_Position = vec4((u_m * vec3(p, 1.0)).xy, 0.0, 1.0);
}`
const DISK_FS = FS_HEAD + `
in vec2 v_p; in vec2 v_c; in float v_r; in vec4 v_fill; in vec4 v_stroke; in float v_sw; in float v_dash;
void main() {
    if (outside(v_p)) discard;
    float d = length(v_p - v_c) * u_px, r = v_r * u_px, sw = v_sw * u_px;
    float fa = clamp(r - d + 0.5, 0.0, 1.0) * v_fill.a;
    float sa = sw > 0.0 ? clamp(max(sw * 0.5, 0.5) - abs(d - r) + 0.5, 0.0, 1.0) * min(1.0, sw) * v_stroke.a : 0.0;
    if (v_dash > 0.0 && sa > 0.0) {
        // where along its dash and gap (the dash from .25 to .75), and how far inside the dash (px)
        float t = fract(atan(v_p.y - v_c.y, v_p.x - v_c.x) * v_dash / 6.2831853 + 0.25);
        sa *= clamp((0.25 - abs(t - 0.5)) * 6.2831853 * r / v_dash + 0.5, 0.0, 1.0);
    }
    vec4 f = vec4(v_fill.rgb * fa, fa), s = vec4(v_stroke.rgb * sa, sa);
    o = s + f * (1.0 - sa);
    if (o.a <= 0.0) discard;
}`

// a node with a drawing (layers/node-drawings.ts): its shape, from the drawings' distance
// texture (drawing-atlas.ts; a_draw.x < 0: the disk), filled and stroked as the disk, and a
// symbol painted into it (a_draw.y < 0: none) in its own color, faded out below a few pixels
const MARK_VS = VS_HEAD + `
in vec2 a_corner;
in vec2 a_c; in float a_r; in vec4 a_fill; in vec4 a_stroke; in float a_sw; in vec2 a_draw; in vec4 a_sym;
out vec2 v_p; out vec2 v_c; out float v_r; out vec4 v_fill; out vec4 v_stroke; out float v_sw; out vec2 v_draw; out vec4 v_sym;
void main() {
    float e = a_r * ${EXTENT.toFixed(2)} + a_sw * 0.5 + 1.5 / u_px;
    vec2 p = a_c + a_corner * e;
    v_p = p; v_c = a_c; v_r = a_r; v_fill = a_fill; v_stroke = a_stroke; v_sw = a_sw; v_draw = a_draw; v_sym = a_sym;
    gl_Position = vec4((u_m * vec3(p, 1.0)).xy, 0.0, 1.0);
}`
const MARK_FS = FS_HEAD + `
in vec2 v_p; in vec2 v_c; in float v_r; in vec4 v_fill; in vec4 v_stroke; in float v_sw; in vec2 v_draw; in vec4 v_sym;
uniform sampler2D u_tex;
uniform vec2 u_cells;      // cells per row, rows
// the signed distance of the drawing in cell i at q (its units)
float sdf(float i, vec2 q) {
    vec2 cell = vec2(mod(i, u_cells.x), floor(i / u_cells.x));
    vec2 t = clamp(q / ${EXTENT.toFixed(2)} * 0.5 + 0.5, 0.5 / ${CELL}.0, 1.0 - 0.5 / ${CELL}.0);
    return texture(u_tex, (cell + t) / u_cells).r;
}
void main() {
    if (outside(v_p)) discard;
    vec2 q = (v_p - v_c) / v_r;
    float r = v_r * u_px, sw = v_sw * u_px;
    float d = (v_draw.x < 0.0 ? length(q) - 1.0 : sdf(v_draw.x, q)) * r;
    float fa = clamp(0.5 - d, 0.0, 1.0) * v_fill.a;
    float sa = sw > 0.0 ? clamp(max(sw * 0.5, 0.5) - abs(d) + 0.5, 0.0, 1.0) * min(1.0, sw) * v_stroke.a : 0.0;
    vec4 f = vec4(v_fill.rgb * fa, fa), s = vec4(v_stroke.rgb * sa, sa);
    if (v_draw.y >= 0.0) {
        float ya = clamp(0.5 - sdf(v_draw.y, q) * r, 0.0, 1.0) * clamp((r - 2.0) * 0.5, 0.0, 1.0) * v_sym.a;
        f = vec4(v_sym.rgb * ya, ya) + f * (1.0 - ya);
    }
    o = s + f * (1.0 - sa);
    if (o.a <= 0.0) discard;
}`

// convex polygons (triangle fans, flattened): per-vertex color, no antialiasing
const POLY_VS = VS_HEAD + `
in vec2 a_p; in vec4 a_color;
out vec2 v_p; out vec4 v_color;
void main() { v_p = a_p; v_color = a_color; gl_Position = vec4((u_m * vec3(a_p, 1.0)).xy, 0.0, 1.0); }`
const POLY_FS = FS_HEAD + `
in vec2 v_p; in vec4 v_color;
void main() { if (outside(v_p)) discard; o = vec4(v_color.rgb * v_color.a, v_color.a); }`

// a disk filled with a radial gradient (the background), up to 6 stops
const GRAD_VS = VS_HEAD + `
in vec2 a_corner;
uniform vec3 u_disk;       // center x, y, radius
out vec2 v_p;
void main() { v_p = u_disk.xy + a_corner * (u_disk.z + 1.5 / u_px); gl_Position = vec4((u_m * vec3(v_p, 1.0)).xy, 0.0, 1.0); }`
const GRAD_FS = FS_HEAD + `
in vec2 v_p;
uniform vec3 u_disk;
uniform int u_n; uniform float u_off[6]; uniform vec4 u_col[6];
void main() {
    float d = length(v_p - u_disk.xy), t = d / u_disk.z;
    vec4 c = u_col[0];
    for (int i = 1; i < 6; i++) { if (i >= u_n) break; if (t > u_off[i - 1]) c = mix(u_col[i - 1], u_col[i], clamp((t - u_off[i - 1]) / max(u_off[i] - u_off[i - 1], 1e-6), 0.0, 1.0)); }
    float a = clamp((u_disk.z - d) * u_px + 0.5, 0.0, 1.0) * c.a;
    if (a <= 0.0) discard;
    o = vec4(c.rgb * a, a);
}`

// an image (an emoji's bitmap) on a quad, with an opacity
const SPRITE_VS = VS_HEAD + `
in vec2 a_corner;
in vec4 a_rect;            // x, y, w, h (view units)
in float a_alpha;
out vec2 v_uv; out vec2 v_p; out float v_a;
void main() {
    vec2 uv = a_corner * 0.5 + 0.5;
    v_uv = uv; v_p = a_rect.xy + uv * a_rect.zw; v_a = a_alpha;
    gl_Position = vec4((u_m * vec3(v_p, 1.0)).xy, 0.0, 1.0);
}`
const SPRITE_FS = FS_HEAD + `
in vec2 v_uv; in vec2 v_p; in float v_a;
uniform sampler2D u_tex;
void main() { if (outside(v_p)) discard; o = texture(u_tex, v_uv) * v_a; if (o.a <= 0.0) discard; }`
/** Floats per disk (GLBatch.disks). */
const DISK_STRIDE = 13
/** Floats per sprite (GLBatch.sprites). */
const SPRITE_STRIDE = 5

// a text's bitmap (text-atlas.ts) on a quad: its place in the atlas' page and an opacity
const TEXT_VS = VS_HEAD + `
in vec2 a_corner;
in vec4 a_rect;            // x, y, w, h (view units)
in vec4 a_uv;              // u0, v0, u1, v1 (the page)
in float a_alpha;
uniform vec2 u_res;        // the canvas (device pixels)
out vec2 v_uv; out vec2 v_p; out float v_a;
void main() {
    vec2 t = a_corner * 0.5 + 0.5;
    v_uv = mix(a_uv.xy, a_uv.zw, t); v_p = a_rect.xy + t * a_rect.zw; v_a = a_alpha;
    // the quad's corner on a whole device pixel: a bitmap drawn at its own size stays sharp
    vec2 c0 = ((u_m * vec3(a_rect.xy, 1.0)).xy * 0.5 + 0.5) * u_res;
    vec2 snap = (floor(c0 + 0.5) - c0) / u_res * 2.0;
    gl_Position = vec4((u_m * vec3(v_p, 1.0)).xy + snap, 0.0, 1.0);
}`
const TEXT_FS = FS_HEAD + `
in vec2 v_uv; in vec2 v_p; in float v_a;
uniform sampler2D u_tex;
void main() { if (outside(v_p)) discard; o = texture(u_tex, v_uv) * v_a; if (o.a <= 0.0) discard; }`
/** Floats per text quad (GLBatch.texts). */
const TEXT_STRIDE = 9

export type Program = { p:WebGLProgram, u:{ [name:string]: WebGLUniformLocation | null }, a:{ [name:string]: number } }

/** Floats per curve instance (GLBatch.curves, the GPU tree's links). */
export const CURVE_STRIDE = 13
/** Floats per node with a drawing (GLBatch.marks). */
const MARK_STRIDE = 18

/**
 * A growing Float32Array: the batch's data, written in place and uploaded as a view, the
 * array kept between frames (until 2026-12-02 the batch pushed into number[] and copied
 * them into a new Float32Array on every draw: ~150 000 numbers per frame for the cells
 * of the Tree of Life, and as much garbage).
 */
export class FloatList
{
    data = new Float32Array(4096)
    length = 0
    clear() { this.length = 0 }
    /** Room for k more floats; returns the index to write at (the caller sets length). */
    reserve(k:number) : number {
        const need = this.length + k
        if (need > this.data.length) {
            let n = this.data.length * 2
            while (n < need) n *= 2
            const d = new Float32Array(n)
            d.set(this.data.subarray(0, this.length))
            this.data = d
        }
        return this.length
    }
    /** The written part (for gl.bufferData: uploaded without a copy). */
    get view() : Float32Array { return this.data.subarray(0, this.length) }
}

/** What a layer draws into, in view units (GLBatch.px: view units per css pixel). */
export class GLBatch
{
    polys = new FloatList()         // x, y, r, g, b, a per vertex (triangles)
    segs = new FloatList()          // x0, y0, x1, y1, hw, r, g, b, a
    curves = new FloatList()        // ax, ay, bx, by, cx, cy, sweep, segments, hw, r, g, b, a (CURVE_STRIDE)
    disks = new FloatList()         // x, y, r, fill rgba, stroke rgba, sw
    marks = new FloatList()         // x, y, r, fill rgba, stroke rgba, sw, shape cell, symbol cell, symbol rgba (MARK_STRIDE)
    grads:{ x:number, y:number, r:number, stops:{ offset:number, color:RGBA }[] }[] = []
    sprites = new Map<string, FloatList>()   // href -> x, y, w, h per sprite (the lists kept, emptied per frame)
    texts:FloatList[] = []                  // per page of the text atlas: x, y, w, h, u0, v0, u1, v1, opacity (TEXT_STRIDE)
    /** The texts' bitmaps (text-atlas.ts), kept between frames; null until the renderer made it. */
    textAtlas:TextAtlas | null = null
    /** The nodes' drawings (shapes and symbols) as distance fields, kept between frames. */
    readonly atlas = new DrawingAtlas()
    /** view units per css pixel (for widths given in pixels) */
    unitPerPx = 1

    clear() { this.polys.clear(); this.segs.clear(); this.curves.clear(); this.disks.clear(); this.marks.clear(); this.grads.length = 0; for (const l of this.sprites.values()) l.clear(); for (const l of this.texts) l.clear() }
    /** Nothing to draw (a group with an opacity then needs no texture: layerstack.ts). */
    get empty() : boolean {
        if (this.polys.length || this.segs.length || this.curves.length || this.disks.length || this.marks.length || this.grads.length) return false
        for (const l of this.sprites.values()) if (l.length) return false
        for (const l of this.texts) if (l.length) return false
        return true
    }

    // a triangle fan of n points: x(i), y(i) give the i-th point
    private fan(n:number, x:(i:number)=> number, y:(i:number)=> number, c:RGBA) {
        const L = this.polys, r = c[0], g = c[1], b = c[2], a = c[3]
        let k = L.reserve(18 * (n - 2))
        const d = L.data, x0 = x(0), y0 = y(0)
        for (let i = 1; i < n - 1; i++) {
            d[k++] = x0; d[k++] = y0; d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
            d[k++] = x(i); d[k++] = y(i); d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
            d[k++] = x(i + 1); d[k++] = y(i + 1); d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
        }
        L.length = k
    }
    // the segments of a polyline of n points
    private strip(n:number, x:(i:number)=> number, y:(i:number)=> number, hw:number, c:RGBA, closed:boolean) {
        const L = this.segs, r = c[0], g = c[1], b = c[2], a = c[3]
        let k = L.reserve(9 * (n - 1 + (closed ? 1 : 0)))
        const d = L.data
        for (let i = 0; i < n - 1; i++) {
            d[k++] = x(i); d[k++] = y(i); d[k++] = x(i + 1); d[k++] = y(i + 1); d[k++] = hw; d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
        }
        if (closed) { d[k++] = x(n - 1); d[k++] = y(n - 1); d[k++] = x(0); d[k++] = y(0); d[k++] = hw; d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a }
        L.length = k
    }

    /** A convex polygon (x0, y0, x1, y1, …); points: how many of them (default: all of pts; a buffer filled in part). */
    polygon(pts:ArrayLike<number>, c:RGBA, points = pts.length / 2) {
        if (!c || points < 3) return
        // (the fan written out: no closure per polygon, the cells of a frame)
        const L = this.polys, r = c[0], g = c[1], b = c[2], a = c[3]
        let k = L.reserve(18 * (points - 2))
        const d = L.data, x0 = pts[0], y0 = pts[1]
        for (let i = 1; i < points - 1; i++) {
            d[k++] = x0; d[k++] = y0; d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
            d[k++] = pts[2 * i]; d[k++] = pts[2 * i + 1]; d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
            d[k++] = pts[2 * i + 2]; d[k++] = pts[2 * i + 3]; d[k++] = r; d[k++] = g; d[k++] = b; d[k++] = a
        }
        L.length = k
    }
    /**
     * A rectangle with rounded corners (radii rx, ry), filled and with a line of width sw (px:
     * in css pixels) around it; opacity multiplies both colors.
     */
    roundRect(x:number, y:number, w:number, h:number, rx:number, ry:number, fill:RGBA, stroke:RGBA, sw:number, px:boolean, opacity = 1) {
        if (!(w > 0) || !(h > 0) || !(opacity > 0)) return
        rx = Math.max(0, Math.min(rx, w / 2)); ry = Math.max(0, Math.min(ry, h / 2))
        const n = rx > 0 && ry > 0 ? 6 : 1, pts = new Float32Array(8 * n)
        const corners = [[x + w - rx, y + ry, -1], [x + w - rx, y + h - ry, 0], [x + rx, y + h - ry, 1], [x + rx, y + ry, 2]]
        let k = 0
        for (const [cx, cy, q] of corners)
            for (let i = 0; i < n; i++) {
                const a = (q + i / Math.max(1, n - 1)) * Math.PI / 2
                pts[k++] = cx + rx * Math.cos(a); pts[k++] = cy + ry * Math.sin(a)
            }
        const fade = (c:RGBA) : RGBA => c && opacity < 1 ? [c[0], c[1], c[2], c[3] * opacity] : c
        this.polygon(pts, fade(fill))
        if (stroke && sw > 0) this.polyline(pts, sw, px, fade(stroke), true)
    }
    /** A convex polygon given as [x, y] pairs (a voronoi cell: no copy into a flat array). */
    polygonPairs(pts:ArrayLike<[number, number]>, c:RGBA) {
        if (!c || pts.length < 3) return
        this.fan(pts.length, i=> pts[i][0], i=> pts[i][1], c)
    }
    /** A polyline (x0, y0, x1, y1, …) of this width (px: in css pixels, else view units). */
    polyline(pts:ArrayLike<number>, width:number, px:boolean, c:RGBA, closed = false, points = pts.length / 2) {
        if (!c || !(width > 0) || points < 2) return
        this.strip(points, i=> pts[2 * i], i=> pts[2 * i + 1], (px ? width * this.unitPerPx : width) / 2, c, closed)
    }
    /** A polyline given as [x, y] pairs. */
    polylinePairs(pts:ArrayLike<[number, number]>, width:number, px:boolean, c:RGBA, closed = false) {
        if (!c || !(width > 0) || pts.length < 2) return
        this.strip(pts.length, i=> pts[i][0], i=> pts[i][1], (px ? width * this.unitPerPx : width) / 2, c, closed)
    }
    /**
     * A curve (path-points.ts Curve: a line, a quadratic, a circular arc) of this width
     * (px: in css pixels, else view units): one instance, the strip computed in the vertex
     * shader with a point every ~6 px of its length (1 to CURVE_SEGMENTS).
     */
    curve(k:Curve, width:number, px:boolean, c:RGBA) {
        if (!c || !(width > 0)) return
        const hw = (px ? width * this.unitPerPx : width) / 2
        const n = k[6] === 0 && k[4] === (k[0] + k[2]) / 2 && k[5] === (k[1] + k[3]) / 2 ? 1
                : Math.max(1, Math.min(CURVE_SEGMENTS, Math.round(curveLength(k) / this.unitPerPx / 6)))
        const L = this.curves, d = L.data, i = L.reserve(CURVE_STRIDE)
        d[i] = k[0]; d[i+1] = k[1]; d[i+2] = k[2]; d[i+3] = k[3]; d[i+4] = k[4]; d[i+5] = k[5]; d[i+6] = k[6]
        d[i+7] = n; d[i+8] = hw; d[i+9] = c[0]; d[i+10] = c[1]; d[i+11] = c[2]; d[i+12] = c[3]
        L.length = i + CURVE_STRIDE
    }
    /**
     * The disk arc from a to b for a curvature (projection/bend.ts diskArc, path-points.ts
     * geodesicCurve: the same circle and sweep), written into the batch without an object:
     * a link per visible node and frame (until 2026-12-05 twelve objects, two atan2 and
     * three Math.hypot per link).
     */
    arc(ax:number, ay:number, bx:number, by:number, curvature:number, width:number, px:boolean, c:RGBA) {
        if (!c || !(width > 0)) return
        const hw = (px ? width * this.unitPerPx : width) / 2
        // a line: the curve's control point the chord's middle, no sweep, one segment
        let cx = (ax + bx) / 2, cy = (ay + by) / 2, sweep = 0, n = 1
        if (curvature !== 0) {
            // the circle through a and b on which the origin has the power 1 / curvature
            const p = 1 / curvature, A = ax * ax + ay * ay, B = bx * bx + by * by, d2 = 2 * (ax * by - bx * ay)
            const ox = -(ay * (p + B) - by * (p + A)) / d2, oy = (ax * (p + B) - bx * (p + A)) / d2
            const ux = ax - ox, uy = ay - oy, r = Math.sqrt(ux * ux + uy * uy)
            const mx = cx - ox, my = cy - oy
            if (isFinite(r) && r <= 1000 && mx * mx + my * my >= 1e-24) {       // else (nearly) straight
                const vx = bx - ox, vy = by - oy
                sweep = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
                if (sweep !== 0) {
                    cx = ox; cy = oy
                    n = Math.max(1, Math.min(CURVE_SEGMENTS, Math.round(r * Math.abs(sweep) / this.unitPerPx / 6)))
                }
            }
        }
        const L = this.curves, i = L.reserve(CURVE_STRIDE), d = L.data
        d[i] = ax; d[i+1] = ay; d[i+2] = bx; d[i+3] = by; d[i+4] = cx; d[i+5] = cy; d[i+6] = sweep
        d[i+7] = n; d[i+8] = hw; d[i+9] = c[0]; d[i+10] = c[1]; d[i+11] = c[2]; d[i+12] = c[3]
        L.length = i + CURVE_STRIDE
    }
    /** A disk with radius r (view units) and a stroke (width sw, px: in css pixels; dashes: the stroke in that many dashes, 0 a whole line). */
    disk(x:number, y:number, r:number, fill:RGBA, stroke:RGBA, sw:number, px = false, dashes = 0) {
        if (!(r > 0) || (!fill && !stroke)) return
        const L = this.disks, i = L.reserve(DISK_STRIDE)
        const d = L.data
        d[i] = x; d[i+1] = y; d[i+2] = r
        if (fill) { d[i+3] = fill[0]; d[i+4] = fill[1]; d[i+5] = fill[2]; d[i+6] = fill[3] } else { d[i+3] = 0; d[i+4] = 0; d[i+5] = 0; d[i+6] = 0 }
        if (stroke) { d[i+7] = stroke[0]; d[i+8] = stroke[1]; d[i+9] = stroke[2]; d[i+10] = stroke[3]; d[i+11] = px ? sw * this.unitPerPx : sw }
        else { d[i+7] = 0; d[i+8] = 0; d[i+9] = 0; d[i+10] = 0; d[i+11] = 0 }
        d[i+12] = dashes
        L.length = i + DISK_STRIDE
    }
    /**
     * A node with a drawing: as disk, with the shape's and the symbol's cell of the atlas
     * (-1: the disk, no symbol) and the symbol's color.
     */
    mark(x:number, y:number, r:number, fill:RGBA, stroke:RGBA, sw:number, px:boolean, shape:number, symbol:number, sym:RGBA) {
        if (!(r > 0) || (!fill && !stroke && !sym)) return
        const L = this.marks, i = L.reserve(MARK_STRIDE)
        const d = L.data
        d[i] = x; d[i+1] = y; d[i+2] = r
        if (fill) { d[i+3] = fill[0]; d[i+4] = fill[1]; d[i+5] = fill[2]; d[i+6] = fill[3] } else { d[i+3] = 0; d[i+4] = 0; d[i+5] = 0; d[i+6] = 0 }
        if (stroke) { d[i+7] = stroke[0]; d[i+8] = stroke[1]; d[i+9] = stroke[2]; d[i+10] = stroke[3]; d[i+11] = px ? sw * this.unitPerPx : sw }
        else { d[i+7] = 0; d[i+8] = 0; d[i+9] = 0; d[i+10] = 0; d[i+11] = 0 }
        d[i+12] = shape; d[i+13] = sym ? symbol : -1
        if (sym) { d[i+14] = sym[0]; d[i+15] = sym[1]; d[i+16] = sym[2]; d[i+17] = sym[3] } else { d[i+14] = 0; d[i+15] = 0; d[i+16] = 0; d[i+17] = 0 }
        L.length = i + MARK_STRIDE
    }
    /** A circle's line in dashes, dash and gap each about this long (px; whole pairs around the circle), of this width (px: in css pixels). */
    dashedCircle(x:number, y:number, r:number, dash:number, width:number, px:boolean, c:RGBA) {
        if (c && dash > 0) this.disk(x, y, r, null, c, width, px, Math.max(3, Math.round(Math.PI * r / (dash * this.unitPerPx))))
    }
    /** A disk filled with a radial gradient (stops: offset 0..1 of the radius). */
    gradientDisk(x:number, y:number, r:number, stops:{ offset:number, color:RGBA }[]) {
        if (r > 0 && stops.length) this.grads.push({ x, y, r, stops: stops.slice(0, 6) })
    }
    /** An image at x, y (top left) with w, h (view units), with an opacity (an icon fading in or out). */
    sprite(href:string, x:number, y:number, w:number, h:number, opacity = 1) {
        if (!href || !(w > 0) || !(h > 0) || !(opacity > 0)) return
        let list = this.sprites.get(href)
        if (!list) this.sprites.set(href, list = new FloatList())
        const i = list.reserve(SPRITE_STRIDE), d = list.data
        d[i] = x; d[i+1] = y; d[i+2] = w; d[i+3] = h; d[i+4] = opacity
        list.length = i + SPRITE_STRIDE
    }
}

/**
 * A text's bitmap (TextAtlas.get) with its origin at x, y, scaled by k (view units per
 * device pixel of the bitmap), with an opacity.
 */
export function textQuad(b:GLBatch, t:TextBitmap, x:number, y:number, k:number, opacity:number) {
    if (!(opacity > 0) || !(k > 0)) return
    const list = b.texts[t.page] || (b.texts[t.page] = new FloatList())
    const i = list.reserve(TEXT_STRIDE), d = list.data
    d[i] = x + t.x * k; d[i+1] = y + t.y * k; d[i+2] = t.w * k; d[i+3] = t.h * k
    d[i+4] = t.u0; d[i+5] = t.v0; d[i+6] = t.u1; d[i+7] = t.v1; d[i+8] = opacity
    list.length = i + TEXT_STRIDE
}

export interface ClipShape { kind:0 | 1 | 2, shape:[number, number, number, number], cos:number, sin:number }

/** One canvas, one context: the frame's layers drawn in order. */
export class WebGLRenderer
{
    readonly canvas:HTMLCanvasElement
    readonly gl:WebGL2RenderingContext
    readonly styles = new StyleResolver()
    readonly batch = new GLBatch()
    private progs:{ [k:string]: Program } = {}
    private corner:WebGLBuffer
    private buf:WebGLBuffer
    private vaos:{ [k:string]: WebGLVertexArrayObject } = {}
    private m = new Float32Array(9)
    private px = 1                 // device pixels per view unit
    private textures = new Map<string, { tex:WebGLTexture | null, ready:boolean }>()
    private sized = false
    // the group being drawn into the texture (beginGroup): its opacity; null: none
    private groupOpacity:number | null = null
    private fbo:WebGLFramebuffer | null = null
    private fboTex:WebGLTexture | null = null
    private fboSize:[number, number] = [0, 0]
    private resize:ResizeObserver | null = null
    /** called when something arrived that needs a frame (an image loaded) */
    onNeedsFrame: ()=> void = ()=> {}
    /**
     * called when the renderer has to be built again, every WebGL object of it gone with a
     * lost context: when the browser gave the context back (webglcontextrestored), and when
     * the page is visible again with the context still lost (a browser that never gives it
     * back). The caller builds a new renderer.
     */
    onNeedsRebuild: ()=> void = ()=> {}
    // the page visible again (a phone unlocked, the tab shown) with the context still lost
    private visible = ()=> { if (!this.destroyed && document.visibilityState === 'visible' && this.gl.isContextLost()) this.onNeedsRebuild() }

    /**
     * The svg's viewBox or transform changed without the canvas changing size (api.resumeResize
     * after a held resize): the matrix from the plane to the canvas again in the next frame.
     */
    viewChanged() { this.sized = false }

    /** null when WebGL2 is not available or its context is lost from the start (the caller uses the svg layers then). */
    static create(container:HTMLElement, before:Element) : WebGLRenderer | null {
        const canvas = document.createElement('canvas')
        const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true, preserveDrawingBuffer: false })
        if (!gl || gl.isContextLost()) return null
        return new WebGLRenderer(container, before, canvas, gl)
    }

    private constructor(container:HTMLElement, before:Element, canvas:HTMLCanvasElement, gl:WebGL2RenderingContext) {
        this.canvas = canvas
        this.gl = gl
        canvas.className = 'hypertree-webgl'
        Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' })
        container.insertBefore(canvas, before)
        // the context lost: a phone takes it from a page in the background when it needs the
        // GPU's memory. The browser gives it back (webglcontextrestored) only when the loss's
        // default is prevented; until 2026-12-11 it was not, and the tree stayed away until the
        // page was loaded again. Not for the loss destroy() causes itself. A browser that never
        // gives it back: built again when the page is visible again.
        canvas.addEventListener('webglcontextlost', e=> { if (!this.destroyed) e.preventDefault() })
        canvas.addEventListener('webglcontextrestored', ()=> { if (!this.destroyed) this.onNeedsRebuild() })
        document.addEventListener('visibilitychange', this.visible)
        // the svg above the canvas (a positioned element paints over a static one): a svg no
        // stylesheet positions is positioned here. Looked at again whenever the stylesheets
        // changed or one has loaded (restyle below): one that positions the svg can arrive
        // after the renderer was made (a page's CSS still loading), and the inline position
        // would stay over it. Until 2026-12-29 it did: the svg then lay in its parent's content
        // box for good, not where the stylesheet puts it.
        const svg = this.svg = before as HTMLElement
        const raiseSvg = ()=> {
            if (!svg.style) return
            const was = svg.style.position
            if (this.raised) svg.style.position = ''
            this.raised = !svg.style.position && getComputedStyle(svg).position === 'static'
            if (this.raised) svg.style.position = 'relative'
            // (the svg's box can be another one now: the canvas's matrix follows it)
            if (svg.style.position !== was) this.viewChanged()
        }
        raiseSvg()
        if (typeof ResizeObserver !== 'undefined') { this.resize = new ResizeObserver(()=> { this.sized = false; this.onNeedsFrame() }); this.resize.observe(canvas) }
        this.progs.seg = this.program(SEGMENT_VS, SEGMENT_FS)
        this.progs.disk = this.program(DISK_VS, DISK_FS)
        this.progs.mark = this.program(MARK_VS, MARK_FS)
        this.progs.poly = this.program(POLY_VS, POLY_FS)
        this.progs.grad = this.program(GRAD_VS, GRAD_FS)
        this.progs.sprite = this.program(SPRITE_VS, SPRITE_FS)
        this.progs.text = this.program(TEXT_VS, TEXT_FS)
        this.batch.textAtlas = new TextAtlas(gl)
        // the links and paths, also of the tree on the GPU (gpu-tree.ts: the Möbius map and
        // the projection in the shader)
        this.progs.curve = this.program(CURVE_VS, CURVE_FS)
        // the tree on the GPU (view.webgl.nodes 'all', gpu-tree.ts): its node disks
        this.progs.gdisk = this.program(GPU_DISK_VS, DISK_FS)
        this.progs.composite = this.program(COMPOSITE_VS, COMPOSITE_FS)
        this.corner = gl.createBuffer()!
        gl.bindBuffer(gl.ARRAY_BUFFER, this.corner)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
        this.buf = gl.createBuffer()!
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        // the theme changed (a stylesheet added, removed or replaced, an attribute of <html>:
        // a class, a data attribute, any other a stylesheet may select by): the colors again,
        // once every stylesheet has loaded, in the next frame, so the canvas changes in the
        // same frame as the svg (until 2026-12-03 a fixed 60 ms later: the canvas showed the
        // colors of no theme or of the old one while the new stylesheet loaded; until
        // 2026-12-29 only `class` and `data-theme` of <html> were watched: what the CSS made
        // of another attribute stayed as it was first read)
        const restyle = ()=> {
            if (this.destroyed) return
            const loading = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'))
                .filter(l=> !l.sheet && !l.disabled)
            if (loading.length) { for (const l of loading) l.addEventListener('load', restyle, { once: true }); return }
            raiseSvg()
            this.styles.clear()
            this.onNeedsFrame()
        }
        this.themeObserver = new MutationObserver(restyle)
        this.themeObserver.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'disabled', 'media'] })
        this.themeObserver.observe(document.documentElement, { attributes: true })
        // and every stylesheet that has loaded, whenever: no mutation tells of one that was
        // loading when the renderer was made, and a link whose href was changed keeps its old
        // sheet object while the new file loads (it looks loaded and is not applied; an
        // application that sets its theme's href at the start). The load event does not
        // bubble: heard while it is captured.
        this.sheetLoaded = (e:Event)=> { const t = e.target as Element; if (t && t.matches && t.matches('link[rel~="stylesheet"]')) restyle() }
        document.addEventListener('load', this.sheetLoaded, true)
    }
    private themeObserver : MutationObserver
    private sheetLoaded : (e:Event)=> void
    private raised = false                      // the svg's inline position is this renderer's (raiseSvg)
    private svg : HTMLElement
    private destroyed = false

    destroy() {
        this.destroyed = true
        this.themeObserver.disconnect()
        document.removeEventListener('load', this.sheetLoaded, true)
        // (the svg's position given back: a renderer made later decides anew)
        if (this.raised && this.svg.style) { this.svg.style.position = ''; this.raised = false }
        if (this.resize) this.resize.disconnect()
        document.removeEventListener('visibilitychange', this.visible)
        // (a context lost already, never given back: nothing to lose)
        const lose = this.gl.isContextLost() ? null : this.gl.getExtension('WEBGL_lose_context')
        if (lose) lose.loseContext()
        this.canvas.remove()
    }

    private program(vs:string, fs:string) : Program {
        const gl = this.gl
        const sh = (type:number, src:string)=> {
            const s = gl.createShader(type)!
            gl.shaderSource(s, src); gl.compileShader(s)
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('d3-hypertree webgl: ' + gl.getShaderInfoLog(s))
            return s
        }
        const p = gl.createProgram()!
        gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p)
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('d3-hypertree webgl: ' + gl.getProgramInfoLog(p))
        const u:Program['u'] = {}, a:Program['a'] = {}
        for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i)!.name.replace(/\[0\]$/, ''); u[n] = gl.getUniformLocation(p, n) }
        for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i++) { const n = gl.getActiveAttrib(p, i)!.name; a[n] = gl.getAttribLocation(p, n) }
        return { p, u, a }
    }

    /**
     * A frame starts: the canvas sized to its element, the matrix from the plane's
     * coordinates (group: an element in the plane, e.g. a layer's group) to the canvas,
     * cleared. Returns false when there is nothing to draw on (no size).
     */
    begin(group:SVGGraphicsElement) : boolean {
        const gl = this.gl, c = this.canvas
        const dpr = window.devicePixelRatio || 1
        if (!this.sized) {
            const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr))
            if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
            this.sized = true
            const ctm = group.getScreenCTM(), r = c.getBoundingClientRect()
            if (!ctm || !r.width || !r.height) { this.sized = false; return false }
            // view units -> css px of the canvas -> clip space
            const W = r.width, H = r.height
            const a = ctm.a, b = ctm.b, cc = ctm.c, d = ctm.d, e = ctm.e - r.left, f = ctm.f - r.top
            this.m.set([2 * a / W, -2 * b / H, 0, 2 * cc / W, -2 * d / H, 0, 2 * e / W - 1, 1 - 2 * f / H, 1])
            const unitPx = Math.sqrt(Math.abs(a * d - b * cc))     // css px per view unit
            this.px = unitPx * dpr
            this.batch.unitPerPx = 1 / unitPx
        }
        gl.viewport(0, 0, c.width, c.height)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        return true
    }

    /**
     * A group with an opacity below 1 (StyleResolver.groupOpacity) starts: what is drawn
     * until endGroup goes into a texture of the canvas's size, which endGroup lays over the
     * canvas once with the opacity, as svg composites a group with CSS opacity. Overlapping
     * elements in it (the round ends of a path's links at a node) do not add up then: drawn
     * one by one with .3 each they made darker spots (2026-12-01). Opacity 1, or a group
     * already open: drawn directly (false).
     */
    beginGroup(opacity:number) : boolean {
        if (!(opacity < 1) || this.groupOpacity !== null) return false
        const gl = this.gl, w = this.canvas.width, h = this.canvas.height
        if (!this.fbo || this.fboSize[0] !== w || this.fboSize[1] !== h) {
            if (!this.fbo) { this.fbo = gl.createFramebuffer()!; this.fboTex = gl.createTexture()! }
            gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
            for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
                gl.texParameteri(gl.TEXTURE_2D, p, v)
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0)
            this.fboSize = [w, h]
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
        gl.viewport(0, 0, w, h)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        this.groupOpacity = opacity
        return true
    }
    /**
     * Ends the group of beginGroup without laying it over the canvas: what was drawn into
     * its texture is dropped (the warm-up behind the loading screen, layerstack.ts drawGL:
     * the programs, buffers and the texture are used once, nothing shows).
     */
    abortGroup() {
        if (this.groupOpacity === null) return
        const gl = this.gl
        this.groupOpacity = null
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    }
    /** The group of beginGroup laid over the canvas with its opacity. */
    endGroup() {
        if (this.groupOpacity === null) return
        const gl = this.gl, p = this.progs.composite, o = this.groupOpacity
        this.groupOpacity = null
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, this.canvas.width, this.canvas.height)
        gl.useProgram(p.p)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
        gl.uniform1i(p.u.u_tex, 0)
        gl.uniform1f(p.u.u_opacity, o)
        gl.bindVertexArray(this.vao('composite', p, ()=> this.cornerAttr(p, 0)))
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        gl.bindVertexArray(null)
    }

    /** The batch drawn (a layer's) and emptied; clip: the plane's clip shape for it. */
    flush(clip:ClipShape | null) {
        const gl = this.gl, b = this.batch
        if (b.polys.length) this.draw('poly', b.polys, 6, clip, (p)=> { this.attr(p, 'a_p', 2, 24, 0, 0); this.attr(p, 'a_color', 4, 24, 8, 0) }, ()=> gl.drawArrays(gl.TRIANGLES, 0, b.polys.length / 6))
        if (b.segs.length) this.draw('seg', b.segs, 9, clip, (p)=> { this.cornerAttr(p); this.attr(p, 'a_p0', 2, 36, 0, 1); this.attr(p, 'a_p1', 2, 36, 8, 1); this.attr(p, 'a_hw', 1, 36, 16, 1); this.attr(p, 'a_color', 4, 36, 20, 1) },
                                     ()=> gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.segs.length / 9))
        if (b.curves.length) this.draw('curve', b.curves, CURVE_STRIDE, clip, (p)=> this.curveAttrs(p, this.buf),
                                       ()=> { this.identityMap(this.progs.curve); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CURVE_VERTICES, b.curves.length / CURVE_STRIDE) })
        if (b.disks.length) {
            const s = DISK_STRIDE * 4
            this.draw('disk', b.disks, DISK_STRIDE, clip, (p)=> { this.cornerAttr(p); this.attr(p, 'a_c', 2, s, 0, 1); this.attr(p, 'a_r', 1, s, 8, 1); this.attr(p, 'a_fill', 4, s, 12, 1); this.attr(p, 'a_stroke', 4, s, 28, 1); this.attr(p, 'a_sw', 1, s, 44, 1); this.attr(p, 'a_dash', 1, s, 48, 1) },
                      ()=> gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.disks.length / DISK_STRIDE))
        }
        if (b.marks.length) {
            const s = MARK_STRIDE * 4
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D, this.atlasTexture())
            this.draw('mark', b.marks, MARK_STRIDE, clip, (p)=> { this.cornerAttr(p); this.attr(p, 'a_c', 2, s, 0, 1); this.attr(p, 'a_r', 1, s, 8, 1); this.attr(p, 'a_fill', 4, s, 12, 1); this.attr(p, 'a_stroke', 4, s, 28, 1); this.attr(p, 'a_sw', 1, s, 44, 1); this.attr(p, 'a_draw', 2, s, 48, 1); this.attr(p, 'a_sym', 4, s, 56, 1) },
                      ()=> { gl.uniform2f(this.progs.mark.u.u_cells, PER_ROW, Math.max(1, b.atlas.rows)); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.marks.length / MARK_STRIDE) })
        }
        for (const g of b.grads) {
            const p = this.use('grad', clip)
            gl.uniform3f(p.u.u_disk, g.x, g.y, g.r)
            gl.uniform1i(p.u.u_n, g.stops.length)
            gl.uniform1fv(p.u.u_off, new Float32Array([...g.stops.map(s=> s.offset), 0, 0, 0, 0, 0, 0].slice(0, 6)))
            gl.uniform4fv(p.u.u_col, new Float32Array([...g.stops.flatMap(s=> s.color || [0, 0, 0, 0]), ...new Array(24).fill(0)].slice(0, 24)))
            gl.bindVertexArray(this.vao('grad', p, ()=> this.cornerAttr(p, 0)))
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        }
        for (const [href, rects] of b.sprites) {
            if (!rects.length) continue
            const t = this.texture(href)
            if (!t) continue
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D, t)
            const s = SPRITE_STRIDE * 4
            this.draw('sprite', rects, SPRITE_STRIDE, clip, (p)=> { this.cornerAttr(p); this.attr(p, 'a_rect', 4, s, 0, 1); this.attr(p, 'a_alpha', 1, s, 16, 1) },
                      ()=> gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, rects.length / SPRITE_STRIDE))
        }
        b.texts.forEach((quads, page)=> {
            if (!quads.length) return
            const s = TEXT_STRIDE * 4
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D, b.textAtlas.texture(page))
            this.draw('text', quads, TEXT_STRIDE, clip, (p)=> { this.cornerAttr(p); this.attr(p, 'a_rect', 4, s, 0, 1); this.attr(p, 'a_uv', 4, s, 16, 1); this.attr(p, 'a_alpha', 1, s, 32, 1) },
                      ()=> { gl.uniform2f(this.progs.text.u.u_res, this.canvas.width, this.canvas.height); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, quads.length / TEXT_STRIDE) })
        })
        b.clear()
    }

    /** A vertex array for static instance data: the corner quad and attrs ([name, floats, byte offset]) of buf. */
    instanceVao(p:Program, buf:WebGLBuffer, attrs:[string, number, number][], stride:number) : WebGLVertexArrayObject {
        const gl = this.gl, v = gl.createVertexArray()!
        gl.bindVertexArray(v)
        this.cornerAttr(p)
        gl.bindBuffer(gl.ARRAY_BUFFER, buf)
        for (const [name, size, offset] of attrs) {
            const loc = p.a[name]
            if (loc === undefined || loc < 0) continue
            gl.enableVertexAttribArray(loc)
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset)
            gl.vertexAttribDivisor(loc, 1)
        }
        gl.bindVertexArray(null)
        return v
    }

    /** The curve program's instance attributes in buf (CURVE_STRIDE floats per curve). */
    curveAttrs(p:Program, buf:WebGLBuffer) {
        const gl = this.gl, s = CURVE_STRIDE * 4
        for (const [name, size, offset] of <[string, number, number][]>[['a_a', 2, 0], ['a_b', 2, 8], ['a_c', 2, 16], ['a_sweep', 1, 24], ['a_n', 1, 28], ['a_hw', 1, 32], ['a_color', 4, 36]]) {
            const loc = p.a[name]
            if (loc === undefined || loc < 0) continue
            gl.bindBuffer(gl.ARRAY_BUFFER, buf)
            gl.enableVertexAttribArray(loc)
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, s, offset)
            gl.vertexAttribDivisor(loc, 1)
        }
    }
    // the curve program for curves in view units: no Möbius map, no projection, sizes as given
    private identityMap(p:Program) {
        const gl = this.gl
        gl.uniform2f(p.u.u_ma, 1, 0); gl.uniform2f(p.u.u_mb, 0, 0); gl.uniform2f(p.u.u_mc, 0, 0); gl.uniform2f(p.u.u_md, 1, 0)
        gl.uniform1i(p.u.u_proj, 0); gl.uniform2f(p.u.u_rot, 1, 0); gl.uniform1f(p.u.u_scale0, 1); gl.uniform1i(p.u.u_sizes, 0)
    }

    /** A program in use with the frame's matrix, pixel scale and a clip shape. */
    useProgram(name:string, clip:ClipShape | null) : Program { return this.use(name, clip) }

    private use(name:string, clip:ClipShape | null) : Program {
        const gl = this.gl, p = this.progs[name]
        gl.useProgram(p.p)
        gl.uniformMatrix3fv(p.u.u_m, false, this.m)
        gl.uniform1f(p.u.u_px, this.px)
        gl.uniform1i(p.u.u_clipKind, clip ? clip.kind : 0)
        if (clip) { gl.uniform4f(p.u.u_clip, ...clip.shape); gl.uniform2f(p.u.u_clipRot, clip.cos, clip.sin) }
        else gl.uniform2f(p.u.u_clipRot, 1, 0)
        if (p.u.u_tex) gl.uniform1i(p.u.u_tex, 0)
        return p
    }
    // the instance data of a draw: uploaded into the stream buffer (the list's written part
    // as a view, no copy)
    private draw(name:string, data:FloatList, stride:number, clip:ClipShape | null, attrs:(p:Program)=> void, call:()=> void) {
        const gl = this.gl, p = this.use(name, clip)
        gl.bindVertexArray(this.vao(name, p, ()=> attrs(p)))
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
        gl.bufferData(gl.ARRAY_BUFFER, data.view, gl.STREAM_DRAW)
        call()
        gl.bindVertexArray(null)
    }
    // one vertex array per program: the corner buffer and the stream buffer's layout
    private vao(name:string, p:Program, setup:()=> void) : WebGLVertexArrayObject {
        let v = this.vaos[name]
        if (v) return v
        const gl = this.gl
        v = this.vaos[name] = gl.createVertexArray()!
        gl.bindVertexArray(v)
        setup()
        return v
    }
    private cornerAttr(p:Program, divisor = 0) {
        const gl = this.gl, loc = p.a.a_corner
        if (loc === undefined || loc < 0) return           // (the curve program: gl_VertexID)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.corner)
        gl.enableVertexAttribArray(loc)
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
        gl.vertexAttribDivisor(loc, divisor)
    }
    private attr(p:Program, name:string, size:number, stride:number, offset:number, divisor:number) {
        const gl = this.gl, loc = p.a[name]
        if (loc === undefined || loc < 0) return
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
        gl.enableVertexAttribArray(loc)
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset)
        gl.vertexAttribDivisor(loc, divisor)
    }

    /** How many images (emojis as sprites) are still loading: not drawn yet (e.g. for a test before a screenshot). */
    get pendingImages() : number {
        let n = 0
        for (const t of this.textures.values()) if (!t.ready) n++
        return n
    }

    /**
     * Makes the textures of these images now (Hypertree api.prepareImages: behind a loading
     * screen, while the tree is hidden), so the first frames that show them neither decode
     * nor upload. onProgress(0..1); resolved when all are there (a failed image counts as
     * done).
     */
    preload(hrefs:string[], onProgress?:(f:number)=> void) : Promise<void> {
        const todo = hrefs.filter(h=> !this.textures.has(h))
        if (!todo.length) { if (onProgress) onProgress(1); return Promise.resolve() }
        let done = 0
        return Promise.all(todo.map(h=> this.load(h).then(()=> { done++; if (onProgress) onProgress(done / todo.length) }))).then(()=> {})
    }

    // the drawings' distance texture (GLBatch.atlas), uploaded again when a drawing was added
    private atlasTex:WebGLTexture | null = null
    private atlasVersion = -1
    private atlasTexture() : WebGLTexture {
        const gl = this.gl, a = this.batch.atlas
        if (!this.atlasTex) this.atlasTex = gl.createTexture()!
        gl.bindTexture(gl.TEXTURE_2D, this.atlasTex)
        if (a.version !== this.atlasVersion) {
            this.atlasVersion = a.version
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, PER_ROW * CELL, Math.max(1, a.rows) * CELL, 0, gl.RED, gl.FLOAT,
                          a.rows ? a.data : new Float32Array(PER_ROW * CELL * CELL).fill(EXTENT))
            for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
                gl.texParameteri(gl.TEXTURE_2D, p, v)
        }
        return this.atlasTex
    }

    // an image's texture, loaded once; until it is there nothing is drawn for it
    private texture(href:string) : WebGLTexture | null {
        const t = this.textures.get(href)
        if (t) return t.ready ? t.tex : null
        this.load(href).then(()=> this.onNeedsFrame())
        return null
    }

    // loads an image into a texture (once per href); resolved when it is there or failed
    private load(href:string) : Promise<void> {
        const t:{ tex:WebGLTexture | null, ready:boolean } = { tex: null, ready: false }
        this.textures.set(href, t)
        return new Promise<void>(ok=> {
            const img = new Image()
            img.onerror = ()=> { t.ready = true; ok() }           // nothing drawn for it
            img.onload = ()=> {
                const gl = this.gl, tex = gl.createTexture()!
                gl.bindTexture(gl.TEXTURE_2D, tex)
                gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
                gl.generateMipmap(gl.TEXTURE_2D)
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
                t.tex = tex; t.ready = true
                ok()
            }
            img.src = href
        })
    }
}

// the clip shape of the plane (the svg's clipPath: a circle, or a rect, maybe rotated by a
// transform), in view units
function parseClipShape(shape:Element) : ClipShape {
    const t = shape.getAttribute('transform') || ''
    const rot = +((t.match(/rotate\(\s*(-?[\d.e+-]+)/) || [])[1] || 0) * Math.PI / 180
    const cos = Math.cos(rot), sin = Math.sin(rot)
    const n = (a:string)=> +(shape.getAttribute(a) || 0)
    if (shape.tagName === 'circle') return { kind: 1, shape: [n('r'), 0, 0, 0], cos, sin }
    return { kind: 2, shape: [n('x'), n('y'), n('x') + n('width'), n('y') + n('height')], cos, sin }
}

const CLIP_ATTRS = ['transform', 'r', 'x', 'y', 'width', 'height']

/**
 * The clip shape kept between frames: the element is looked up again only when it is
 * gone (the clipPath is rebuilt with the projection), and parsed again only when one of
 * its attributes changed. Until 2026-12-02 every frame ran the querySelector and the
 * regular expression (layerstack.ts drawGL).
 */
export class ClipShapeCache
{
    private el:Element | null = null
    private id = ''
    private attrs:(string | null)[] = []
    private shape:ClipShape | null = null

    get(svg:SVGSVGElement, id:string) : ClipShape | null {
        if (!this.el || this.id !== id || !this.el.isConnected) {
            this.el = svg.querySelector(`[id="${id}"] > circle, [id="${id}"] > rect`)
            this.id = id
            this.attrs = []
        }
        const e = this.el
        if (!e) return null
        let same = this.attrs.length === CLIP_ATTRS.length
        for (let i = 0; i < CLIP_ATTRS.length; i++) {
            const v = e.getAttribute(CLIP_ATTRS[i])
            if (v !== this.attrs[i]) { same = false; this.attrs[i] = v }
        }
        if (!same) this.shape = parseClipShape(e)
        return this.shape
    }
}
