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

export function doLabelStuff(ud:IUnitDisk, cache:TransformationCache) {
    cache.labels = selectLabels(ud, cache, DEFAULT_MAX_LABELS)
    cache.labelsByMax = {}
}

export function doImageStuff(ud:IUnitDisk, cache:TransformationCache) {
    cache.images = cache.unculledNodes
        .filter((e:N)=> e.precalc.imageHref)
}

/**
 * The labels of a label layer with the layer option maxLabels (the default limit
 * gives cache.labels). Computed once per update and limit.
 */
export function labelsFor(ud:IUnitDisk, max:number|undefined) : N[] {
    const cache = ud.cache
    if (max === undefined || max === null || max === DEFAULT_MAX_LABELS) return cache.labels
    if (!cache.labelsByMax) cache.labelsByMax = {}
    return cache.labelsByMax[max] || (cache.labelsByMax[max] = selectLabels(ud, cache, max))
}

/**
 * The labels of a label layer, at most maxLabels, as its options ask:
 *   hoverLabel:      the node under the mouse (n.hovered): always, it counts
 *   hoverPathLabels: the nodes on the path from it to the root, nearest first, together
 *                    with the hover label at most hoverPathMax, by default half of
 *                    maxLabels (the ones near the root are left out first)
 *   rootLabel:       the root (when visible): always, first, also with labelOnHover;
 *                    it counts like the hover label
 *   rootLabelHighlight: with rootLabel, the root also when it is filtered out or out of
 *                    view (labels-force keeps its label in the view)
 *   filter.labels.pinned: the nodes the application always labels (e.g. the strongest
 *                    fork in view); they count, after the root and the hover label
 *   the rest of the limit: the labels by weight and distance from the view's center (labelsFor)
 * only visible nodes with a label. Nodes with precalc.labelOnHover show their label only
 * on the hover path.
 */
export function labelsWithHover(ud:IUnitDisk, args:{ maxLabels?:number, hoverLabel?:boolean, hoverPathLabels?:boolean, hoverPathMax?:number | null, rootLabel?:boolean, rootLabelHighlight?:boolean }) : N[] {
    const shown = (n:N)=> n.precalc.label && !n.outOfView
    const unculled = ud.cache.unculledNodes
    // the root: while visible; with rootLabelHighlight always (the layer keeps its label
    // in the view)
    const r = !args.rootLabel ? undefined : args.rootLabelHighlight ? ud.view.hypertree.data : unculled.find((n:N)=> !n.parent)
    const root = r && (args.rootLabelHighlight ? !!r.precalc.label : shown(r)) ? [r] : []
    const pinnedOf = ud.args.model.filter.labels.pinned
    if (!args.hoverLabel && !args.hoverPathLabels && !root.length && !pinnedOf) return labelsFor(ud, args.maxLabels)
    const max = args.maxLabels === undefined || args.maxLabels === null ? DEFAULT_MAX_LABELS : args.maxLabels
    const hover = args.hoverLabel ? unculled.filter((n:N)=> n.hovered && shown(n) && !root.includes(n)) : []
    // filter.labels.pinned: the nodes the application always labels (from the candidates:
    // visible, with a label, not labelOnHover), after the root and the hovered node
    const pinned = !pinnedOf ? [] : pinnedOf(unculled.filter((n:N)=> shown(n) && !n.precalc.labelOnHover && !root.includes(n) && !hover.includes(n)), ud.cache.relReference, ud.cache.centerNode)
        .slice(0, Math.max(0, max - root.length - hover.length))
    const fixed = [...root, ...hover, ...pinned]
    const onPath = !args.hoverPathLabels ? [] : unculled
        .filter((n:N)=> !fixed.includes(n) && n.pathes && n.pathes.isPartOfAnyHoverPath && shown(n))
    const rings = ud.args.model.filter.labels.rings
    // the path (with the hovered node, its head) gets at most hoverPathMax, by default half
    // of the limit; the rest stays for the labels by weight (until 2026-11-30 the path took
    // all it needed)
    const pathMax = args.hoverPathMax === undefined || args.hoverPathMax === null ? Math.floor(max / 2) : args.hoverPathMax
    const path = (rings ? withinRings(ud, onPath, rings) : onPath)
        .sort((a, b)=> b.depth - a.depth)                          // the hovered node (its head), then the nearest
        .slice(0, Math.max(0, Math.min(max - fixed.length, pathMax - hover.length)))
    const taken = new Set([...fixed, ...path])
    const rest = Math.max(0, max - taken.size)
    // the others: the rest of the limit (a node already on the path does not count twice)
    let base = rest ? labelsFor(ud, rest) : []
    const twice = base.filter(n=> taken.has(n)).length
    if (twice) base = labelsFor(ud, rest + twice)
    return base.filter(n=> !taken.has(n)).slice(0, rest).concat(root, hover, pinned, path)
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

/**
 * The score of a node when choosing labels and when placed labels compete for room:
 * its weight (labelWeight) times its display scale (1 at the center, 0 at the rim) to
 * the power filter.labels.centerDistance. By default squared: heavy nodes near the center
 * first; 0: the weight alone.
 */
/** The largest ρ filter.relatedness gives: the boost in the middle, else the largest of below (at least 1). */
export function relatednessMax(rel:RelatednessOptions) : number {
    return Math.max(1, rel.boostRadius ? (rel.boost || 1) : Math.max(1, ...(rel.below || [])))
}

export function labelPriority(ud:IUnitDisk, n:N) : number {
    const p = ud.args.model.filter.labels.centerDistance
    // filter.relatedness (experimental): × the relation to the center node, set by the culling
    const rel = ud.args.model.filter.relatedness
    // (with rel.ancestors the ancestors of the center node weakened by their level as a
    // sibling branch there, labels only: the culling needs the path to the center)
    const m = <any>n
    // (ρ over its largest possible value, boost or the largest of below: 0 … 1, the label
    // priority a product of factors 0 … 1 when the score is one too; no change of ranking)
    const ρ = !rel || !rel.labels || m.relatedness === undefined ? 1
            : (rel.ancestors && m.relDown === 0 && m.relUp > 0 ? relatednessFactor(rel, m.relUp, 1) : m.relatedness) / relatednessMax(rel)
    const w = labelWeight(ud, n) * ρ
    return p === 2 ? w * n.distScale * n.distScale : p === 0 ? w : w * Math.pow(n.distScale, p)
}

function selectLabels(ud:IUnitDisk, cache:TransformationCache, max:number) : N[] {
    // the label layers draw precalc.label: nodes with only an icon are drawn by the emoji layer
    // (half-plane view: not the nodes far above the view; precalc.labelOnHover: only
    // shown for the hovered node and its path)
    const candidates = cache.unculledNodes.filter((n:N)=> n.precalc.label && !n.outOfView && !n.precalc.labelOnHover)
    const root = candidates.find(n=> !n.parent)
    const others = candidates.filter(n=> n !== root)
    // score: labelPriority (by default heavy nodes near the center first)
    const score = (n:N)=> labelPriority(ud, n)
    if (others.length > max)
        others.sort((a, b)=> score(b) - score(a))
    const n = Math.max(0, root ? max - 1 : max)
    const nearest = others.length > n ? others.slice(0, n) : others
    return root ? [root, ...nearest] : nearest
}
