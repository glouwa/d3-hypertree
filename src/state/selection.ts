// The selection and the paths (objects.selections, objects.pathes): the node state
// n.selected / n.highlighted and the path flags the layers show (n.pathes.*).
//
// Selection goes through the strategy interaction.selection.mode ('none', 'single',
// 'multi' with interaction.selection.max); it keeps objects.selections and the node
// state n.selected in sync and fires selection.onChange for every change.

import { N }                      from '../data/n'
import { Path }                   from './path'
import { HypertreeArgs }          from '../config/schema'
import { HypertreeState }         from './model-state'
import { stringhash, googlePalette } from '../util/ducd'

/** What the selection needs of the hypertree. */
export interface SelectionHost {
    args:  HypertreeArgs
    state: HypertreeState
    data:  N
    update: { pathes: ()=> void }
}

const pathId = (pathType:string, n:N)=> `btn-path-${pathType}` + (pathType === 'SelectionPath' ? `-${n.mergeId}` : '')

function addIfNotIn<T>(arr:T[], newE:T, side:'unshift' | 'push') : T[] {
    if (!arr) return [newE]
    if (!arr.includes(newE)) arr[side](newE)
    return arr
}

/** Selects or deselects n according to interaction.selection.mode, then redraws. */
export function select(ht:SelectionHost, n:N, selected:boolean) {
    const mode = ht.args.interaction.selection.mode
    if (!n || mode === 'none') return
    if (selected === ht.state.selections.includes(n)) return
    if (selected) {
        if (mode === 'single')
            for (const s of [...ht.state.selections]) setSelected(ht, s, false)
        setSelected(ht, n, true)
        const max = ht.args.interaction.selection.max
        while (mode === 'multi' && ht.state.selections.length > max)
            setSelected(ht, ht.state.selections[0], false)   // the oldest
    }
    else
        setSelected(ht, n, false)
    ht.update.pathes()
}

/** The single place that changes the selection state of a node. */
export function setSelected(ht:SelectionHost, n:N, selected:boolean) {
    const selections = ht.state.selections
    if (selected === selections.includes(n)) return
    if (selected) {
        selections.push(n)
        addPath(ht, 'SelectionPath', n)
    }
    else {
        ht.state.selections = selections.filter(e=> e !== n)
        removePath(ht, 'SelectionPath', n)
    }
    n.selected = selected
    if (ht.args.interaction.selection.onChange)
        ht.args.interaction.selection.onChange(n, selected)
}

/** Deselects every node and redraws. */
export function clearSelection(ht:SelectionHost) {
    for (const s of [...ht.state.selections]) setSelected(ht, s, false)
    ht.update.pathes()
}

/**
 * The head of a path type (one per type: an existing one is removed first; the
 * highlight path has the highlighted node as its head, n.highlighted follows).
 */
export function setPathHead(ht:SelectionHost, path:Path, n:N) {
    const pt = path ? path.type : 'HighlightPath'

    const oldPathId = pathId(pt, n)
    const oldPath = ht.state.pathes.find(e=> e.id === oldPathId)

    if (oldPath) {
        removePath(ht, pt, oldPath.head)
        if (pt === 'HighlightPath') oldPath.head.highlighted = false
    }
    if (n) {
        addPath(ht, pt, n)
        if (pt === 'HighlightPath') n.highlighted = true
    }
}

/** Marks the nodes whose name or label contains the query with a Query path (all others are cleared). */
export function selectQuery(ht:SelectionHost, query:string) {
    const lq = query ? query.toLowerCase() : null
    ht.data.each(n=> {
        n.pathes.partof = []
        n.pathes.headof = undefined
        n.pathes.labelcolor = undefined
        n.pathes.finalcolor = undefined
        n.pathes.isPartOfAnyQuery = false
    })
    ht.state.pathes = []
    ht.data.each(n=> {
        if (n.data) {
            if (n.data.name.toLowerCase().includes(lq))
                addPath(ht, 'Query', n)
            if (n.precalc && n.precalc.label)
                if (n.precalc.label.toLowerCase().includes(lq))
                addPath(ht, 'Query', n)
        }
    })
    ht.update.pathes()
}

export function addPath(ht:SelectionHost, pathType:string, n:N) : Path {
    const plidx = stringhash(n.precalc.label)
    const color = ({
        'HighlightPath': 'none',
        'Query': googlePalette(15)
    })[pathType] || googlePalette(plidx) || googlePalette(1)

    const newpath:Path = {
        type:      pathType,
        id:        pathId(pathType, n),
        icon:      ({ 'HighlightPath':'mouse' })[pathType] || 'place',
        head:      n,
        headName:  n.precalc.label,
        ancestors: n.ancestors(),
        color:     color,
    }

    ht.state.pathes.push(newpath)
    n.pathes.headof = newpath
    if (pathType !== 'HighlightPath')
        n.pathes.finalcolor = n.pathes.labelcolor = newpath.color

    // the node context of every node on the path
    n.ancestors().forEach((pn:N)=> {
        pn.pathes.partof = addIfNotIn(pn.pathes.partof, newpath, pathType === 'HighlightPath' ? 'push' : 'unshift')
        if (pathType !== 'HighlightPath')
            pn.pathes.finalcolor = newpath.color
        pn.pathes[`isPartOfAny${pathType}`] = true
    })
    return newpath
}

export function removePath(ht:SelectionHost, pathType:string, n:N) {
    const id = pathId(pathType, n)

    ht.state.pathes = ht.state.pathes.filter(e=> e.id !== id)
    n.pathes.headof = undefined
    if (pathType !== 'HighlightPath')
        n.pathes.labelcolor = undefined
    n.ancestors().forEach((pn:N)=> {
        pn.pathes.partof = pn.pathes.partof.filter(e=> e.id !== id)
        pn.pathes.finalcolor = pn.pathes.partof.length > 0
            ? pn.pathes.partof[0].color
            : undefined

        if (pn.pathes.finalcolor === 'none')
            pn.pathes.finalcolor = undefined

        const nodeFlagName = `isPartOfAny${pathType}`
        pn.pathes[nodeFlagName] = pn.pathes.partof.some(e=> e.type === pathType)
    })
}
