// The nodes' drawings (layers/node-drawings.ts) for the WebGL renderer: each one a cell of a
// small texture that holds, per texel, the signed distance to the drawing's outline (in the
// drawing's units, negative inside). The fragment shader reads it, so fill, border and
// symbol stay sharp at every size and a node with a drawing stays one instance. A cell is
// made once, when a drawing is first drawn or before (NodeLayer.prepareImages).

import type { NodeDrawing } from '../layers/node-drawings'

/** Texels per cell side, and the part of the square a cell covers: −EXTENT … EXTENT. */
export const CELL = 64
export const EXTENT = 1.5
/** Cells per row of the texture. */
export const PER_ROW = 8

// the mask is drawn this much finer than the cell, its distances averaged into the cell's texels
const FINE = 4
const INF = 1e20

export class DrawingAtlas
{
    private index = new Map<NodeDrawing, number>()
    /** The cells' distances, row by row of the texture (PER_ROW cells wide). */
    data = new Float32Array(0)
    /** Rows of cells. */
    rows = 0
    /** Changes when a cell was added (the renderer uploads the texture again). */
    version = 0

    /** The cell of a drawing (made now if it is new). */
    cell(dr:NodeDrawing) : number {
        let i = this.index.get(dr)
        if (i !== undefined) return i
        i = this.index.size
        this.index.set(dr, i)
        const rows = Math.floor(i / PER_ROW) + 1
        if (rows > this.rows) {
            const d = new Float32Array(rows * CELL * PER_ROW * CELL).fill(EXTENT)
            d.set(this.data)
            this.data = d
            this.rows = rows
        }
        const sdf = distancesOf(dr), W = PER_ROW * CELL
        const x0 = (i % PER_ROW) * CELL, y0 = Math.floor(i / PER_ROW) * CELL
        for (let y = 0; y < CELL; y++) this.data.set(sdf.subarray(y * CELL, (y + 1) * CELL), (y0 + y) * W + x0)
        this.version++
        return i
    }
}

// a drawing's distances, computed once: the atlas of another renderer (the layers built again
// after a change of their options) takes them from here
const computed = new WeakMap<NodeDrawing, Float32Array>()
function distancesOf(dr:NodeDrawing) : Float32Array {
    let d = computed.get(dr)
    if (!d) computed.set(dr, d = distances(dr))
    return d
}

// the signed distances of a drawing, CELL × CELL, in its units (clamped to ±EXTENT)
function distances(dr:NodeDrawing) : Float32Array {
    const S = CELL * FINE, unit = S / (2 * EXTENT)              // fine pixels per drawing unit
    const c = document.createElement('canvas')
    c.width = c.height = S
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.setTransform(unit, 0, 0, unit, S / 2, S / 2)
    const p = new Path2D(dr.d)
    if (dr.strokeWidth) { g.lineWidth = dr.strokeWidth; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(p) }
    else g.fill(p)
    const px = g.getImageData(0, 0, S, S).data
    const inside = new Uint8Array(S * S)
    for (let k = 0; k < S * S; k++) inside[k] = px[4 * k + 3] >= 128 ? 1 : 0
    // the squared distance of every pixel to the nearest pixel inside, and to the nearest outside
    const out = edt(inside, S, 1), inn = edt(inside, S, 0)
    const r = new Float32Array(CELL * CELL)
    for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
        let s = 0
        for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) {
            const k = (y * FINE + j) * S + x * FINE + i
            // (half a pixel: the outline lies between the last pixel inside and the first outside)
            s += inside[k] ? -(Math.sqrt(inn[k]) - .5) : Math.sqrt(out[k]) - .5
        }
        r[y * CELL + x] = Math.max(-EXTENT, Math.min(EXTENT, s / (FINE * FINE) / unit))
    }
    return r
}

// the squared Euclidean distance of every pixel to the nearest pixel whose mask value is
// `to` (Felzenszwalb and Huttenlocher: one pass over the columns, one over the rows)
function edt(mask:Uint8Array, S:number, to:number) : Float64Array {
    const g = new Float64Array(S * S)
    for (let k = 0; k < S * S; k++) g[k] = mask[k] === to ? 0 : INF
    const f = new Float64Array(S), d = new Float64Array(S), v = new Int32Array(S), z = new Float64Array(S + 1)
    const pass = (start:number, step:number)=> {
        for (let q = 0; q < S; q++) f[q] = g[start + q * step]
        let k = 0
        v[0] = 0; z[0] = -INF; z[1] = INF
        for (let q = 1; q < S; q++) {
            let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
            while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]) }
            k++; v[k] = q; z[k] = s; z[k + 1] = INF
        }
        k = 0
        for (let q = 0; q < S; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]] }
        for (let q = 0; q < S; q++) g[start + q * step] = d[q]
    }
    for (let x = 0; x < S; x++) pass(x, S)
    for (let y = 0; y < S; y++) pass(y * S, 1)
    return g
}
