import { N }                        from '../data/n'
import { IUnitDisk }                from "../view/unitdisk"
import { TransformationCache }      from './frame-cache'
import { LabelFilters, LabelQuota, RelatednessOptions } from '../config/schema'
import { relatednessFactor }        from './culling'
import { valueScale, power, above, Values } from './terms'
import { diskRadius }               from '../config/scale'
import { areaTypes }                from './label-areas'
import { diskPos }                  from '../geometry/cayley'
import { shownLabel, Box, labelSize, restCenter, overlapping, labelSizeAt, labelFont, labelHeight, labelGap, paddingsFor, textScale, textMiddle } from '../layers/label-geometry'
import { iconBoxes }                from '../layers/emoji-layer'
import { labelWidth }               from '../layers/label-measure'
import { LayerContext }             from '../view/layer'

// The parts of the frame after the culling: the voronoi cells and the label choice.
//
// The label choice (filter.labels): after the nodes are filtered, the quotas say where
// labels are and how many, the score which candidates get them within a quota.

export function doVoronoiStuff(ud:IUnitDisk, cache:TransformationCache) {
    // the voronoi diagram holds at least the clickable nodes: the click finds its node in it
    // (cache.clickable: the kept nodes with the flag, in the walk's order; culling.ts acceptInto)
    // (the cells' polygons: built when a layer asks, cache.cells, or cell by cell,
    // layers/cell-layer.ts drawGL)
    cache.voronoiDiagram = cache.cellsOf = ud.voronoiLayout(cache.clickable || [])
}

/** A new frame: the candidates and their ranking are computed when a label layer asks (chooseLabels). */
export function doLabelStuff(ud:IUnitDisk, cache:TransformationCache) {
    cache.labelRanking = undefined
    cache.labels = undefined
    cache.labelsInView = undefined
    cache.labelsOverIcons = undefined
}

/**
 * The frame's label candidates (cache.labelRanking, once per frame): the drawn nodes with
 * a label that are not labelOnHover. `ranked`: the same by score, the best first, sorted
 * once when the choice needs the order (null until then).
 */
export interface LabelRanking { candidates:N[], ranked:N[] | null }

export function labelRanking(ud:IUnitDisk) : LabelRanking {
    const cache = ud.cache
    if (cache.labelRanking) return cache.labelRanking
    // the label layers draw precalc.label: nodes with only an icon are drawn by the emoji layer
    // (cache.labelCandidates: the kept nodes with a label that is not labelOnHover, by their
    // flags, in the walk's order; culling.ts acceptInto. Only another projection than the
    // disk has nodes out of view.)
    const kept = cache.labelCandidates || []
    const candidates = ud.args.projection.kind === 'poincare' ? kept : kept.filter((n:N)=> !n.outOfView)
    return cache.labelRanking = { candidates, ranked: null }
}

// the candidates by score, the best first: the score once per candidate, then a stable sort
function ranked(ud:IUnitDisk, r:LabelRanking) : N[] {
    if (r.ranked) return r.ranked
    const score = labelScorer(ud)
    // (the score stays on the node for a scale's input, SCALE_INPUTS labelScore: valid for this frame)
    const pairs = r.candidates.map((n:N)=> { const p = score(n); n.labelScore = p; n.labelSeen = n.seen; return { n, p } })
    pairs.sort((a, b)=> b.p - a.p)
    return r.ranked = pairs.map(x=> x.n)
}

/** The largest ρ filter.weights.relatedness gives: the boost in the middle, else the largest of below (at least 1). */
export function relatednessMax(rel:RelatednessOptions) : number {
    return Math.max(1, rel.boostRadius ? (rel.boost || 1) : Math.max(1, ...(rel.below || [])))
}

/**
 * The score function of a frame (filter.labels.filters): what is the same for
 * every node (the filters that are on, i.e. not null, their scales and weights, the
 * relatedness options and their largest ρ, the reference of the importance) is read once here.
 *
 * The subtree filter's value is precalc.labelBase, computed once per tree (data/weights.ts):
 * with the weight applied, the plain value for a function in place of the filters.
 * An importance that is undefined, null or NaN for a node leaves its filter out (1).
 *
 * The result is the score of a node in the label choice and when placed labels compete for
 * room: the product of the values of the filters that are on, each to the power
 * of its weight: the subtree weight, the importance, the relatedness ρ over its largest
 * value, the display scale (1 at the center, 0 at the rim). Valid for the frame it was
 * asked in.
 */
export function labelScorer(ud:IUnitDisk) : (n:N)=> number {
    const f = ud.args.model.filter
    const own = typeof f.labels.filters === 'function' ? f.labels.filters : null
    const fl = <LabelFilters>(own ? OFF : f.labels.filters)
    const importance = own || fl.importance ? f.weights.importance : null
    const scaleI = valueScale(fl.importance ? fl.importance.scale : undefined)
    const rel = own || fl.relatedness ? f.weights.relatedness : null
    const ρmax = rel ? relatednessMax(rel) : 1
    const center = fl.centerDistance
    const ref = ud.cache ? ud.cache.relReference : undefined
    const valueI = (n:N)=> {
        const s = importance(n, ref)
        return s === undefined || s === null || isNaN(s) ? 1 : scaleI(s)
    }
    // the relation to the center node, set by the culling (with rel.ancestors the ancestors
    // of the center node weakened by their level as a sibling branch there, labels only:
    // the culling needs the path to the center)
    const valueR = (n:N)=> {
        const m = <any>n
        if (m.relatedness === undefined) return 1
        return (rel.ancestors && m.relDown === 0 && m.relUp > 0 ? relatednessFactor(rel, m.relUp, 1) : m.relatedness) / ρmax
    }
    // the distance from the center of the disk, times the projection's local scale (n.distScale
    // over its value in the disk: 1 in the disk itself)
    const distance = f.weights.centerDistance
    const valueC = (n:N)=> {
        const v = distance(diskRadius(n)) * n.distScale / n.diskDistScale
        return v > 0 ? v : 0
    }
    if (own) {
        const values = new Values(importance ? valueI : null)
        return n=> {
            values.node = n
            values.branchWeight = n.precalc.labelBase
            values.relatedness = rel ? valueR(n) : 1
            values.centerDistance = valueC(n)
            return above(own(values, n))
        }
    }
    const pi = importance ? power(fl.importance.weight) : null, pr = rel ? power(fl.relatedness.weight) : null, pc = center ? power(center.weight) : null
    return n=> {
        let w = n.precalc.labelBase
        if (importance) { const v = valueI(n); w *= pi ? pi(v) : v }
        if (rel)        { const v = valueR(n); w *= pr ? pr(v) : v }
        if (center)     { const v = valueC(n); w *= pc ? pc(v) : v }
        return w
    }
}

// (what the filters a function stands in for would be)
const OFF:LabelFilters = { branchWeight: null, importance: null, relatedness: null, centerDistance: null }

/** The score of one node in the label choice (labelScorer for many nodes of a frame). */
export function labelScore(ud:IUnitDisk, n:N) : number {
    return labelScorer(ud)(n)
}

// filter.labels.spacing (em of the labels' font) in view units: the labels' font is
// ht.state.labelHeight over draw.label.lineHeight (layers/caption-px.ts); 0 without a spacing
function spacingOf(ud:IUnitDisk) : number {
    const s = ud.args.model.filter.labels.spacing
    if (!s || !s.on || !(s.em > 0)) return 0
    const ht = ud.view.hypertree
    return s.em * ht.state.labelHeight / ud.args.model.draw.label.lineHeight
}

/**
 * filter.labels.avoidIcons: whether a node's label at its rest place (as the labels-force
 * layer puts it: label-geometry.ts restCenter, beyond the node's own icon) covers the icon
 * of another node drawn in this frame (the emoji layers', emoji-layer.ts iconBoxes);
 * undefined when off or no icon is drawn.
 */
function iconCover(ud:IUnitDisk) : ((n:N)=> boolean) | undefined {
    const avoid = ud.args.model.filter.labels.avoidIcons
    if (!avoid) return undefined
    const icons = iconBoxes(ud.layerStack.layers, ud.cache)
    if (!icons.size) return undefined
    const ctx = <LayerContext>{ parent: null, layerstack: ud.layerStack, unitdisk: ud, hypertree: ud.view.hypertree,
                                model: ud.args.model, cache: ud.cache, projection: ud.args.projection }
    const ch = labelHeight(ctx), font = labelFont(ctx), margin = (avoid.margin || 0) * font
    const all = [...icons]
    // (the size the layer labels draws them with: its own shrinkAtRim over draw.label's)
    const layer = ud.layerStack.layers && ud.layerStack.layers['labels']
    const own = layer ? layer.args.shrinkAtRim : null
    return (n:N)=> {
        const k = textScale(labelSizeAt(ctx, n, own)), mid = textMiddle(ctx, k)
        const { w, h } = labelSize(n, 'labelslen', ch, k)
        const r = restCenter(n, w, h, labelGap(ctx, k, icons.get(n), margin, mid), ctx.projection)
        // (the drawn text's box: its middle mid below the box's center)
        const box:Box = { x: r.re, y: r.im + mid, w: w + paddingsFor(ch).lr * k / 2, h }
        for (let i = 0; i < all.length; i++)
            if (all[i][0] !== n && overlapping(box, all[i][1], margin)) return true
        return false
    }
}

/**
 * The labels of a frame (filter.labels.quotas), chosen in this order; a node that has its
 * label is skipped by the quotas after it:
 *   root, highlighted, selected: their nodes
 *   pinned:  the nodes the application's function returns, in its order
 *   path:    the nodes on the path from the highlighted node to the root, nearest first
 *   focus, areas: the other candidates, the best score first, each into the middle or the
 *            area it lies in while that has a place left (areas.unusedTo: these areas also
 *            takes the places the others leave)
 * A quota takes at most its max. With show 'evenIfNotVisible' (root … path) the label
 * layer keeps the label inside the view, and a node that is not visible gets its label too
 * where the frame has its position anyway: the root (positioned in every frame) and a node
 * the filter kept that lies outside the view. No position is computed for a label.
 * A node always needs a label text, and nodes with precalc.labelOnHover are no candidates
 * of focus, areas and pinned. A pinned node without a label of its own shows its
 * precalc.labelDetail while it is pinned (n.showsDetail), as a highlighted node does.
 * filter.labels.spacing: see there.
 *
 * While the view moves the choice is made in every second frame: the frame between keeps the
 * last one's labels that are still drawn (a new label fades in, so it comes a frame later at
 * most). A frame in which the center node or the highlighted node changed always chooses.
 *
 * Returns the labels (the areas' first, then path, pinned, selected, root, highlighted:
 * the drawing order); cache.labelsInView holds the ones to keep inside the view.
 */
// the nodes the last choice showed with their detail, per unit disk (n.showsDetail)
const detailShown = new WeakMap<object, N[]>()
// the last choice per unit disk: the frame it was made in and what it was made for
const lastChoice = new WeakMap<object, { frameNo:number, center:N | undefined, head:N | undefined, labels:N[], inView:Set<N> | undefined, overIcons:Set<N> | undefined }>()
export function chooseLabels(ud:IUnitDisk) : N[] {
    const cache = ud.cache, ht = ud.view.hypertree
    const q = ud.args.model.filter.labels.quotas
    // drawn in this frame: stamped by the filter's pass (culling.ts acceptInto)
    const frameNo = cache.frameNo
    const visible = (n:N)=> n.shownAt === frameNo && !n.outOfView
    const hp = ht.state.pathes.find(p=> p.type === 'HighlightPath')
    const head:N | undefined = hp && hp.head
    // the frame after a choice, the view moving: that choice's labels
    const last = lastChoice.get(ud)
    if (last && last.frameNo === frameNo - 1 && last.center === cache.centerNode && last.head === head && ht.isAnimationRunning()) {
        // (their scores stay a scale's input, SCALE_INPUTS labelScore)
        for (const n of cache.labelCandidates || []) if (n.labelSeen === last.frameNo) n.labelSeen = n.seen
        cache.labelsInView = last.inView
        cache.labelsOverIcons = last.overIcons
        return cache.labels = last.labels.filter(n=> shownLabel(n) && (visible(n) || (keptInView(cache, n) && (!n.parent || n.shownAt === frameNo))))
    }
    const always = (line:LabelQuota)=> line.show === 'evenIfNotVisible'
    // (not visible but positioned by the frame: the root, or kept by the filter and out of view)
    const eligible = (n:N, line:LabelQuota)=> !!shownLabel(n)
        && (visible(n) || (always(line) && (!n.parent || n.shownAt === frameNo)))
    const taken = new Set<N>()

    // the nodes that are what they are: the root, the highlighted node (the head of the
    // highlight path, state/selection.ts), the selected ones
    const data:N = ht.data
    const root = q.root.max > 0 && data && eligible(data, q.root) ? [data] : []
    for (const n of root) taken.add(n)
    const highlight = q.highlighted.max > 0 && head && head.highlighted && !taken.has(head) && eligible(head, q.highlighted) ? [head] : []
    for (const n of highlight) taken.add(n)
    const selected:N[] = []
    if (q.selected.max > 0)
        for (const n of <N[]>ht.state.selections) {
            if (selected.length >= q.selected.max) break
            if (!taken.has(n) && eligible(n, q.selected)) { selected.push(n); taken.add(n) }
        }

    // the spacing: the pinned nodes keep the distance from each other (in the application's
    // order: its first always stays); the path and then the areas' candidates keep it from
    // every label taken before them. One too near is left out, its place goes on.
    const d = spacingOf(ud), d2 = d > 0 ? d * d : 0
    const covers = iconCover(ud)
    const placed:N[] = []
    const room = (n:N, icons = true)=> {
        // (the spacing first: the cheaper test)
        const p = n.cache
        if (d2)
            for (let k = 0; k < placed.length; k++) {
                const o = placed[k].cache, dx = p.re - o.re, dy = p.im - o.im
                if (dx * dx + dy * dy < d2) return false
            }
        if (icons && covers && covers(n)) return false
        if (d2) placed.push(n)
        return true
    }
    // up to limit of the nodes, in their order, each with room (icons: off the icons
    // too); the taken ones are marked
    const take = (nodes:N[], limit:number, icons = true) : N[] => {
        const out:N[] = []
        for (let i = 0; i < nodes.length && out.length < limit; i++) {
            const n = nodes[i]
            if (taken.has(n) || !room(n, icons)) continue
            out.push(n)
            taken.add(n)
        }
        return out
    }

    const rk = labelRanking(ud)
    let pinned:N[] = []
    // a pinned node without a label of its own shows its detail (n.showsDetail), as long as it
    // stays pinned: the last frame's are reset first
    for (const n of detailShown.get(ud) || []) n.showsDetail = false
    detailShown.delete(ud)
    if (q.pinned.max > 0 && q.pinned.nodes) {
        const candidates = ranked(ud, rk).filter(n=> !taken.has(n))
        const nodes = (q.pinned.nodes(candidates, cache.relReference, cache.centerNode) || []).filter(n=> n)
        const detail = nodes.filter(n=> !n.precalc.label && n.precalc.labelDetail && !taken.has(n))
        for (const n of detail) {
            n.showsDetail = true
            if (n.precalc.labelDetaillen === undefined) n.precalc.labelDetaillen = labelWidth(ht, n.precalc.labelDetail)
        }
        pinned = take(nodes.filter(n=> eligible(n, q.pinned)), q.pinned.max, q.pinned.avoidIcons !== false)
        const shown = detail.filter(n=> pinned.includes(n))
        for (const n of detail) if (!shown.includes(n)) n.showsDetail = false
        if (shown.length) detailShown.set(ud, shown)
    }
    // (a node that is not visible has its label somewhere inside the view, not at its place)
    placed.unshift(...selected.filter(visible), ...root.filter(visible), ...highlight)

    let path:N[] = []
    if (q.path.max > 0 && hp) {
        const onPath = (<N[]>hp.ancestors).filter(n=> !taken.has(n) && eligible(n, q.path))
            .sort((a, b)=> b.depth - a.depth)                           // the highlighted node (its head), then the nearest
        path = take(onPath, q.path.max)
    }

    // focus and areas: the other candidates by score, each into the middle or its area
    const others:N[] = []
    const areas:any = q.areas, type = areas ? areaTypes[areas.type] : undefined
    const focusMax = q.focus.max > 0 ? q.focus.max : 0
    if (type || focusMax) {
        const count = type ? type.count(areas) : 0, indexOf = type ? type.index(areas) : null
        const max:number[] = []
        let left = focusMax
        for (let i = 0; i < count; i++) { const m = areas.max && areas.max[i] > 0 ? areas.max[i] : 0; max.push(m); left += m }
        const used = max.map(()=> 0)
        let usedFocus = 0
        const r2 = q.focus.r * q.focus.r
        const to:number[] = !type || areas.unusedTo === null || areas.unusedTo === undefined ? [] : [].concat(areas.unusedTo)
        const areaOf = (n:N)=> {           // -1: the middle, -2: outside it and no areas
            if (!focusMax) return indexOf ? indexOf(n) : -2
            const z = diskPos(n)
            return z.re * z.re + z.im * z.im < r2 ? -1 : indexOf ? indexOf(n) : -2
        }
        // (quotas.pinned.countInAreas: the pinned labels take places where they lie)
        if (q.pinned.countInAreas)
            for (const n of pinned) {
                const a = areaOf(n)
                if (a === -2 || (a === -1 ? usedFocus >= focusMax : used[a] >= max[a])) continue
                if (a === -1) usedFocus++; else used[a]++
                left--
            }
        const waiting:N[] = []                 // of the areas unusedTo: the candidates beyond its own max, by score
        // (all candidates fit into one area and no spacing: their order does not matter, no sort)
        const list = !d2 && !covers && !focusMax && count === 1 && rk.candidates.length <= max[0] ? rk.candidates : ranked(ud, rk)
        for (let k = 0; k < list.length && left > 0; k++) {
            const n = list[k]
            if (taken.has(n)) continue
            const a = areaOf(n)
            if (a === -2) continue             // outside the middle and no areas
            if (a === -1 ? usedFocus >= focusMax : used[a] >= max[a]) {
                if (to.includes(a)) waiting.push(n)
                continue
            }
            if (!room(n)) continue
            others.push(n)
            taken.add(n)
            if (a === -1) usedFocus++; else used[a]++
            left--
        }
        for (let k = 0; k < waiting.length && left > 0; k++) {
            const n = waiting[k]
            if (!room(n)) continue
            others.push(n)
            taken.add(n)
            left--
        }
    }

    // the labels the layer keeps inside the view: those of the quotas with show
    // 'evenIfNotVisible' (the root, the highlighted and the selected nodes by what they
    // are, whichever quota counted them)
    const keepRoot = q.root.max > 0 && always(q.root), keepHighlight = q.highlighted.max > 0 && always(q.highlighted)
    const keepSelected = q.selected.max > 0 && always(q.selected)
    // (the drawing order: the highlighted node's label last, on top of every other)
    const labels = others.concat(path, pinned, selected, root, highlight)
    let kept:Set<N> | undefined
    const keep = (n:N)=> { if (!kept) kept = new Set<N>(); kept.add(n) }
    if (keepRoot || keepHighlight || keepSelected)
        for (const n of labels)
            if ((keepRoot && !n.parent) || (keepHighlight && n.highlighted) || (keepSelected && n.selected)) keep(n)
    if (always(q.pinned)) pinned.forEach(keep)
    if (always(q.path)) path.forEach(keep)
    cache.labelsInView = kept
    cache.labelsOverIcons = q.pinned.avoidIcons === false && pinned.length ? new Set(pinned) : undefined
    lastChoice.set(ud, { frameNo, center: cache.centerNode, head, labels, inView: kept, overIcons: cache.labelsOverIcons })
    return cache.labels = labels
}

/** Whether the label layer keeps this node's label inside the view (the last chooseLabels: a quota's show 'evenIfNotVisible'). */
export function keptInView(cache:TransformationCache, n:N) : boolean {
    return !!cache.labelsInView && cache.labelsInView.has(n)
}
