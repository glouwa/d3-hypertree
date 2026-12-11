// Generates ../examples/data/calltree.d3.json: the call tree of five user interactions of
// d3-hypertree (hover, click goto, pan, pinch, wheel), read from the source (src/). Each
// interaction is a child of the root; below it the browser events and animation frames it
// takes, in order, and below those the calls they make. A call made in a loop or a recursion
// appears once. Every node has
//   name  the function (a method: Class.method), after " · " when it runs only sometimes,
//   file  its source file below src/ (none for the browser's and the events' nodes).
// The common parts (one frame, the filter's walk, the layers) are functions below, used
// under each interaction where it runs them.
//
// Usage: node examples/data/gen-calltree.mjs
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// a call: its name, its file, the calls it makes
const c = (name, file, ...children) => {
    const n = { name }
    if (file) n.file = file
    const kids = children.flat().filter(Boolean)
    if (kids.length) n.children = kids
    return n
}
// a browser event or an animation frame (no function of the library)
const ev = (name, ...children) => c(name, null, ...children)

const IL = 'interaction/interaction-layer.ts', CU = 'filter/culling.ts', UD = 'view/unitdisk.ts'
const OR = 'navigation/origin.ts', FS = 'view/frame-scheduler.ts', LS = 'view/layerstack.ts'
const HL = 'state/highlight.ts', SE = 'state/selection.ts', LB = 'filter/labels.ts'
const VB = 'interaction/view-bounds.ts', TA = 'tree/animation.ts', AN = 'interaction/animation.ts'
const HT = 'hypertree.ts', TF = 'navigation/transformation.ts', DJ = 'view/d3-join.ts'
const DW = 'view/dom-write.ts', PI = 'interaction/pinch/ratio.ts', VO = 'filter/voronoi.ts'

// ---------------------------------------------------------------------------------------
// The filter (filter/culling.ts cacheUpdate)

const place = () => c('layoutNode', CU,
    c('Layout.placeAgain · another origin, same λ', 'layout/layout-types.ts'),
    c('Layout.place · another λ or layout', 'layout/layout-types.ts'))
const transform = () => c('processNodeTransformation', CU,
    place(),
    c('Transformation.transformPointInto', TF))

const pathToLastVisible = () => c('pathToLastVisible', CU,
    c('place · the chain root → last center node', CU, transform()),
    c('nearestAncestor · center beyond the culling radius', CU),
    c('nearest · of the last visible set, chain beyond the radius', CU))

const collectNodesByWeight = () => c('collectNodesByWeight', CU,
    c('adjustMagic', CU,
        c('jumpDown · far too many nodes', CU),
        c('settle · a step taken, view at rest', CU,
            c('FrameScheduler.beforeFrame (settleMagic, then a transform frame)', FS))),
    c('referenceNode · filter.weights.relatedness middle | majority', CU,
        c('majorityNode · majority', CU),
        c('commonAncestor · middle', CU)),
    c('referenceUps · relatedness, the reference changed', CU),
    c('termFunction · relatedness', 'filter/terms.ts'),
    c('siblingCuller · filter.culling.minAngle', CU),
    c('the root', CU, transform(), c('processNode', CU)),
    c('visit · per kept node, recursively', CU,
        c('accept', CU, c('acceptInto', CU)),
        c('abortfilter · per child', CU,
            c('the pre-test · parent outside the focus circle', CU,
                c('Layout.linkRadius · a layout that knows it', 'layout/layout-types.ts'),
                c('layoutNode · else', CU),
                c('setRelatedness · relatedness', CU)),
            transform(),
            c('setRelatedness · relatedness', CU,
                c('relatednessFactor', CU, c('farFactor · beyond the table', CU))),
            c('processNode', CU, c('Transformation.transformDist', TF))),
        c('cullSiblings · minAngle, more than one child passed', CU,
            c('direction · curvature ≠ 1', CU, c('diskArc', 'projection/bend.ts')),
            c('alike · angleWeightRatio', CU),
            c('weightOf · angleKeep', CU)),
        c('visit · each child that passed', CU)),
    c('markCenterPath · the center node changed', CU))

const cacheUpdate = (moving) => c('cacheUpdate', CU,
    pathToLastVisible(),
    collectNodesByWeight(),
    c('addPathToUnculled · per selection path', CU,
        transform(), c('processNode', CU), c('acceptInto', CU)),
    c('Projection.project', 'projection/projection.ts'),
    c(moving ? 'doLabelStuff · a label layer without hideOnDrag' : 'doLabelStuff', LB),
    c(moving ? 'doVoronoiStuff · the cells layer without hideOnDrag' : 'doVoronoiStuff', LB,
        c('voronoiLayout', VO)),
    c('Hypertree.update.centernode · the center node changed', HT,
        c('Highlighting.offer · highlight.node center', HL),
        c('interaction.onCenterNodeChange · set', null)),
    c('Hypertree.update.zoom', HT, c('interaction.onZoomChange · λ or bounds changed', null)),
    c('updateSignature', CU))

// ---------------------------------------------------------------------------------------
// The layers (view/layerstack.ts frame): the default stack, each layer that draws the reason

const join = (data) => c('D3UpdatePattern.updateData', DJ,
    data,
    c('selection.join (keyed by mergeId)', null),
    c('updateTransform', DJ, c('attrs', DW, c('setAttr', DW))),
    c('updateColor', DJ, c('setStyle', DW), c('setClass', DW)))
const labelsData = () => c('chooseLabels', LB,
    c('labelRanking', LB),
    c('ranked · a quota needs the order', LB, c('labelScorer', LB)))
const STYLE_LAYERS = ['cells', 'path-arcs', 'link-arcs', 'stem-arc', 'nodes', 'symbols', 'highlight-marker', 'emojis', 'labels']
const ALL_LAYERS = ['background', 'cells', 'culling-r', 'mouse-r', 'focus-r', 'λ', '(0,0)', 'center-node', 'path-arcs', 'link-arcs',
    'stem-arc', 'nodes', 'symbols', 'highlight-marker', 'images', 'emoji-backgrounds', 'emojis', 'labels', 'interaction', 'traces']
const layerUpdate = (name, reason, moving) => {
    const hide = moving && ['cells', 'labels', 'center-node', 'highlight-marker'].includes(name) ? ' · hidden while moving (hideOnDrag)' : ''
    const what = reason === 'style' ? 'update.style' : 'update.data'
    if (name === 'labels')
        return c(`labels.${what}${hide}`, 'layers/label-layer.ts', join(labelsData()), c('addTextBackgroundRects', DJ))
    if (name === 'background' && reason !== 'data') return null
    return c(`${name}.${what}${hide}`, 'layers/', join())
}
const layers = (reason, moving = false) => c(`LayerStack.frame('${reason}')`, LS,
    (reason === 'style' ? STYLE_LAYERS : ALL_LAYERS).map(l => layerUpdate(l, reason, moving)),
    c('drawGL · view.renderer webgl', LS,
        c('GPUTree.prepare · view.webgl.nodes all', 'webgl/gpu-tree.ts'),
        c('layer.drawGL · each WebGL layer', 'layers/'),
        c('composite', LS)))

// ---------------------------------------------------------------------------------------
// One frame (view/unitdisk.ts frame). moving: a drag, pinch, glide or wheel burst;
// animating: an animation runs (low detail, the origin set by the animation)

const setOrigin = () => c('setOrigin', OR,
    c('Hypertree.layoutChain', TA, place()),
    c('Layout.setOrigin', 'layout/layout-types.ts'),
    c('Hypertree.originChanged', HT))
const frame = (reason, { moving = false, animating = false } = {}) => c(`UnitDisk.frame('${reason}')`, UD,
    c('FrameScheduler.covered', FS),
    moving && c('followCenter · moving, |P| ≥ .99', OR, setOrigin()),
    reason === 'style'
        ? c('cacheUpdateStyle', CU, c('updateSignature', CU), c('doLabelStuff', LB),
              c('cacheUpdate · the view or the paths changed since the last full one', CU))
        : cacheUpdate(moving || animating),
    reason === 'transform' && c(moving ? 'keepTreeInView' : 'keepTreeInView · measures only', VB,
        c('nearestHullPoint', VB),
        moving && c('cacheUpdate · P corrected (the tree had left the view)', CU)),
    layers(reason, moving || animating),
    !moving && c(animating ? 'followCenter · returns: an animation runs' : 'followCenter · at rest', OR,
        !animating && setOrigin()),
    !moving && !animating && c('originChangedAfterFrame · the origin changed', CU, place()))

// the scheduler's animation frame (requestAnimationFrame → FrameScheduler.run): its tasks,
// then one frame for the strongest reason asked for
const animationFrame = (label, tasks, reason, opts) => {
    const n = ev(`rAF: ${label}`, tasks, reason && frame(reason, opts))
    n.file = FS
    return n
}

// ---------------------------------------------------------------------------------------
// Input

const pointerIn = (handler, file = IL) => c(handler, file,
    c('mousePosAsC (d3.pointer)', IL),
    c('Projection.toDisk', 'projection/projection.ts'),
    c('enqueuePointerEvent', IL,
        c('sampleAt · interaction.inertia', IL),
        c('FrameScheduler.beforeFrame(flushPointers)', FS)))
const flush = (...calls) => c('flushPointers', IL,
    c('viewNow', IL),
    calls,
    c('keepValidP', IL))
const setHighlight = () => c('Highlighting.set', HL,
    c('measureDetail · precalc.labelDetail', HL),
    c('highlight.onChange · set', null),
    c('setPathHead', SE, c('removePath', SE), c('addPath', SE)),
    c('FrameScheduler.request(style) · the next rAF draws', FS))
const pointerStart = () => c('onPointerStart', IL,
    c('stopInertia', IL),
    c('Hypertree.stopAnimation', HT),
    c('startHoldTimer · interaction.hold.onHold', IL))

// ---------------------------------------------------------------------------------------
// The interactions

const hover = ev('Hover',
    ev('mousemove (the mouse button up)',
        c('InteractionLayer.fireMouseMove', IL,
            c('mousePosAsC (d3.pointer)', IL),
            c('Projection.toDisk', 'projection/projection.ts'),
            c('nodeAt (cells, not labels)', IL,
                c('VoronoiLayout.find', VO),
                c('screenDistance', IL)),
            c('setUnderMouse · another node', IL,
                c('FrameScheduler.request(style) · highlight.node is not mousehover', FS)),
            c('Highlighting.offer · highlight.node mousehover', HL,
                setHighlight(),
                c('settle · highlight.update settled', HL, c('requestAnimationFrame → tick → Highlighting.set', null))))),
    animationFrame('the highlight', null, 'style'),
    ev('mouseout',
        c('setUnderMouse(undefined)', IL),
        c('Highlighting.clear', HL, setHighlight())),
    animationFrame('the highlight cleared', null, 'style'))

const clickGoto = ev('Click: goto',
    ev('mousedown', pointerIn('InteractionLayer.fireMouseDown → fireMouseEvent')),
    animationFrame('the press', flush(pointerStart()), null),
    ev('mouseup', pointerIn('InteractionLayer.fireMouseUp → fireMouseEvent')),
    animationFrame('the release', flush(
        c('onPointerEnd', IL,
            c('click · not moved, inside the disk', IL,
                c('Projection.toView', 'projection/projection.ts'),
                c('nodeAt', IL, c('VoronoiLayout.find', VO), c('screenDistance', IL), c('labelNodeAt', IL)),
                c('api.gotoNode', HT,
                    c('animateToNode', TA,
                        c('animateToView', TA,
                            c('originOf', OR),
                            c('treePath', 'navigation/tree-path.ts'),
                            c('shownMob', TA, c('Hypertree.layoutChain', TA, place())),
                            c('stagesOf · far, interaction.animation.far stages', TA, c('Hypertree.layoutChain', TA, place())),
                            c('byStages · near, or far by stages', TA, c('new Animation', AN, c('FrameScheduler.beforeFrame(frame)', FS))),
                            c('byGeodesic · far, geodesic', TA, c('new Animation', AN, c('FrameScheduler.beforeFrame(frame)', FS)))))),
                c('interaction.click.onClick', null)))), null),
    animationFrame('each frame of the animation',
        c('Animation frame', AN,
            c('byStages frame(progress)', TA,
                c('interaction.animation.easing', null),
                c('showNode · each stage passed, and the current one', OR, setOrigin()),
                c('FrameScheduler.request(transform)', FS)),
            c('FrameScheduler.beforeFrame(frame)', FS)),
        'transform', { animating: true }),
    animationFrame('the animation ends',
        c('Animation frame', AN,
            c('byStages frame(1)', TA, c('showNode', OR), c('FrameScheduler.request(transform)', FS)),
            c('Transition.end', AN),
            c('Hypertree.detailFrameAfterAnimation', TA, c('FrameScheduler.beforeFrame', FS))),
        'transform', { animating: true }),
    animationFrame('after the animation', c('detailFrameAfterAnimation task', TA, c('FrameScheduler.request(data)', FS)), 'data'))

const pan = ev('Pan (drag, one finger)',
    ev('touchstart | mousedown', pointerIn('InteractionLayer.fireTouchEvent | fireMouseDown')),
    animationFrame('the press', flush(pointerStart()), null),
    ev('touchmove | mousemove (each, collapsed to the latest)', pointerIn('InteractionLayer.fireTouchEvent | fireMouseMove')),
    animationFrame('each move', flush(
        c('onPointerMove', IL,
            c('findTrace', IL),
            c('cancelHoldTimer · beyond the click threshold', IL),
            c('e2h · the grabbed point, the view changed', 'geometry/hyperbolic-math.ts'),
            c('maxR', 'geometry/hyperbolic-math.ts'),
            c('showAt', OR, c('viewAt', OR))),
        c('FrameScheduler.request(transform)', FS)), 'transform', { moving: true }),
    ev('touchend | mouseup', pointerIn('InteractionLayer.fireTouchEvent | fireMouseUp')),
    animationFrame('the release', flush(
        c('onPointerEnd', IL,
            c('cancelHoldTimer', IL),
            c('glideAfter · interaction.inertia, a fast release', IL, c('startGlide', IL))),
        c('FrameScheduler.request(transform)', FS)), 'transform'))

const pinch = ev('Pinch (two fingers)',
    ev('touchstart (the second finger)', pointerIn('InteractionLayer.fireTouchEvent')),
    animationFrame('the second finger', flush(
        c('onPointerStart (the second finger)', IL,
            c('cancelHoldTimer', IL),
            c('createPinch', 'interaction/pinch/index.ts',
                c('ratioPinch · interaction.pinch.mode ratio (and the fallback)', PI,
                    c('pinchMidpoint', PI, c('clampOnLine', PI)),
                    c('nearestUnculled', 'interaction/pinch/pinch.ts'),
                    c('Hypertree.layoutChain', TA, place())),
                c('nodesPinch · mode nodes', 'interaction/pinch/nodes.ts'),
                c('pointsPinch · mode points', 'interaction/pinch/points.ts')),
            c('Highlighting.hold · highlight.node is not none', HL, setHighlight()))), 'style'),
    ev('touchmove (each finger, collapsed to the latest)', pointerIn('InteractionLayer.fireTouchEvent')),
    animationFrame('each move', flush(
        c('onPointerMove', IL,
            c('findTrace', IL),
            c('Pinch.move (ratio)', PI,
                c('Hypertree.layoutChain · the view moved since the last move', TA, place()),
                c('pinchMidpoint', PI, c('clampOnLine', PI)),
                c('Hypertree.clampλ', HT),
                c('Transformation.onDragλ', TF),
                c('maxR', 'geometry/hyperbolic-math.ts'),
                c('showNode', OR, setOrigin()))),
        c('FrameScheduler.request(transform)', FS)), 'transform', { moving: true }),
    ev('touchend (a finger lifts)', pointerIn('InteractionLayer.fireTouchEvent')),
    animationFrame('the lift', flush(
        c('onPointerEnd', IL,
            c('Highlighting.release', HL, c('Highlighting.offer · highlight.node center', HL)),
            c('glideAfter · interaction.inertia, both fingers lift fast', IL, c('startGlide', IL))),
        c('FrameScheduler.request(transform)', FS)), 'transform'))

const wheel = ev('Wheel',
    ev('wheel (each notch)',
        c('InteractionLayer.fireMouseWheelEvent', IL,
            c('Hypertree.stopAnimation', HT),
            c('stopInertia', IL),
            c('Hypertree.clampλ', HT),
            c('Projection.toDisk', 'projection/projection.ts'),
            c('wheelSettle (a timer)', IL),
            c('FrameScheduler.beforeFrame(glide frame) · interaction.wheelGlide', FS),
            c('FrameScheduler.beforeFrame(step) · no wheelGlide', FS))),
    animationFrame('each frame of the glide', c('glide frame', IL,
        c('findUnculledNodeByCell', IL, c('diskPos', 'geometry/cayley.ts')),
        c('wheelStepTo', IL,
            c('viewNow', IL),
            c('Transformation.onDragλ', TF),
            c('showNode', OR, setOrigin()),
            c('keepValidP', IL)),
        c('FrameScheduler.request(transform)', FS),
        c('wheelSettle · the target reached', IL),
        c('FrameScheduler.beforeFrame(glide frame) · not yet reached', FS)), 'transform', { moving: true }),
    ev('setTimeout: wheelSettle (no notch, the glide ended)', c('wheelSettle timer', IL, c('FrameScheduler.request(transform)', FS))),
    animationFrame('the settled frame', null, 'transform'))

const tree = c('d3-hypertree: user interactions (call tree)', null, hover, clickGoto, pan, pinch, wheel)

let count = 0
;(function walk(n) { count++; (n.children || []).forEach(walk) })(tree)
const out = fileURLToPath(new URL('./calltree.d3.json', import.meta.url))
writeFileSync(out, JSON.stringify(tree))
console.log('written', out, count, 'nodes')
