// The highlighted node: what the node under the mouse or the center node shows (the
// node state n.highlighted, the highlight path, the highlight label, the highlight marker,
// highlight.onChange). The options of model.interaction.highlight (HighlightOptions):
//
//   node            'mousehover' | 'center' | 'none'   where it comes from
//   update          'live' | 'settled'                 when it is set
//   delay           ms                                 rest before 'settled' sets it
//   labelFallback   'none' | 'ancestor' | (n, a)=> text   a node without a label
//
// The sources offer a node: the mouse on every move (interaction-layer.ts), the center
// node on every change, from inside the frame that found it (Hypertree.update.centernode).
// 'live' sets it at once; 'settled' when the view stands still (no drag, pinch, wheel or
// animation) and the offers have rested for highlight.delay ms.

import { N, nodeFlags }   from '../data/n'
import { HypertreeArgs }  from '../config/schema'
import { HypertreeState } from './model-state'
import * as selection     from './selection'
import { labelWidth }     from '../layers/label-measure'
import { FrameScheduler } from '../view/frame-scheduler'

/** What the highlight needs of the hypertree. */
export interface HighlightHost {
    args:            HypertreeArgs
    state:           HypertreeState
    data:            N
    update:          { pathes: ()=> void }
    frames:          FrameScheduler
    isInitializing:  boolean
    isAnimationRunning() : boolean
}

export class Highlight
{
    /** the highlighted node (undefined: none) */
    node : N | undefined = undefined
    private candidate : N | undefined = undefined
    private candidateAt = 0
    private settling = false
    // the node that shows its ancestor's label (highlight.labelFallback) and its own values
    private lent : { n:N, saved:{ [key:string]: any } } | null = null

    constructor(private ht:HighlightHost) {}

    /**
     * A source offers n. inFrame: called from inside a frame (after the filter): the
     * frame's layers draw the new state, no redraw here.
     */
    offer(n:N | undefined, inFrame = false) {
        if (this.held) return                            // (a gesture holds it: hold)
        if (this.ht.args.interaction.highlight.update === 'settled') {
            this.candidate = n
            this.candidateAt = performance.now()
            this.settle()
            return
        }
        this.set(n, !inFrame)
        if (inFrame) this.requestFrame()
    }

    /** No node (the mouse left the tree): at once, also with 'settled'. */
    clear() {
        if (this.held) return
        this.candidate = undefined
        this.set(undefined)
    }

    // a gesture holds the highlight (hold ... release): the sources' offers are ignored
    private held = false

    /**
     * A gesture highlights n until release, whatever highlight.node and highlight.update say
     * (the pinch: the node that keeps its place, interaction/pinch/; 2026-12-03, the user).
     * The mouse's and the center's offers meanwhile are ignored.
     */
    hold(n:N) {
        this.held = true
        this.candidate = undefined
        this.set(n)
    }

    /** The gesture ended: the sources decide again; next: what the source offers now, if known (the center node). */
    release(next?:N) {
        if (!this.held) return
        this.held = false
        if (next !== undefined) this.offer(next)
    }

    /**
     * Highlights n: when it changes the label fallback and the callback
     * highlight.onChange, then the highlight path (n.highlighted). redraw: a style frame.
     */
    set(n:N | undefined, redraw = true) {
        const h = this.ht.args.interaction.highlight
        if (n !== this.node) {
            this.node = n
            this.lendLabel(n)
            if (h.onChange) h.onChange(n)
        }
        // unchanged: only if the highlight path went away (selectQuery clears the paths)
        else if (!n || this.ht.state.pathes.some(p=> p.type === 'HighlightPath' && p.head === n))
            return
        selection.setPathHead(this.ht, undefined, n)
        if (redraw) this.ht.update.pathes()
    }

    // after a change from inside a frame: while the view moves the next frame comes
    // anyway; when it stands still a style frame, if no other frame comes first (the
    // scheduler drops it then; the filter keeps the new path)
    private requestFrame() {
        if (this.ht.isAnimationRunning()) return
        this.ht.frames.request('style')
    }

    // 'settled': checks on every animation frame until the view stands still and the
    // offers rested highlight.delay ms (counted from the later of both)
    private settle() {
        if (this.settling) return
        this.settling = true
        let busyAt = 0
        const tick = ()=> {
            if (this.held) { this.settling = false; return }   // (a gesture took it over)
            const now = performance.now()
            if (this.ht.isInitializing || this.ht.isAnimationRunning()) busyAt = now
            const rest = this.ht.args.interaction.highlight.delay || 0
            if (busyAt === now || now - Math.max(this.candidateAt, busyAt) < rest) {
                requestAnimationFrame(tick)
                return
            }
            this.settling = false
            this.set(this.candidate)
        }
        requestAnimationFrame(tick)
    }

    // highlight.labelFallback 'ancestor': a highlighted node without a label shows the
    // label of its nearest ancestor with one, with its measured widths (precalc.*len:
    // the same text), and gives it back when the highlight moves on. It counts as a
    // labelOnHover label: never a permanent one, only as the highlight label.
    private lendLabel(n:N | undefined) {
        if (this.lent) {
            Object.assign(this.lent.n.precalc, this.lent.saved)
            this.lent.n.flags = nodeFlags(this.lent.n)        // (its label is its own again)
            this.lent = null
        }
        const fallback = this.ht.args.interaction.highlight.labelFallback
        if (!n || !n.precalc || n.precalc.label || !fallback || fallback === 'none') return
        let a = n.parent
        while (a && !(a.precalc && a.precalc.label)) a = a.parent
        if (!a) return
        // a function gives the text (measured here); 'ancestor' the ancestor's with its widths
        const text = typeof fallback === 'function' ? fallback(n, a) : a.precalc.label
        if (!text) return
        const own = text === a.precalc.label ? undefined : labelWidth(this.ht, text)
        const widths = Object.keys(a.precalc).filter(k=> k.endsWith('len') && k !== 'emojislen')
        const saved:{ [key:string]: any } = {}
        for (const k of ['label', 'labelOnHover', ...widths]) saved[k] = n.precalc[k]
        n.precalc.label = text
        n.precalc.labelOnHover = true
        // (only the layers that measured the ancestor's label)
        for (const k of widths) n.precalc[k] = own !== undefined && a.precalc[k] != null ? own : a.precalc[k]
        n.flags = nodeFlags(n)                              // (it has a label now, labelOnHover)
        this.lent = { n, saved }
    }
}
