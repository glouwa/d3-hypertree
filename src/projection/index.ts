import { Projection }          from './projection'
import { PoincareProjection }      from './poincare'
import { CayleyProjection } from './cayley'
import { SchwarzChristoffelProjection } from './schwarz-christoffel'
import { GlatzhoferProjection }  from './glatzhofer'
import { BandProjection }        from './band'
import { HalfBandProjection }    from './half-band'
import { RadialProjection, StretchProjection, SquircleProjection, SectorProjection } from './euclidean'
import { OrientedProjection, rotationBetween } from './oriented'
import type { Growth } from './projection'
import { registerTypedFamily } from '../config/typed'

export type { Projection, ArcCurvature, ViewBox, Growth } from './projection'
export { PoincareProjection, CayleyProjection, SchwarzChristoffelProjection, GlatzhoferProjection, BandProjection, HalfBandProjection,
         RadialProjection, StretchProjection, SquircleProjection, SectorProjection, OrientedProjection }

/** The named projections (view.projection's type). */
export type ProjectionName = 'poincare' | 'cayley' | 'schwarz-christoffel' | 'glatzhofer' | 'band' | 'half-band'
                           | 'klein' | 'equal-area' | 'equidistant' | 'gans' | 'stretch' | 'squircle' | 'sector'
export const PROJECTION_NAMES : ProjectionName[] = ['poincare', 'cayley', 'schwarz-christoffel', 'glatzhofer', 'band', 'half-band',
                                                   'klein', 'equal-area', 'equidistant', 'gans', 'stretch', 'squircle', 'sector']

// view.projection, a typed option (config/typed.ts): { type: <a name> } or an own
// Projection object as the type; the names have no members yet
registerTypedFamily('view.projection', {
    base:        [],
    types:       ()=> Object.fromEntries(PROJECTION_NAMES.map(k=> [k, {}])),
    isTypeValue: v=> typeof v === 'string' || (typeof v === 'object' && v !== null && 'kind' in v && !('type' in v)),
})

/**
 * The projection of view.projection: a ProjectionName or an own Projection; with
 * view.growth turned so that the tree grows in that screen direction (oriented.ts).
 */
export function createProjection(view:ProjectionName | Projection | undefined,
                                 rootWedge:{ orientation:number, angle:number }, growth?:Growth | 'auto' | null) : Projection {
    const inner = baseProjection(view, rootWedge)
    return growth && growth !== 'auto' && rotationBetween(inner.growth || 'up', growth) ? new OrientedProjection(inner, growth) : inner
}

function baseProjection(view:ProjectionName | Projection | undefined, rootWedge:{ orientation:number, angle:number }) : Projection {
    if (view && typeof view === 'object') return view
    switch (view) {
        case 'cayley':              return new CayleyProjection(rootWedge)
        case 'schwarz-christoffel': return new SchwarzChristoffelProjection(rootWedge)
        case 'glatzhofer':          return new GlatzhoferProjection(rootWedge)
        case 'band':                return new BandProjection(rootWedge)
        case 'half-band':           return new HalfBandProjection(rootWedge)
        case 'klein': case 'equal-area': case 'equidistant': case 'gans':
                                    return new RadialProjection(view, rootWedge)
        case 'stretch':             return new StretchProjection(rootWedge)
        case 'squircle':            return new SquircleProjection(rootWedge)
        case 'sector':              return new SectorProjection(rootWedge)
    }
    return new PoincareProjection()
}

/**
 * The projections whose view center is the disk's center and that map the whole disk
 * bijectively: navigation.bounds.keepTreeInView applies its disk rules there (not in the
 * half-plane, whose focus is no visible point, nor in own projections).
 */
export const KEEP_IN_VIEW_KINDS = new Set(['poincare', 'schwarz-christoffel', 'glatzhofer', 'band', 'half-band',
                                           'klein', 'equal-area', 'equidistant', 'gans', 'stretch', 'squircle', 'sector'])
