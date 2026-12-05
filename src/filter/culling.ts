import { N }                        from '../data/n'
import { IUnitDisk }                from '../view/unitdisk'
import { dfs2, dfsFlat2, dfsFlat }  from '../geometry/hyperbolic-math'
import { TransformationCache }      from './frame-cache'
import { C, CptoCk, CktoCp, πify }  from '../geometry/hyperbolic-math'
import { CassignC }                 from '../geometry/hyperbolic-math'
import { RelatednessOptions }       from '../config/schema'
import { diskPos }                  from '../geometry/cayley'
import { hyperbolicDistance }       from '../geometry/hyperbolic-math'
import { diskArc }                  from '../projection/bend'

import { doVoronoiStuff }           from './labels'
import { doLabelStuff }             from './labels'
import { doImageStuff }             from './labels'

// Bounds of the internal factor magic, only a safety net: magic must not grow without
// end for a tree that never reaches visibleNodes.min (or shrink to 0). Wide enough that
// visibleNodes alone decides the number of visible nodes (until v1 the option
// weightFilter.rangeCullingWeight, default 4..500, stopped it early).
const MAGIC_MIN = 1e-12
const MAGIC_MAX = 1e12
// the share of visibleNodes kept for the nodes magic decides on, however many the focus
// circle holds (adjustMagic)
const FOCUS_FLOOR = .25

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
// when its weight <= W / magic (W: the weight of its branch point on the path to the
// center, highway[0]), outside the focus circle, its parent too; so at magic <= W / w:
//   - nextHideAt: the largest W / w of the visible nodes a smaller magic would hide
//     (the first to go). None: every visible node is in the focus circle (a flat
//     tree zoomed out, e.g. Coleoptera: 7669 nodes in the focus): no step down helps.
//     magic used to sink toward 0 then; moved away from the center, nothing was drawn.
//   - nextShowAt: the smallest W / w of the nodes hidden by their weight only. None:
//     every node that can be visible is (a small tree, the culling.radius).
// A step jumps to the magic where that node changes when a plain step would change
// nothing: many nodes share a weight (all leaves 1), and zoomed fully in magic grew so
// far that zoomed out it took a factor of 27 before the first node was hidden.
type MagicLimits = { up:number, last:number, stoppedAt:number, lastN?:number,
                     upN?:number, upλ?:number, lastAt?:number }
// the state a limit was learned in: count n is not comparable to it
const differs = (a:number, learned:number|undefined)=> !!learned && Math.abs(a - learned) > .1 * learned
const magicLimits = new WeakMap<object, MagicLimits>()

function adjustMagic(ud:IUnitDisk, cache:TransformationCache) {
    const filter = ud.args.model.filter.culling.weightFilter
    if (filter === null || !cache.unculledNodes)   // no weight culling / nothing drawn yet
        return
    // magic is state (ht.state.magic); its learned limits per filter configuration
    const st = ud.view.hypertree.state

    // Only the nodes magic decides on count against visibleNodes. The nodes in the focus
    // circle and their children are drawn whatever their weight (cache.focusCount); a
    // fan in the focus (zoomed out on a flat tree: Coleoptera, 780 of 808 nodes) filled
    // the range alone, magic kept everything else hidden (W / magic 58755 of 226332), and
    // dragging the fan out of the focus left 65 nodes, sometimes almost none, until magic
    // had climbed back over many frames. Now the nodes magic decides on keep at least
    // FOCUS_FLOOR of the range, beside the focus.
    const focus = Math.min(cache.focusCount || 0, cache.unculledNodes.length)
    const n = cache.unculledNodes.length - focus
    const λ = ud.args.transformation.state.λ
    const full = filter.visibleNodes
    const range = { min: Math.max(full.min - focus, full.min * FOCUS_FLOOR),
                    max: Math.max(full.max - focus, full.max * FOCUS_FLOOR) }
    const alpha = filter.alpha
    const fresh = ()=> ({ up: MAGIC_MAX, last: 0, stoppedAt: 0 })
    let b = magicLimits.get(filter)
    if (!b || (b.stoppedAt && Math.abs(n - b.stoppedAt) > .1 * b.stoppedAt))
        magicLimits.set(filter, b = fresh())
    const eps = 1e-9   // magic / alpha * alpha is not exactly magic
    // while the start zoom is searched: plain steps, as until then (jumps changed it)
    const plainOnly = ud.view.hypertree.findingInitλ

    if (n > range.max) {
        if (b.last > 0) { b.up = Math.min(b.up, b.lastAt || st.magic); b.upN = b.lastN; b.upλ = λ }   // the step up overshot
        // a step; when it would hide nothing, half a step past nextHideAt (the first
        // visible node to be hidden); none: nothing can be hidden. Always down, even
        // when it overshoots below min: fewer rather than too many (a limit for steps
        // down kept the filter above max: the limit up expired, the one down not)
        const next = plainOnly ? undefined : cache.nextHideAt, plain = st.magic / alpha, at = next || 0
        let m = next === null ? 0 : !at || plain <= at ? plain : at / Math.sqrt(alpha)
        // far too many: the jump to the magic that keeps the middle of the range (jumpDown)
        if (!plainOnly && n > range.max * JUMP_ABOVE && cache.hideAts && cache.hideAts.length) {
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
        const next = plainOnly ? undefined : cache.nextShowAt, plain = st.magic * alpha, at = next || 0
        const m = next === null ? Infinity : !at || plain > at ? plain : at * Math.sqrt(alpha)
        if (m < b.up * (1 - eps)) { st.magic = m; b.last = 1; b.lastAt = at; b.stoppedAt = 0 } else { b.last = 0; b.stoppedAt = b.stoppedAt || n }
    }
    else { b.last = 0; b.stoppedAt = 0 }
    b.lastN = n
    stepping.set(ud, b.last !== 0)
    if (b.last !== 0 && !plainOnly) settle(ud)
}

// The jump when far too many nodes are visible (2026-12-01). One step per update (÷ alpha,
// 5 %) is far too slow when the count is a multiple of visibleNodes.max: zoomed in deep at
// the leaves, few nodes are there, so magic climbs high (Mammalia 37 000; settled zoomed
// out 1265); pinched out fast, almost nothing is hidden and the nodes flood in (Aves up to
// 4031 of 750..1000, svg), and lowering magic by 5 % per frame takes some 70 frames, a
// pinch has about 25. Every one of these frames draws all of them.
//
// The last selection knows the threshold of every visible node magic can hide: it stays
// visible while magic > W / w (hideAts, collectNodesByWeight). Keeping k of them is a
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
    // the visible nodes outside the focus that magic cannot hide (the start node, ...)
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
// frame (docs/dev/RENDER-AUDIT.md, finding 3).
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
// docs/dev/WEIGHTS-CONCEPT.md). up: how many levels above the center node the node's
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
    const f = up < t.length ? t[up] : t[t.length - 1] * Math.pow(rel.beyond, up - t.length + 1)
    // the floor: far relatives less likely, never impossible (on long chains beyond^up
    // reached 1e-20: no magic brought them back, visibleNodes was out of reach)
    return Math.max(f, rel.min || 0)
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
    const count = new Map<N, number>()
    let m = 0
    for (const n of nodes) if (n.cachep && n.cachep.r < R) { count.set(n, 1); m++ }
    if (!m) return null
    for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i], c = count.get(n)
        if (c && n.parent) count.set(n.parent, (count.get(n.parent) || 0) + c)
    }
    const more = (n:N)=> (count.get(n) || 0) * 2 > m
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
function referenceUps(rel:RelatednessOptions, ref:N) : Map<N, number> {
    const ups = new Map<N, number>()
    let k = 0
    for (let a = ref; a; a = a.parent) {
        ups.set(a, k)
        if (!rel.named || (a.data && a.data.name)) k++
    }
    return ups
}
// up / down of n from its parent (visited before it in this frame's walk), else by its
// nearest ancestor on the reference's path; r: the node's distance from the center of the
// view for the boost by radius (default n.cachep.r, which must be set then)
let relFrame = 0
function setRelatedness(rel:RelatednessOptions, n:N, ups:Map<N, number>, r?:number) {
    const m = <any>n, p = <any>n.parent
    const up = ups.get(n)
    if (up !== undefined) { m.relUp = up; m.relDown = 0 }
    else if (p && p.relFrame === relFrame) { m.relUp = p.relUp; m.relDown = p.relDown + 1 }
    else {
        let a:N = n, d = 0
        while (a && !ups.has(a)) { a = a.parent; d++ }
        m.relUp = a ? ups.get(a) : 0; m.relDown = a ? d : 0
    }
    m.relFrame = relFrame
    m.relatedness = relatednessFactor(rel, m.relUp, m.relDown, r !== undefined ? r : n.cachep ? n.cachep.r : 0)
}

function collectNodesByWeight(ud:IUnitDisk, cache:TransformationCache, path:N[])
{
    const normλ =     ud.args.transformation.state.λ
    cache.focusR = Math.min(normλ * ud.args.model.filter.focus.extension, ud.args.model.filter.focus.maxRadius)

    adjustMagic(ud, cache)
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
    cache.cells =         []
  
    // for adjustMagic: where the next node is hidden / shows (W / w, see adjustMagic)
    let nextHideAt:number|null = null, nextShowAt:number|null = null
    // the thresholds of all visible nodes magic can hide (adjustMagic's jump, jumpDown)
    const hideAts:number[] = []
    // the visible nodes drawn whatever their weight: in the focus circle, or a child of
    // a node in it (for adjustMagic)
    let focusCount = 0

    // filter.relatedness: measured from the center node (the last of the path, the start
    // node) or the common ancestor of the middle (referenceNode)
    const rel = ud.args.model.filter.relatedness
    const relCulling = !!(rel && rel.culling)
    const relRef = rel ? referenceNode(rel, path[path.length - 1], lastVisible) : undefined
    const relUps = rel ? referenceUps(rel, relRef) : null
    // (the label score gets it: filter.labels.score(n, reference), labels.ts labelWeight)
    cache.relReference = relRef
    relFrame++

    // The walk's pre-test (2026-12-02): a child of a node outside the focus circle that its
    // weight hides is drawn only when it lies inside the focus circle itself. How near to
    // the center it can be is bounded by its parent's distance and the link's hyperbolic
    // length (the Möbius map keeps lengths: n.dh, n.layout.dist): r >= tanh((dh − dist) / 2).
    // When even that is beyond the focus circle and beyond boostRadius (ρ no longer depends
    // on the position there), not nearer than the center node found so far, and the
    // culling radius is decided as well (the far side of the bound inside it, or the near
    // side beyond), the node is out by its weight without its transformation: the same
    // decision the full test takes, within EPS of the disk. The fringe of a fan (every
    // child of a visible node) was a multiple of the visible nodes, each one transformed
    // only to be dropped.
    // (compared as hyperbolic distances: dh = 2·atanh r, so the test is subtractions only;
    // EPS in r, so the full test decides within it of a radius)
    const EPS = 1e-9, dOf = (r:number)=> 2 * Math.atanh(Math.min(r, 1 - 1e-12))
    const R99 = ud.args.model.filter.culling.radius
    const dSkip = dOf(Math.max(cache.focusR, rel && rel.boostRadius ? rel.boostRadius : 0) + EPS)
    const dOut99 = dOf(Math.min(R99 + EPS, 1)), dIn99 = dOf(Math.max(R99 - EPS, 0))
    const ht = ud.view.hypertree, λ = ud.args.transformation.state.λ
    let visited = 0, skipped = 0

    function abortfilter(n, idx, highway) { // return false to abort
        visited++
        const wf = ud.args.model.filter.culling.weightFilter
        n.minWeight = wf === null ? 0                     // no weight culling
                    : highway[0].precalc.cullingWeight / ud.view.hypertree.state.magic
        const p = n.parent
        let relDone = false
        if (wf !== null && n !== startNode && p && p.isOutλ && p.dh !== undefined) {
            layoutNode(ht, n, λ)
            const dist = (<any>n.layout).dist
            if (dist !== undefined) {
                const dMin = p.dh - dist, dMax = p.dh + dist
                const out99 = dMin >= dOut99, in99 = dMax < dIn99
                const center = cache.centerNode
                if (dMin >= dSkip && (out99 || in99) && (!center || center.dh === undefined || dMin >= center.dh)) {
                    // (ρ: at or beyond boostRadius the boost is 1, the position no longer counts)
                    if (rel) { setRelatedness(rel, n, relUps, 1); relDone = true }
                    const factor = relCulling ? n.relatedness : 1
                    if (n.precalc.cullingWeight * factor <= n.minWeight) {
                        skipped++
                        n.seen = cache.frameNo
                        n.isOutλ = true; n.isOutWeight = true; n.isOut = true; n.isOut99 = out99
                        n.hasOutChildren = false
                        p.hasOutChildren = true
                        if (!out99 && n.precalc.cullingWeight * factor > 0) {       // hidden by its weight: where it shows
                            const at = highway[0].precalc.cullingWeight / (n.precalc.cullingWeight * factor)
                            if (nextShowAt === null || at < nextShowAt) nextShowAt = at
                        }
                        return false
                    }
                }
            }
        }
        processNodeTransformation(ud, cache, n)
        if (rel && !relDone) setRelatedness(rel, n, relUps)
        const factor = relCulling ? n.relatedness : 1     // the culling weight × ρ
        processNode(ud, cache, n, cache.focusR, n.minWeight, factor)
        if (!n.isOut && (!n.isOutλ || (n.parent && !n.parent.isOutλ))) focusCount++
        if (n !== startNode && !n.isOut99 && n.precalc.cullingWeight * factor > 0) {
            const at = highway[0].precalc.cullingWeight / (n.precalc.cullingWeight * factor)
            if (n.isOut && n.isOutWeight) {                                         // hidden by its weight
                if (nextShowAt === null || at < nextShowAt) nextShowAt = at
            }
            else if (!n.isOut && n.isOutλ && (!n.parent || n.parent.isOutλ)) {      // visible, hideable
                if (nextHideAt === null || at > nextHideAt) nextHideAt = at
                hideAts.push(at)
            }
        }
        // the start node (nearest visible node on the path to the center) always: an
        // empty tree is never right
        return !n.isOut || n === startNode
    }

    // dont do it before pathToLastVisible. it uses centerNode
    const lastCenter = cache.centerNode
    cache.centerNode = undefined// ud.args.data
    
    const t1 = performance.now()    
    // select visible nodes - rootnode extra
    if (ud.args.data) {
        const root = <any>ud.args.data
        root.relUp = root.relDown = undefined; root.relatedness = 1      // an ancestor of every node
        processNodeTransformation(ud, cache, ud.args.data)
        processNode(ud, cache, ud.args.data, cache.focusR, 0)
        // root ist nicht in uncullednodes! (gut)
        // unless it is the start node: the dfs below processes it again and lists its
        // emoji (twice in the emoji layer's data, its element was recreated every frame)
        if (startNode === root && cache.emojis[cache.emojis.length - 1] === root) cache.emojis.pop()
    }
    
    // centernode will be set at this point

    // select visible nodes - alle anderen (von startnode bis abortfilter)
    dfs2({
        node:        startNode,
        abortFilter: abortfilter,
        preAction:   n=> cache.unculledNodes.push(n),
        highway:     path
    })

    cache.nextHideAt = nextHideAt
    cache.nextShowAt = nextShowAt
    cache.hideAts = hideAts
    cache.focusCount = focusCount
    cache.visited = visited
    cache.skipped = skipped

    // Hysteresis for the center node: it decides the path the next frame starts from
    // (and so the weight each branch is compared with). When two nodes are about
    // equally near the center, e.g. while dragging, the center switched between them
    // on every frame and branches showed and hid with it (flicker). The last center
    // stays while it is visible and no node is clearly nearer.
    // (visible this frame: processed in this pass and kept; until 2026-12-02 a search in
    // unculledNodes, O(n) per frame)
    const centerMargin = .02
    if (lastCenter && cache.centerNode && lastCenter !== cache.centerNode
     && lastCenter.seen === cache.frameNo && !lastCenter.isOut
     && lastCenter.cachep.r < cache.centerNode.cachep.r + centerMargin)
        cache.centerNode = lastCenter
    markCenterPath(cache)
    cullByAngle(ud, cache)
    return t1
}

// filter.culling.minAngle: siblings whose links leave their parent in directions that differ by
// less than the angle look like one line; the lighter one
// (precalc.cullingWeight) is hidden with its visible subtree, its parent has hidden children.
// The nodes on the way to the center node and the start node always stay. (An experiment,
// 2026-12-05: where two lines lay on each other, one longer chain instead.) A function decides
// the angle per parent (0 or null: none there).
function cullByAngle(ud:IUnitDisk, cache:TransformationCache) {
    const opt = ud.args.model.filter.culling.minAngle
    cache.angleCulled = 0
    if (!opt || (typeof opt === 'number' && opt <= 0)) return
    const angleOf = typeof opt === 'function' ? opt : ()=> opt
    const nodes = cache.unculledNodes, start = cache.startNode
    // the visible children of each parent, in the pass's order
    const kids = new Map<N, N[]>()
    for (const n of nodes) {
        const p = n.parent
        if (!p || n === start || !p.cache || !n.cache) continue
        let list = kids.get(p)
        if (!list) kids.set(p, list = [])
        list.push(n)
    }
    const culled = new Set<N>()
    // always stays: the start node, the center path, and (as with the weight filter: inside
    // the focus circle nothing is hidden) a node in the focus circle or a child of one
    // (2026-12-05, the user; until then the angle hid inside the focus circle too)
    const keeps = (n:N)=> n.onCenterPath || n === start || !n.isOutλ || (n.parent && !n.parent.isOutλ)
    // filter.culling.angleKeep: a sibling the angle culling kept in the last frame (n.shownAt)
    // counts this much heavier against a newcomer, so the ones shown stay and a newcomer only
    // fills a gap wide enough. Without it one new sibling at the start of the sweep shifted
    // the whole chain of survivors: a fan showed a different set of children on every zoom
    // step at about the same count (the user, 2026-12-05)
    const keep = ud.args.model.filter.culling.angleKeep, lastFrame = cache.frameNo - 1
    const weightOf = (n:N)=> n.precalc.cullingWeight * (keep > 1 && n.shownAt === lastFrame ? keep : 1)
    // filter.culling.angleWeightRatio: two siblings whose weights are within the ratio both
    // stay (the coarse structure of the tree: two heavy branches at a small angle), also
    // against the center path
    // Never for leaves (two leaves on one line are the case itself), and with angleRatioAbove
    // only above the fine level: the heavier of the two weighs at least that many times the
    // weight filter's threshold of this frame (the weight below which it hides nodes: the start
    // node's weight / magic, abortfilter), so the finest visible twigs thin out by the angle
    // alone, however alike they weigh (leaves all weigh the same)
    const culling = ud.args.model.filter.culling
    const ratio = culling.angleWeightRatio
    const wf = culling.weightFilter
    const fine = wf !== null && culling.angleRatioAbove && start ? start.precalc.cullingWeight / ud.view.hypertree.state.magic * culling.angleRatioAbove : 0
    const alike = (a:N, b:N)=> {
        if (!ratio || ratio <= 0) return false
        if (!(a.children && a.children.length) || !(b.children && b.children.length)) return false
        const wa = a.precalc.cullingWeight, wb = b.precalc.cullingWeight
        const max = Math.max(wa, wb)
        return max >= fine && Math.min(wa, wb) * ratio >= max
    }
    // the direction in which the drawn link leaves p toward n: the tangent of its arc at p
    // (draw.link.curvature: 1 the geodesic; the straight line only for 0). (Until that evening
    // the straight line to the child: at the rim the arcs leave far from it, siblings 20° apart
    // on the straight lines left their parent 1.7° apart, the user saw them.)
    const curvature = ud.args.model.draw.link.curvature
    const direction = (p:N, n:N)=> {
        const px = p.cache.re, py = p.cache.im
        const arc = diskArc(p.cache, n.cache, curvature)
        if (!arc) return Math.atan2(n.cache.im - py, n.cache.re - px)
        // perpendicular to the radius at p, toward the arc's midpoint
        let tx = -(py - arc.c.im), ty = px - arc.c.re
        if (tx * (arc.mid.re - px) + ty * (arc.mid.im - py) < 0) { tx = -tx; ty = -ty }
        return Math.atan2(ty, tx)
    }
    type Sib = { n:N, a:number }
    const wasShown = (n:N)=> n.shownAt === lastFrame
    for (const [p, list] of kids) {
        if (list.length < 2) continue
        const deg = angleOf(p)
        if (!deg || deg <= 0) continue
        const min = deg * Math.PI / 180
        const all:Sib[] = list.map(n=> ({ n, a: direction(p, n) })).sort((x, y)=> x.a - y.a)
        // Two passes with angleKeep: first the siblings shown in the last frame (and the ones
        // that always stay) among themselves along the angles, then the newcomers into the
        // gaps wide enough on both sides. With one pass over all of them, a shown sibling that
        // had to go (the ring's angle grew while zooming out) was followed by the next sibling
        // far enough from its neighbour, often a newcomer, although a shown one further on
        // would have fitted: the fan's children were swapped, not thinned (2026-12-05).
        const twoPasses = keep > 1
        const kept:Sib[] = []                                   // the survivors, by angle
        // pass 1: the chain along the angles: a sibling within min of the one kept last
        // competes with it, the lighter one goes, unless it always stays: then both stay
        // (the heavier is never hidden for a light sibling on the center path; until that
        // evening it was, and the ducks vanished with the center on the screamers, the user)
        let last:Sib | null = null
        for (const c of all) {
            if (twoPasses && !wasShown(c.n) && !keeps(c.n)) continue
            if (!last || c.a - last.a >= min || alike(c.n, last.n)) { kept.push(c); last = c; continue }
            const lighter = weightOf(c.n) > weightOf(last.n) ? last : c
            if (keeps(lighter.n)) { kept.push(c); last = c; continue }
            culled.add(lighter.n)
            if (lighter === last) { kept.pop(); kept.push(c); last = c }
        }
        // around the full circle: the last and the first survivor
        if (kept.length > 2) {
            const first = kept[0], end = kept[kept.length - 1]
            if (first.a + 2 * Math.PI - end.a < min && !alike(first.n, end.n)) {
                const lighter = weightOf(end.n) > weightOf(first.n) ? first : end
                if (!keeps(lighter.n)) { culled.add(lighter.n); kept.splice(kept.indexOf(lighter), 1) }
            }
        }
        if (!twoPasses) continue
        // pass 2: a newcomer is admitted into a gap wide enough on both sides (around the
        // circle); within min of a survivor it competes with it: it displaces the survivor
        // only when heavier by the factor (never one that always stays), else it goes
        for (const c of all) {
            if (wasShown(c.n) || keeps(c.n)) continue
            let i = 0
            while (i < kept.length && kept[i].a < c.a) i++
            const k = kept.length
            const near:Sib[] = []
            if (k) {
                const before = kept[(i + k - 1) % k], after = kept[i % k]
                const dBefore = i > 0 ? c.a - before.a : c.a + 2 * Math.PI - before.a
                const dAfter = i < k ? after.a - c.a : after.a + 2 * Math.PI - c.a
                // (one survivor: before and after are the same node, seen from both sides)
                if (dBefore < min && !alike(c.n, before.n)) near.push(before)
                if (dAfter < min && !near.includes(after) && !alike(c.n, after.n)) near.push(after)
            }
            const w = weightOf(c.n)
            if (near.some(s=> keeps(s.n) || weightOf(s.n) >= w)) { culled.add(c.n); continue }
            for (const s of near) { culled.add(s.n); kept.splice(kept.indexOf(s), 1); if (s.a < c.a) i-- }
            kept.splice(Math.max(0, Math.min(i, kept.length)), 0, c)
        }
    }
    if (culled.size) {
        // the subtrees of the hidden nodes (the pass's order: a parent before its children)
        for (const n of nodes) if (n.parent && culled.has(n.parent)) culled.add(n)
        for (const n of culled) {
            n.isOut = true
            if (n.parent && !culled.has(n.parent)) n.parent.hasOutChildren = true
        }
        cache.unculledNodes = nodes.filter(n=> !culled.has(n))
        cache.emojis = cache.emojis.filter(n=> !culled.has(n))
        cache.angleCulled = culled.size
    }
    // the survivors of this frame (angleKeep in the next one)
    for (const n of cache.unculledNodes) n.shownAt = cache.frameNo
}

// n.onCenterPath: the nodes from the root to the frame's center node; marked again only when
// the center node changed (the previous path unmarked)
function markCenterPath(cache:TransformationCache) {
    const c = cache.centerNode
    if (cache.centerPathFor === c) return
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
            processNode(ud, cache, n, cache.focusR, 0)
            n.pathSeen = cache.frameNo
        })
        cache.unculledNodes = cache.unculledNodes.concat(pathnodes)
    }
}

/**
 * Settles the weight filter's magic (ht.state.magic) before the first frame.
 *
 * magic decides how much smaller than the focus a node's culling weight may be
 * before the node is hidden (minWeight = weight at the focus / magic): a larger
 * magic shows more nodes. adjustMagic changes it by one step (× or ÷ alpha) per
 * update until the number of visible nodes lies within visibleNodes. Done frame by
 * frame, the visible set kept changing for many frames after loading.
 *
 * This runs the same steps right away, without drawing, until magic doesn't
 * change any more: the number of visible nodes is within visibleNodes, or magic
 * reached its internal bound, or every node is visible already. The
 * result equals the state the frame-by-frame adaptation used to settle in.
 * Returns the number of steps.
 */
export function settleMagic(ud:IUnitDisk, cache:TransformationCache, maxSteps = 1000) : number {
    const filter = ud.args.model.filter.culling.weightFilter, st = ud.view.hypertree.state
    const total = ud.args.data ? ud.args.data.descendants().length : 0
    for (let step = 0; step < maxSteps; step++) {
        const before = st.magic
        collectNodesByWeight(ud, cache, pathToLastVisible(ud, cache))   // one adjustMagic step + selection
        if (st.magic === before) return step
        // every node visible: a larger magic can't show more
        if (cache.unculledNodes.length + 1 >= total && cache.unculledNodes.length < filter.visibleNodes.min) return step
    }
    return maxSteps
}

export function cacheUpdate(ud:IUnitDisk, cache:TransformationCache) {
    // constants 
    const t0 =   performance.now()   
    const path = pathToLastVisible(ud, cache)
    const t1 =   collectNodesByWeight(ud, cache, path) // also updates centernode
    const t2 =   performance.now()

    // add pathes to unculled nodes    
    ud.view.hypertree.state.pathes.forEach(p=> addPathToUnculled(ud, cache, p))   

    // the projection (view.projection): from here on the drawn positions are view
    // positions (the half-plane view maps them; the disk keeps them); the filter above
    // worked in the disk. Nodes outside the view get no emoji or symbol.
    cache.unculledNodes = ud.args.projection.project(cache.unculledNodes)
    // the root is laid out on every frame but is in unculledNodes only while it is within
    // the culling radius; it is drawn anyway (spezialNodes: its node, its stem, the
    // selected path to it), so it is projected too. Before, the half-plane view drew it
    // at its disk position: zoomed in at the leaves the root stood in the middle of the
    // view with a line down from it and a piece of path, none of them connected to the tree
    const root = ud.args.data
    if (root && root.cache && !cache.unculledNodes.includes(root)) ud.args.projection.project([root])
    const inView = (n:N)=> !n.outOfView
    cache.emojis = cache.emojis.filter(inView)
    cache.spezialNodes = cache.spezialNodes.filter(inView)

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

    /*
    voro wrid gebraucht:
    - mouse up: um click voro zu berechnen
    - celllayer still enabled
    - cellayer anitmation enabled        
    */
    if (!ud.view.hypertree.isAnimationRunning() || 
        (ud.layerStack && ud.layerStack.layers['cells'] && !ud.layerStack.layers['cells'].args.hideOnDrag)) 
        doVoronoiStuff(ud, cache) 

        doImageStuff(ud, cache)
    
    if (cache.centerNode)         
        ud.view.hypertree.update.centernode(cache.centerNode)
    ud.view.hypertree.update.zoom()

    // only for meta view
    ud.cacheMeta = {
        minWeight: path.map(n=> ud.args.model.filter.culling.weightFilter
                                ? n.precalc.cullingWeight / ud.view.hypertree.state.magic : 0),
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
    const wf = ud.args.model.filter.culling.weightFilter
    const st = ud.view.hypertree.state
    const paths = st.pathes
        .filter(p=> p.type !== 'HighlightPath')
        .map(p=> p.type + ':' + (p.head ? p.head.mergeId : ''))
        .join(',')
    return `${s.P.re}|${s.P.im}|${s.θ}|${s.λ}|${wf ? st.magic : ''}|${paths}`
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
    const R = ud.args.model.filter.culling.radius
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
    return path.reverse()
}

/**
 * Lays out n (its position and its children's wedges) unless the stored layout is
 * still valid: computed by the same layout instance (ht.layout), with the same λ, and from the
 * parent's current position (setZ creates a new position object on every layout,
 * so a relaid parent invalidates its children). Panning doesn't change λ, so while
 * dragging the layout isn't recomputed (phase 3).
 */
export function layoutNode(ht, n:N, λ:number) {
    const type = ht.layout                  // the instance: new when a layout option changed
    const L = <any>n.layout
    const basis = n.parent && n.parent.layout ? n.parent.layout.z : null
    if (L && L.z && L.λ === λ && L.basis === basis && L.type === type)
        return
    type.place(n, λ, true)
    const L2 = <any>n.layout
    L2.λ = λ
    L2.basis = n.parent && n.parent.layout ? n.parent.layout.z : null
    L2.type = type
    // the link's hyperbolic length, the same in every view (the bound in the walk's pre-test)
    L2.dist = L2.basis && L2.z ? hyperbolicDistance(L2.basis, L2.z) : undefined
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
    const c = n.cache, p = n.cachep
    if (p) { p.θ = Math.atan2(c.im, c.re); p.r = Math.sqrt(c.re * c.re + c.im * c.im) }
    else n.cachep = CktoCp(c)
    // its hyperbolic distance from the center: the bound for its children (abortfilter),
    // so only a node with children needs it (and the center node, processNode)
    n.dh = n.children && n.children.length ? 2 * Math.atanh(Math.min(n.cachep.r, 1 - 1e-12)) : undefined
}

// factor: the culling weight's factor (filter.relatedness), 1 without
// (until 2026-12-02 also four strings per node and frame: strCache, transformStrCache,
// transformStrCacheZ, scaleStrText; two were read by no one, the others only by the svg
// node and symbol layers, which build them themselves now)
function processNode(ud:IUnitDisk, cache:TransformationCache, n:N, focusR, minWeight, factor = 1) {
    n.seen =                       cache.frameNo
    n.isOutλ =                     n.cachep.r >= focusR
    n.isOut99 =                    n.cachep.r >= ud.args.model.filter.culling.radius
    n.isOutWeight =                n.precalc.cullingWeight * factor <= minWeight
    n.distScale =                  ud.args.transformation.transformDist(n.cache)
    n.dampedDistScale =            n.distScale * (.5 / n.distScale + .5)
    // the same before the projection changes them (labels and emojis shrink by the
    // distance in the disk alone: label-geometry.ts rimScale)
    n.diskDistScale =              n.distScale
    n.dampedDiskDistScale =        n.dampedDistScale
    n.isOut =                     !(!(n.isOut99 || n.isOutWeight) || !n.isOutλ || (n.parent && !n.parent.isOutλ))

    // (until 2026-12-02 also hasOutPeriChildren and hasOutWeightChildren, read by no one)
    n.hasOutChildren = false
    if (n.parent && n.isOut)       n.parent.hasOutChildren = true

    if (!cache.centerNode || cache.centerNode.cachep.r > n.cachep.r) {
        cache.centerNode = n
        if (n.dh === undefined) n.dh = 2 * Math.atanh(Math.min(n.cachep.r, 1 - 1e-12))   // (the pre-test compares with it)
    }

    if (n.precalc.icon && !n.isOut)
        cache.emojis.push(n)
}
