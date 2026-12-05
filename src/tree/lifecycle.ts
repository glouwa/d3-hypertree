// The tree's life: the model resolved and loaded, the data and the language loaders,
// the loaded tree initialized (weights, layout, labels, zoom bounds). Functions of the
// tree; the class Hypertree (../hypertree.ts) holds the members and delegates.
import * as d3                 from 'd3'
import { HTML }                from '../util/ducd'
import { clone }               from '../util/ducd'
import { HypertreeArgs, ModelOverlay, Effect, effectOf, effectOrder, closeEffects } from '../config/schema'
import { resolveModel, mergeInto, pathsOf, Provenance, completeTyped } from '../config/resolve'
import { defaults }            from '../config/presets'
import { completeLayerOptions } from '../config/layer-options'
import { LayerContext }        from '../view/layer'
import { Projection }          from '../projection/projection'
import { createProjection }    from '../projection'
import { N, initNodeFields, newPrecalc, newPathes, nodeFlags } from '../data/n'
import { Path }                from '../state/path'
import { computeWeights }      from '../data/weights'
import { orderChildren }       from '../data/children-order'
import { setZ }                from '../layout/layouts'
import { Layout, createLayout } from '../layout/layout-types'
import { keepTreeInView }      from '../interaction/view-bounds'
import { createTransformation } from '../navigation/transformation'
import { applyλBounds, findInitλ } from '../layout/fit'
import { settleMagic }         from '../filter/culling'
import { overview, OverviewOptions, OverviewView } from '../layout/overview'
import { πify }                from '../geometry/hyperbolic-math'
import { C }                   from '../geometry/hyperbolic-math'
import { CassignC }            from '../geometry/hyperbolic-math'
import { CaddC, CsubC, CmulR } from '../geometry/hyperbolic-math'
import { compose, shift }      from '../geometry/hyperbolic-math'
import { diskPos }             from '../geometry/cayley'
import { IUnitDisk, UnitDisk } from '../view/unitdisk'
import { measureLabels }       from '../layers/label-measure'
import { sizeCaptions, watchCaptionSize } from '../layers/caption-px'
import { Animation, Transition } from '../interaction/animation'
import * as selection          from '../state/selection'
import { Highlight }           from '../state/highlight'
import { HypertreeState, createState, MAGIC_START } from '../state/model-state'
import type { Hypertree, NamedOverlay } from '../hypertree'

let globelhtid = 0

// The language loader set and run: lang.map with the loader's labels over it, lang.initBFS
// for every node, the labels measured, a frame. ok when the tree is there.
export function setLangloader(ht:Hypertree, ok, err, ll) {
    ht.args.lang.loader = ll

    ll((langMap, t1, dl)=> {
        // a loader set since (a language switched again before this one's files
        // arrived): its map is stale, it would overwrite the newer language
        if (ht.args.lang.loader !== ll) return
        // lang.map (labels by node name) the base, the loader's labels over it
        ht.langMap = Object.assign({}, ht.args.lang.map || {}, langMap || {})
        ht.updateLang_(dl)
        ht.update.data()

        if (ht.data) { ht.isInitializing=false;  ok() }
    })
}

// The data loader set and run: the tree reset, then initialized from what the loader
// delivers (initData). ok when the labels are there too; err when it delivered nothing.
export function setDataloader(ht:Hypertree, ok, err, dl) {
    ht.args.data.loader = dl
    const t0 = performance.now()
    ht.resetData()

    ht.args.data.loader((d3h, t1, dl)=> {
        // no data (e.g. the file could not be loaded; the loader reported why):
        // initPromise fails instead of a TypeError deep in the initialization
        if (!d3h) {
            ht.isInitializing = false
            err(new Error('d3-hypertree: the dataloader delivered no data'))
            return
        }
        ht.initData(d3h, t0, t1, dl)

        // If the language map arrived first (the default lang.loader is
        // synchronous), its callback found no data and didn't render;
        // render now. Without this, asynchronously loaded data (CSV,
        // SKOS, TreeML files) stayed invisible until the next interaction.
        if (ht.langMap) { ht.update.data(); ht.isInitializing=false;  ok() }
    })
}

// the model resolved and the tree loaded (setModel); resolved when it is initialized
export function loadModel(ht:Hypertree, model:ModelOverlay | NamedOverlay[]) : Promise<void> {
    return new Promise<void>((ok, err)=> {
        ht.isInitializing = true
        const stack:NamedOverlay[] = Array.isArray(model) ? model : [{ name: 'app', overlay: model }]
        // the defaults with the overlays
        const resolved = resolveModel(defaults(), stack.map(o=> ({ name: o.name, overlay: o.overlay })))
        ht.args = resolved.model
        ht.provenance = resolved.provenance
        completeLayerOptions(ht.args, ht.provenance, ht.layerContext())
        ht.useTransformation()
        ht.projection = createProjection(ht.args.view.projection.type, ht.args.layout.rootWedge, ht.args.view.growth)

        ht.update.view.parent()
        ht.api.setDataloader(ok, err, ht.args.data.loader)
        ht.api.setLangloader(ok, err, ht.args.lang.loader)
    })
}

export function resetData(ht:Hypertree) {
    ht.unitdisk.args.data = undefined
    ht.data = undefined
    ht.langMap = undefined

    ht.startView_ = null
    ht.state.transformation.state.λ = .001
    ht.state.transformation.state.P.re = 0
    ht.state.transformation.state.P.im = 0
    ht.state.magic = MAGIC_START
    ht.state.transformation.cache.centerNode = undefined

    ht.state.selections = []
    ht.state.pathes = []
    ht.state.traces = []

    ht.frames.request('data')
}

export function initData(ht:Hypertree, d3h, t0, t1, dl) {
    var t2 = performance.now()
    var ncount = 1
    globelhtid++
    ht.data = <N & d3.HierarchyNode<N>>d3
        .hierarchy(d3h)
        .each((n:any)=> {
            // (the leaves too: d3.hierarchy sets children on inner nodes only, which gave
            // leaves and inner nodes two object shapes; before every other field: one order)
            if (!n.children) n.children = undefined
            n.globelhtid = globelhtid
            n.mergeId = ncount++
            n.data = n.data || {}
            n.precalc = newPrecalc()
            n.pathes = newPathes()
            n.layout = null
            n.layoutReference = null
            initNodeFields(n)                 // one object shape for every node (data/n.ts)
        })
    ht.unitdisk.args.data = ht.data
    ht.state.transformation.cache.N = ht.data.descendants().length
    ht.initTree(t0, t1, t2, ncount - 1, dl)
    // with a start view the tree starts as a point (playStart zooms it up): already
    // the first frame, else it showed the tree at the initial zoom for a moment
    if (ht.args.navigation.start.type !== 'fit') {
        ht.growTo = ht.initλ
        ht.state.transformation.state.λ = .001
    }
}

/**
 * The loaded tree initialized: the root's wedge, the layout and its weights,
 * data.initBFS, the child order, the icons, the labels, the zoom bounds and the start
 * zoom. After loading (initData), and again without loading for the effect 'tree'
 * (data.initBFS, data.icons, layout.rootWedge changed; the caller keeps the view).
 */
export function initTree(ht:Hypertree, t0 = 0, t1 = 0, t2 = performance.now(), nodecount = ht.data.descendants().length, dl = 0) {
    // (again: what the last initialization set goes, e.g. the icons of an initBFS
    // that is no longer there)
    ht.data.each((n:any)=> { n.precalc = newPrecalc(); n.layout = null })

    // the root wedge (layout.rootWedge) and the root in the center
    const startAngle    = ht.args.layout.rootWedge.orientation
    const defAngleWidth = ht.args.layout.rootWedge.angle
    ht.data.layout = {
        wedge: {
            α: πify(startAngle - defAngleWidth/2),
            Ω: πify(startAngle + defAngleWidth/2)
        }
    }
    setZ(ht.data, { re:0, im:0 })

    var t3 = performance.now()
    ht.layout = createLayout(ht.args.layout)
    computeWeights(ht.data, ht.args, ht.layout)

    ht.data.each(n=> n.precalc.clickable = true)
    // data.initBFS: emoji, imageHref, ...
    ht.data.each(n=> ht.args.data.initBFS(ht, n))
    // layout.childOrder: after data.initBFS (which may reorder children)
    orderChildren(ht.data, ht.args.layout.childOrder)
    // icons: an emoji per node name (or id), applied once
    const icons = ht.args.data.icons
    if (icons) ht.data.each(n=> {
        const icon = icons[n.data.name] !== undefined ? icons[n.data.name] : icons[n.data.id]
        if (icon !== undefined) n.precalc.icon = icon
    })
    ht.modelMeta = {
        Δ: [t1-t0, t2-t1, t3-t2, performance.now()-t3],
        filesize: dl,
        nodecount
    }
    // lang.initBFS (the labels) separately: the language can change alone
    ht.updateLang_()

    applyλBounds(ht)
    findInitλ(ht)
    ht.initλ = ht.state.transformation.state.λ
    ht.startView_ = null
    ht.data.each((n:N)=> n.layoutReference = clone(n.layout))
}

export function updateLang_(ht:Hypertree, dl=0) : void {
    const t0 = performance.now()

    if (ht.data) {
        ht.data.each(n=> ht.args.lang.initBFS(ht, n))
        measureLabels(ht)
        // what each node is, as bits (data/n.ts nodeFlags): after the data's and the labels'
        // initBFS and the icons, which set the precalc fields the flags are made of
        ht.data.each((n:N)=> { n.flags = nodeFlags(n) })
    }

    if (dl || !ht.langMeta) ht.langMeta = {
        Δ: [performance.now()-t0],
        map:ht.langMap,
        filesize:dl
    }
}
