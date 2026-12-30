// How a layer shows the interaction state of a node (phase 2 step 8). The state
// itself (n.highlighted, n.selected and the paths to them) is set by the interaction;
// a layer option 'highlight' / 'selection' only decides what is highlighted:
//   'path'  the node and all its ancestors (the path to the root)
//   'node'  the node itself
//   false   nothing (also 'none')
// true counts as the layer's default, 'path'.

export type StateDisplay = 'path' | 'node' | 'none' | boolean

/** The bits of stateBits. */
export const HIGHLIGHTED = 1, SELECTED = 2

// what one option shows of a node: own, the node's own state; onPath, whether it is on a path to such a node
const shows = (mode:StateDisplay, own:boolean, onPath:boolean) : boolean =>
    mode === 'node' ? own : mode !== false && mode !== 'none' && onPath

/**
 * A node's state as a layer shows it, by its options highlight and selection: HIGHLIGHTED
 * and SELECTED as bits (0: neither). Asked once per node and frame for both.
 */
export function stateBits(highlight:StateDisplay, selection:StateDisplay, d) : number {
    const p = d.pathes
    return (shows(highlight, d.highlighted, p && p.isPartOfAnyHighlightPath) ? HIGHLIGHTED : 0)
         + (shows(selection, d.selected,    p && p.isPartOfAnySelectionPath) ? SELECTED : 0)
}
