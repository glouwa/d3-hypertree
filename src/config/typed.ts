// Typed configuration entries: an option whose value is { type, ...members } (the
// layout, the projection, the transformation, the start of the navigation, the click
// action). The type names a class of a registry (or is an own function or object); the
// members are the base members every type has and the members of the type in effect.
//
// Merge (config/resolve.ts): when an overlay switches the type, the members of the type
// before are kept in inactive[<that type>] (no effect, not lost) and the new type's
// kept members come back; inactive is merged like other values. Same names in two
// types are separate values (one namespace per type). After all overlays the type's
// defaults fill what is not set (its class's static defaults: a default lives once,
// next to the option); members the type does not know are reported.
// (docs/dev/config/TYPED-OPTIONS.md)

export interface TypedFamily {
    /** members every type has (shared across a type switch) */
    base:        string[]
    /** the registered types: name -> the defaults of its own members */
    types:       ()=> { [name:string]: { [member:string]: any } }
    /** a value that stands for its type alone (a name, an own function or object): { type: v } */
    isTypeValue: (v:any)=> boolean
    /** the defaults of the base members, where the model has none of its own for them (a
     *  family inside another entry, e.g. a Bergé layout's squeeze; else the core schema) */
    baseDefaults?: { [member:string]: any }
}

// filled by the modules that own the types (registerTypedFamily), read by the resolver
export const typedFamilies : { [path:string]: TypedFamily } = {}

export function registerTypedFamily(path:string, family:TypedFamily) {
    typedFamilies[path] = family
}

/** The key of a type's namespace in inactive: only named types keep members. */
export const typeKey = (type:any) : string | null => typeof type === 'string' ? type : null

/** The members a type declares (its own, without the base). */
export function membersOf(family:TypedFamily, type:any) : string[] {
    const k = typeKey(type)
    const d = k !== null ? family.types()[k] : undefined
    return d ? Object.keys(d) : []
}
