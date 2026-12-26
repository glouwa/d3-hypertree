// Animations of the view (goto, gotoλ, animateUp): one frame per animation frame,
// progress 0..1 over interaction.animation.duration, cancelled by a pointer.

export interface AnimationHost {
    transition: Transition
    log: any[]
    // the steps run in the frame scheduler's animation frame (view/frame-scheduler.ts)
    frames: { beforeFrame: (task:()=> void)=> void }
}

export class Transition
{
    public hypertree : AnimationHost
    public type : 'animation' | 'interaction' | 'script'
    public frames : Frame[] = []
    public lowdetail = true
    public currentframe : Frame
    public beginTime
    public endTime

    constructor(hypertree:AnimationHost)
    {
        this.hypertree = hypertree
    }

    protected begin()
    {
        this.beginTime = performance.now()
    }

    protected end()
    {
        this.currentframe = undefined
        if (this.hypertree.transition === this)   // not a newer one started after a cancel
            this.hypertree.transition = undefined
    }

    // stops the animation at its current state (its next frame ends it, resolved)
    public cancelled = false
    public cancel() { this.cancelled = true }
}

export class Frame
{
    nr: number
    created: number
    begin: number
    end: number
    calculations: number
    uiupdate: number
    cachestats: {
        n,
    }
    constructor(nr:number)
    {
        this.nr = nr
        this.created = performance.now()
    }
}

export interface AnimationArgs {
    name:      string
    hypertree: AnimationHost
    duration:  number
    resolve:   ()=> void
    reject:    (e?)=> void
    frame:     (progress01:number)=> void
    // called when the animation reached its target (not when it was cancelled)
    done?:     ()=> void
}

/**
 * A zoom at a constant speed (api.zoomStart / zoomStop, e.g. while a zoom button is held):
 * on every animation frame step(dt) changes the view; it runs until stopAt (performance.now
 * ms, Infinity: until stopped) or until step returns false (a zoom bound). A new zoomStart
 * while it runs changes its rate and lifts a pending stop: presses are not queued. Low
 * detail like the other animations; a pointer cancels it (stopAnimation).
 */
export class ContinuousZoom extends Transition
{
    rate:   number
    stopAt = Infinity
    private last : number

    constructor(host:AnimationHost, rate:number, step:(rate:number, dt:number)=> boolean, done:()=> void)
    {
        super(host)
        this.rate = rate
        if (host.transition) host.transition.cancel()     // (its next frame ends it: it is no longer host.transition)
        host.transition = this
        this.begin()
        const frame = ()=> {
            if (this.cancelled) { this.end(); return }
            const now = performance.now()
            // (a long pause between frames, e.g. a hidden tab, counts as one slow frame)
            const dt = this.last === undefined ? 0 : Math.min(now - this.last, 100)
            this.last = now
            const going = step(this.rate, dt)
            if (!going || now >= this.stopAt) { this.end(); done(); return }
            host.frames.beforeFrame(frame)
        }
        host.frames.beforeFrame(frame)
    }
}

export class Animation extends Transition
{
    resolve
    reject
    constructor(args:AnimationArgs)
    {
        super(args.hypertree)
        if (args.hypertree.transition) {
            console.warn("d3-hypertree: an animation is already running, the new one is ignored")
            return
        }

        args.hypertree.transition = this
        this.hypertree.log.push(this.hypertree.transition)

        const frame = ()=>
        {
            if (this.cancelled) {   // stopAnimation: a pointer took over
                this.end()
                args.resolve()
                return
            }
            this.currentframe = new Frame(0)
            this.frames.push(this.currentframe)

            const now = performance.now()
            if (!this.beginTime) {
                this.begin()
                this.endTime = now + args.duration
            }

            const done = now - this.beginTime
            const p01 = done / args.duration

            if (now > this.endTime) {
                args.frame(1)
                this.end()
                if (args.done) args.done()
                args.resolve()
            }
            else {
                args.frame(p01)
                args.hypertree.frames.beforeFrame(frame)
            }

            this.currentframe = undefined
        }

        args.hypertree.frames.beforeFrame(frame)
    }
}
