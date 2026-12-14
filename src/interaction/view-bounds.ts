// navigation.bounds.keepTreeInView (default true): the center of the view stays at the tree,
// so dragging, pinching and the wheel can't leave it behind (a view of empty disk with the
// tree bunched at the rim).
//
// The rule (since 2026-12-03): the center of the view lies in the hyperbolic convex hull of
// the visible nodes, or no farther outside it than SLACK. Inside the hull, seen from the
// center, the nodes are not all on one side: in every direction's half of the disk there
// is one. So only the outline of the tree bounds the view: beyond the outermost leaves and
// behind the root of a tree spread in a wedge narrower than 180° there is nothing, and the
// center can go there only by the slack. A leaf in the middle of the tree, with other
// branches around it, bounds nothing.
//
// The view is never pulled back, it only cannot get farther from the tree than it is or
// than the slack (keepTreeInView, `allowed`): zooming in at a node off the center keeps
// that node under the pointer, whatever the center then lies beside.
//
// The hull is never built for the check. Directions from the center are the same in every
// model of the disk, and the center is inside the hull exactly when no line through it has
// all nodes on one side: one pass over the nodes keeps the cone their directions span and
// stops as soon as a node lies behind it (in the middle of a tree after a few nodes).
// Only when the pass ends with all nodes in a half-plane is the nearest point of the hull
// searched (nearestHullPoint): in the Klein model, where geodesics are straight lines and
// the hyperbolic hull is the Euclidean one, and the nearest point to the center is the
// Euclidean nearest. Too far away, the view is moved so that this point comes as near the
// center as allowed, on its radius.
//
// Why this does not jump: the nearest point of a convex set depends steadily on where one
// is (the projection never moves farther than the point projected), so a drag along the
// boundary slides along it and a push against it stops. The rule until 2026-12-03 asked
// the node nearest to the center: a leaf with its parent behind it had to lie beyond the
// Thales circle of center–root*, and the root had its own rule for the stem gap. Every
// leaf near the center bounded the view, also in the middle of the tree, and the bound was
// a scallop per leaf: the view snapped from leaf to leaf (the Tree of Life's Mammalia page:
// a third of all drag frames corrected, 36 jumps of the view in 9 600 slow drag frames).
//
// The visible nodes, not all nodes: near the center the filter shows nearly every node (the
// center distance filter weighs the middle; until 2026-12-14 the focus circle,
// filter.nodes.focus, showed every node), so the hull's outline is exact where the center
// can meet it, and a hidden subtree there still adds its point (below); of the
// branches far away only their direction counts. A visible node whose children the filter
// hides stands for the tree behind it: a point beyond it, in the direction from its parent
// and as far as its subtree is high, is added (keepTreeInView). A hull over all leaves
// would need the whole tree laid out on every zoom frame.
//
// Only the translation P is corrected, never the zoom (λ is bounded by navigation.zoom).
// Only for the user's interactions (dragging, pinching, the wheel); animations (goto, the
// start view) are not limited, only measured. The disk view only: the half-plane view shows
// a rectangle whose focus (the image of the disk's center) is no visible point.
//
// Cost: the pass over the visible nodes per transform frame, mostly a few nodes; at the
// outline all of them and a few more passes (the search), then, when P was corrected, the
// filter runs again (view/unitdisk.ts frame).

import { N }                      from '../data/n'
import { C, e2h, translationTo }  from '../geometry/hyperbolic-math'
import { diskPos }                from '../geometry/cayley'
import { viewAt }                 from '../navigation/origin'
import { KEEP_IN_VIEW_KINDS }     from '../projection/index'

/** What the view bounds need of the unit disk. */
export interface ViewBoundsHost {
    args: {
        data?: N
        transformation: { state: { P:C, θ:C, λ:number } }
        model: { navigation: { bounds: { keepTreeInView: boolean } } }
        projection: { kind: string }
    }
    // (frameNo: the filter's pass, a node it processed has n.seen === frameNo; filter/frame-cache.ts)
    cache: { unculledNodes: N[], frameNo?: number }
    isDraging: boolean
    isWheeling: boolean
    // the layout in use: keepTreeInView applies to trees spread in wedges (layout-types.ts)
    view?: { hypertree?: { layout?: { spreadsInWedges: boolean } } }
}

// How far the center may lie outside the hull: the hull's nearest point within this radius
// of the disk (Poincaré, .4 of the radius: a hyperbolic distance of .85). A safety net, not
// a cage: with long links (zoomed in far) the hull is narrow around the tree's branches,
// and a wheel step at a node off the center puts the center beside it; without slack the
// correction tore that node from under the pointer and pulled the view onto the links.
// The hull grown by a distance is convex too, so the correction stays steady.
const SLACK = .4
// a view left at SLACK by the correction is not corrected again
const EPS = 1e-3
const SEARCH_STEPS = 24

/**
 * The point of the convex hull of n points nearest to the origin, or null when the origin
 * is in the hull. xs, ys: the points in the Klein model (hyperbolic hull and nearest point
 * are the Euclidean ones there); the result too.
 */
export function nearestHullPoint(xs:ArrayLike<number>, ys:ArrayLike<number>, n:number) : { x:number, y:number } | null {
    if (n === 0) return null
    // the cone the directions span (from R counterclockwise to L, less than half a turn):
    // a point behind it, and the origin is in the hull
    let Rx = xs[0], Ry = ys[0], Lx = Rx, Ly = Ry
    let near = 0, nearD = Infinity
    for (let i = 0; i < n; i++) {
        const x = xs[i], y = ys[i], d = x * x + y * y
        if (d < 1e-12) return null                       // a point in the origin
        if (d < nearD) { nearD = d; near = i }
        const cr = Rx * y - Ry * x, cl = x * Ly - y * Lx
        if (cr >= 0 && cl >= 0) continue                 // in the cone
        if (cr < 0 && cl < 0) return null                // behind it
        if (cr >= 0) { Lx = x; Ly = y } else { Rx = x; Ry = y }
    }
    // all points in a half-plane (or on a line through the origin): the nearest point of
    // their hull, from the nearest point on by its support points (the hull's vertex
    // farthest toward the origin as seen from the best point so far), as GJK does it with
    // a simplex of one or two points
    let ax = xs[near], ay = ys[near], bx = ax, by = ay, two = false
    let px = ax, py = ay
    for (let k = 0; k < SEARCH_STEPS; k++) {
        let s = -1, best = px * px + py * py - 1e-12
        for (let i = 0; i < n; i++) { const d = xs[i] * px + ys[i] * py; if (d < best) { best = d; s = i } }
        if (s < 0) break                                  // no point nearer along −p: p is it
        const sx = xs[s], sy = ys[s]
        if (two) {
            // the origin in the triangle a b s: in the hull
            const c1 = ax * by - ay * bx, c2 = bx * sy - by * sx, c3 = sx * ay - sy * ax
            if ((c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0)) return null
        }
        // the nearest point of the segments from the simplex's points to s
        const onSegment = (ux:number, uy:number)=> {
            const ex = sx - ux, ey = sy - uy, len = ex * ex + ey * ey
            const t = len > 0 ? Math.min(1, Math.max(0, -(ux * ex + uy * ey) / len)) : 0
            return { x: ux + ex * t, y: uy + ey * t, t }
        }
        const qa = onSegment(ax, ay), qb = two ? onSegment(bx, by) : qa
        const useA = !two || qa.x * qa.x + qa.y * qa.y <= qb.x * qb.x + qb.y * qb.y
        const q = useA ? qa : qb
        if (q.x * q.x + q.y * q.y >= px * px + py * py - 1e-15) break   // no nearer: p is it
        if (q.t >= 1) { ax = sx; ay = sy; two = false }   // s itself
        else if (q.t <= 0) { if (!useA) { ax = bx; ay = by } two = false }
        else { if (!useA) { ax = bx; ay = by } bx = sx; by = sy; two = true }
        px = q.x; py = q.y
        if (px * px + py * py < 1e-14) return null
    }
    return { x: px, y: py }
}

// the visible nodes' positions in the Klein model, kept between frames
let kx = new Float64Array(2048), ky = new Float64Array(2048)

/**
 * After the transformation was set and the filter ran (every transform frame,
 * view/unitdisk.ts): during an interaction moves P so that the center is no farther outside
 * the hull of the visible nodes than allowed (the comment at `allowed` below). Returns true
 * if P changed (the filter has to run again). force: also without an interaction, and to
 * SLACK (after a change of the configuration: tree/configure.ts validateView, so the view
 * is valid at once).
 */
export function keepTreeInView(ud:ViewBoundsHost, force = false) : boolean {
    if (!ud.args.model.navigation.bounds.keepTreeInView || !KEEP_IN_VIEW_KINDS.has(ud.args.projection.kind)) return false
    const layout = ud.view && ud.view.hypertree && ud.view.hypertree.layout
    if (layout && !layout.spreadsInWedges) return false
    // (without an interaction the view is only measured: what the next interaction starts from)
    const interacting = force || ud.isDraging || ud.isWheeling
    const root = ud.args.data
    if (!root || !root.cache) return false

    // the visible nodes and the root (drawn whether the filter kept it or not), Klein:
    // k = 2z / (1 + |z|²)
    const nodes = ud.cache.unculledNodes, frameNo = ud.cache.frameNo
    if (kx.length < 2 * nodes.length + 2) { kx = new Float64Array(4 * nodes.length + 4); ky = new Float64Array(4 * nodes.length + 4) }
    let n = 0
    // The cone test of nearestHullPoint runs along with the points: as soon as a point lies
    // behind the cone the others span, the center is inside the hull and the pass ends, in
    // the middle of a tree after a few nodes. (Until 2026-12-05 every visible node was
    // converted first and the test, with the same early end, ran afterwards.)
    let inside = false, Rx = 0, Ry = 0, Lx = 0, Ly = 0
    const addK = (x:number, y:number)=> {
        kx[n] = x; ky[n] = y; n++
        if (x * x + y * y < 1e-12) { inside = true; return }
        if (n === 1) { Rx = Lx = x; Ry = Ly = y; return }
        const cr = Rx * y - Ry * x, cl = x * Ly - y * Lx
        if (cr >= 0 && cl >= 0) return
        if (cr < 0 && cl < 0) { inside = true; return }
        if (cr >= 0) { Lx = x; Ly = y } else { Rx = x; Ry = y }
    }
    const add = (p:C)=> { const f = 2 / (1 + p.re * p.re + p.im * p.im); addK(p.re * f, p.im * f) }
    add(diskPos(root))
    for (const node of nodes) {
        if (inside) break
        if (node.isOut || node === root) continue
        const p = diskPos(node)
        if (!p) continue
        add(p)
        // The filter hid children of this node (n.hasOutChildren): the tree goes on behind
        // it. A point stands for that part: on the line from its parent through it (straight
        // in the Klein model), as far beyond it as its subtree is high (n.height links, each
        // as long as the link to its parent, hyperbolic). Without it the hull would be the
        // visible part's, smaller than the tree and growing in steps as the center comes
        // near and the filter shows more: a wall that gives way. Where the center can meet
        // the outline the filter shows nearly every node (the center distance filter), so
        // there mostly real leaves bound the view.
        // On the line x = b + t·d (b the node, d from its parent to it) the rim is at t_u < −1
        // and t_v > 0, and e^(2·hyperbolic position) = (t − t_u) / (t_v − t)
        // (the parent's position only when this pass computed it: the walk's start node has
        // a parent the pass did not touch)
        const pp = node.hasOutChildren && node.parent && (node.parent === root || node.parent.seen === frameNo) && diskPos(node.parent)
        if (pp) {
            const bx = kx[n - 1], by = ky[n - 1], g = 2 / (1 + pp.re * pp.re + pp.im * pp.im)
            const dx = bx - pp.re * g, dy = by - pp.im * g, dd = dx * dx + dy * dy
            if (dd > 1e-18) {
                const bd = bx * dx + by * dy, root2 = Math.sqrt(Math.max(0, bd * bd - dd * (bx * bx + by * by - 1)))
                const tv = (-bd + root2) / dd, tu = (-bd - root2) / dd
                const here = -tu / tv, link = here * (tv + 1) / (-1 - tu)          // (the node, one link: both as e^(2·…))
                const E = here * Math.pow(link, node.height || 1)
                const t = isFinite(E) && link > 1 ? (E * tv + tu) / (1 + E) : tv
                addK(bx + t * dx, by + t * dy)
            }
        }
    }

    // the hull's nearest point back in the Poincaré disk (z = k / (1 + √(1 − |k|²))); r: how
    // far the center is outside the hull (0: in it)
    const q = inside ? null : nearestHullPoint(kx, ky, n)
    const r2 = q ? q.x * q.x + q.y * q.y : 0, f = 1 / (1 + Math.sqrt(Math.max(0, 1 - r2)))
    const px = q ? q.x * f : 0, py = q ? q.y * f : 0, r = Math.hypot(px, py)

    // How far outside it may be: SLACK, or as far as it was after the last frame, if that
    // is more. The view is never pulled back, it only cannot get farther from the tree:
    // zooming in at a node off the center keeps that node under the pointer and may leave
    // the center beside the tree (the frames of a growing λ are not limited); the drag
    // after it then starts from there, without a jump, and every step toward the tree
    // lowers what is allowed again. Animations are not limited but measured (every
    // transform frame comes here), so the drag after one starts from where it ended.
    // Unknown what it was (the first frame of a tree): as it is now. force: SLACK.
    const state = ud.args.transformation.state
    const last = lastChecked.get(ud), known = !!last && last.root === root
    const zoomIn = known && state.λ > last.λ
    const allowed = force ? SLACK : zoomIn || !known ? Math.max(SLACK, r) : Math.max(SLACK, last.r)
    const remember = (r:number)=> { lastChecked.set(ud, { r, λ: state.λ, root }) }
    if (!interacting || !(r > allowed + EPS)) { remember(r); return false }
    // beyond: the tree's point there is moved to `allowed` from the center, on its radius
    // (the view that shows it there: navigation/origin.ts; without a hypertree, a test's
    // host, the translation that keeps the rotation)
    const g = e2h(state, { re: px, im: py }), to = { re: px * allowed / r, im: py * allowed / r }
    const ht = ud.view && <any>ud.view.hypertree
    const v = ht && ht.state ? viewAt(ht, g, to) : { P: translationTo(state.θ, g, to), θ: state.θ }
    if (!isFinite(v.P.re) || !isFinite(v.P.im) || !isFinite(v.θ.re) || !isFinite(v.θ.im)) { remember(r); return false }
    state.P = v.P; state.θ = v.θ
    remember(allowed)
    return true
}

// per unit disk: how far outside the hull the center was after the last check, at which λ
// and of which tree
const lastChecked = new WeakMap<object, { r:number, λ:number, root:N }>()
