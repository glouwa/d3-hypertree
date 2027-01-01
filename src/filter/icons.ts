import { N }                    from '../data/n'
import { IUnitDisk }            from '../view/unitdisk'
import { TransformationCache }  from './frame-cache'
import { iconRadius }           from '../layers/emoji-background-layer'

// The icons of a frame (filter.icons), after the nodes are filtered: which of the kept nodes'
// icons are drawn, so that they do not pile up in a dense part of the tree. Every reader of
// cache.emojis (the emoji layers, the labels keeping off them, the pointer) gets only these.

/**
 * The icons with room: by priority, the highest first, each unless it would cover one taken
 * before by more than overlap of their two radii. One shown in the last frame may overlap
 * by keep more: at the threshold it does not come and go with every step of a pan. And it
 * ranks higher by keepPriority: it takes its place before a new one of about its priority, so
 * of two that cannot both be shown the shown one stays (by priority alone a node that appeared
 * beside a shown icon took its room, and gave it back when it went). The order of the nodes
 * stays (what is drawn over what). A node whose icon is drawn: n.iconAt === n.shownAt.
 */
export function chooseIcons(ud:IUnitDisk, cache:TransformationCache) : void {
    const o = ud.args.model.filter.icons, nodes = cache.emojis
    // (the pass that chose last: a frame may count more than one pass)
    const last = cache.iconsAt
    cache.iconsAt = cache.frameNo
    // (while the tree is hidden, before api.prepareImages: measuring the emojis would draw them
    // before their font is there; no radius: no icon layer drawn yet)
    const radius = o && !ud.view.hypertree.treeHidden ? iconRadius(ud.layerStack && ud.layerStack.layers) : undefined
    if (!radius) { for (const n of nodes) n.iconAt = cache.frameNo; return }
    const first = o.keepPriority || 0
    const ranked = nodes.map((n, i)=> ({ n, i, p: o.priority(n) + (first && n.iconAt === last ? first : 0), r: radius(n) })).sort((a, b)=> b.p - a.p || a.i - b.i)
    const taken:typeof ranked = []
    for (const a of ranked) {
        const share = 1 - o.overlap - (a.n.iconAt === last ? o.keep : 0)
        let room = true
        for (let k = 0; k < taken.length && room; k++) {
            const b = taken[k], dx = a.n.cache.re - b.n.cache.re, dy = a.n.cache.im - b.n.cache.im, d = (a.r + b.r) * share
            room = dx * dx + dy * dy >= d * d
        }
        if (room) taken.push(a)
    }
    for (const a of taken) a.n.iconAt = cache.frameNo
    cache.emojis = nodes.filter(n=> n.iconAt === cache.frameNo)
}
