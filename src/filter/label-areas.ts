// The areas of the label quotas (filter.labels.quotas.areas, a typed option: config/typed.ts).
// A type divides the view into areas: it turns the entry's members into a function that
// gives the index of the area a node lies in; the entry's max holds the labels per area.
// A further geometry is a further entry of areaTypes (registerLabelAreas).
//
//   areas: { type: 'rings',   bounds: [.5, .8], max: [12, 8, 4] }     radii → rings, the innermost first
//   areas: { type: 'sectors', bounds: [0, 180], max: [9, 12] }        degrees → sectors
//   areas: { type: 'ringSectors', bounds: [.6], parts: [2, 8], max: [6, 6, 1, 1, …] }   rings cut into equal sectors
//   areas: null                                                       no labels by score

import { N }                   from '../data/n'
import { registerTypedFamily } from '../config/typed'
import { diskPos }             from '../geometry/cayley'

export interface LabelAreaType {
    /** the defaults of the type's members (max and unusedTo included: one namespace per type) */
    defaults: { [member:string]: any }
    /** how many areas the entry has */
    count:    (areas:any)=> number
    /**
     * For one frame: the index (0 … count − 1) of the area a node lies in. The node is
     * drawn in the frame; diskPos(n) is its position in the disk, whatever the projection.
     */
    index:    (areas:any)=> (n:N)=> number
}

const DEG = 180 / Math.PI

export const areaTypes : { [type:string]: LabelAreaType } = {
    // rings of the distance from the center of the disk: ring i reaches to bounds[i], the
    // last one from the last bound to the rim. No bounds: one area, the whole view.
    rings: {
        defaults: { bounds: [], max: [24], unusedTo: null },
        count:    a=> a.bounds.length + 1,
        index:    a=> {
            const b:number[] = a.bounds, k = b.length
            return n=> {
                const z = diskPos(n), r = Math.sqrt(z.re * z.re + z.im * z.im)
                let i = 0
                while (i < k && r >= b[i]) i++
                return i
            }
        },
    },
    // sectors seen from the center of the disk, by the direction of the node in degrees
    // (0 right, 90 down, 270 up: the screen's y axis points down, as
    // layout.rootWedge.orientation): sector i from bounds[i] to the next bound, the last
    // one around to bounds[0]. Fewer than two bounds: one area.
    sectors: {
        defaults: { bounds: [0, 180], max: [12, 12], unusedTo: null },
        count:    a=> Math.max(1, a.bounds.length),
        index:    a=> {
            const b:number[] = a.bounds, k = b.length
            if (k < 2) return ()=> 0
            return n=> {
                const z = diskPos(n)
                let deg = Math.atan2(z.im, z.re) * DEG
                if (deg < 0) deg += 360
                // the last bound at or below the direction; before the first bound: the last sector
                let i = k - 1
                while (i >= 0 && deg < b[i]) i--
                return i < 0 ? k - 1 : i
            }
        },
    },
}

// rings (as above) cut into equal sectors from 0° clockwise: ring i into parts[i] of them (no
// entry: 1). The areas ring by ring, the innermost first: labels spread around the rim
// instead of the best ones all in one direction.
areaTypes.ringSectors = {
    defaults: { bounds: [.6], parts: [2, 8], max: [6, 6, 1, 1, 1, 1, 1, 1, 1, 1], unusedTo: null },
    count:    a=> { let k = 0; for (let i = 0; i <= a.bounds.length; i++) k += Math.max(1, a.parts[i] || 1); return k },
    index:    a=> {
        const ring = areaTypes.rings.index(a), parts:number[] = [], first:number[] = []
        for (let i = 0, k = 0; i <= a.bounds.length; i++) { first.push(k); parts.push(Math.max(1, a.parts[i] || 1)); k += parts[i] }
        return n=> {
            const i = ring(n), z = diskPos(n), turn = Math.atan2(z.im, z.re) / (2 * Math.PI)
            return first[i] + Math.min(parts[i] - 1, Math.floor((turn < 0 ? turn + 1 : turn) * parts[i]))
        }
    },
}

/** An own area geometry: then filter.labels.quotas.areas: { type: name, … }. */
export function registerLabelAreas(name:string, type:LabelAreaType) : void {
    areaTypes[name] = type
}

registerTypedFamily('filter.labels.quotas.areas', {
    base:        [],
    types:       ()=> Object.fromEntries(Object.entries(areaTypes).map(([k, t])=> [k, t.defaults])),
    isTypeValue: v=> typeof v === 'string',
})
