import { N }                        from '../data/n'
import { IUnitDisk }                from "../view/unitdisk"
import { TransformationCache }      from './frame-cache'
import { LabelRings, RelatednessOptions } from '../config/schema'
import { relatednessFactor }        from './culling'
import { termFunction }             from './terms'

// The parts of the frame after the culling: the voronoi cells, the label selection
// and the images.

/** The limit of the label layers (option maxLabels) by default. */
export const DEFAULT_MAX_LABELS = 25

export function doVoronoiStuff(ud:IUnitDisk, cache:TransformationCache) {
    // the voronoi diagram holds at least the clickable nodes: the click finds its node in it
    // (cache.clickable: the kept nodes with the flag, in the walk's order; culling.ts acceptInto)
    // (the cells' polygons: built when a layer asks, cache.cells, or cell by cell,
    // layers/cell-layer.ts drawGL; until 2026-12-05 all of them here on every frame)
    cache.voronoiDiagram = cache.cellsOf = ud.voronoiLayout(cache.clickable || [])
}

/**
 * A new frame: the label lists are computed when a label layer asks (labelsFor,
 * labelsWithHover). Until 2026-12-02 the default limit's list was sorted here on every
 * frame, with the score in the sort's comparator, and read by no one when every layer
 * has its own maxLabels (the application's: 30, 50, 12).
 */
export function doLabelStuff(ud:IUnitDisk, cache:TransformationCache) {
    cache.labelRanking = undefined
    cache.labels = undefined
    cache.labelsByMax = {}
}

/**
 * The frame's label candidates (cache.labelRanking, once per frame): the visible nodes
 * with a label that are not labelOnHover; the root apart from the others. `ranked`: the
 * others by labelPriority, the best first, sorted once when a layer needs more than fit
 * (null until then: with few candidates they are taken in the walk's order, as always).
 */
export interface LabelRanking { root:N | undefined, others:N[], ranked:N[] | null }

export function labelRanking(ud:IUnitDisk) : LabelRanking {
    const cache = ud.cache
    if (cache.labelRanking) return cache.labelRanking
    // the label layers draw precalc.label: nodes with only an icon are drawn by the emoji layer
    // (half-plane view: not the nodes far above the view; precalc.labelOnHover: only
    // shown for the highlighted node and its path)
    // (cache.labelCandidates: the kept nodes with a label that is not labelOnHover, by their
    // flags, in the walk's order; culling.ts acceptInto. Only another projection than the
    // disk has nodes out of view.)
    const kept = cache.labelCandidates || []
    const candidates = ud.args.projection.kind === 'poincare' ? kept : kept.filter((n:N)=> !n.outOfView)
    const root = candidates.find(n=> !n.parent)
    const others = root ? candidates.filter(n=> n !== root) : candidates
    return cache.labelRanking = { root, others, ranked: null }
}

// the others by priority, the best first: the priority once per candidate, then a
// stable sort (until 2026-12-02 the score was called in the comparator, twice per
// comparison and in up to three sorts per frame: ~36 calls per candidate and frame, 21 ms
// of a phone's frame of the Tree of Life; the order is the same, the sort is stable)
function ranked(ud:IUnitDisk, r:LabelRanking) : N[] {
    if (r.ranked) return r.ranked
    const rel = ud.args.model.filter.weights.relatedness
    const ρmax = rel && termFunction(ud.args.model.filter.labels.terms.relatedness) ? relatednessMax(rel) : 1
    // (the term functions and the importance once for all candidates: priorityWith)
    const f = ud.args.model.filter, terms = f.labels.terms
    const ti = termFunction(terms.importance), tr = termFunction(terms.relatedness), tc = termFunction(terms.centerDistance)
    const importance = f.weights.importance, ref = ud.cache.relReference
    const pairs = r.others.map(n=> ({ n, p: priorityWith(n, ti, importance, ref, tr, rel, ρmax, tc) }))
    pairs.sort((a, b)=> b.p - a.p)
    return r.ranked = pairs.map(x=> x.n)
}

/**
 * The labels of a label layer with the layer option maxLabels (the default limit
 * gives cache.labels). Computed once per update and limit: the root (when visible)
 * and the best of the others (labelRanking).
 */
export function labelsFor(ud:IUnitDisk, max:number|undefined) : N[] {
    const cache = ud.cache
    const m = max === undefined || max === null ? DEFAULT_MAX_LABELS : max
    if (!cache.labelsByMax) cache.labelsByMax = {}
    let list = cache.labelsByMax[m]
    if (!list) {
        const r = labelRanking(ud)
        const n = Math.max(0, r.root ? m - 1 : m)
        const d = spacingOf(ud)
        const nearest = d > 0 ? spaced(ranked(ud, r), n, d) : r.others.length > n ? ranked(ud, r).slice(0, n) : r.others
        list = cache.labelsByMax[m] = r.root ? [r.root, ...nearest] : nearest
        if (m === DEFAULT_MAX_LABELS) cache.labels = list
    }
    return list
}

// filter.labels.spacing (em of the labels' font) in view units: the labels' font is
// ht.state.labelHeight over draw.label.lineHeight (layers/caption-px.ts); 0 without a spacing
function spacingOf(ud:IUnitDisk) : number {
    const s = ud.args.model.filter.labels.spacing
    if (!(s > 0)) return 0
    const ht = ud.view.hypertree
    return s * ht.state.labelHeight / ud.args.model.draw.label.lineHeight
}

// filter.labels.spacing: at most n of the ranked nodes, in their order, each at least d (view
// units) from every one taken before. (A prefix for a larger n: the same choice goes on.)
function spaced(list:N[], n:number, d:number) : N[] {
    const out:N[] = [], d2 = d * d
    for (let i = 0; i < list.length && out.length < n; i++) {
        const p = list[i].cache
        let free = true
        for (let k = 0; k < out.length; k++) {
            const q = out[k].cache, dx = p.re - q.re, dy = p.im - q.im
            if (dx * dx + dy * dy < d2) { free = false; break }
        }
        if (free) out.push(list[i])
    }
    return out
}

/**
 * The labels of a label layer, at most maxLabels, as its options ask:
 *   highlightLabel:      the node under the mouse (n.highlighted): always, it counts
 *   highlightPathLabels: the nodes on the path from it to the root, nearest first, together
 *                    with the highlight label at most highlightPathMax, by default half of
 *                    maxLabels (the ones near the root are left out first)
 *   selectionLabels: the selected nodes (n.selected, when visible): always, before all others
 *                    (the oldest selection first)
 *   rootLabel:       the root (when visible): always, first, also with labelOnHover;
 *                    it counts like the highlight label
 *   rootLabelHighlight: with rootLabel, the root also when it is filtered out or out of
 *                    view (labels-force keeps its label in the view)
 *   filter.labels.pinned: the nodes the application always labels (e.g. the strongest
 *                    fork in view); they count, after the root and the highlight label
 *   the rest of the limit: the labels by weight and distance from the view's center (labelsFor)
 * only visible nodes with a label. Nodes with precalc.labelOnHover show their label only
 * on the highlight path.
 */
export function labelsWithHover(ud:IUnitDisk, args:{ maxLabels?:number, highlightLabel?:boolean, highlightPathLabels?:boolean, highlightPathMax?:number | null, rootLabel?:boolean, rootLabelHighlight?:boolean, selectionLabels?:boolean }) : N[] {
    const shown = (n:N)=> n.precalc.label && !n.outOfView
    // drawn in this frame: stamped by the filter's pass (culling.ts acceptInto). The root, the
    // highlighted node and its path are asked directly (until 2026-12-05 each by a search
    // through all visible nodes, per label layer and frame)
    const frameNo = ud.cache.frameNo
    const drawn = (n:N)=> n.shownAt === frameNo
    // the root: while visible; with rootLabelHighlight always (the layer keeps its label
    // in the view)
    const data = ud.view.hypertree.data
    const r = !args.rootLabel ? undefined : args.rootLabelHighlight ? data : data && drawn(data) ? data : undefined
    const max = args.maxLabels === undefined || args.maxLabels === null ? DEFAULT_MAX_LABELS : args.maxLabels
    // the selected nodes (selectionLabels): first in the limit, while drawn (the selection's
    // paths keep their nodes in the frame: culling.ts addPathToUnculled)
    const selected = !args.selectionLabels ? [] : ud.view.hypertree.state.selections.filter((n:N)=> drawn(n) && shown(n)).slice(0, max)
    const r0 = r && (args.rootLabelHighlight ? !!r.precalc.label : shown(r)) && !selected.includes(r) ? [r] : []
    const root = r0.slice(0, Math.max(0, max - selected.length))
    const pinnedOf = ud.args.model.filter.labels.pinned
    if (!args.highlightLabel && !args.highlightPathLabels && !root.length && !pinnedOf && !selected.length) return labelsFor(ud, args.maxLabels)
    // the highlight path (state/selection.ts): its head is the highlighted node (n.highlighted)
    const hp = ud.view.hypertree.state.pathes.find(p=> p.type === 'HighlightPath')
    const head:N | undefined = hp && hp.head
    const highlight = args.highlightLabel && head && head.highlighted && drawn(head) && shown(head) && !root.includes(head) && !selected.includes(head)
        && selected.length + root.length < max ? [head] : []
    // filter.labels.pinned: the nodes the application always labels, from the candidates
    // (visible, with a label, not labelOnHover; the ranking's root first, then the others
    // by priority, since 2026-12-02; before in the walk's order), after the root and the
    // highlighted node
    // filter.labels.spacing: the pinned nodes keep that distance from each other (in the
    // application's order: its first, e.g. the strongest fork, always stays); the path and then
    // the others by priority keep it from every label placed before them (the selected
    // nodes, the root, the highlighted node, the pinned ones included). One too near is left
    // out, its place goes on.
    const d = spacingOf(ud), d2 = d > 0 ? d * d : 0
    const placed:N[] = []
    const room = (n:N)=> {
        if (!d2) return true
        const p = n.cache
        for (let k = 0; k < placed.length; k++) {
            const q = placed[k].cache, dx = p.re - q.re, dy = p.im - q.im
            if (dx * dx + dy * dy < d2) return false
        }
        placed.push(n)
        return true
    }
    // up to limit of the nodes, in their order, each with room (spacing)
    const take = (nodes:N[], limit:number) : N[] => {
        const out:N[] = []
        for (let i = 0; i < nodes.length && out.length < limit; i++) if (room(nodes[i])) out.push(nodes[i])
        return out
    }
    let pinned:N[] = []
    if (pinnedOf) {
        const rk = labelRanking(ud)
        const candidates = (rk.root ? [rk.root, ...ranked(ud, rk)] : ranked(ud, rk)).filter(n=> !root.includes(n) && !highlight.includes(n) && !selected.includes(n))
        pinned = take(pinnedOf(candidates, ud.cache.relReference, ud.cache.centerNode),
                      Math.max(0, max - selected.length - root.length - highlight.length))
    }
    placed.unshift(...selected, ...root, ...highlight)
    const fixed = [...selected, ...root, ...highlight, ...pinned]
    const onPath = !args.highlightPathLabels || !hp ? [] : (<N[]>hp.ancestors)
        .filter((n:N)=> drawn(n) && !fixed.includes(n) && shown(n))
    const rings = ud.args.model.filter.labels.rings
    // the path (with the highlighted node, its head) gets at most highlightPathMax, by default half
    // of the limit; the rest stays for the labels by weight (until 2026-11-30 the path took
    // all it needed)
    const pathMax = args.highlightPathMax === undefined || args.highlightPathMax === null ? Math.floor(max / 2) : args.highlightPathMax
    const path = take((rings ? withinRings(ud, onPath, rings) : onPath)
        .sort((a, b)=> b.depth - a.depth),                         // the highlighted node (its head), then the nearest
        Math.max(0, Math.min(max - fixed.length, pathMax - highlight.length)))
    const taken = new Set([...fixed, ...path])
    const rest = Math.max(0, max - taken.size)
    // spacing: the others by priority, each with room beside all placed so far
    if (d2) {
        const others = rest ? take(ranked(ud, labelRanking(ud)).filter(n=> !taken.has(n)), rest) : []
        return others.concat(selected, root, highlight, pinned, path)
    }
    // the others: the rest of the limit (a node already on the path does not count twice;
    // both lists are prefixes of the ranking, labelsFor)
    let base = rest ? labelsFor(ud, rest) : []
    const twice = base.filter(n=> taken.has(n)).length
    if (twice) base = labelsFor(ud, rest + twice)
    return base.filter(n=> !taken.has(n)).slice(0, rest).concat(selected, root, highlight, pinned, path)
}

/**
 * filter.labels.rings (experimental): of the given nodes at most max[i] in ring i of the
 * distance from the center of the view (n.cachep.r, in the disk), the ones with the
 * highest label weight first. The order of the result is that of the input.
 */
function withinRings(ud:IUnitDisk, nodes:N[], rings:LabelRings) : N[] {
    const count = rings.max.map(()=> 0), keep = new Set<N>()
    const byWeight = [...nodes].sort((a, b)=> labelWeight(ud, b) - labelWeight(ud, a))
    for (const n of byWeight) {
        const r = n.cachep ? n.cachep.r : 0
        let i = 0
        while (i < rings.bounds.length && r >= rings.bounds[i]) i++
        const m = i < rings.max.length ? rings.max[i] : Infinity
        if (count[i] < m) { count[i]++; keep.add(n) }
    }
    return nodes.filter(n=> keep.has(n))
}

/**
 * The weight of a node when choosing labels (label layers, labels-placed priority): the
 * product of the label terms that read the tree (filter.labels.terms: subtree of
 * precalc.cullingWeight, importance of filter.weights.importance(n, reference)); the
 * importance gets the node the relatedness is measured from (the region the user explores,
 * e.g. to weigh a node relative to it), undefined without relatedness. An importance that
 * is undefined, null or NaN for a node leaves its term out (1).
 */
export function labelWeight(ud:IUnitDisk, n:N) : number {
    const f = ud.args.model.filter, terms = f.labels.terms
    const ti = termFunction(terms.importance), importance = f.weights.importance
    // (the subtree term: precalc.labelBase, once per tree, data/weights.ts)
    let w = n.precalc.labelBase
    if (ti && importance) {
        const s = importance(n, ud.cache ? ud.cache.relReference : undefined)
        if (s !== undefined && s !== null && !isNaN(s)) w *= ti(s)
    }
    return w
}

/** The largest ρ filter.relatedness gives: the boost in the middle, else the largest of below (at least 1). */
export function relatednessMax(rel:RelatednessOptions) : number {
    return Math.max(1, rel.boostRadius ? (rel.boost || 1) : Math.max(1, ...(rel.below || [])))
}

/**
 * The priority of a node when choosing labels and when placed labels compete for room: the
 * product of all label terms (filter.labels.terms): its weight (labelWeight: subtree,
 * importance), the relatedness term of ρ over its largest possible value (0 … 1) and the
 * centerDistance term of its display scale (1 at the center, 0 at the rim; by default
 * squared: heavy nodes near the center first). ρmax: relatednessMax of the frame's
 * relatedness options, when the caller has it (the ranking computes it once per frame).
 */
export function labelPriority(ud:IUnitDisk, n:N, ρmax?:number) : number {
    const f = ud.args.model.filter, terms = f.labels.terms, rel = f.weights.relatedness
    return priorityWith(n, termFunction(terms.importance), f.weights.importance, ud.cache ? ud.cache.relReference : undefined,
        termFunction(terms.relatedness), rel, ρmax === undefined && rel ? relatednessMax(rel) : ρmax, termFunction(terms.centerDistance))
}

type Term = ((x:number)=> number) | null
// labelPriority (labelWeight included) with what is the same for every node of a frame
// handed in: the terms' functions, the importance and its reference, the relatedness
// options and their largest ρ. The ranking asks them once per frame (until 2026-12-05 four
// lookups of a term function per candidate).
function priorityWith(n:N, ti:Term, importance:((n:N, ref?:N)=> number) | null | undefined, ref:N | undefined,
                      tr:Term, rel:RelatednessOptions | null | undefined, ρmax:number, tc:Term) : number {
    // (the subtree term: precalc.labelBase, once per tree, data/weights.ts)
    let w = n.precalc.labelBase
    if (ti && importance) {
        const s = importance(n, ref)
        if (s !== undefined && s !== null && !isNaN(s)) w *= ti(s)
    }
    // filter.weights.relatedness (experimental): the relation to the center node, set by the
    // culling (with rel.ancestors the ancestors of the center node weakened by their level as
    // a sibling branch there, labels only: the culling needs the path to the center)
    const m = <any>n
    if (tr && rel && m.relatedness !== undefined) {
        const ρ = (rel.ancestors && m.relDown === 0 && m.relUp > 0 ? relatednessFactor(rel, m.relUp, 1) : m.relatedness) / ρmax
        w *= tr(ρ)
    }
    return tc ? w * tc(n.distScale) : w
}
