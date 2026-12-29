// The tree's life: the model resolved and loaded, the data and the language loaders,
// the loaded tree initialized (weights, layout, labels, zoom bounds). Functions of the
// tree; the class Hypertree (../hypertree.ts) holds the members and delegates.
import * as d3                 from 'd3'
import { ModelOverlay, InitStep } from '../config/schema'
import { resolveModel }        from '../config/resolve'
import { defaults }            from '../config/presets'
import { completeLayerOptions } from '../config/layer-options'
import { createProjection }    from '../projection'
import { N, initNodeFields, newPrecalc, newPathes, nodeFlags } from '../data/n'
import { computeWeights }      from '../data/weights'
import { orderChildren }       from '../data/children-order'
import { rootLayout }          from '../layout/layouts'
import { createLayout }        from '../layout/layout-types'
import { applyλBounds, findInitλ } from '../layout/fit'
import { measureLabels }       from '../layers/label-measure'
import { forgetNodeKeeps }     from '../filter/keep'
import { MAGIC_START, startMagic } from '../state/model-state'
import { startAnimates }       from './animation'
import type { Hypertree, NamedOverlay } from '../hypertree'

let globelhtid = 0

// The initialization in steps (data.progress): [name, step]. Without data.progress they run
// at once; with it the tree yields to the browser before each step, and a newer run (a new
// tree, another language) makes an older one stop between its steps.
type Step = [InitStep, ()=> void]
// data, lang: the running run's token; langOk: a language loader's ok that came during the
// data's run; labeledWith: the language map the step 'labels' used
const runs = new WeakMap<Hypertree, { data?:object, lang?:object, langOk?:()=> void, labeledWith?:any }>()
const runOf = (ht:Hypertree)=> { let r = runs.get(ht); if (!r) runs.set(ht, r = {}); return r }
// a paint before the next step: an animation frame, then a task (a hidden page gets no
// animation frames: a task only)
const yieldToBrowser = (f:()=> void)=> typeof document !== 'undefined' && !document.hidden && typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(()=> setTimeout(f, 0))
    : setTimeout(f, 0)
function runSteps(ht:Hypertree, kind:'data' | 'lang', steps:Step[], then:()=> void) {
    const progress = ht.args.data.progress
    if (!progress) { for (const [, f] of steps) f(); then(); return }
    const token = {}
    runOf(ht)[kind] = token
    let i = 0
    const next = ()=> {
        if (runOf(ht)[kind] !== token) return
        if (i === steps.length) {
            // 'done', and a paint before the tree's first frame (which may be long, too)
            progress('done', steps.length, steps.length)
            yieldToBrowser(()=> {
                if (runOf(ht)[kind] !== token) return
                runOf(ht)[kind] = undefined
                then()
            })
            return
        }
        const [name, f] = steps[i]
        progress(name, i, steps.length)
        i++
        yieldToBrowser(()=> { if (runOf(ht)[kind] === token) { f(); next() } })
    }
    next()
}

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
        // the tree is being initialized step by step: its step 'labels' takes this map (or,
        // when it has run already, the labels are made again at its end)
        if (runOf(ht).data) { runOf(ht).langOk = ok; return }
        if (!ht.data) { ht.updateLang_(dl); ht.update.data(); return }
        runSteps(ht, 'lang', [['labels', ()=> ht.updateLang_(dl)]], ()=> {
            ht.update.data()
            ht.isInitializing = false
            ok()
        })
    })
}

// The data loader set and run: the tree reset, then initialized from what the loader
// delivers (initData). ok when the labels are there too; err when it delivered nothing.
export function setDataloader(ht:Hypertree, ok, err, dl) {
    ht.args.data.loader = dl
    const t0 = performance.now()
    // a run of the tree before (data.progress) stops between its steps
    const run = runOf(ht)
    run.data = run.lang = run.langOk = run.labeledWith = undefined
    ht.resetData()

    ht.args.data.loader((d3h, t1, dl)=> {
        // no data (e.g. the file could not be loaded; the loader reported why):
        // initPromise fails instead of a TypeError deep in the initialization
        if (!d3h) {
            ht.isInitializing = false
            err(new Error('d3-hypertree: the dataloader delivered no data'))
            return
        }
        runSteps(ht, 'data', initDataSteps(ht, d3h, t0, t1, dl), ()=> {
            const run = runOf(ht)
            // a language map that came after the step 'labels' (data.progress): made again
            if (ht.langMap && run.labeledWith !== ht.langMap) ht.updateLang_()
            const langOk = run.langOk
            run.langOk = undefined
            // If the language map arrived first (the default lang.loader is
            // synchronous), its callback found no data and didn't render;
            // render now. Without this, asynchronously loaded data (CSV,
            // SKOS, TreeML files) stayed invisible until the next interaction.
            if (ht.langMap) { ht.update.data(); ht.isInitializing=false;  ok(); if (langOk) langOk() }
        })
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
    // the view of a new tree: the root as the origin, in the middle (how the picture is
    // turned at the root stays)
    if (ht.layout && ht.layout.origin) {
        ht.layout.setOrigin(null)
        ht.state.transformation.state.θ = { re: ht.state.rotation.re, im: ht.state.rotation.im }
    }
    ht.state.transformation.state.λ = .001
    ht.state.transformation.state.P = { re: 0, im: 0 }
    ht.state.magic = MAGIC_START
    ht.state.transformation.cache.centerNode = undefined

    ht.state.selections = []
    ht.state.pathes = []
    ht.state.traces = []

    ht.frames.request('data')
}

export function initData(ht:Hypertree, d3h, t0, t1, dl) {
    for (const [, f] of initDataSteps(ht, d3h, t0, t1, dl)) f()
}

// initData as steps (data.progress): the hierarchy, then initTree's steps
function initDataSteps(ht:Hypertree, d3h, t0, t1, dl) : Step[] {
    let t2 = 0, ncount = 1
    const tree:Step = ['tree', ()=> {
        t2 = performance.now()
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
                initNodeFields(n)                 // one object shape for every node (data/n.ts)
            })
        ht.unitdisk.args.data = ht.data
        ht.state.transformation.cache.N = ncount - 1
    }]
    const steps = initTreeSteps(ht, ()=> [t0, t1, t2, ncount - 1, dl])
    const zoom = steps[steps.length - 1]
    steps[steps.length - 1] = ['zoom', ()=> {
        zoom[1]()
        // with a start view the tree starts as a point (playStart zooms it up): already
        // the first frame, else it showed the tree at the initial zoom for a moment
        // (animate false: no point, playStart shows the start view)
        if (startAnimates(ht)) {
            ht.growTo = ht.initλ
            ht.state.transformation.state.λ = .001
        }
    }]
    return [tree, ...steps]
}

/**
 * The loaded tree initialized: the root's wedge, the layout and its weights,
 * data.initBFS, the child order, the icons, the labels, the zoom bounds and the start
 * zoom. After loading (initData), and again without loading for the effect 'tree'
 * (data.initBFS, data.icons, layout.rootWedge changed; the caller keeps the view).
 */
export function initTree(ht:Hypertree, t0 = 0, t1 = 0, t2 = performance.now(), nodecount?:number, dl = 0) {
    for (const [, f] of initTreeSteps(ht, ()=> [t0, t1, t2, nodecount === undefined ? ht.data.descendants().length : nodecount, dl])) f()
}

// initTree as steps (data.progress); times: [t0, t1, t2, nodecount, dl] when the steps run
function initTreeSteps(ht:Hypertree, times:()=> number[]) : Step[] {
    let t3 = 0
    return [
        ['weights', ()=> {
            // (again: what the last initialization set goes, e.g. the icons of an initBFS
            // that is no longer there)
            ht.data.each((n:any)=> { n.precalc = newPrecalc(); n.layout = null })
            // the root wedge (layout.rootWedge) and the root in the center
            ht.data.layout = rootLayout(ht.args.layout.rootWedge.orientation, ht.args.layout.rootWedge.angle)
            t3 = performance.now()
            ht.layout = createLayout(ht.args.layout)
            computeWeights(ht.data, ht.args, ht.layout)
            // the filter's start, relative to the root's weight (the start zoom is found with it)
            ht.state.magic = startMagic(ht.data)
        }],
        ['nodes', ()=> {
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
            const [t0, t1, t2, nodecount, dl] = times()
            ht.modelMeta = {
                Δ: [t1-t0, t2-t1, t3-t2, performance.now()-t3],
                filesize: dl,
                nodecount
            }
        }],
        // lang.initBFS (the labels) separately: the language can change alone
        ['labels', ()=> ht.updateLang_()],
        ['zoom', ()=> {
            applyλBounds(ht)
            findInitλ(ht)
            ht.initλ = ht.state.transformation.state.λ
            ht.startView_ = null
        }],
    ]
}

export function updateLang_(ht:Hypertree, dl=0) : void {
    const t0 = performance.now()

    if (ht.data) {
        runOf(ht).labeledWith = ht.langMap
        ht.data.each(n=> ht.args.lang.initBFS(ht, n))
        measureLabels(ht)
        // what each node is, as bits (data/n.ts nodeFlags): after the data's and the labels'
        // initBFS and the icons, which set the precalc fields the flags are made of
        ht.data.each((n:N)=> { n.flags = nodeFlags(n) })
        // (filter.nodes.keep as a function may read those fields: its factors again)
        forgetNodeKeeps(ht.data)
    }

    if (dl || !ht.langMeta) ht.langMeta = {
        Δ: [performance.now()-t0],
        map:ht.langMap,
        filesize:dl
    }
}
