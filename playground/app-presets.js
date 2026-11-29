// A copy of the hypertree-of-life presets (../hypertree-of-life/src/presets.ts, as of
// 2026-11-29, after docs/PRESET-TREE-REVIEW.md of the app and the renaming), registered as the playground's application presets
// (window.hytPresets, docs/dev/PLAYGROUND-2.md), with a doc each (window.hytPresetDocs).
// Playground only: the library bundle knows nothing of them. A copy, not a link: when the
// application's presets change, this file changes with them (same names, same values,
// plain JS instead of TS); the app's test e2e/tests/presets-copy.spec.mjs compares both.
//
// What the copy cannot bring along works without harm on the playground's trees:
// n.data.importance (the felt importance of the Wikidata pipeline; without it the
// subtree size decides), n.precalc.branchPage (a group with its own branch page; never
// set here). The app theme's colors (var(--htol-*)) come along: this file defines them
// (THEME below).
//
// Entries (the options as JSON in the stack entry's options field):
//   treeOfLife.page             the whole composition of a page, options
//                               { page: 'main' | 'branch', view, phone, highlight, childOrder, clade }
//   treeOfLife.common           what both pages share
//   treeOfLife.clade            a branch page (one clade), options { childOrder, clade }
//   treeOfLife.overview         the main page, the overview of all branches
//   treeOfLife.view.<view>      the views: disk, rect, ball, glatzhofer, band, half-band
//   treeOfLife.phone            the phone version (with the center node highlighted), options { page, highlight }
//   treeOfLife.phone.rect       the rectangle on a phone (over view.rect and phone)
// (2026-11-29, before: base, branch, main, phoneRect; centerHighlight is gone, phone sets
// interaction.highlight.node itself)

(function () {
    // the app theme's colors the presets use (var(--htol-*): cells, the link label, the
    // marker), as in ../hypertree-of-life/src/css/index-browser-light.scss and -dark.scss.
    // Undefined, an SVG fill with them falls back to black (the filtered cells of a branch
    // page were black areas). The app's test presets-copy.spec.mjs compares the values.
    const THEME = {
        light: { 'branch-cell': 'rgba(100, 181, 246, .075)', 'filtered-cell': 'rgba(255, 167, 38, .08)', 'branch-link-cell': 'rgba(76, 175, 80, .12)',
                 'link-label': '#2e7d32','highlight-link-cell': 'rgba(76, 175, 80, .55)' },
        dark:  { 'branch-cell': 'rgba(255, 255, 255, .075)', 'filtered-cell': 'rgba(255, 255, 255, .035)', 'branch-link-cell': 'rgba(129, 199, 132, .12)',
                 'link-label': '#81c784','highlight-link-cell': 'rgba(129, 199, 132, .6)' },
    }
    window.hytAppTheme = THEME
    const vars = t => Object.entries(THEME[t]).map(([k, v]) => `--htol-${k}: ${v};`).join(' ')
    const style = document.createElement('style')
    style.textContent = `:root { ${vars('light')} } :root[data-theme="dark"] { ${vars('dark')} }`
    document.head.append(style)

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

    // the app's settings.withChoices (the user's language and theme on an internal link):
    // the playground has none, the link stays as it is
    const withChoices = (href) => href
    // a click on a node: application code (the library only reports it, click.action stays
    // 'none'): a node with a branch page (precalc.branchPage: its file; never set in the
    // playground, so here always the else) opens it, on the main page also through its
    // nearest ancestor with one; any other node moves to the center
    const nodeClick = (viaAncestor) => (n, m, layer) => {
        if (!n) return
        const target = viaAncestor ? n.ancestors().find(a => a.precalc.branchPage) : n
        const file = target && target.precalc.branchPage
        if (file) window.location.href = withChoices(`/otol.html?c=${file}`)
        else layer.view.hypertree.api.gotoNode(n)
    }

    const common = () => ({
        layout: {
            weight:     (n) => (isLeaf(n) ? 1 : 0),
            childOrder: 'balanced',
            rootWedge:  { orientation: 3*π/2 },
        },
        navigation: {
            zoom: { minFill: .9 },
        },
        filter: {
            labels: {
                score: (n) => n.data.importance === undefined ? undefined : Math.expm1(n.data.importance),
                centerDistance: 0,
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
            // 13 px times the script's factor from the app's CSS (--htol-label-script by
            // :lang; the playground has none: 1)
            caption: {
                size: (n, css) => `${13 * css.var('--htol-label-script', 1)}px`,
            },
        },
        layers: {
            options: {
                'cells':        { invisible: false, hideOnDrag: false, strokeWidth: (n) => undefined, fill: cellFill('branch') },
                'labels':       { invisible: true },
                'labels-force': { invisible: false, hideOnDrag: false, hoverLabel: true, rootLabel: true, rootLabelHighlight: true, hoverTransition: false, background: false,
                                  color: (n) => n.hovered && n.precalc.branchPage ? 'var(--htol-link-label)' : undefined },
                'emojis':       { scale: .69 },
                'emoji-backgrounds': { invisible: false, padding: 1.4, stroke: () => 'none' },
                'symbols':      { invisible: true },
            },
        },
        interaction: {
            highlight: { labelFallback: 'ancestor' },
            animation: { duration: 525, easing: fastStart },
        },
    })

    const clade = (o = {}) => ({
        layout: {
            ...(o.childOrder ? { childOrder: o.childOrder } : {}),
            rootWedge:      { angle: 1.8*π/2 },
        },
        filter: {
            culling: {
                weightFilter: { rangeNodes: { min: 750, max: 1000 } },
            },
            relatedness: { up: [1, .8, .6, .4], beyond: .3, min: .05, below: [1], boost: 2, boostRadius: .5,
                           reference: 'middle', named: true, culling: true, labels: true, ancestors: true },
        },
        layers: {
            options: {
                'labels-force': { hoverPathLabels: true },
            },
        },
        navigation: {
            start: {
                ...((o.clade && startViews[o.clade]) ? { type: 'view', ...startViews[o.clade] } : { type: 'overview' }),
            },
            zoom: { max: .25 },
        },
        interaction: {
            click: {
                onClick: nodeClick(false),
            },
        },
    })

    const views = {
        disk:        () => ({
        view: {
            projection: { type: 'poincare' },
        },
        draw: {
            stem: {
                range: Math.sin(10 * π / 180),
            },
        },
        layers: {
            options: { 'stem-arc': { curvature: -1 } },
        },
        }),
        rect:        () => ({
            view: {
                projection: { type: 'schwarz-christoffel' },
            },
            layers: {
                options: { 'λ': { invisible: true } },
            },
            navigation: { zoom: { max: .25 * 1.75 } },
        }),
        ball:        () => ({ view: { projection: { type: 'equal-area' } } }),
        glatzhofer:  () => ({ view: { projection: { type: 'glatzhofer' } } }),
        band:        () => ({ view: { projection: { type: 'band' } } }),
        'half-band': () => ({ view: { projection: { type: 'half-band' } } }),
    }

    const phoneRect = () => ({
        view: {
            diskSize: 1,
        },
    })

    const overview = () => ({
        layout: {
            rootWedge:      { angle: .7*π/2 },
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
                type: 'view', P: { re: .025, im: .755 }, λ: .0525,
            },
            zoom: { max: .08 },
        },
        interaction: {
            click: {
                onClick: nodeClick(true),
            },
        },
    })

    // (the phone sets the highlighted node too: the center one; until 2026-11-29 the
    // preset centerHighlight, one config node)
    const phone = (page, highlight = 'live') => ({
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
        interaction: {
            highlight: { node: 'center', update: highlight },
        },
    })

    const page = (which, o = {}) =>
        compose(hyt.presets['highlight.cell'](), common(), which === 'main' ? overview() : clade(o), views[o.view || 'disk'](),
            o.phone ? phone(which, o.highlight) : {},
            o.phone && o.view === 'rect' ? phoneRect() : {})

    const registered = {
        'treeOfLife.page':       (o = {}) => page(o.page || 'branch', o),
        'treeOfLife.common':     () => common(),
        'treeOfLife.clade':      (o = {}) => clade(o),
        'treeOfLife.overview':   () => overview(),
        'treeOfLife.phone':      (o = {}) => phone(o.page || 'branch', o.highlight),
        'treeOfLife.phone.rect': () => phoneRect(),
    }
    for (const v of Object.keys(views)) registered['treeOfLife.view.' + v] = () => views[v]()
    window.hytPresets = Object.assign(window.hytPresets || {}, registered)

    // what each preset is for (the playground's details panel; the app's test
    // presets-copy.spec.mjs checks that every preset has one)
    const viewDocs = {
        disk:        'The Poincaré disk. The stem leaves the rim at most 10° from the bottom middle, bent to the other side (`curvature: -1`).',
        rect:        'The rectangle (Schwarz–Christoffel): no λ circle, zooming in 75 % further; labels and emojis as in the disk.',
        ball:        'The ball, the equal-area disk (projection `equal-area`): drawn area = hyperbolic area for small areas, more room toward the rim.',
        glatzhofer:  'The compressed half-plane (projection `glatzhofer`).',
        band:        'The band: the half-plane as a horizontal strip.',
        'half-band': 'The half band: the strip closed at the right end.',
    }
    const docs = {
        'treeOfLife.page':       'A whole page of the Tree of Life, as the app composes it: `highlight.cell`, `common`, the overview or a clade page, its view, the phone version if asked (the label size: `common`).\n\nOptions: `page`, `view`, `phone`, `highlight`, `childOrder`, `clade`.',
        'treeOfLife.common':     'What both pages share.\n\n- the heaviest child in the middle, the root at the bottom\n- labels by felt importance (the number of Wikipedias)\n- the leaves\' disks larger, links weighted by the subtree\n- cells with the theme\'s thin border, groups with a branch page pale green, filtered ones lighter (the main page its own fill)\n- the label fallback to the nearest named ancestor\n- a tree that fills at least 90 % of the disk\n- faster `goto` animations',
        'treeOfLife.clade':      'A branch page (one clade): a wide root wedge, 750–1000 visible nodes, the start view of the clade or the overview, labels on the hover path, a click centers the node.\n\nOptions: `childOrder`, `clade`.',
        'treeOfLife.overview':   'The main page, the overview of all branches: a narrow root wedge, 1000–1500 visible nodes, a fixed start view, labels only on hover and on the hover path, short links (the long chains of the main tree).',
        'treeOfLife.phone':      'The phone version: fewer nodes (250–400), fewer labels, the disk a little wider than the screen, the center node highlighted (no mouse: `interaction.highlight.node: center`; `highlight`: `live` also while dragging, `settled` when the view stands still).\n\nOptions: `page`, `highlight`.',
        'treeOfLife.phone.rect': 'The rectangle on a phone (over `treeOfLife.view.rect` and `treeOfLife.phone`): exactly as wide as the screen (its edges are the rim).',
    }
    for (const v of Object.keys(views)) docs['treeOfLife.view.' + v] = 'A view of a branch page. ' + (viewDocs[v] || v)
    window.hytPresetDocs = Object.assign(window.hytPresetDocs || {}, docs)
})()
