import { FrameReason } from './layer'

// At most one frame of the tree per browser frame. The sources that draw on an animation
// frame (the pointer, the wheel, an animation, the weight filter settling, the
// highlight) ask here instead of drawing themselves: their work runs in one animation
// frame callback (beforeFrame, in order), then one frame is drawn for the strongest
// reason asked for (request). Until 2026-11-30 each had its own requestAnimationFrame
// and drew: two of them in one browser frame drew the tree twice, the first drawing was
// never seen (docs/dev/rendering/RENDER-AUDIT.md, finding 3).
//
// The synchronous ht.update.* stay (configure, tests, applications); a frame drawn so
// covers what was asked for before it (covered).

// data ⊇ transform ⊇ style: a stronger frame draws every layer a weaker one draws
const strength:{ [r in FrameReason]: number } = { style: 1, transform: 2, data: 3 }

export class FrameScheduler
{
    private reason : FrameReason | null = null
    private keepInView = false
    private tasks = new Set<()=> void>()
    private scheduled = false
    private running = false

    /** draw: the frame (view/unitdisk.ts frame); keepInView: a transform was asked for */
    constructor(private draw:(reason:FrameReason, keepInView:boolean)=> void) {}

    /** A frame at the next animation frame, at least for this reason. */
    request(reason:FrameReason) : void {
        if (!this.reason || strength[reason] > strength[this.reason]) this.reason = reason
        if (reason === 'transform') this.keepInView = true
        this.schedule()
    }

    /**
     * Work for the next animation frame, before its frame is drawn (it may request one).
     * The same function once per animation frame.
     */
    beforeFrame(task:()=> void) : void {
        this.tasks.add(task)
        this.schedule()
    }

    /** A frame is being drawn now: what was asked for before and it draws is done. */
    covered(reason:FrameReason) : void {
        if (this.reason && strength[this.reason] <= strength[reason]) {
            if (reason === 'transform' || this.reason !== 'transform') { this.reason = null; this.keepInView = false }
        }
    }

    private schedule() {
        if (this.scheduled || this.running || typeof requestAnimationFrame === 'undefined') return
        this.scheduled = true
        requestAnimationFrame(()=> this.run())
    }

    private run() {
        this.scheduled = false
        this.running = true
        const tasks = [...this.tasks]
        this.tasks.clear()
        try { for (const task of tasks) task() }
        finally { this.running = false }
        const reason = this.reason, keepInView = this.keepInView
        this.reason = null
        this.keepInView = false
        // what is asked for while drawing (the filter's next step) goes to the next frame
        if (reason) this.draw(reason, keepInView)
        if (this.tasks.size || this.reason) this.schedule()
    }
}
