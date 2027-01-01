// The drawings of the nodes layer's options shape and symbol: paths in the square −1 … 1
// (y down, as svg), named in two tables. The library's own are entries of the same tables
// as the ones an application adds; a name then stands in every option and list.

import { N } from '../data/n'

/**
 * A drawing in the square −1 … 1 (the node's radius is 1): an svg path. Filled, or with
 * strokeWidth drawn as a line of that width (in the same units, round ends and joins).
 */
export interface NodeDrawing
{
    d:            string,
    strokeWidth?: number,
}

/** A drawing by name (a key of nodeShapes / nodeSymbols), the drawing itself, or null: none. */
export type NodeDrawingValue = string | NodeDrawing | null
/** Option shape / symbol of the nodes layer: one value for all nodes, or a function of the node. */
export type NodeDrawingOption = NodeDrawingValue | ((n:N)=> NodeDrawingValue)

// a star of five points, outer radius o, inner i
const star = (o:number, i:number)=> 'M' + Array.from({ length: 10 }, (_, k)=> {
    const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? i : o
    return `${+(r * Math.cos(a)).toFixed(4)} ${+(r * Math.sin(a)).toFixed(4)}`
}).join('L') + 'Z'

/** The outlines a node may have besides the disk (option shape; 'disk' or null: the disk). */
export const nodeShapes : { [name:string]: NodeDrawing } = {
    square:   { d: 'M-.86-.86H.86V.86H-.86Z' },
    diamond:  { d: 'M0-1.1L1.1 0L0 1.1L-1.1 0Z' },
    triangle: { d: 'M0-1.1L1.05 .75H-1.05Z' },
}

/** The marks painted into a node's shape (option symbol; null: none). */
export const nodeSymbols : { [name:string]: NodeDrawing } = {
    arrow:    { d: 'M-.42 .42L.42-.42M-.23-.42H.42V.23', strokeWidth: .24 },
    plus:     { d: 'M-.5 0H.5M0-.5V.5', strokeWidth: .24 },
    minus:    { d: 'M-.5 0H.5', strokeWidth: .24 },
    cross:    { d: 'M-.4-.4L.4 .4M.4-.4L-.4 .4', strokeWidth: .24 },
    star:     { d: star(.8, .34) },
}

/**
 * The drawing of an option's value for a node: null for none (and for the shape 'disk').
 * An unknown name throws (what: 'shape' or 'symbol', for the message).
 */
export function drawingOf(option:NodeDrawingOption, table:{ [name:string]: NodeDrawing }, n:N, what:string) : NodeDrawing | null {
    const v = typeof option === 'function' ? option(n) : option
    if (v === null || v === undefined || v === 'disk') return null
    if (typeof v !== 'string') return v
    const t = table[v]
    if (!t) throw new Error(`d3-hypertree: unknown node ${what} '${v}' (${Object.keys(table).join(', ')} or a drawing { d })`)
    return t
}

// a path's commands with their numbers, parsed once per drawing
type Parsed = { c:string, a:number[] }[]
const parsed = new WeakMap<NodeDrawing, Parsed>()
function parse(dr:NodeDrawing) : Parsed {
    let p = parsed.get(dr)
    if (p) return p
    p = []
    for (const m of dr.d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g)) {
        if (m[1]) p.push({ c: m[1], a: [] })
        else if (p.length) p[p.length - 1].a.push(+m[2])
    }
    parsed.set(dr, p)
    return p
}

/** The drawing's path scaled by k (svg: the path at a node of radius k, without a transform). */
export function scaledPath(dr:NodeDrawing, k:number) : string {
    let s = ''
    for (const { c, a } of parse(dr)) {
        s += c
        // (an arc's rotation and flags are not lengths: 7 numbers each, the 3rd to 5th)
        const arc = c === 'A' || c === 'a'
        for (let i = 0; i < a.length; i++) {
            const j = i % 7, v = arc && j >= 2 && j <= 4 ? a[i] : a[i] * k
            s += (i ? ' ' : '') + Math.round(v * 1e6) / 1e6
        }
    }
    return s
}
