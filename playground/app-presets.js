// A copy of the hypertree-of-life presets (../hypertree-of-life/src/presets.ts, as of
// 2026-11-28, app commit eb53c9d), registered as the playground's application presets
// (window.hytPresets, docs/dev/PLAYGROUND.md 5.1). Playground only: the library bundle
// knows nothing of them. A copy, not a link: when the application's presets change, this
// file is updated by hand (same names, same values, plain JS instead of TS).
//
// What the copy cannot bring along works without harm on the playground's trees:
// n.data.importance (the felt importance of the Wikidata pipeline; without it the
// subtree size decides), n.precalc.branchPage (a group with its own branch page; never
// set here) and the app theme's colors (var(--htol-*); undefined here, the library's
// colors apply).
//
// Entries (the options as JSON in the stack entry's options field):
//   treeOfLife.page             the whole composition of a page, options
//                               { page: 'main' | 'branch', view, phone, highlight, captionPx, childOrder, clade }
//   treeOfLife.base             what both pages share
//   treeOfLife.branch           a branch page, options { childOrder, clade }
//   treeOfLife.main             the main page
//   treeOfLife.view.<view>      the views: disk, rect, glatzhofer, band, half-band
//   treeOfLife.phone            the phone version, options { page, highlight }
//   treeOfLife.phoneRect        the rectangle on a phone (over view.rect and phone)
//   treeOfLife.centerHighlight  the node nearest to the center highlighted, options { update }

(function () {
    const π = Math.PI
    const compose = hyt.composeOverlays
    const isLeaf = (n) => !n.children || !n.children.length
    const innerNodeScale = (d) => d.precalc.weightScale
    const nodeInitR = (c) => (ud, d) => c * ((d.children && d.parent) ? innerNodeScale(d) : 1)

    const EASE_K = 4.5, EASE_C = .38
    const easeRaw = (t) => Math.tanh(EASE_K * (t - EASE_C))
    const EASE_0 = easeRaw(0), EASE_1 = easeRaw(1)
    const fastStart = (t) => (easeRaw(t) - EASE_0) / (EASE_1 - EASE_0)

    const startViews = {
        'eukaryota':      { P: { re: 0,   im: .25 }, λ: .08 },
        'metazoa':        { P: { re: 0,   im: .5 },  λ: .07 },
        'insecta':        { P: { re: 0,   im: .35 }, λ: .15 },
        'hymenoptera':    { P: { re: 0,   im: .5 },  λ: .15 },
        'lophotrochozoa': { P: { re: 0,   im: .5 },  λ: .22 },
        'araneae':        { P: { re: 0,   im: .5 },  λ: .4 },
        'embryophyta':    { P: { re: 0,   im: .65 }, λ: .1 },
        'chondrichthyes': { P: { re: 0,   im: .4 },  λ: .25 },
        'tetrapoda':      { P: { re: 0,   im: .5 },  λ: .1 },
        'vertebrata':     { P: { re: 0,   im: .5 },  λ: .1 },
        'mammalia':       { P: { re: 0,   im: .7 },  λ: .2 },
        'laurasiatheria': { P: { re: .05, im: .3 },  λ: .32 },
        'carnivora':      { P: { re: 0,   im: .5 },  λ: .2 },
        'primates':       { P: { re: 0,   im: .5 },  λ: .22 },
        'sciuridae':      { P: { re: 0,   im: .5 },  λ: .15 },
        'metatheria':     { P: { re: 0,   im: .5 },  λ: .15 },
        'aves':           { P: { re: .03, im: .73 }, λ: .1 },
    }

    const cellFill = (page) => (d) => {
        const n = d.data
        if (n.selected) return undefined
        if (n.hovered) return n.precalc.branchPage ? 'var(--htol-highlight-link-cell)' : undefined
        if (n.precalc.branchPage) return page === 'main' ? 'var(--htol-branch-cell)' : 'var(--htol-branch-link-cell)'
        if (page === 'branch' && n.hasOutChildren) return 'var(--htol-filtered-cell)'
        return undefined
    }

    const base = () => ({
        layout: {
            weight:     (n) => (isLeaf(n) ? 1 : 0),
        },
        filter: {
            labels: {
                score: (n) => n.data.importance === undefined ? undefined : Math.expm1(n.data.importance),
                nearness: 0,
            },
        },
        draw: {
            stem: {
                range: .8,
            },
            node: {
                radius: (ud, d) => isLeaf(d) ? .0135 : nodeInitR(.0075)(ud, d),
            },
            link: {
                width: (d) => .02 * d.distScale * d.precalc.weightScale * Math.pow(3, d.precalc.weightScale),
            },
            caption: {
                font: '8px Roboto',
                height: .05,
            },
        },
        layers: {
            options: {
                'cells':        { invisible: false, hideOnDrag: false, strokeWidth: (n) => 0 },
                'highlight-marker': {
                                  fill:   (n) => n && n.precalc.branchPage ? 'var(--htol-marker-link-fill)' : undefined,
                                  stroke: (n) => n && n.precalc.branchPage ? 'var(--htol-link-label)' : undefined },
                'labels':       { invisible: true, hideOnDrag: true },
                'labels-force': { invisible: false, hideOnDrag: false, hoverLabel: true, rootLabel: true, rootLabelHighlight: true, hoverTransition: false, background: false,
                                  color: (n) => n.hovered && n.precalc.branchPage ? 'var(--htol-link-label)' : undefined },
                'emojis':       { scale: .69 },
                'emoji-backgrounds': { invisible: false, padding: 1.4, stroke: () => 'none' },
                'symbols':      { invisible: true },
            },
        },
        interaction: {
            highlight: { labelFallback: 'ancestor' },
            zoom: { minFill: .9 },
            animation: { duration: 525, easing: fastStart },
        },
    })

    const branch = (o = {}) => ({
        layout: {
            childOrder:     o.childOrder || 'balanced',
            rootWedge:      { orientation: 3*π/2, angle: 1.8*π/2 },
        },
        filter: {
            culling: {
                weightFilter: { rangeNodes: { min: 750, max: 1000 } },
            },
        },
        layers: {
            options: {
                'labels-force': { hoverPathLabels: true },
                'cells':        { strokeWidth: (n) => undefined, fill: cellFill('branch') },
            },
        },
        navigation: {
            start: {
                view: (o.clade && startViews[o.clade]) || 'overview',
            },
        },
        interaction: {
            click: {
                action: 'goto',
            },
            zoom: { bounds: [1/40, .55], maxLinkLength: .25 },
        },
    })

    const views = {
        disk:        () => ({
        view: {
            projection: 'poincare',
        },
        draw: {
            stem: {
                range: Math.sin(10 * π / 180),
            },
        },
        layers: {
            options: { 'stem-arc': { curvature: '+' } },
        },
        }),
        rect:        () => ({
            view: {
                projection: 'schwarz-christoffel',
            },
            layers: {
                options: { 'labels-force': { scale: 1.15 }, 'λ': { invisible: true }, 'emojis': { scale: .69 * 1.3 } },
            },
            interaction: { zoom: { maxLinkLength: .25 * 1.75 } },
        }),
        glatzhofer:  () => ({ view: { projection: 'glatzhofer' } }),
        band:        () => ({ view: { projection: 'band' } }),
        'half-band': () => ({ view: { projection: 'half-band' } }),
    }

    const phoneRect = () => ({
        view: {
            diskSize: 1,
        },
        layers: {
            options: { 'emojis': { scale: .69 } },
        },
    })

    const main = () => ({
        layout: {
            childOrder:     'balanced',
            rootWedge:      { orientation: 3*π/2, angle: .7*π/2 },
        },
        filter: {
            culling: {
                weightFilter: { rangeNodes: { min: 1000, max: 1500 } },
            },
        },
        layers: {
            options: {
                'labels-force': { maxLabels: 25, hoverPathLabels: true },
                'cells':        { fill: cellFill('main') },
            },
        },
        navigation: {
            start: {
                view: { P: { re: .025, im: .755 }, λ: .0525 },
            },
        },
        interaction: {
            zoom: { bounds: [1/40, 1/10], maxLinkLength: .08 },
        },
    })

    const centerHighlight = (update = 'live') => ({
        interaction: {
            highlight: { node: 'center', update: update },
        },
    })

    const phone = (page, highlight = centerHighlight()) =>
        compose({
            filter: {
                culling: {
                    weightFilter: { rangeNodes: { min: 250, max: 400 } },
                },
            },
            view: {
                diskSize: 1.05,
            },
            layers: {
                options: {
                    'labels-force':  { maxLabels: page === 'branch' ? 6 : 12 },
                },
            },
        }, highlight)

    const page = (which, o = {}) =>
        compose(hyt.presets.highlightCell(), base(), which === 'main' ? main() : branch(o), views[o.view || 'disk'](),
            o.phone ? phone(which, centerHighlight(o.highlight)) : {},
            o.phone && o.view === 'rect' ? phoneRect() : {},
            o.captionPx ? { draw: { caption: { px: o.captionPx } } } : {})

    const registered = {
        'treeOfLife.page':            (o = {}) => page(o.page || 'branch', o),
        'treeOfLife.base':            () => base(),
        'treeOfLife.branch':          (o = {}) => branch(o),
        'treeOfLife.main':            () => main(),
        'treeOfLife.phone':           (o = {}) => phone(o.page || 'branch', centerHighlight(o.highlight)),
        'treeOfLife.phoneRect':       () => phoneRect(),
        'treeOfLife.centerHighlight': (o = {}) => centerHighlight(o.update),
    }
    for (const v of Object.keys(views)) registered['treeOfLife.view.' + v] = () => views[v]()
    window.hytPresets = Object.assign(window.hytPresets || {}, registered)
})()
