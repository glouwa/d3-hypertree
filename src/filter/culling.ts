import { chooseIcons } from './icons'
import { nodeKeeps } from './keep'
import { N, F_CLICKABLE, F_LABEL, F_LABEL_ON_HOVER, F_ICON, F_IMAGE } from '../data/n'
import { IUnitDisk }                from '../view/unitdisk'
import { TransformationCache }      from './frame-cache'
import { CassignC }              from '../geometry/hyperbolic-math'
import { NodeFilters, RelatednessOptions } from '../config/schema'
import { diskArc }                  from '../projection/bend'
import { filterFunction, above, Values } from './terms'
import { importanceMaximum }        from '../data/weights'

import { doVoronoiStuff }           from './labels'
import { doLabelStuff }             from './labels'

// Bounds of the internal factor magic, only a safety net: magic must not grow without
// end for a tree that never reaches visibleNodes.min (or shrink to 0). Wide enough that
// visibleNodes alone decides the number of visible nodes (until v1 the option
// weightFilter.rangeCullingWeight, default 4..500, stopped it early).
const MAGIC_MIN = 1e-12
const MAGIC_MAX = 1e12

// One step of magic per update (× or ÷ alpha) toward visibleNodes.
//
// Many nodes can share one weight: then a single step shows or hides all of them, and
// may jump over the whole range (below min -> above max). The next step went back, and
// the visible set flipped on every update (the Metatheria branch of the Tree of Life
// flickered). So a step that overshoots is remembered as a limit: the threshold it
// crossed (lastAt: nextShowAt / nextHideAt, see below), no step crosses it again (the
// magic it reached was the limit until steps could jump: a jump landed beside it and a
// plain step slipped past, Mammalia stayed at 1303 of 750..1000); the filter then
// stays at the state below the range: fewer nodes rather than too many. The limits hold while the view stays comparable: while the
// number of visible nodes in the state where the filter stopped changes by less than
// 10 % (stoppedAt: the count when it stopped, kept while it stays stopped), and each
// limit only while the count and λ are within 10 % of the state it was learned in
// (upN/upλ: before the overshooting step). stoppedAt used to follow the
// count on every frame and the limits had no state of their own: a limit learned
// zoomed in held after zooming out, the filter stopped far above max (zoomed fully in
// and out, Mammalia showed up to 1699 nodes of 750..1000; zoomed in fast 389). Not
// tied to the center node: dragging changes it often, which reset the limits and
// brought the flicker back (dragging the Wombat on the Metatheria branch); dragging
// keeps λ.
//
// Where a step can change something is known from the last selection. A node is hidden
// when its weight <= 1 / magic; so at
// magic <= 1 / w (until 2026-12-14 W / magic, W the start node's weight, step S5 of
// FILTER-STEPS.md: the controller jumps to these values, their scale does not matter):
//   - nextHideAt: the largest 1 / w of the visible nodes a smaller magic would hide
//     (the first to go). None: nothing visible can be hidden (only the start node; until
//     2026-12-14 also every node in the focus circle, a flat tree zoomed out, e.g.
//     Coleoptera: 7669 nodes in the focus): no step down helps.
//     magic used to sink toward 0 then; moved away from the center, nothing was drawn.
//   - nextShowAt: the smallest 1 / w of the nodes hidden by their weight only (for a node
//     the walk's pre-test dropped, 1 / w at its bound: a little lower at most). None:
//     every node that can be visible is (a small tree, the culling.radius).
// A step jumps to the magic where that node changes when a plain step would change
// nothing: many nodes share a weight (all leaves 1), and zoomed fully in magic grew so
// far that zoomed out it took a factor of 27 before the first node was hidden.
type MagicLimits = { up:number, last:number, stoppedAt:number, lastN?:number,
                     upN?:number, upλ?:number, lastAt?:number }
// the state a limit was learned in: count n is not comparable to it
const differs = (a:number, learned:number|undefined)=> !!learned && Math.abs(a - learned) > .1 * learned
const magicLimits = new WeakMap<object, MagicLimits>()

// up: the factor of a step up, alpha by default (settleMagic gallops)
function adjustMagic(ud:IUnitDisk, cache:TransformationCache, up?:number) {
    const filter = ud.args.model.filter.nodes.count
    if (filter === null || !cache.unculledNodes)   // no weight culling / nothing drawn yet
        return
    // magic is state (ht.state.magic); its learned limits per filter configuration
    const st = ud.view.hypertree.state

    // Every visible node counts against visibleNodes. (Until 2026-12-14 the nodes in the
    // focus circle, filter.nodes.focus, were drawn whatever their weight and not counted,
    // with at least a quarter of the range left for the others: a fan in the focus filled
    // the view beyond max, the Fungi start 3648 nodes of 1100 … 1500. The user removed the
    // focus circle; a center distance filter that weighs the middle does its work within
    // the count. Step T3 of FILTER-STEPS.md.)
    const n = cache.unculledNodes.length
    const λ = ud.args.transformation.state.λ
    const range = filter.visibleNodes
    const alpha = filter.alpha
    const fresh = ()=> ({ up: MAGIC_MAX, last: 0, stoppedAt: 0 })
    let b = magicLimits.get(filter)
    if (!b || (b.stoppedAt && Math.abs(n - b.stoppedAt) > .1 * b.stoppedAt))
        magicLimits.set(filter, b = fresh())
    const eps = 1e-9   // magic / alpha * alpha is not exactly magic

    if (n > range.max) {
        if (b.last > 0) { b.up = Math.min(b.up, b.lastAt || st.magic); b.upN = b.lastN; b.upλ = λ }   // the step up overshot
        // a step; when it would hide nothing, half a step past nextHideAt (the first
        // visible node to be hidden); none: nothing can be hidden. Always down, even
        // when it overshoots below min: fewer rather than too many (a limit for steps
        // down kept the filter above max: the limit up expired, the one down not)
        const next = cache.nextHideAt, plain = st.magic / alpha, at = next || 0
        let m = next === null ? 0 : !at || plain <= at ? plain : at / Math.sqrt(alpha)
        // far too many: the jump to the magic that keeps the middle of the range (jumpDown)
        if (n > range.max * JUMP_ABOVE && cache.hideAts && cache.hideAts.length) {
            const j = jumpDown(cache.hideAts, n, (range.min + range.max) / 2, alpha)
            if (j < m) m = j
        }
        if (m > MAGIC_MIN) { st.magic = m; b.last = -1; b.lastAt = at; b.stoppedAt = 0 } else { b.last = 0; b.stoppedAt = b.stoppedAt || n }
    }
    else if (n < range.min) {
        // the overshoot up was learned in another state: try again
        if (differs(n, b.upN) || differs(λ, b.upλ)) { b.up = MAGIC_MAX; b.upN = b.upλ = undefined }
        // a step; when it would show nothing, half a step past nextShowAt (the first
        // hidden node to show); none: nothing more can be shown
        const next = cache.nextShowAt, plain = st.magic * (up || alpha), at = next || 0
        const m = next === null ? Infinity : !at || plain > at ? plain : at * Math.sqrt(alpha)
        if (m < b.up * (1 - eps)) { st.magic = m; b.last = 1; b.lastAt = at; b.stoppedAt = 0 } else { b.last = 0; b.stoppedAt = b.stoppedAt || n }
    }
    else { b.last = 0; b.stoppedAt = 0 }
    b.lastN = n
    stepping.set(ud, b.last !== 0)
    if (b.last !== 0) settle(ud)
}

// The jump when far too many nodes are visible (2026-12-01). One step per update (÷ alpha,
// 5 %) is far too slow when the count is a multiple of visibleNodes.max: zoomed in deep at
// the leaves, few nodes are there, so magic climbs high (Mammalia 37 000; settled zoomed
// out 1265); pinched out fast, almost nothing is hidden and the nodes flood in (Aves up to
// 4031 of 750..1000, svg), and lowering magic by 5 % per frame takes some 70 frames, a
// pinch has about 25. Every one of these frames draws all of them.
//
// The last selection knows the threshold of every visible node magic can hide: it stays
// visible while magic > 1 / w (hideAts, collectNodesByWeight). Keeping k of them is a
// magic between the k-th and the (k+1)-th smallest threshold; with the same geometry the
// next selection shows exactly those k. While the view moves, one frame late (a pinch
// changes λ by about 4 % per frame). Tried on Aves, Mammalia and Insecta (magic × 30:
// 3502–4667 nodes): the next frame showed 845–856 of the target 875. Equal thresholds at
// the cut (all leaves of one weight): all of them hidden, fewer rather than too many.
// Only downward: the hidden subtrees are not visited, how many nodes a larger magic
// would show is unknown (the steps, jumps to nextShowAt and limits above stay).
const JUMP_ABOVE = 1.1             // the jump when the count is above visibleNodes.max by more than this
function jumpDown(hideAts:number[], n:number, target:number, alpha:number) : number {
    const a = Float64Array.from(hideAts).sort()
    // the visible nodes magic cannot hide (the start node, the culling radius ...)
    const k = Math.round(target - (n - a.length))
    if (k <= 0) return a[0] / Math.sqrt(alpha)                  // even all of them: below the smallest
    if (k >= a.length) return Infinity                          // (no jump: the steps)
    return a[k] > a[k - 1] ? Math.sqrt(a[k - 1] * a[k]) : a[k - 1]
}

// A step shows its effect on the next update only. Updates come from interaction and
// animation; when they end (zooming stops at the λ bound, the mouse rests) the filter
// stopped wherever the last update left it (zoomed fully in, dragged, zoomed out:
// Mammalia 1699 nodes of 750..1000, the next 60 updates brought it to 984). So after a
// step one more frame is asked for (the frame scheduler, view/frame-scheduler.ts: it
// joins a frame that comes anyway, e.g. an animation's). It ends when the count is in
// the range or a limit stops the steps.
//
// During a gesture (a finger or the mouse button down, a wheel burst) the filter asks
// for no frames: the gesture's frames take its steps, the frame after the gesture
// settles the rest. Its own frames were up to a fifth of a drag's frames, each a full
// frame (docs/dev/rendering/RENDER-AUDIT.md, finding 3).
//
// When the view stands still (no drag, pinch, wheel or animation: nothing else draws),
// the remaining steps run at once without drawing, as settleMagic before the first
// frame, and one frame shows the result. One full frame per step (every layer drawn,
// the labels relaxed) made 10-18 frames after a wheel burst: 0.5-0.8 s of main thread
// on a desktop, 1.8 s on a phone. While the view moves, the frames come anyway.
const stepping = new WeakMap<object, boolean>()   // the last call took a step
const settling = new WeakSet<object>()            // a frame is requested
const SETTLE_STEPS = 50                           // steps at once; more go on frame by frame
function settle(ud:IUnitDisk) {
    if (ud.isDraging || ud.isWheeling || settling.has(ud)) return
    settling.add(ud)
    const ht = ud.view.hypertree
    ht.frames.beforeFrame(()=> {
        settling.delete(ud)
        if (!stepping.get(ud) || ud.isDraging || ud.isWheeling) return
        if (!ht.isAnimationRunning()) settleMagic(ud, ud.cache, SETTLE_STEPS)
        ht.frames.request('transform')
    })
}

// Experimental: the relation in the tree to the center node (filter.relatedness,
// docs/dev/filter/WEIGHTS-CONCEPT.md). up: how many levels above the center node the node's
// branch leaves the path; down: how far below that branch point it lies. The path's nodes
// (ancestors of the center, and the center) are 1; the center's subtree by `below`, the
// other branches by `up` (beyond its table × `beyond` per level). Set on the node in the
// culling walk (n.relUp, n.relDown, n.relatedness: from the parent, O(1)).
// r: the node's distance from the center of the view (for rel.boostRadius)
export function relatednessFactor(rel:RelatednessOptions, up:number, down:number, r = 0) : number {
    if (down === 0) return 1
    if (up === 0) {
        // the reference's subtree: boosted while within boostRadius of the center of the
        // view (× boost in the middle, fading to × 1 at boostRadius), else by levels
        if (rel.boostRadius) return 1 + ((rel.boost || 1) - 1) * Math.max(0, 1 - r / rel.boostRadius)
        return down < rel.below.length ? rel.below[down] : 1
    }
    const t = rel.up
    const f = up < t.length ? t[up] : farFactor(rel, up - t.length + 1)
    // the floor: far relatives less likely, never impossible (on long chains beyond^up
    // reached 1e-20: no magic brought them back, visibleNodes was out of reach)
    return Math.max(f, rel.min || 0)
}
// the factor k levels beyond the table: its last value × beyond^k, kept per options (until
// 2026-12-05 a Math.pow per visited far relative and frame)
let farOf:RelatednessOptions | null = null, farBeyond = 0, farLast = 0
const far:number[] = []
function farFactor(rel:RelatednessOptions, k:number) : number {
    const last = rel.up[rel.up.length - 1]
    if (farOf !== rel || farBeyond !== rel.beyond || farLast !== last) { farOf = rel; farBeyond = rel.beyond; farLast = last; far.length = 0 }
    let f = far[k]
    if (f === undefined) f = far[k] = last * Math.pow(rel.beyond, k)
    return f
}
function commonAncestor(a:N, b:N) : N {
    while (a.depth > b.depth) a = a.parent
    while (b.depth > a.depth) b = b.parent
    while (a !== b) { a = a.parent; b = b.parent }
    return a
}
// The node the relation is measured from. rel.reference 'middle': the lowest common
// ancestor of the last frame's visible nodes within rel.middleRadius (default .5) of the
// center of the view; when the middle is empty space between branches it is a node
// further up, and a small move changes it little (the nearest node jumped between tiny
// side branches, and with it the visibility of many nodes). 'majority': the deepest node
// below which more than half of those nodes lie (majorityNode): a few nodes of another
// branch in the middle no longer pull it far up (10 aphids among 459 beetles made the
// common ancestor Neoptera). Else the center node.
function referenceNode(rel:RelatednessOptions, center:N, last:N[] | undefined) : N {
    if ((rel.reference !== 'middle' && rel.reference !== 'majority') || !last || !last.length) return center
    const R = rel.middleRadius || .5
    if (rel.reference === 'majority') return majorityNode(last, R) || center
    let lca:N = null
    for (const n of last) if (n.cachep && n.cachep.r < R) lca = lca ? commonAncestor(lca, n) : n
    return lca || center
}
/**
 * The deepest node below which more than half of the nodes within R of the center of the
 * view lie (the node itself counts). nodes: the last frame's visible nodes in the walk's
 * order (a depth-first walk from the start node: a parent before its children). Two
 * disjoint subtrees cannot both hold more than half, so the nodes with a majority form one
 * chain from the start node down; the result is its end. O(n): the counts summed backwards
 * over the list (each node to its parent), then at most one step per level down the chain.
 */
export function majorityNode(nodes:N[], R:number) : N | null {
    // (the counts on the nodes, n.majCount valid for this call's stamp: until 2026-12-05 a
    // Map filled and read for every visible node and frame)
    const stamp = ++majStamp
    const get = (n:any)=> n.majStamp === stamp ? n.majCount : 0
    let m = 0
    for (const n of <any[]>nodes) if (n.cachep && n.cachep.r < R) { n.majCount = 1; n.majStamp = stamp; m++ }
    if (!m) return null
    for (let i = nodes.length - 1; i >= 0; i--) {
        const n = <any>nodes[i], c = get(n), p = n.parent
        if (c && p) { p.majCount = get(p) + c; p.majStamp = stamp }
    }
    const more = (n:N)=> get(n) * 2 > m
    let a = nodes[0]
    if (!more(a)) return null
    for (;;) {
        const next = (a.children || []).find(more)
        if (!next) return a
        a = next
    }
}
// up of the reference's ancestors (and the reference: 0). rel.named: only the named
// ancestors (precalc.label) count as a level: the Open Tree has many unnamed MRCA levels
// between two named groups, so a sister order was "cousin" 3–5 levels up.
// Marked on the nodes (n.relPathUp, valid for the returned stamp), and only when the
// reference or rel.named changed: the reference moves rarely. (Until 2026-12-05 a Map built
// per frame and asked for every visited node.)
let relPathStamps = 0, majStamp = 0
function referenceUps(rel:RelatednessOptions, ref:N, cache:TransformationCache) : number {
    const named = !!rel.named
    if (cache.relPathRef === ref && cache.relPathNamed === named && cache.relPathStamp) return cache.relPathStamp
    const stamp = ++relPathStamps
    let k = 0
    for (let a = <any>ref; a; a = a.parent) {
        a.relPathUp = k; a.relPathStamp = stamp
        if (!named || (a.data && a.data.name)) k++
    }
    cache.relPathRef = ref; cache.relPathNamed = named
    return cache.relPathStamp = stamp
}
// up / down of n from its parent (visited before it in this frame's walk), else by its
// nearest ancestor on the reference's path; r: the node's distance from the center of the
// view for the boost by radius (default n.cachep.r, which must be set then)
let relFrame = 0
function setRelatedness(rel:RelatednessOptions, n:N, ups:number, r?:number) {
    const m = <any>n, p = <any>n.parent
    if (m.relPathStamp === ups) { m.relUp = m.relPathUp; m.relDown = 0 }
    else if (p && p.relFrame === relFrame) { m.relUp = p.relUp; m.relDown = p.relDown + 1 }
    else {
        let a = <any>n, d = 0
        while (a && a.relPathStamp !== ups) { a = a.parent; d++ }
        m.relUp = a ? a.relPathUp : 0; m.relDown = a ? d : 0
    }
    m.relFrame = relFrame
    m.relatedness = relatednessFactor(rel, m.relUp, m.relDown, r !== undefined ? r : n.cachep ? n.cachep.r : 0)
}

// A node that is drawn in this frame (the walk's accept, a selected path's nodes), into the
// frame's groups by what it is (n.flags, data/n.ts): one test of bits here instead of a
// filter over all visible nodes per group (the voronoi diagram's clickable nodes, the label
// candidates, the images, the emojis; until 2026-12-05). Stamped: n.shownAt === cache.frameNo
// says "in unculledNodes" without a search or a Set.
function acceptInto(cache:TransformationCache, n:N) {
    n.shownAt = cache.frameNo
    const f = n.flags
    if (f & F_CLICKABLE) cache.clickable.push(n)
    if ((f & (F_LABEL | F_LABEL_ON_HOVER)) === F_LABEL) cache.labelCandidates.push(n)
    if (f & F_IMAGE) cache.images.push(n)
    if (f & F_ICON && !n.isOut) cache.emojis.push(n)
}

// the selection with the magic as it is (its callers take the count controller's step first,
// adjustMagic: it reads the count of the last selection, which this one replaces)
function collectNodesByWeight(ud:IUnitDisk, cache:TransformationCache, path:N[])
{
    const lastVisible = cache.unculledNodes            // (filter.relatedness: the reference 'middle')

    // select visible nodes
    
    const startNode =     path[0]
    // this pass's number: every node the pass processes is stamped (n.seen), so "visited
    // in this frame and visible" is a test on the node (view-bounds.ts, since 2026-12-02)
    cache.frameNo = (cache.frameNo || 0) + 1
    cache.startNode = startNode
    cache.unculledNodes = []
    // (the start node may be the root: once, a node twice in a join's data is recreated in every frame)
    cache.spezialNodes =  [ud.args.data, startNode !== ud.args.data ? startNode : null].filter(e=> e)
    cache.emojis =        []
    cache.clickable =     []
    cache.labelCandidates = []
    cache.images =        []
    cache.cellsOf =       undefined          // (the cells: of the diagram this pass may compute, cacheUpdate)

    // for adjustMagic: where the next node is hidden / shows (1 / w, see adjustMagic)
    let nextHideAt:number|null = null, nextShowAt:number|null = null
    cache.angleCulled = 0
    // the thresholds of all visible nodes magic can hide (adjustMagic's jump, jumpDown)
    const hideAts:number[] = []

    // filter.weights.relatedness: measured from the center node (the last of the path, the
    // start node) or the common ancestor of the middle (referenceNode)
    const model = ud.args.model, rel = model.filter.weights.relatedness
    const relRef = rel ? referenceNode(rel, path[path.length - 1], lastVisible) : undefined
    const relUps = rel ? referenceUps(rel, relRef, cache) : 0
    // (the labels' importance term gets it: filter.weights.importance(n, reference), labels.ts labelWeight)
    cache.relReference = relRef
    relFrame++
    // the culling's weight of a node (n.eff): the product of filter.nodes.filters (terms.ts).
    // Its static part, the subtree and the importance filter, is precalc.cullBase (once per
    // tree and configuration, data/weights.ts); per frame only the relatedness filter of
    // n.relatedness, set in the walk before it (setRelatedness). (Until 2026-12-05 the
    // whole product per visited node and frame through three getters: 4 ms of a phone's frame.)
    // A function in place of the filters (2026-12-25) gets the values and computes the weight
    // itself; at: the angle's value (siblingCuller), 1 before the siblings are compared.
    const own = typeof model.filter.nodes.filters === 'function' ? model.filter.nodes.filters : null
    const filters = <NodeFilters>(own ? {} : model.filter.nodes.filters)
    const tr = rel ? filterFunction(filters.relatedness) : null
    const base = tr ? (n:N)=> n.precalc.cullBase * tr((<any>n).relatedness === undefined ? 1 : (<any>n).relatedness)
                    : (n:N)=> n.precalc.cullBase
    // The center distance filter (2026-12-12) of filter.weights.centerDistance at the node's
    // distance r from the center (n.cachep.r in the walk): a node weighs less the nearer the
    // rim it is drawn.
    const td = filterFunction(filters.centerDistance), distance = model.filter.weights.centerDistance
    const importance = model.filter.weights.importance, tree = ud.args.data
    const values = own ? new Values(importance ? n=> importanceMaximum(tree, importance, n) : null) : null
    const ownWeight = (n:N, r:number, at:number)=> {
        values.node = n
        values.branchWeight = n.precalc.cullingWeight
        const ρ = (<any>n).relatedness
        values.relatedness = rel && ρ !== undefined ? ρ : 1
        values.centerDistance = distance(r)
        values.angle = at
        return above(own(values, n))
    }
    const eff = own ? (n:N, r:number)=> ownWeight(n, r, 1)
              : td  ? (n:N, r:number)=> base(n) * td(distance(r)) : (n:N, _r:number)=> base(n)
    cache.eff = eff
    const count = model.filter.nodes.count
    // the start node's ρ is 1 (it is on the path). (Until 2026-12-14 its weight without its
    // position was the threshold's reference W, the threshold W / magic: magic was relative
    // to the start node's weight; the controller jumps to the thresholds of the nodes, it
    // does not need that, and without the filters branchWeight and importance W was 1
    // anyway. The user: "W entfernen", step S5 of FILTER-STEPS.md.)
    if (startNode) (<any>startNode).relatedness = 1

    // The walk's pre-test (2026-12-02): how near to the center a child can be is bounded by
    // its parent's distance and the link's hyperbolic length (the Möbius map keeps lengths:
    // n.dh, n.layout.dist): r >= tanh((dh − dist) / 2). Its weight there is the most it can
    // have (the center distance filter does not grow toward the rim). When even that weight
    // is under the threshold (ρ taken at the bound's near side too: beyond boostRadius it no
    // longer depends on the position, nearer it is the most the node can have; nearBound
    // below), the bound is not nearer than the center node found so far, and the
    // culling radius is decided as well (the far side of the bound inside it, or the near
    // side beyond), the node is out by its weight without its transformation: the same
    // decision the full test takes, within EPS of the disk. The fringe of a fan (every
    // child of a visible node) was a multiple of the visible nodes, each one transformed
    // only to be dropped.
    // (compared as radii: with the parent at radius r and the link's radius t, tanh of half
    // its length, the child lies between (r − t) / (1 − r t) and (r + t) / (1 + r t), the
    // Möbius sum; EPS in r, so the full test decides within it of a radius. Until
    // 2026-12-05 as hyperbolic distances, with an atanh per node with children.)
    // The link's radius comes from the layout without placing the node where the layout
    // can tell (Layout.linkRadius, Bergé): a dropped node is not placed at all, which counts
    // whenever λ changes (wheel, pinch, the start animation: every looked-at node was
    // placed anew, most of them only to be dropped).
    // (Until 2026-12-14 only for a child of a node outside the focus circle, filter.nodes.focus,
    // and with the bound beyond it: inside it everything was drawn. Step T3 of FILTER-STEPS.md.)
    const EPS = 1e-9, RIM = 1 - 1e-12
    const R99 = model.filter.nodes.radius
    const rSkip = Math.min((rel && rel.boostRadius ? rel.boostRadius : 0) + EPS, RIM)
    // Nearer than boostRadius (2026-12-16): ρ at the bound's near side is the most the node
    // can have (relatednessFactor does not grow with r for boost >= 1, and does not depend on
    // r off the reference's subtree), so the bound decides there too, as long as the
    // relatedness filter does not fall with ρ (no scale of its own, a weight >= 0). Else only
    // beyond boostRadius, as before. (A function in place of the filters: its weight must not
    // fall when a value rises, schema.ts FilterFunction.) (Coleoptera pinch: 2 636 of 4 197 nodes per frame inside
    // it were placed only to be dropped.)
    const relFilter = filters.relatedness
    const nearBound = !rel || !rel.boostRadius || (own ? (rel.boost || 1) >= 1 : !tr)
                   || (!own && (rel.boost || 1) >= 1 && !(<any>relFilter).scale && relFilter.weight >= 0)
    const rOut99 = Math.min(R99 + EPS, RIM), rIn99 = Math.min(Math.max(R99 - EPS, 0), RIM)
    const ht = ud.view.hypertree, λ = ud.args.transformation.state.λ
    const layout = ht.layout, knowsLinkRadius = !!(layout && layout.linkRadius)
    // the threshold of the weight (no count: no culling by weight), the same for every node of the pass
    const minWeight = count === null ? 0 : 1 / ht.state.magic
    // filter.nodes.keep: a node shown in the last frame hides only under threshold / keep
    // (its weight counts that much heavier against the threshold while it is shown), so the
    // nodes at the threshold do not come and go with every move of the threshold (a magic
    // step). The controller sees the same rule: the magic at which a shown node hides
    // (hideAts) is 1 / (eff × keep). 1: none (the rule until 2026-12-13)
    // (The test is written out where it runs, abortfilter and accept, and the sweep reads the
    // node's threshold n.minWeight: a closure called per visited node cost 0.8–1.3 ms per
    // phone frame in the profile of 2026-12-13.)
    // (keep as a function of the node: its factors by n.mergeId, read once per tree, keep.ts;
    // keepOf null: one factor for every node, keepW)
    const keeps = count === null ? null : nodeKeeps(tree, model.filter.nodes.keep), keepOf = keeps ? keeps.of : null
    const keepW = count === null ? 1 : keeps ? keeps.max : <number>model.filter.nodes.keep, lastShown = cache.frameNo - 1
    const frameNo = cache.frameNo
    let visited = 0, skipped = 0

    // whether the weight and the position keep n (false: n and its subtree are not drawn)
    function abortfilter(n) {
        visited++
        const keep = keepOf ? keepOf[n.mergeId] : keepW
        const mw = keep > 1 && n.shownAt === lastShown ? minWeight / keep : minWeight   // this node's threshold
        n.minWeight = mw
        const p = n.parent
        let relDone = false
        // (p was transformed in this pass: the walk tests the children of a node it kept)
        if (count !== null && n !== startNode && p) {
            let t:number | undefined
            if (knowsLinkRadius) t = layout.linkRadius(n, λ)
            else { layoutNode(ht, n, λ); t = (<any>n.layout).t }
            if (t !== undefined) {
                const r = p.cachep.r < RIM ? p.cachep.r : RIM
                const rMin = (r - t) / (1 - r * t), rMax = (r + t) / (1 + r * t)
                const out99 = rMin >= rOut99, in99 = rMax < rIn99
                const center = cache.centerNode
                const near = rMin < rSkip
                if ((nearBound || !near) && (out99 || in99) && (!center || rMin >= center.cachep.r)) {
                    // (ρ: at or beyond boostRadius the boost is 1, the position no longer counts;
                    // nearer, the boost at the bound's near side, an upper bound: the full test
                    // computes ρ again for a node that stays)
                    const rb = rMin > 0 ? rMin : 0
                    if (rel) { setRelatedness(rel, n, relUps, near ? rb : 1); relDone = !near }
                    // (the center distance does not grow toward the rim: at the bound's near
                    // side the weight is at least the node's)
                    n.eff = eff(n, rb)
                    if (n.eff <= mw) {
                        skipped++
                        n.seen = frameNo
                        n.isOutWeight = true; n.isOut = true; n.isOut99 = out99
                        n.hasOutChildren = false
                        p.hasOutChildren = true
                        if (!out99 && n.eff > 0) {       // hidden by its weight: where it shows
                            const at = 1 / n.eff
                            if (nextShowAt === null || at < nextShowAt) nextShowAt = at
                        }
                        return false
                    }
                }
            }
        }
        processNodeTransformation(ud, cache, n)
        if (rel && !relDone) setRelatedness(rel, n, relUps)
        n.eff = eff(n, n.cachep.r)                      // the culling's weight: the filters' product
        processNode(ud, cache, n, mw, n.eff, R99)
        if (n !== startNode && !n.isOut99 && n.eff > 0 && n.isOut && n.isOutWeight) {   // hidden by its weight
            const at = 1 / n.eff
            if (nextShowAt === null || at < nextShowAt) nextShowAt = at
        }
        // the start node (nearest visible node on the path to the center) always: an
        // empty tree is never right
        return !n.isOut || n === startNode
    }

    // A node that stays (the weight, the position and the angle keep it): into the frame's
    // lists, and what adjustMagic counts. Only here, so a node the angle culling hides
    // (visit) is in none of them: until 2026-12-05 the angle culling ran after the walk and
    // filtered the lists again, and the thresholds of the nodes it hid stayed in hideAts.
    const accept = (n:N)=> {
        const keep = keepOf ? keepOf[n.mergeId] : keepW
        const held = keep > 1 && n.shownAt === lastShown ? keep : 1   // (before the stamp: shown in the last frame?)
        cache.unculledNodes.push(n)
        acceptInto(cache, n)
        if (n.isOut) return                                  // (the start node of an empty selection)
        if (n !== startNode && !n.isOut99 && n.eff > 0) {                         // visible, hideable
            const at = 1 / (n.eff * held)
            if (nextHideAt === null || at > nextHideAt) nextHideAt = at
            hideAts.push(at)
        }
    }

    // dont do it before pathToLastVisible. it uses centerNode
    const lastCenter = cache.centerNode
    cache.centerNode = undefined// ud.args.data
    // interaction.matchers: reset the per-matcher best-so-far for this walk; the walk fills
    // cache.matchers[name] with the visible node of smallest cachep.r for which match(n) is
    // true (processNodeTransformation). An empty matchers object stays an empty cache.
    const matchers = ud.args.model.interaction.matchers
    if (matchers) {
        if (!cache.matchers) cache.matchers = {}
        for (const name in matchers) cache.matchers[name] = undefined
    }
    
    const t1 = performance.now()    
    // select visible nodes - rootnode extra
    if (ud.args.data) {
        const root = <any>ud.args.data
        root.relUp = root.relDown = undefined; root.relatedness = 1      // an ancestor of every node
        processNodeTransformation(ud, cache, ud.args.data)
        root.eff = eff(root, root.cachep.r)
        processNode(ud, cache, ud.args.data, 0, root.eff)
        // root ist nicht in uncullednodes! (gut) Its emoji is drawn anyway; when it is the
        // start node, the walk below lists it (once: twice in the emoji layer's data, its
        // element was recreated every frame)
        if (startNode !== root && root.flags & F_ICON && !root.isOut) cache.emojis.push(root)
    }

    // centernode will be set at this point

    // The walk from the start node: a node that stays is accepted, then all its children are
    // tested (abortfilter: weight and position), then the angle decides among those that
    // passed (filter.nodes.filters.angle, siblingCuller), and only the survivors' subtrees are
    // walked. (Until 2026-12-05 the angle culling ran after the walk: the subtree of every
    // sibling it hid had been transformed for nothing, a quarter more nodes per frame on
    // the Tree of Life.) The order of unculledNodes stays the walk's: a parent before its
    // children, siblings in the order of the children.
    // (the part of its weight e a node keeps that lost by the angle's value at)
    const angle = filterFunction(filters.angle)
    const keepsOf = own ? (n:N, e:number, at:number)=> ownWeight(n, n.cachep.r, at) / e : angle ? (_n:N, _e:number, at:number)=> angle(at) : null
    const cullSiblings = startNode && keepsOf ? siblingCuller(ud, cache, startNode, keepsOf, at=> { if (nextShowAt === null || at < nextShowAt) nextShowAt = at }) : null
    const pool:N[][] = []                    // the children that passed, one list per depth of the recursion
    let level = 0
    const visit = (n:N)=> {
        accept(n)
        const cs = n.children
        if (!cs) return
        const passed = pool[level] || (pool[level] = [])
        passed.length = 0
        for (let k = 0; k < cs.length; k++) if (abortfilter(cs[k])) passed.push(cs[k])
        if (cullSiblings && passed.length > 1) cullSiblings(n, passed)
        level++
        for (let k = 0; k < passed.length; k++) if (!passed[k].isOut) visit(passed[k])
        level--
    }
    if (startNode && abortfilter(startNode)) visit(startNode)

    cache.nextHideAt = nextHideAt
    cache.nextShowAt = nextShowAt
    cache.hideAts = hideAts
    cache.visited = visited
    cache.skipped = skipped

    // Hysteresis for the center node: it decides the path the next frame starts from
    // (and so the weight each branch is compared with). When two nodes are about
    // equally near the center, e.g. while dragging, the center switched between them
    // on every frame and branches showed and hid with it (flicker). The last center
    // stays while it is visible and no node is clearly nearer. But a node in the very middle is
    // the center: goto, a click or a search ended there, and a neighbor passed on the way, less
    // than the margin beside it, stayed the center (its label, its path; until 2026-12-24)
    // (visible this frame: processed in this pass and kept; until 2026-12-02 a search in
    // unculledNodes, O(n) per frame)
    const centerMargin = .02, inTheMiddle = 1e-4
    if (lastCenter && cache.centerNode && lastCenter !== cache.centerNode && cache.centerNode.cachep.r > inTheMiddle
     && lastCenter.seen === cache.frameNo && !lastCenter.isOut
     && lastCenter.cachep.r < cache.centerNode.cachep.r + centerMargin)
        cache.centerNode = lastCenter
    markCenterPath(cache)
    return t1
}

// filter.nodes.filters.angle: siblings whose links leave their parent in directions that differ by
// less than filter.weights.angle.minAngle look like one line; the lighter one (its branch weight,
// precalc.cullingWeight) loses weight by the filter and is hidden under the threshold
// with its subtree, its parent has hidden children. The nodes on the way to the center node
// and the start node always stay. (An experiment, 2026-12-05: where two lines lay on each
// other, one longer chain instead.) A function decides the angle per parent (0 or null: none
// there).
//
// Returns the decision for one parent (null: no angle culling): called by the walk with the
// children of p that the weight and the position keep, in the order of p.children, before
// any of their subtrees is walked; it sets isOut on the ones the angle hides (and
// p.hasOutChildren). A node's threshold
// of this pass is n.minWeight (the weight filter's, lower for a node shown in the last frame:
// filter.nodes.keep; abortfilter wrote it for every sibling here), showAt takes the
// magic at which a loser the threshold hid would show (as the walk's nextShowAt).
function siblingCuller(ud:IUnitDisk, cache:TransformationCache, start:N, keepsOf:(n:N, e:number, at:number)=> number, showAt:(at:number)=> void) : ((p:N, list:N[])=> void) | null {
    const { weights, nodes } = ud.args.model.filter, opt = weights.angle.minAngle
    if (!opt) return null
    const angleOf = typeof opt === 'function' ? opt : ()=> <number>opt       // (a scale is a function by now: compileScales)
    // always stays: the start node and the center path. (From 2026-12-05 to 2026-12-14 also a
    // node in the focus circle or a child of one, filter.nodes.focus; the circle is removed,
    // step T3 of FILTER-STEPS.md.)
    // The center path is the last frame's (n.onCenterPath: this frame's center node is known
    // only after the walk; markCenterPath). A node that becomes the nearest one in this
    // frame and loses to a sibling here is the center node all the same (processNode), its
    // path is marked after the walk, and the next frame keeps it: one frame late.
    const keeps = (n:N)=> n.onCenterPath || n === start
    // filter.nodes.keep: a sibling the angle culling kept in the last frame (n.shownAt)
    // counts this much heavier against a newcomer, so the ones shown stay and a newcomer only
    // fills a gap wide enough. Without it one new sibling at the start of the sweep shifted
    // the whole chain of survivors: a fan showed a different set of children on every zoom
    // step at about the same count (the user, 2026-12-05)
    // the weights compared: the branch weight (precalc.cullingWeight, filter.weights.branchWeight
    // summed), whatever the filters are: which sibling stays is the heavier branch, also with
    // filter.nodes.filters.branchWeight off (the user, 2026-12-14: "Sweep immer nach
    // Astgewicht"). Until then the culling's weight of this frame (n.eff, the filters'
    // product): without the branch weight term the siblings weighed nearly the same by their
    // other terms, and the order decided. How much a loser keeps still goes by n.eff (hide).
    // (keep as a function of the node: the node's own factor, keep.ts; keep below is the largest)
    const factors = nodeKeeps(ud.args.data, nodes.keep), keepOf = factors ? factors.of : null
    const keep = factors ? factors.max : <number>nodes.keep, lastFrame = cache.frameNo - 1
    const weightOf = (n:N)=> {
        const k = keepOf ? keepOf[n.mergeId] : keep
        return n.precalc.cullingWeight * (k > 1 && n.shownAt === lastFrame ? k : 1)
    }
    // (Until 2026-12-12 two siblings whose weights were within a ratio, above a level of the
    // threshold, both stayed, angleWeightRatio / angleRatioAbove: with the soft loser below the
    // count decides, and the series without them differed by a few per cent.)
    // the direction in which the drawn link leaves p toward n: the tangent of its arc at p
    // (draw.link.curvature: 1 the geodesic; the straight line only for 0). (Until that evening
    // the straight line to the child: at the rim the arcs leave far from it, siblings 20° apart
    // on the straight lines left their parent 1.7° apart, the user saw them.)
    // A geodesic's direction is the layout's (layout.dir, layoutNode: once per layout): the
    // view's Möbius map is conformal, it turns the directions of all children of p by the
    // same angle, and only their differences count here. So no arc and no atan2 per sibling
    // and frame (until 2026-12-05). Another curvature: the drawn arc of this frame, as before.
    const curvature = ud.args.model.draw.link.curvature
    const direction = (p:N, n:N)=> {
        if (curvature === 1) return (<any>n.layout).dir
        const px = p.cache.re, py = p.cache.im
        const arc = diskArc(p.cache, n.cache, curvature)
        if (!arc) return Math.atan2(n.cache.im - py, n.cache.re - px)
        // perpendicular to the radius at p, toward the arc's midpoint
        let tx = -(py - arc.c.im), ty = px - arc.c.re
        if (tx * (arc.mid.re - px) + ty * (arc.mid.im - py) < 0) { tx = -tx; ty = -ty }
        return Math.atan2(ty, tx)
    }
    // a sibling in the sweep: its direction, its weight before any loss (w: the passes compare
    // the weights as the frame computed them, never one a loss below reduced), the culling's
    // weight before any loss (e) and the smallest gap it lost by so far (gap, radians)
    type Sib = { n:N, a:number, w:number, e:number, gap:number }
    const wasShown = (n:N)=> n.shownAt === lastFrame
    // The filter's value is the loser's gap to the sibling it lost to over the angle (0 … 1): the
    // loser keeps that part of its weight, and goes only under the weight
    // filter's threshold (it counts as hidden by the angle: n.isOutWeight stays false; where
    // it would show, as the walk's nextShowAt). (Until 2026-12-14 loser null, the default, hid
    // it whatever its weight: a hard decision the count filter could not see, the user removed
    // it.) Returns whether the node goes: a loser that stays visible is a survivor
    // like any other (it stays in the chain and in kept, below). Until the evening of 2026-12-12
    // it was visible but no survivor: a newcomer beside it saw a gap wide enough and came in,
    // the next frame the two swapped roles, and the fans showed another set of children in
    // every frame of a pan (the user: "sie zeigen immer andere Kinder"). The loss is by the
    // smallest gap the node lost by, once: a node between two heavier survivors is not reduced
    // twice (until that night it was, the losses multiplied, and the node went where a newcomer
    // beside it, reduced once by its smallest gap, stayed: the two swapped in every frame).
    const hide = (s:Sib, gap:number, deg:number) : boolean => {
        const n = s.n
        if (gap < s.gap) {
            const d = gap * 180 / Math.PI, f = keepsOf(n, s.e, d / deg)
            s.gap = gap; n.eff = s.e * f
            // what the loss was, for a scale's input (SCALE_INPUTS angleGap, angleFactor): valid for this frame
            n.angleGap = d; n.angleFactor = f; n.angleSeen = cache.frameNo
        }
        if (n.eff > n.minWeight) return false
        if (n.eff > 0) showAt(1 / n.eff)
        n.isOut = true; n.parent.hasOutChildren = true; cache.angleCulled++
        return true
    }
    return (p:N, list:N[])=> {
        if (list.length < 2) return
        const deg = angleOf(p)
        if (!deg || deg <= 0) return
        const min = deg * Math.PI / 180
        // First without building anything: in a layout that spreads the children in a wedge
        // (Bergé) their directions ascend in the order of the children, so the neighbours are
        // the adjacent ones. No two nearer than the angle, also around the circle: nothing to
        // decide, as for most parents. (Not ascending, the gaps sum to more than a turn: the
        // sorted way below.)
        if (curvature === 1) {
            let sum = 0, near = false, prev = (<any>list[0].layout).dir
            for (let i = 1; i < list.length; i++) {
                const a = (<any>list[i].layout).dir
                let gap = a - prev
                if (gap < 0) gap += 2 * Math.PI
                if (gap < min) near = true
                sum += gap
                prev = a
            }
            if (!near && sum <= 2 * Math.PI && 2 * Math.PI - sum >= min) return
        }
        let all:Sib[] = list.map(n=> ({ n, a: direction(p, n), w: weightOf(n), e: n.eff, gap: Infinity })).sort((x, y)=> x.a - y.a)
        // The angles start after the widest gap between two neighbours (around the circle):
        // where atan2 jumps from π to −π two siblings 1.5° apart were 358.5° apart in the
        // sorted list, and both stayed (until 2026-12-05 the jump lay wherever the view put
        // it; the passes below check around the circle only for three and more). The same
        // step finds whether any two neighbours are nearer than the angle at all.
        let widest = all[0].a + 2 * Math.PI - all[all.length - 1].a, at = 0, close = widest < min
        for (let i = 1; i < all.length; i++) {
            const gap = all[i].a - all[i - 1].a
            if (gap < min) close = true
            if (gap > widest) { widest = gap; at = i }
        }
        if (!close) return
        if (at > 0) {
            for (let i = 0; i < at; i++) all[i].a += 2 * Math.PI
            all = all.slice(at).concat(all.slice(0, at))
        }
        // Two passes with keep: first the siblings shown in the last frame (and the ones
        // that always stay) among themselves along the angles, then the newcomers into the
        // gaps wide enough on both sides. With one pass over all of them, a shown sibling that
        // had to go (the ring's angle grew while zooming out) was followed by the next sibling
        // far enough from its neighbour, often a newcomer, although a shown one further on
        // would have fitted: the fan's children were swapped, not thinned (2026-12-05).
        const twoPasses = keep > 1
        const kept:Sib[] = []                                   // the survivors, by angle
        // pass 1: the chain along the angles: a sibling within min of the one kept last
        // competes with it, the lighter one goes, unless it always stays or stays visible as a
        // loser: then both stay (the heavier is never hidden for a light sibling on the center
        // path; until that evening it was, and the ducks vanished with the center on the
        // screamers, the user)
        let last:Sib | null = null
        for (const c of all) {
            if (twoPasses && !wasShown(c.n) && !keeps(c.n)) continue
            if (!last || c.a - last.a >= min) { kept.push(c); last = c; continue }
            const lighter = c.w > last.w ? last : c
            if (keeps(lighter.n) || !hide(lighter, c.a - last.a, deg)) { kept.push(c); last = c; continue }
            if (lighter === last) { kept.pop(); kept.push(c); last = c }
        }
        // around the full circle: the last and the first survivor
        if (kept.length > 2) {
            const first = kept[0], end = kept[kept.length - 1]
            const around = first.a + 2 * Math.PI - end.a
            if (around < min) {
                const lighter = end.w > first.w ? first : end
                if (!keeps(lighter.n) && hide(lighter, around, deg)) kept.splice(kept.indexOf(lighter), 1)
            }
        }
        if (!twoPasses) return
        // pass 2: a newcomer is admitted into a gap wide enough on both sides (around the
        // circle); within min of a survivor it competes with it: it displaces the survivor
        // only when heavier by the factor (never one that always stays), else it goes. A
        // loser that stays visible (hide false) is a survivor: the newcomer takes its place
        // in kept, the displaced survivor keeps its place
        for (const c of all) {
            if (wasShown(c.n) || keeps(c.n)) continue
            let i = 0
            while (i < kept.length && kept[i].a < c.a) i++
            const k = kept.length
            const near:Sib[] = [], gaps:number[] = []              // the survivors within min, and the gap to each
            if (k) {
                const before = kept[(i + k - 1) % k], after = kept[i % k]
                const dBefore = i > 0 ? c.a - before.a : c.a + 2 * Math.PI - before.a
                const dAfter = i < k ? after.a - c.a : after.a + 2 * Math.PI - c.a
                // (one survivor: before and after are the same node, seen from both sides)
                if (dBefore < min) { near.push(before); gaps.push(dBefore) }
                if (dAfter < min && !near.includes(after)) { near.push(after); gaps.push(dAfter) }
            }
            if (near.some(s=> keeps(s.n) || s.w >= c.w)) {
                if (!hide(c, Math.min(...gaps), deg)) kept.splice(Math.max(0, Math.min(i, kept.length)), 0, c)
                continue
            }
            near.forEach((s, j)=> { if (hide(s, gaps[j], deg)) { kept.splice(kept.indexOf(s), 1); if (s.a < c.a) i-- } })
            kept.splice(Math.max(0, Math.min(i, kept.length)), 0, c)
        }
    }
}

// n.onCenterPath: the nodes from the root to the frame's center node, n.isCenterNode: the
// center node itself; marked again only when the center node changed (the previous unmarked)
function markCenterPath(cache:TransformationCache) {
    const c = cache.centerNode
    if (cache.centerPathFor === c) return
    if (cache.centerPathFor) cache.centerPathFor.isCenterNode = false
    if (c) c.isCenterNode = true
    if (cache.centerPath) for (const n of cache.centerPath) n.onCenterPath = false
    const path:N[] = []
    for (let n = c; n; n = n.parent) { n.onCenterPath = true; path.push(n) }
    cache.centerPath = path
    cache.centerPathFor = c
}

function addPathToUnculled(ud:IUnitDisk, cache:TransformationCache, p)
{
    if (p.type !== 'HighlightPath') {
        // a node is in unculledNodes when this pass processed it and kept it (or it is the
        // start node, or a node of a path added before: n.pathSeen); until 2026-12-02 a search
        // in unculledNodes for every node of the path
        const inUnculled = (n:N)=> n.seen === cache.frameNo && (!n.isOut || n === cache.startNode || n.pathSeen === cache.frameNo)
        const pathnodes:N[] = []
        // go down
        let n = p.head
        while (n.parent && !inUnculled(n)) {
            pathnodes.push(n)
            n = n.parent
        }
        // go up and transform
        pathnodes.reverse().forEach(n=> {
            (<any>n).relatedness = 1                                     // drawn anyway (a selected path)
            processNodeTransformation(ud, cache, n)
            n.eff = cache.eff ? cache.eff(n, n.cachep.r) : 1
            processNode(ud, cache, n, 0, n.eff)
            n.pathSeen = cache.frameNo
            acceptInto(cache, n)
            cache.unculledNodes.push(n)
        })
    }
}

/**
 * Settles the weight filter's magic (ht.state.magic) before the first frame.
 *
 * magic decides how small a node's culling weight may be before the node is hidden
 * (minWeight = 1 / magic): a larger
 * magic shows more nodes. adjustMagic changes it by one step (× or ÷ alpha) per
 * update until the number of visible nodes lies within visibleNodes. Done frame by
 * frame, the visible set kept changing for many frames after loading.
 *
 * This runs the steps right away, without drawing, until magic doesn't
 * change any more: the number of visible nodes is within visibleNodes, or magic
 * reached its internal bound, or every node is visible already.
 * Returns the number of steps.
 *
 * Too few nodes: the steps up gallop, each step up that still leaves too few squares the
 * factor (alpha, alpha², alpha⁴ …; with 1.2: ×100 in 5 steps instead of 25). A step that
 * overshoots visibleNodes.max is taken back by the step down or the jump (jumpDown), which
 * know the thresholds of the visible nodes; the overshoot is remembered (the limit up), so
 * the steps up after it stay below it. Each step is a full filter pass: until 2026-12-14
 * every step up was × alpha, after a pinch up to 50 passes in one task (Spermatophyta, phone
 * CPU 4×: × 6, 37 passes, 85 ms), a gesture started then waited for them.
 */
export function settleMagic(ud:IUnitDisk, cache:TransformationCache, maxSteps = 1000) : number {
    const filter = ud.args.model.filter.nodes.count, st = ud.view.hypertree.state
    // the node count kept at loading (cache.N); descendants() would build an array of every node
    // at the end of each wheel burst and each configure
    const total = cache.N || (ud.args.data ? ud.args.data.descendants().length : 0)
    let up = filter.alpha
    for (let step = 0; step < maxSteps; step++) {
        const before = st.magic
        const path = pathToLastVisible(ud, cache)
        adjustMagic(ud, cache, up)                                          // one step
        collectNodesByWeight(ud, cache, path)                               // and the selection
        if (st.magic === before) return step
        // a step up that still leaves too few: the next one twice as far (in log)
        up = st.magic > before && cache.unculledNodes.length < filter.visibleNodes.min ? up * up : filter.alpha
        // every node visible: a larger magic can't show more
        if (cache.unculledNodes.length + 1 >= total && cache.unculledNodes.length < filter.visibleNodes.min) return step
    }
    return maxSteps
}

export function cacheUpdate(ud:IUnitDisk, cache:TransformationCache) {
    // constants 
    const t0 =   performance.now()   
    const path = pathToLastVisible(ud, cache)
    adjustMagic(ud, cache)                             // the count controller's step
    const t1 =   collectNodesByWeight(ud, cache, path) // also updates centernode
    const t2 =   performance.now()

    // add pathes to unculled nodes    
    ud.view.hypertree.state.pathes.forEach(p=> addPathToUnculled(ud, cache, p))   
    // interaction.highlight.node 'center': the center node, the highlighted one, is always drawn,
    // however light (this frame's: the highlight path still has the last frame's). The nearest
    // node to the middle may be one the weight hides; its label (filter.labels.quotas.highlighted)
    // was missing then (2026-12-25, the user; 6 of 72 pans on the phone ended so)
    if (cache.centerNode && ud.args.model.interaction.highlight.node === 'center')
        addPathToUnculled(ud, cache, { type: 'CenterPath', head: cache.centerNode })

    // the projection (view.projection): from here on the drawn positions are view
    // positions (the half-plane view maps them; the disk keeps them); the filter above
    // worked in the disk. Nodes outside the view get no emoji or symbol.
    cache.unculledNodes = ud.args.projection.project(cache.unculledNodes)
    // the root is laid out on every frame but is in unculledNodes only while it is within
    // the culling radius; it is drawn anyway (spezialNodes: its node, its stem, the
    // selected path to it), so it is projected too. Before, the half-plane view drew it
    // at its disk position: zoomed in at the leaves the root stood in the middle of the
    // view with a line down from it and a piece of path, none of them connected to the tree
    // (not in unculledNodes: not stamped by this pass, acceptInto)
    const root = ud.args.data
    if (root && root.cache && root.shownAt !== cache.frameNo) ud.args.projection.project([root])
    // (the disk maps nothing and has no outside: no node is out of view there)
    if (ud.args.projection.kind !== 'poincare') {
        const inView = (n:N)=> !n.outOfView
        cache.emojis = cache.emojis.filter(inView)
        cache.spezialNodes = cache.spezialNodes.filter(inView)
    }

    // the icons with room (filter.icons)
    chooseIcons(ud, cache)

    // groups of nodes
    cache.links =      cache.unculledNodes.slice(1)
    // (the nodes with a disk: the nodes layer filters them itself, option show; until
    // 2026-11-29 cache.leafOrLazy here, on every frame, also with the layer off)
    cache.paths =      cache.links.filter((n:N)=> n.pathes.partof && n.pathes.partof.length)
    cache.weights =    []
    
    const t3 = performance.now()

    if (!ud.view.hypertree.isAnimationRunning() ||
        (ud.layerStack && ud.layerStack.layers['labels-force'] && !ud.layerStack.layers['labels-force'].args.hideOnDrag) ||
        (ud.layerStack && ud.layerStack.layers['labels'] && !ud.layerStack.layers['labels'].args.hideOnDrag)) 
        doLabelStuff(ud, cache)        

    // the voronoi diagram: at rest always (hover and click find their node in it), while the
    // view moves only for a cells layer that is drawn then
    const cells = ud.layerStack && ud.layerStack.layers['cells']
    if (!ud.view.hypertree.isAnimationRunning() || (cells && !cells.args.hidden && !cells.args.hideOnDrag))
        doVoronoiStuff(ud, cache)
    // (cache.images: filled with the nodes as they are accepted, acceptInto)

    if (cache.centerNode)
        ud.view.hypertree.update.centernode(cache.centerNode)
    ud.view.hypertree.update.zoom()
    ud.view.hypertree.update.matchers()

    // only for meta view
    ud.cacheMeta = {
        minWeight: path.map(n=> ud.args.model.filter.nodes.count
                                ? (n.seen === cache.frameNo ? n.eff : n.precalc.cullBase) / ud.view.hypertree.state.magic : 0),
        Δ: [t1-t0, t2-t1, t3-t2, performance.now()-t3]
    }

    // what this update was computed for (cacheUpdateStyle)
    const sig = updateSignature(ud)
    if (sig === null) fullUpdates.delete(cache)
    else fullUpdates.set(cache, { sig, data: ud.args.data })
}

// A 'style' frame (the hover or selection state changed, view/unitdisk.ts) whose
// transformation, data, filter and selection paths are those of the last full update
// keeps its visible set, its voronoi cells and its positions: only the labels are
// selected again (the label fallback may have lent one) and the links on paths
// collected (cache.paths). The highlight path's nodes are visible already: a visible node
// and its ancestors up to the culling radius. Until v2.0 every hover change ran the
// full update, the DFS over the tree with all its transformations and the voronoi
// diagram: 5 of 8 ms per change on a desktop, 13-15 long tasks per mouse sweep on a
// phone. Not while the view moves (labels and cells may have been left out).
const fullUpdates = new WeakMap<object, { sig:string, data:N | undefined }>()
function updateSignature(ud:IUnitDisk) : string | null {
    if (ud.view.hypertree.isAnimationRunning()) return null
    const s = ud.args.transformation.state
    const wf = ud.args.model.filter.nodes.count
    const st = ud.view.hypertree.state
    const paths = st.pathes
        .filter(p=> p.type !== 'HighlightPath')
        .map(p=> p.type + ':' + (p.head ? p.head.mergeId : ''))
        .join(',')
    // (the view: P and θ are relative to the layout's origin)
    const origin = ud.view.hypertree.layout && ud.view.hypertree.layout.origin
    return `${s.P.re}|${s.P.im}|${s.θ.re}|${s.θ.im}|${origin ? origin.mergeId : ''}|${s.λ}|${wf ? st.magic : ''}|${paths}`
}
/** The light update of a 'style' frame; false: the full cacheUpdate is needed. */
export function cacheUpdateStyle(ud:IUnitDisk, cache:TransformationCache) : boolean {
    const last = fullUpdates.get(cache), sig = updateSignature(ud)
    if (!last || sig === null || last.sig !== sig || last.data !== ud.args.data || !cache.unculledNodes) return false
    const t0 = performance.now()
    doLabelStuff(ud, cache)
    cache.paths = cache.links.filter((n:N)=> n.pathes.partof && n.pathes.partof.length)
    ud.cacheMeta = { minWeight: ud.cacheMeta ? ud.cacheMeta.minWeight : [], Δ: [0, 0, 0, performance.now() - t0] }
    return true
}

/**
 * The layout's origin changed after a frame was drawn (the picture is the same): the nodes
 * the frame showed get their positions for the new origin, top-down from the root, and
 * the update holds for the view as it is now (a style frame keeps it). Their positions in
 * the view stay as they were computed: computed again they would differ in their last
 * digits, and the layers would write every one of them for the same picture.
 */
export function originChangedAfterFrame(ud:IUnitDisk, cache:TransformationCache) : void {
    const ht = ud.view.hypertree, λ = ud.args.transformation.state.λ
    // (each node once, its ancestors first; a loop, not a recursion: a chain may be deep)
    const placed = new Set<N>(), chain:N[] = []
    const place = (n:N)=> {
        let k = 0
        for (let a = n; a && !placed.has(a); a = a.parent) { placed.add(a); chain[k++] = a }
        while (k > 0) layoutNode(ht, chain[--k], λ)
    }
    place(cache.centerNode)
    const shown = cache.unculledNodes
    if (shown) for (let i = 0; i < shown.length; i++) place(shown[i])
    const last = fullUpdates.get(cache), sig = updateSignature(ud)
    if (last && sig !== null) fullUpdates.set(cache, { sig, data: last.data })
}

/**
 * The path the selection starts from: the ancestors of the center node (the nearest
 * node of the last frame; the root before the first) that lie within the culling
 * radius, from the highest one down to the center. path[0] is the start node of the
 * DFS and the branch point whose weight the others are compared with.
 *
 * The whole chain root → center is laid out and transformed top-down first, so every
 * node is placed from a parent that has the current λ. Before, the chain was walked
 * upward from the center and each node laid out from its stale parent: after a wheel
 * step at depth 40 (old λ on the parent, new λ on the link) the center landed beyond
 * the culling radius, the path was empty, nothing was selected, the root became the
 * center and kept the path empty. The tree was gone until a reload.
 *
 * The path is never empty: when the center is outside the radius (also after a large
 * jump of P), the nearest node of the chain starts, else the nearest of the last
 * visible nodes (their chains laid out the same way), else the root. The start node is
 * always drawn (abortfilter), so the selection refills as nodes come into the radius.
 */
function pathToLastVisible(ud:IUnitDisk, cache:TransformationCache) : N[] {
    if (!ud.args.data) return []
    const R = ud.args.model.filter.nodes.radius
    // the chain from the root down to n laid out and transformed, each node once (top-down:
    // the recursion places the parent first; until 2026-12-02 an ancestors() array per node)
    const placed = new Set<N>()
    const place = (n:N)=> {
        if (!n || placed.has(n)) return
        place(n.parent)
        placed.add(n)
        processNodeTransformation(ud, cache, n)
    }
    const nearest = (ns:N[])=> ns.reduce((a, n)=> !a || n.cachep.r < a.cachep.r ? n : a, <N>null)
    const nearestAncestor = (n:N)=> { let best = n; for (let a = n.parent; a; a = a.parent) if (a.cachep.r < best.cachep.r) best = a; return best }

    const center = cache.centerNode || ud.args.data
    place(center)
    let start = center
    if (start.cachep.r >= R) start = nearestAncestor(center)
    if (start.cachep.r >= R && cache.unculledNodes && cache.unculledNodes.length) {
        cache.unculledNodes.forEach(place)
        start = nearest(cache.unculledNodes)
    }
    if (start.cachep.r >= R) start = ud.args.data

    const path = []
    for (let n = start; n && n.cachep.r < R; n = n.parent) path.push(n)
    if (!path.length) path.push(start)
    // Hysteresis for the top of the path (the start node; until 2026-12-14 its weight W was
    // the threshold's reference, the reason for this rule): an ancestor near the radius becomes the top only well inside it (as far
    // inside R as the rim lies outside), and the last pass's start node stays the top while
    // within R. Until 2026-12-13 the top flipped between a node and its parent at r ≈ R on
    // every other frame of a pan (Eukaryota, Holozoa ↔ Opisthokonta), W jumped 3 % with it
    // and the nodes at the threshold came and went in groups.
    const inside = R - (1 - R), prev = cache.startNode
    let top = 0
    for (let i = 1; i < path.length; i++) if (path[i] === prev || path[i].cachep.r < inside) top = i
    path.length = top + 1
    return path.reverse()
}

/**
 * Lays out n (its position and its children's wedges) unless the stored layout is
 * still valid: computed by the same layout instance (ht.layout), with the same λ, and from the
 * parent's current position (setZ creates a new position object on every layout,
 * so a relaid parent invalidates its children). Panning doesn't change λ, so while
 * dragging the layout isn't recomputed (phase 3).
 *
 * When only the parent's position is another one (the same instance and λ: the layout's
 * origin moved), a layout that can (Layout.placeAgain) gives n its position alone: what n
 * got from its parent's wedge, its link and its children's wedges, holds for this zoom.
 */
export function layoutNode(ht, n:N, λ:number) {
    const type = ht.layout                  // the instance: new when a layout option changed
    const L = <any>n.layout
    const basis = n.parent && n.parent.layout ? n.parent.layout.z : null
    if (L && L.z && L.λ === λ && L.type === type) {
        if (L.basis === basis) return
        if (basis && type.placeAgain) {
            type.placeAgain(n, λ)
            L.basis = n.parent.layout.z
            return
        }
    }
    type.place(n, λ, true)
    const L2 = <any>n.layout
    L2.λ = λ
    L2.basis = n.parent && n.parent.layout ? n.parent.layout.z : null
    L2.type = type
    // (a layout that places a node in its parent's coordinates sets the link itself: dir, t)
    if (type.relative) return
    // the direction in which the geodesic to n leaves its parent, in layout coordinates: the
    // angle of n seen from the parent moved to the origin, arg((z − b) / (1 − b̄ z)). The
    // view's Möbius map turns it by the same angle for every child of that parent, so the
    // angle between two siblings' links is the same in every view (the angle culling,
    // siblingCuller)
    if (L2.basis && L2.z) {
        const b = L2.basis, z = L2.z
        const dr = z.re - b.re, di = z.im - b.im
        const cr = 1 - (b.re * z.re + b.im * z.im), ci = -(b.re * z.im - b.im * z.re)
        L2.dir = Math.atan2(di * cr - dr * ci, dr * cr + di * ci)
        // the link's length as the radius of n seen from its parent, |z − b| / |1 − b̄ z| =
        // tanh(length / 2): the same in every view (the bound in the walk's pre-test for a
        // layout without linkRadius; until 2026-12-05 the length itself, layout.dist)
        L2.t = Math.sqrt((dr * dr + di * di) / (cr * cr + ci * ci))
    }
    else { L2.dir = 0; L2.t = undefined }
}

// (the position written into the node's own objects, since 2026-12-02: no allocation per
// node and frame; before, the Möbius map made five objects and cachep a sixth)
function processNodeTransformation(ud:IUnitDisk, cache:TransformationCache, n:N) {
    n.cache = n.cache || { re:0, im:0 }
    n.cacheDisk = undefined
    n.outOfView = undefined
    layoutNode(ud.view.hypertree, n, ud.args.transformation.state.λ)
    const T = ud.args.transformation
    if (T.transformPointInto) T.transformPointInto(n.layout.z, n.cache)
    else CassignC(n.cache, ud.args.transform(n))
    // its radius in the view (cachep.r: the filter's tests, the pre-test's bound for its
    // children). The angle is not computed here (NaN: an atan2 per transformed node and
    // frame until 2026-12-05, read by the labels' offset alone, which takes it from n.cache
    // now); a projection other than the disk writes the view position's radius there.
    const c = n.cache, p = n.cachep, r = Math.sqrt(c.re * c.re + c.im * c.im)
    if (p) { p.θ = NaN; p.r = r }
    else n.cachep = { θ: NaN, r }
}

// factor: the culling weight's factor (filter.relatedness), 1 without
// (until 2026-12-02 also four strings per node and frame: strCache, transformStrCache,
// transformStrCacheZ, scaleStrText; two were read by no one, the others only by the svg
// node and symbol layers, which build them themselves now)
// R99: filter.nodes.radius (the walk hands it in, read once per pass)
function processNode(ud:IUnitDisk, cache:TransformationCache, n:N, minWeight, eff = 1, R99:number = ud.args.model.filter.nodes.radius) {
    n.seen =                       cache.frameNo
    n.isOut99 =                    n.cachep.r >= R99
    n.isOutWeight =                eff <= minWeight                  // the culling's weight (the filters' product) under the threshold
    n.distScale =                  ud.args.transformation.transformDist(n.cache)
    // the disk's scale before the projection changes it (labels and emojis shrink by the
    // distance in the disk alone: label-geometry.ts rimScale), damped with its average
    n.diskDistScale =              n.distScale
    n.dampedDiskDistScale =        n.distScale * (.5 / n.distScale + .5)
    // (until 2026-12-14 not inside the focus circle, nor a child of a node in it: n.isOutλ)
    n.isOut =                      n.isOut99 || n.isOutWeight

    // (until 2026-12-02 also hasOutPeriChildren and hasOutWeightChildren, read by no one)
    n.hasOutChildren = false
    if (n.parent && n.isOut)       n.parent.hasOutChildren = true

    if (!cache.centerNode || cache.centerNode.cachep.r > n.cachep.r) cache.centerNode = n

    // interaction.matchers (schema.ts): the same min-cachep.r track, but only among nodes
    // the matcher's predicate accepts. The onChange dispatch runs after the frame, at rest
    // (hypertree.ts update.matchers), and only if the min node changed since the last fire.
    const matchers = ud.args.model.interaction.matchers
    if (matchers) for (const name in matchers) {
        const best = cache.matchers[name]
        if ((!best || best.cachep.r > n.cachep.r) && matchers[name].match(n)) cache.matchers[name] = n
    }

    // (the frame's emoji list: where a node stays for good, collectNodesByWeight accept)
}
