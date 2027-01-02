import { createFrameRate } from "./timebase.mjs";
import { createTimelineRenderPlan, getSequenceFrameBounds } from "./timeline-playback.mjs";

/**
 * Platform-neutral playback clock. A host supplies its animation scheduler and
 * monotonic clock; the controller emits deterministic frame render plans.
 */
export class TimelinePlaybackController {
  #project;
  #sequenceId;
  #rate;
  #bounds;
  #frame = 0;
  #playing = false;
  #ended = false;
  #anchorFrame = 0;
  #anchorTime = 0;
  #scheduled = null;
  #requestFrame;
  #cancelFrame;
  #now;
  #onFrame;
  #minimumEndFrame;

  constructor({
    project,
    sequenceId = project?.sequences?.[0]?.id,
    requestFrame,
    cancelFrame,
    now = () => globalThis.performance?.now?.() ?? Date.now(),
    onFrame = () => {},
    minimumEndFrame = () => 0,
  }) {
    if (typeof requestFrame !== "function" || typeof cancelFrame !== "function") {
      throw new TypeError("Playback requires requestFrame and cancelFrame functions.");
    }
    if (typeof onFrame !== "function" || typeof now !== "function") {
      throw new TypeError("Playback callbacks must be functions.");
    }
    this.#requestFrame = requestFrame;
    this.#cancelFrame = cancelFrame;
    this.#now = now;
    this.#onFrame = onFrame;
    this.#minimumEndFrame = minimumEndFrame;
    this.#setProject(project, sequenceId);
    this.#emit();
  }

  get currentFrame() { return this.#frame; }
  get isPlaying() { return this.#playing; }
  // Layers outside the project (images, covers) can last longer than the clips.
  get endFrame() { return Math.max(this.#bounds.endFrame, Math.round(this.#minimumEndFrame()) || 0); }

  seek(frame) {
    if (!Number.isSafeInteger(frame) || frame < 0 || frame > this.endFrame) {
      throw new RangeError("Seek frame is outside the sequence bounds.");
    }
    this.#frame = frame;
    this.#ended = frame >= this.endFrame;
    if (this.#playing) {
      this.#anchorFrame = frame;
      this.#anchorTime = this.#now();
    }
    this.#emit();
    return this.#frame;
  }

  play() {
    if (this.#playing || this.endFrame === 0) return;
    if (this.#ended || this.#frame >= this.endFrame) this.#frame = 0;
    this.#ended = false;
    this.#playing = true;
    this.#anchorFrame = this.#frame;
    this.#anchorTime = this.#now();
    this.#emit();
    this.#schedule();
  }

  pause() {
    if (!this.#playing) return;
    this.#playing = false;
    if (this.#scheduled != null) this.#cancelFrame(this.#scheduled);
    this.#scheduled = null;
  }

  setProject(project, sequenceId = project?.sequences?.[0]?.id) {
    this.pause();
    this.#setProject(project, sequenceId);
    this.#frame = 0;
    this.#ended = false;
    this.#emit();
  }

  dispose() {
    this.pause();
  }

  #setProject(project, sequenceId) {
    if (!project?.settings?.frameRate) throw new TypeError("A project with a frame rate is required.");
    this.#rate = createFrameRate(project.settings.frameRate.numerator, project.settings.frameRate.denominator);
    this.#bounds = getSequenceFrameBounds(project, sequenceId);
    this.#project = project;
    this.#sequenceId = sequenceId;
  }

  #schedule() {
    if (!this.#playing || this.#scheduled != null) return;
    this.#scheduled = this.#requestFrame(() => {
      this.#scheduled = null;
      if (!this.#playing) return;
      const elapsedMs = Math.max(0, this.#now() - this.#anchorTime);
      const elapsedFrames = Math.floor(
        elapsedMs * this.#rate.numerator / (1000 * this.#rate.denominator),
      );
      const nextFrame = this.#anchorFrame + elapsedFrames;
      if (nextFrame >= this.endFrame) {
        this.#frame = Math.max(0, this.endFrame - 1);
        this.#ended = true;
        this.#emit();
        this.pause();
        return;
      }
      if (nextFrame !== this.#frame) {
        this.#frame = nextFrame;
        this.#emit();
      }
      this.#schedule();
    });
  }

  #emit() {
    this.#onFrame(createTimelineRenderPlan(this.#project, this.#frame, this.#sequenceId));
  }
}
