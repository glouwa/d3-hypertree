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
import { Icon } from '../data/n'

// (px: the font size it was drawn with on the canvas)
type Bitmap = { href:string, width:number, height:number, px:number }
const bitmaps = new Map<string, Bitmap>()
const pending = new Set<string>()
const bitmapKey = (family:string, text:string, centered:boolean)=> family + '\u0000' + text + (centered ? '\u0000c' : '')
// counts the times bitmaps were drawn again (a font that came later): the images the layers
// keep (TextImages, an element's own) are taken again when it changed
let generation = 0
export const bitmapGeneration = ()=> generation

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
function classFontKey(group:Element, className:string) : string {
    const svg = (<SVGElement>group).ownerSVGElement
    return className + '\u0000' + ((svg && svg.style.fontSize) || '')
}
function classFont(group:Element, className:string) {
    const key = classFontKey(group, className)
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
 * Icons that are images (Icon { href }): keyed like a text, by a key no text has, and drawn
 * once on a canvas as large as an emoji of the class's font (😀's bitmap), so the emoji layer,
 * its disks and WebGL take them as they take an emoji's bitmap. Loaded and drawn
 * asynchronously: prepareTextImages waits for them; one asked for in a frame comes a frame
 * later (onIconImage: the layers ask for one).
 */
const IMAGE = '\u0001'
// (an image icon's key is kept per icon object: built anew for every lookup, each one of the
// several per icon and frame hashed the whole address again)
const imageKeys = new WeakMap<object, { href:string, key:string }>()
export function iconKey(icon:Icon) : string | undefined {
    if (!icon) return undefined
    if (typeof icon === 'string') return icon
    if (!icon.href) return undefined
    let k = imageKeys.get(icon)
    if (!k || k.href !== icon.href) imageKeys.set(icon, k = { href: icon.href, key: IMAGE + icon.href })
    return k.key
}
export const isImageKey = (key:string)=> key.charCodeAt(0) === 1
const imageLoads = new Map<string, Promise<void>>()
const imageListeners = new Set<()=> void>()
/** Called when an image icon a frame asked for is drawn (a frame shows it). Returns the unsubscribe. */
export function onIconImage(f:()=> void) : ()=> void { imageListeners.add(f); return ()=> imageListeners.delete(f) }
const emojiSide = new Map<string, { side:number, px:number }>()
function imageBitmap(font:{ family:string, ascent:number, descent:number }, key:string, centered:boolean) : Promise<void> {
    const bk = bitmapKey(font.family, key, centered)
    if (bitmaps.has(bk)) return Promise.resolve()
    let p = imageLoads.get(bk)
    if (p) return p
    p = (async ()=> {
        const href = key.slice(1)
        let ref = emojiSide.get(font.family)
        if (!ref) {
            const px = PX(), canvas = drawText(font, '\u{1F600}', true)
            emojiSide.set(font.family, ref = { side: Math.max(canvas.width, canvas.height), px })
        }
        const { side, px } = ref
        let b:Bitmap = { href, width: side, height: side, px }              // (not drawable on a canvas: the image itself)
        try {
            const img = new Image()
            img.src = href
            await img.decode()
            const w0 = img.naturalWidth || side, h0 = img.naturalHeight || side, k = side / Math.max(w0, h0)
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = side
            canvas.getContext('2d').drawImage(img, (side - w0*k) / 2, (side - h0*k) / 2, w0*k, h0*k)
            const blob = await new Promise<Blob>(ok=> canvas.toBlob(ok))
            if (blob) b = { href: URL.createObjectURL(blob), width: side, height: side, px }
        } catch (e) {
            console.warn('d3-hypertree: an icon image could not be drawn', href)
        }
        bitmaps.set(bk, b)
        imageListeners.forEach(f=> f())
    })()
    imageLoads.set(bk, p)
    return p
}

/**
 * centered: the bitmap holds only the ink of the text and is centered on the origin
 * (the emojis: their middle exactly on the node), its size given in em of its own font:
 * an icon is as large as the layer makes it, whatever the svg's font. Otherwise it covers
 * the text's box at the text's own position, in the svg's units (labels).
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

/** The font family the class's svg text is drawn in (undefined while the group is not rendered). */
export function classFamily(group:Element, className:string) : string | undefined {
    const f = classFont(group, className)
    return f && f.family
}

/**
 * The emojis this font family (with the browser's own fallbacks: the system's emoji font)
 * cannot draw as one color glyph: nothing drawn; a glyph only in the fill color (a box for a
 * missing character, a text glyph); a sequence split into its parts (wider than one and a
 * half emojis, e.g. 🐈‍⬛ as 🐈 and ⬛ in an older font). Drawn in red: a color glyph has its own
 * colors (also a black one), a missing one only red. All in one canvas, read once; the cost
 * is the glyphs' rasterizing (207 emojis 0.5 s on a desktop with Segoe UI Emoji, 2026-12-15).
 */
const drawsCache = new Map<string, boolean>()
export function emojisFontCannotDraw(family:string, texts:string[]) : string[] {
    const key = (t:string)=> family + '\u0000' + t
    const todo = [...new Set(texts)].filter(t=> !drawsCache.has(key(t)))
    if (todo.length) {
        const px = 10, cell = 15, cols = 32, rows = Math.ceil(todo.length / cols)
        const canvas = document.createElement('canvas')
        canvas.width = cols * cell
        canvas.height = rows * cell
        const ctx = <CanvasRenderingContext2D>canvas.getContext('2d', <any>{ willReadFrequently: true })
        ctx.font = `${px}px ${family}`
        ctx.textBaseline = 'middle'
        ctx.fillStyle = '#f00'
        const wide = ctx.measureText('\u{1F600}').width * 1.5
        const split = todo.map(t=> ctx.measureText(t).width > wide)
        todo.forEach((t, i)=> { if (!split[i]) ctx.fillText(t, (i % cols) * cell + 1, Math.floor(i / cols) * cell + cell / 2) })
        const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data, w = canvas.width
        todo.forEach((t, i)=> {
            let drawn = 0, colored = 0
            const x0 = (i % cols) * cell, y0 = Math.floor(i / cols) * cell
            if (!split[i]) for (let y = y0; y < y0 + cell; y++)
                for (let x = x0; x < x0 + cell; x++) {
                    const k = (y * w + x) * 4
                    if (!d[k+3]) continue
                    drawn++
                    if (d[k] < 200 || d[k+1] > 40 || d[k+2] > 40) colored++
                }
            drawsCache.set(key(t), drawn > 0 && colored >= drawn * .05)
        })
    }
    return texts.filter(t=> !drawsCache.get(key(t)))
}

/**
 * The images of a layer's texts (textImage) kept by class and text for the svg's font
 * size: a frame asks the DOM for that size once (begin) and finds an image drawn before
 * without it. Until 2026-12-05 every emoji of every frame read ownerSVGElement and its
 * style and built two key strings, in the emoji layer and again in its background layer.
 */
export class TextImages {
    private font:string | undefined
    private generation = -1
    private byClass = new Map<string, Map<string, { href:string, x:number, y:number, w:number, h:number }>>()
    /** Once per frame before get: a new svg font size forgets the images (their size belongs to it). */
    begin(group:Element) : void {
        const font = fontKey(group)
        if (font !== this.font || generation !== this.generation) { this.font = font; this.generation = generation; this.byClass.clear() }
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
    if (!b && isImageKey(text)) { imageBitmap(font, text, centered); return undefined }   // (loading: a frame when it is there)
    if (!b) {                    // not prepared: made now, in the frame
        const px = PX(), canvas = drawText(font, text, centered)
        bitmaps.set(key, b = { href: canvas.toDataURL(), width: canvas.width, height: canvas.height, px })
    }
    // centered: on the origin, in em of its own font (canvas pixels by the font size it was
    // drawn with); what draws it scales it to its size
    if (centered) {
        const w = b.width / b.px, h = b.height / b.px
        return { href: b.href, x: -w/2, y: -h/2, w, h }
    }
    // otherwise the text's box at its own position (from x 0, text-anchor start), its size
    // in SVG units by the ratio of the SVG text's box to the font box (unit)
    const w = b.width * font.unit, h = b.height * font.unit
    return { href: b.href, x: 0, y: font.y, w, h }
}

/**
 * Makes the bitmaps of texts before they are drawn (textImage then finds them): drawn
 * a few at a time between tasks, encoded asynchronously (canvas.toBlob, a blob URL).
 * group: an element of the layer's svg (the class's font); onProgress(done, total).
 * Resolved when all are there (also when the svg is not rendered: nothing to prepare).
 */
export async function prepareTextImages(group:Element, className:string, texts:string[], centered:boolean,
                                        onProgress?:(done:number, total:number)=> void) : Promise<void> {
    let font = classFont(group, className)
    const images = texts.filter(t=> t && isImageKey(t))
    texts = texts.filter(t=> t && !isImageKey(t))
    // a font the page gives by @font-face (an emoji font) loads only when it is used: drawn
    // before, the bitmaps would show the system's font for the whole session. So it is loaded
    // first, for these texts, and the class's font measured again with it.
    const fonts = typeof document !== 'undefined' ? (<any>document).fonts : undefined
    if (font && fonts && texts.length) {
        const spec = `${PX()}px ${font.family}`, sample = [...new Set(texts)].join('')
        if (!fonts.check(spec, sample)) {
            await fonts.load(spec, sample).catch(()=> [])
            classFonts.delete(classFontKey(group, className))
            font = classFont(group, className)
            // (a bitmap a frame drew meanwhile in the fallback font: drawn again)
            if (font) for (const t of texts) bitmaps.delete(bitmapKey(font.family, t, centered))
            generation++
        }
    }
    const todo = font ? [...new Set(texts)].filter(t=> t && !bitmaps.has(bitmapKey(font.family, t, centered)) && !pending.has(bitmapKey(font.family, t, centered))) : []
    let done = 0
    const imageTodo = font ? [...new Set(images)].filter(t=> !bitmaps.has(bitmapKey(font.family, t, centered))) : []
    const total = todo.length + imageTodo.length
    if (onProgress) onProgress(0, total)
    const encoded:Promise<void>[] = imageTodo.map(t=> imageBitmap(font, t, centered).then(()=> { done++; if (onProgress) onProgress(done, total) }))
    let slice = performance.now()
    for (const text of todo) {
        const key = bitmapKey(font.family, text, centered)
        pending.add(key)
        const px = PX(), canvas = drawText(font, text, centered)
        encoded.push(new Promise<void>(ok=> canvas.toBlob(blob=> {
            pending.delete(key)
            // (textImage may have made it meanwhile, in a frame: that one stays)
            if (blob && !bitmaps.has(key)) bitmaps.set(key, { href: URL.createObjectURL(blob), width: canvas.width, height: canvas.height, px })
            done++
            if (onProgress) onProgress(done, total)
            ok()
        })))
        // a task ends after about 50 ms of drawing: the page stays responsive (a loading
        // screen's CSS transitions run on anyway), and few slices wait behind the frames
        // of the start animation (with 8 ms the waiting was most of the time)
        if (performance.now() - slice > 50) { await new Promise(ok=> setTimeout(ok, 0)); slice = performance.now() }
    }
    await Promise.all(encoded)
}
