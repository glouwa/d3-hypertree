// Texts drawn as bitmaps: the emoji layer (emoji-layer.ts), its disks
// (emoji-background-layer.ts) and a text label layer with option asImage.

/**
 * Text as a bitmap (option asImage, used by the emoji layer). Emoji glyphs drawn as
 * SVG text get re-rasterized on every update, which made the emoji layer the most
 * expensive one. Each distinct text is measured once as SVG text in its layer (so
 * size and position match the text it replaces), drawn once on a canvas in the same
 * font, and then reused as an <image>.
 *
 * Making a bitmap is expensive (the canvas encoded as a PNG: 100 to 400 ms on a slow
 * phone); one made inside a frame stopped a drag for that long (docs/dev/rendering/RENDER-AUDIT.md,
 * finding 1). So they are made before: prepareTextImages (Hypertree api.prepareImages,
 * e.g. behind the loading screen) encodes them asynchronously (canvas.toBlob, off the
 * main thread); textImage makes one in the frame only for a text nobody prepared.
 *
 * The bitmap depends on the font family and the text only; its size in SVG units also
 * on the svg's font size (a window resize changes it): bitmaps by family and text,
 * their geometry computed per font size.
 */
type Bitmap = { href:string, width:number, height:number }
const bitmaps = new Map<string, Bitmap>()
const pending = new Set<string>()
const bitmapKey = (family:string, text:string, centered:boolean)=> family + '\u0000' + text + (centered ? '\u0000c' : '')

// The font of a caption class, measured once per class and svg font size
// (draw.label.fontSize sets the svg's font size, caption-px.ts): the family, and the
// size of one canvas pixel in the units of the SVG (unit: the probe's box height by
// the font's box height on the canvas at px). Until v2.0 every new emoji was measured
// as SVG text with getBBox, a forced layout per emoji (9 ms each on a phone, with
// dozens of new emojis in a frame while dragging).
// canvas font: crisp up to ~50 px on screen (the emojis are drawn at about 20 px; until
// 2026-11-30 96 px: a PNG four times the size, its encoding eight times as long)
const PX = ()=> 48 * (window.devicePixelRatio || 1)
const classFonts = new Map<string, { family:string, unit:number, ascent:number, descent:number, y:number }>()
function classFont(group:Element, className:string) {
    const svg = (<SVGElement>group).ownerSVGElement
    const key = className + '\u0000' + ((svg && svg.style.fontSize) || '')
    let f = classFonts.get(key)
    if (f) return f
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    probe.setAttribute('class', className)
    probe.textContent = 'M'
    group.appendChild(probe)
    const bb = probe.getBBox()
    const family = getComputedStyle(probe).fontFamily
    group.removeChild(probe)
    if (!bb.width || !bb.height || !family) return undefined          // not rendered (yet)
    const px = PX()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = `${px}px ${family}`
    const m = ctx.measureText('M')
    const ascent = m.fontBoundingBoxAscent || px * .9, descent = m.fontBoundingBoxDescent || px * .25
    classFonts.set(key, f = { family, unit: bb.height / (ascent + descent), ascent, descent, y: bb.y })
    return f
}

/**
 * centered: the bitmap holds only the ink of the text and is centered on the origin
 * (the emojis: their middle exactly on the node). Otherwise it covers the text's box
 * at the text's own position (labels).
 */
// the svg's font size (draw.label.fontSize sets it, caption-px.ts): a bitmap's size in SVG
// units belongs to it; elements remember it and take a new one when it changed (a window
// resize: until 2026-11-29 the emojis kept their first size in disk units and grew and
// shrank with the window, the labels did not)
export function fontKey(group:Element) : string {
    const svg = group && (<SVGElement>group).ownerSVGElement
    return (svg && svg.style.fontSize) || ''
}
// the text drawn on a canvas (not yet encoded)
function drawText(font:{ family:string, ascent:number, descent:number }, text:string, centered:boolean) : HTMLCanvasElement {
    const px = PX()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.font = `${px}px ${font.family}`
    const m = ctx.measureText(text)
    const { ascent, descent } = font
    if (centered) {
        // the ink box (actualBoundingBox: left and ascent are positive toward the
        // left and up), one pixel of margin
        const left = m.actualBoundingBoxLeft || 0, right = m.actualBoundingBoxRight || m.width
        const up = m.actualBoundingBoxAscent || ascent, down = m.actualBoundingBoxDescent || descent
        const pad = 1, inkW = left + right, inkH = up + down
        canvas.width = Math.max(1, Math.ceil(inkW + 2*pad))
        canvas.height = Math.max(1, Math.ceil(inkH + 2*pad))
        ctx.font = `${px}px ${font.family}`
        ctx.textBaseline = 'alphabetic'
        ctx.fillText(text, pad + left, pad + up)
        return canvas
    }
    canvas.width = Math.max(1, Math.ceil(m.width))
    canvas.height = Math.max(1, Math.ceil(ascent + descent))
    ctx.font = `${px}px ${font.family}`
    ctx.textBaseline = 'alphabetic'
    // center the ink horizontally (the canvas may pick another fallback font with
    // other side bearings than the SVG text; emoji glyphs are centered in their box)
    const inkLeft = m.actualBoundingBoxLeft || 0, inkWidth = (m.actualBoundingBoxRight || m.width) + inkLeft
    ctx.fillText(text, (canvas.width - inkWidth) / 2 + inkLeft, ascent)
    return canvas
}

/**
 * Desktop Linux: an emoji's caption gets the class caption-icon (asked once, not per emoji
 * and frame). Not Android, although its navigator.platform says Linux too: its own emoji
 * font is current, a font given by the page may be older and split newer sequences (🐦‍⬛
 * drawn as 🐦 and ⬛).
 */
export const LINUX = typeof navigator !== 'undefined' && navigator.platform.includes('inux')
    && !navigator.userAgent.includes('Android')

/**
 * The images of a layer's texts (textImage) kept by class and text for the svg's font
 * size: a frame asks the DOM for that size once (begin) and finds an image drawn before
 * without it. Until 2026-12-05 every emoji of every frame read ownerSVGElement and its
 * style and built two key strings, in the emoji layer and again in its background layer.
 */
export class TextImages {
    private font:string | undefined
    private byClass = new Map<string, Map<string, { href:string, x:number, y:number, w:number, h:number }>>()
    /** Once per frame before get: a new svg font size forgets the images (their size belongs to it). */
    begin(group:Element) : void {
        const font = fontKey(group)
        if (font !== this.font) { this.font = font; this.byClass.clear() }
    }
    get(group:Element, className:string, text:string, centered:boolean) {
        let byText = this.byClass.get(className)
        if (!byText) this.byClass.set(className, byText = new Map())
        let image = byText.get(text)
        if (!image) {
            image = textImage(group, className, text, centered)
            if (image) byText.set(text, image)                          // (not yet rendered: asked again)
        }
        return image
    }
}

export function textImage(group:Element, className:string, text:string, centered = false) {
    const font = classFont(group, className)
    if (!font) return undefined
    const key = bitmapKey(font.family, text, centered)
    let b = bitmaps.get(key)
    if (!b) {                    // not prepared: made now, in the frame
        const canvas = drawText(font, text, centered)
        bitmaps.set(key, b = { href: canvas.toDataURL(), width: canvas.width, height: canvas.height })
    }
    // its size in SVG units by the ratio of the SVG text's box to the font box (unit);
    // centered: on the origin, otherwise the text's box at its own position (from x 0,
    // text-anchor start)
    const w = b.width * font.unit, h = b.height * font.unit
    return centered ? { href: b.href, x: -w/2, y: -h/2, w, h } : { href: b.href, x: 0, y: font.y, w, h }
}

/**
 * Makes the bitmaps of texts before they are drawn (textImage then finds them): drawn
 * a few at a time between tasks, encoded asynchronously (canvas.toBlob, a blob URL).
 * group: an element of the layer's svg (the class's font); onProgress(done, total).
 * Resolved when all are there (also when the svg is not rendered: nothing to prepare).
 */
export async function prepareTextImages(group:Element, className:string, texts:string[], centered:boolean,
                                        onProgress?:(done:number, total:number)=> void) : Promise<void> {
    const font = classFont(group, className)
    const todo = font ? [...new Set(texts)].filter(t=> t && !bitmaps.has(bitmapKey(font.family, t, centered)) && !pending.has(bitmapKey(font.family, t, centered))) : []
    let done = 0
    if (onProgress) onProgress(0, todo.length)
    const encoded:Promise<void>[] = []
    let slice = performance.now()
    for (const text of todo) {
        const key = bitmapKey(font.family, text, centered)
        pending.add(key)
        const canvas = drawText(font, text, centered)
        encoded.push(new Promise<void>(ok=> canvas.toBlob(blob=> {
            pending.delete(key)
            // (textImage may have made it meanwhile, in a frame: that one stays)
            if (blob && !bitmaps.has(key)) bitmaps.set(key, { href: URL.createObjectURL(blob), width: canvas.width, height: canvas.height })
            done++
            if (onProgress) onProgress(done, todo.length)
            ok()
        })))
        // a task ends after about 50 ms of drawing: the page stays responsive (a loading
        // screen's CSS transitions run on anyway), and few slices wait behind the frames
        // of the start animation (with 8 ms the waiting was most of the time)
        if (performance.now() - slice > 50) { await new Promise(ok=> setTimeout(ok, 0)); slice = performance.now() }
    }
    await Promise.all(encoded)
}
