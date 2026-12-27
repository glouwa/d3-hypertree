// Texts as bitmaps for the WebGL renderer (the labels, layers/label-force-layer.ts drawGL):
// each text in one look (font, fill, halo) at one size is drawn once by canvas 2D, so every
// script keeps the browser's shaping, and copied straight into a page of the atlas (a large
// texture, packed in rows; no PNG). Per frame a label is a quad with the page's coordinates of
// its bitmap. The pages are bounded: when all are full, the one used least recently is
// emptied. New bitmaps have a time budget per frame; a text over it is not drawn in this frame
// (missed), the caller asks for another.

import type { TextPaint } from './styles'

const PAGE = 2048           // a page's side (device pixels)
const MAX_PAGES = 3         // at most this many pages (each PAGE² × 4 bytes: 16 MB)
const PAD = 2               // transparent margin around a bitmap: no bleeding by the linear filter
// (no mipmaps: the caller asks for a bitmap at most a sixth larger than drawn, label-force-layer.ts;
// trilinear filtering mixed the half size in already at 10 % smaller, the texts were soft)
// new bitmaps per frame: at most this long making them (their own time: a budget from the frame's start
// was spent by the layers drawn before the labels on a phone, and no label got its bitmap, 2026-12-27)
const BUDGET_MS = 4

/** A text's bitmap: its page and place (texture coordinates), and where it lies around the text's origin (device pixels at its size). */
export interface TextBitmap {
    page:  number
    u0:    number, v0:number, u1:number, v1:number
    /** from the text's origin (the first line's baseline, the start) to the bitmap's top left, and its size (device pixels) */
    x:     number, y:number, w:number, h:number
}

interface Page { tex:WebGLTexture, x:number, y:number, row:number, used:number, keys:string[] }

export class TextAtlas
{
    private pages:Page[] = []
    private open = -1                       // the page new bitmaps go to
    private bitmaps = new Map<string, TextBitmap>()
    private canvas = document.createElement('canvas')
    private ctx = this.canvas.getContext('2d')!
    private frame = 0
    private spent = 0                       // ms making bitmaps in this frame
    /** a text was not drawn in this frame (the budget, or the pages full of this frame's texts) */
    missed = false

    constructor(private gl:WebGL2RenderingContext) {}

    /** A frame starts (the budget for new bitmaps). */
    begin() { this.frame++; this.spent = 0; this.missed = false }

    /** The page's texture. */
    texture(page:number) : WebGLTexture { return this.pages[page].tex }

    /**
     * The bitmap of text (lines split by '\n', 1.2 em apart) in this paint at this font size
     * (device pixels); null: not drawn in this frame (missed) or nothing to draw.
     */
    get(text:string, paint:TextPaint, fontPx:number) : TextBitmap | null {
        if (!text || !(fontPx > 0)) return null
        const key = paint.id + '\u0000' + fontPx + '\u0000' + text
        const b = this.bitmaps.get(key)
        if (b) { this.pages[b.page].used = this.frame; return b }
        if (this.spent > BUDGET_MS) { this.missed = true; return null }
        const t0 = performance.now()
        try { return this.make(key, text, paint, fontPx) }
        finally { this.spent += performance.now() - t0 }
    }

    private make(key:string, text:string, paint:TextPaint, fontPx:number) : TextBitmap | null {
        const ctx = this.ctx, lines = text.split('\n')
        const font = `${paint.style} ${paint.weight} ${fontPx}px ${paint.family}`
        ctx.font = font
        const m = ctx.measureText('Mg')
        const ascent = m.fontBoundingBoxAscent || fontPx * .9, descent = m.fontBoundingBoxDescent || fontPx * .25
        const halo = paint.stroke ? paint.strokeEm * fontPx : 0
        const width = Math.max(...lines.map(l=> ctx.measureText(l).width))
        const lead = 1.2 * fontPx, edge = PAD + Math.ceil(halo / 2)
        const W = Math.ceil(width) + 2 * edge, H = Math.ceil(ascent + descent + (lines.length - 1) * lead) + 2 * edge
        if (W > PAGE || H > PAGE) return null
        const at = this.place(W, H)
        if (!at) { this.missed = true; return null }
        const c = this.canvas
        c.width = W; c.height = H                     // (cleared, and the context's state reset)
        ctx.font = font
        ctx.direction = paint.direction
        ctx.textAlign = paint.direction === 'rtl' ? 'right' : 'left'
        ctx.textBaseline = 'alphabetic'
        const x0 = paint.direction === 'rtl' ? W - edge : edge, y0 = edge + ascent
        // the halo under the letters (paint-order: stroke), all lines first
        if (paint.stroke) {
            ctx.strokeStyle = paint.stroke
            ctx.lineWidth = halo
            ctx.lineJoin = paint.lineJoin
            ctx.miterLimit = paint.miterLimit
            lines.forEach((l, i)=> ctx.strokeText(l, x0, y0 + i * lead))
        }
        ctx.fillStyle = paint.fill
        lines.forEach((l, i)=> ctx.fillText(l, x0, y0 + i * lead))
        const gl = this.gl, p = this.pages[at.page]
        gl.bindTexture(gl.TEXTURE_2D, p.tex)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, at.x, at.y, gl.RGBA, gl.UNSIGNED_BYTE, c)
        p.keys.push(key)
        const b:TextBitmap = { page: at.page, u0: at.x / PAGE, v0: at.y / PAGE, u1: (at.x + W) / PAGE, v1: (at.y + H) / PAGE,
                               x: paint.direction === 'rtl' ? -(W - edge) : -edge, y: -y0, w: W, h: H }
        this.bitmaps.set(key, b)
        return b
    }

    // a free place of w × h: in the open page's row, a new row, a new page, or the page used
    // least recently emptied (never one this frame uses)
    private place(w:number, h:number) : { page:number, x:number, y:number } | null {
        let p = this.pages[this.open]
        if (p && p.x + w > PAGE) { p.y += p.row; p.x = 0; p.row = 0 }
        if (!p || p.y + h > PAGE) {
            if (this.pages.length < MAX_PAGES) { this.open = this.pages.length; this.pages.push(p = this.newPage()) }
            else {
                let lru = -1
                this.pages.forEach((q, i)=> { if (q.used < this.frame && (lru < 0 || q.used < this.pages[lru].used)) lru = i })
                if (lru < 0) return null
                p = this.pages[lru]
                for (const k of p.keys) this.bitmaps.delete(k)
                p.keys = []; p.x = 0; p.y = 0; p.row = 0
                this.open = lru
            }
        }
        const at = { page: this.open, x: p.x, y: p.y }
        p.x += w; p.row = Math.max(p.row, h); p.used = this.frame
        return at
    }

    private newPage() : Page {
        const gl = this.gl, tex = gl.createTexture()!
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, PAGE, PAGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        return { tex, x: 0, y: 0, row: 0, used: this.frame, keys: [] }
    }
}
