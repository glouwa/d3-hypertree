// DOM writes only when the value changes: the one mechanism the layers use for classes,
// inline styles and attributes (positions included). d3's classed(), style() and attr()
// write every element every time, even with the same value; the layers' updateColor and
// updateTransform run in the data join on every frame while dragging, and those writes
// and the style recalculation they cause took about a quarter of a frame on a phone.
// A frame where the view did not move (a frame of the weight filter, the detail frame
// after a gesture) wrote every position again with the value it had: up to 99 % of its
// writes (docs/dev/rendering/RENDER-AUDIT.md, finding 4). The value last written is kept on the
// element (an expando per class, property or attribute); a value set elsewhere (CSS,
// create, a direct setAttribute) is not known, so the first call writes. An attribute
// written here must not be written by other means afterwards.

// the expando's name for a class, property or attribute: built once per name (until
// 2026-12-05 a string concatenation per write call, thousands per frame)
const keysOf = (prefix:string)=> {
    const keys = new Map<string, string>()
    return (name:string) : string => {
        let k = keys.get(name)
        if (k === undefined) keys.set(name, k = prefix + name)
        return k
    }
}
const classKey = keysOf('__class_'), styleKey = keysOf('__style_'), attrKey = keysOf('__attr_')

/** The class on or off, if it changed since the last call for this element. */
export function setClass(el:Element, name:string, on:any) : void {
    const key = classKey(name), v = Boolean(on)
    if ((el as any)[key] === v) return
    el.classList.toggle(name, v)
    ;(el as any)[key] = v
}

/** The inline style property (null, undefined or '' removes it), if it changed. */
export function setStyle(el:Element, prop:string, value:any) : void {
    const key = styleKey(prop)
    const v = value === null || value === undefined || value === '' ? null : String(value)
    if ((el as any)[key] === v) return
    const style = (el as HTMLElement | SVGElement as any).style as CSSStyleDeclaration
    if (v === null) style.removeProperty(prop); else style.setProperty(prop, v)
    ;(el as any)[key] = v
}

/** The attribute (null or undefined removes it), if it changed. */
export function setAttr(el:Element, name:string, value:any) : void {
    const key = attrKey(name)
    const v = value === null || value === undefined ? null : String(value)
    if ((el as any)[key] === v) return
    if (v === null) el.removeAttribute(name); else el.setAttribute(name, v)
    ;(el as any)[key] = v
}

/**
 * selection.attr(name, value) with setAttr: for every element of a d3 selection, the
 * value a constant or a function of the datum (d, i, nodes). Returns the selection.
 */
export function attrs(s:any, name:string, value:any) : any {
    return s.each(function(d, i, nodes) { setAttr(this, name, typeof value === 'function' ? value.call(this, d, i, nodes) : value) })
}

/** selection.style(prop, value) with setStyle (see attrs). */
export function styles(s:any, prop:string, value:any) : any {
    return s.each(function(d, i, nodes) { setStyle(this, prop, typeof value === 'function' ? value.call(this, d, i, nodes) : value) })
}
