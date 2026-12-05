import { N }                        from '../data/n'
import { IUnitDisk }                from "../view/unitdisk"
import { TransformationCache }      from './frame-cache'
import { LabelRings, RelatednessOptions } from '../config/schema'
import { relatednessFactor }        from './culling'

// The parts of the frame after the culling: the voronoi cells, the label selection
// and the images.

/** The limit of the label layers (option maxLabels) by default. */
export const DEFAULT_MAX_LABELS = 25

export function doVoronoiStuff(ud:IUnitDisk, cache:TransformationCache) {
    // the voronoi diagram holds at least the clickable nodes: the click finds its node in it
    cache.voronoiDiagram = ud.voronoiLayout(
        cache.unculledNodes.filter((n:N)=> n.precalc.clickable)
    )
    cache.cells = cache.voronoiDiagram.polygons()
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

export function doImageStuff(ud:IUnitDisk, cache:TransformationCache) {
    cache.images = cache.unculledNodes
        .filter((e:N)=> e.precalc.imageHref)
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
    const candidates = cache.unculledNodes.filter((n:N)=> n.precalc.label && !n.outOfView && !n.precalc.labelOnHover)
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
    const rel = ud.args.model.filter.relatedness
    const ρmax = rel && rel.labels ? relatednessMax(rel) : 1
    const pairs = r.others.map(n=> ({ n, p: labelPriority(ud, n, ρmax) }))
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
        const nearest = r.others.length > n ? ranked(ud, r).slice(0, n) : r.others
        list = cache.labelsByMax[m] = r.root ? [r.root, ...nearest] : nearest
        if (m === DEFAULT_MAX_LABELS) cache.labels = list
    }
    return list
}

/**
 * The labels of a label layer, at most maxLabels, as its options ask:
 *   highlightLabel:      the node under the mouse (n.highlighted): always, it counts
 *   highlightPathLabels: the nodes on the path from it to the root, nearest first, together
 *                    with the highlight label at most highlightPathMax, by default half of
 *                    maxLabels (the ones near the root are left out first)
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
export function labelsWithHover(ud:IUnitDisk, args:{ maxLabels?:number, highlightLabel?:boolean, highlightPathLabels?:boolean, highlightPathMax?:number | null, rootLabel?:boolean, rootLabelHighlight?:boolean }) : N[] {
    const shown = (n:N)=> n.precalc.label && !n.outOfView
    const unculled = ud.cache.unculledNodes
    // the root: while visible; with rootLabelHighlight always (the layer keeps its label
    // in the view)
    const r = !args.rootLabel ? undefined : args.rootLabelHighlight ? ud.view.hypertree.data : unculled.find((n:N)=> !n.parent)
    const root = r && (args.rootLabelHighlight ? !!r.precalc.label : shown(r)) ? [r] : []
    const pinnedOf = ud.args.model.filter.labels.pinned
    if (!args.highlightLabel && !args.highlightPathLabels && !root.length && !pinnedOf) return labelsFor(ud, args.maxLabels)
    const max = args.maxLabels === undefined || args.maxLabels === null ? DEFAULT_MAX_LABELS : args.maxLabels
    const highlight = args.highlightLabel ? unculled.filter((n:N)=> n.highlighted && shown(n) && !root.includes(n)) : []
    // filter.labels.pinned: the nodes the application always labels, from the candidates
    // (visible, with a label, not labelOnHover; the ranking's root first, then the others
    // by priority, since 2026-12-02; before in the walk's order), after the root and the
    // highlighted node
    let pinned:N[] = []
    if (pinnedOf) {
        const rk = labelRanking(ud)
        const candidates = (rk.root ? [rk.root, ...ranked(ud, rk)] : ranked(ud, rk)).filter(n=> !root.includes(n) && !highlight.includes(n))
        pinned = pinnedOf(candidates, ud.cache.relReference, ud.cache.centerNode)
            .slice(0, Math.max(0, max - root.length - highlight.length))
    }
    const fixed = [...root, ...highlight, ...pinned]
    const onPath = !args.highlightPathLabels ? [] : unculled
        .filter((n:N)=> !fixed.includes(n) && n.pathes && n.pathes.isPartOfAnyHighlightPath && shown(n))
    const rings = ud.args.model.filter.labels.rings
    // the path (with the highlighted node, its head) gets at most highlightPathMax, by default half
    // of the limit; the rest stays for the labels by weight (until 2026-11-30 the path took
    // all it needed)
    const pathMax = args.highlightPathMax === undefined || args.highlightPathMax === null ? Math.floor(max / 2) : args.highlightPathMax
    const path = (rings ? withinRings(ud, onPath, rings) : onPath)
        .sort((a, b)=> b.depth - a.depth)                          // the highlighted node (its head), then the nearest
        .slice(0, Math.max(0, Math.min(max - fixed.length, pathMax - highlight.length)))
    const taken = new Set([...fixed, ...path])
    const rest = Math.max(0, max - taken.size)
    // the others: the rest of the limit (a node already on the path does not count twice;
    // both lists are prefixes of the ranking, labelsFor)
    let base = rest ? labelsFor(ud, rest) : []
    const twice = base.filter(n=> taken.has(n)).length
    if (twice) base = labelsFor(ud, rest + twice)
    return base.filter(n=> !taken.has(n)).slice(0, rest).concat(root, highlight, pinned, path)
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
 * The weight of a node when choosing labels (label layers, labels-placed priority):
 * filter.labels.score (e.g. a felt importance), else (or when it gives undefined, null
 * or NaN) the subtree weight precalc.cullingWeight. The score gets the node the
 * relatedness is measured from (filter.relatedness; the region the user explores, e.g. to
 * weigh a node relative to it), undefined without relatedness.
 */
export function labelWeight(ud:IUnitDisk, n:N) : number {
    const labelScore = ud.args.model.filter.labels.score
    const s = labelScore ? labelScore(n, ud.cache ? ud.cache.relReference : undefined) : undefined
    return s === undefined || s === null || isNaN(s) ? (n.precalc.cullingWeight || 1) : s
}

/** The largest ρ filter.relatedness gives: the boost in the middle, else the largest of below (at least 1). */
export function relatednessMax(rel:RelatednessOptions) : number {
    return Math.max(1, rel.boostRadius ? (rel.boost || 1) : Math.max(1, ...(rel.below || [])))
}

/**
 * The score of a node when choosing labels and when placed labels compete for room:
 * its weight (labelWeight) times its display scale (1 at the center, 0 at the rim) to
 * the power filter.labels.centerDistance. By default squared: heavy nodes near the center
 * first; 0: the weight alone. ρmax: relatednessMax of the frame's relatedness options,
 * when the caller has it (the ranking computes it once per frame).
 */
export function labelPriority(ud:IUnitDisk, n:N, ρmax?:number) : number {
    const p = ud.args.model.filter.labels.centerDistance
    // filter.relatedness (experimental): × the relation to the center node, set by the culling
    const rel = ud.args.model.filter.relatedness
    // (with rel.ancestors the ancestors of the center node weakened by their level as a
    // sibling branch there, labels only: the culling needs the path to the center)
    const m = <any>n
    // (ρ over its largest possible value, boost or the largest of below: 0 … 1, the label
    // priority a product of factors 0 … 1 when the score is one too; no change of ranking)
    const ρ = !rel || !rel.labels || m.relatedness === undefined ? 1
            : (rel.ancestors && m.relDown === 0 && m.relUp > 0 ? relatednessFactor(rel, m.relUp, 1) : m.relatedness) / (ρmax === undefined ? relatednessMax(rel) : ρmax)
    const w = labelWeight(ud, n) * ρ
    return p === 2 ? w * n.distScale * n.distScale : p === 0 ? w : w * Math.pow(n.distScale, p)
}
