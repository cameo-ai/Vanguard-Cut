package com.fer.vanguardcut;

/**
 * Single-output worker that drains timeline-aligned track queues, mixes each
 * block natively, and writes the result to one PCM output.
 *
 * Producers must enqueue stereo PCM16 frames aligned to the same timeline
 * cursor and handle partial enqueue results as backpressure.
 */
public final class NativeAudioMixerOutput {
    public interface PcmOutput {
        void play();
        void pause();
        void flush();
        int write(short[] samples, int sampleOffset, int sampleCount);
        void release();
    }

    private final Object stateLock = new Object();
    // Serialize teardown without holding stateLock while joining the worker.
    private final Object releaseLock = new Object();
    private final NativePcmRingBuffer[] queues;
    private final NativePcmTimelineMixer mixer;
    private final PcmOutput output;
    private final short[] outputBlock;
    private final short[] silenceBlock;
    private final Object[] producerLocks;
    private final long[] nextTimelineFrame;
    // A partially queued timestamp gap must be resumed with the same target frame.
    private final long[] pendingGapEndFrame;
    private final int blockFrames;
    private Thread worker;
    private volatile boolean running;
    private volatile boolean paused;
    private volatile boolean released;
    private volatile String lastError;
    private volatile boolean blockInFlight;
    private volatile long writtenFrames;
    // Absolute output-frame cursor, including a block already mixed but not fully written.
    private long timelineFrame;

    public NativeAudioMixerOutput(int sampleRate, int trackCount, int queueCapacityFrames,
                                  int blockFrames, PcmOutput output) {
        if (sampleRate < 8000 || sampleRate > 192000) {
            throw new IllegalArgumentException("Output sample rate must be between 8 and 192 kHz.");
        }
        if (trackCount < 1 || trackCount > 64 || queueCapacityFrames <= 0 ||
            queueCapacityFrames > NativePcmRingBuffer.MAX_CAPACITY_FRAMES ||
            blockFrames <= 0 || blockFrames > 8192 || blockFrames > queueCapacityFrames) {
            throw new IllegalArgumentException("Track count, queue capacity, or block size is invalid.");
        }
        if (output == null) throw new IllegalArgumentException("PCM output must not be null.");
        this.output = output;
        this.blockFrames = blockFrames;
        this.queues = new NativePcmRingBuffer[trackCount];
        this.producerLocks = new Object[trackCount];
        this.nextTimelineFrame = new long[trackCount];
        this.pendingGapEndFrame = new long[trackCount];
        java.util.Arrays.fill(this.pendingGapEndFrame, -1L);
        float[] gains = new float[trackCount];
        float[] pans = new float[trackCount];
        for (int i = 0; i < trackCount; i++) {
            queues[i] = new NativePcmRingBuffer(queueCapacityFrames);
            producerLocks[i] = new Object();
            gains[i] = 1f;
        }
        this.mixer = new NativePcmTimelineMixer(queues, gains, pans, blockFrames);
        this.outputBlock = new short[blockFrames * 2];
        this.silenceBlock = new short[Math.min(blockFrames, queueCapacityFrames) * 2];
    }

    /**
     * Enqueues a track block at an absolute output-sample-frame position. Any
     * gap between this track's producer cursor and timelineStartFrame is filled
     * with silence before source samples are accepted. A zero return can mean
     * that only part of the gap was queued; retry with the same timeline start.
     * The caller must retry partial source acceptance at timelineStartFrame plus
     * the number of source frames accepted.
     *
     * This is the timeline-aware producer API; all producers for a track
     * must use this absolute-frame contract.
     */
    public int enqueueFramesAt(int trackIndex, long timelineStartFrame,
                               short[] stereoPcm, int offsetFrames, int frameCount) {
        ensureActive();
        if (trackIndex < 0 || trackIndex >= queues.length) {
            throw new IllegalArgumentException("Track index is out of range.");
        }
        if (timelineStartFrame < 0L || frameCount < 0 ||
            timelineStartFrame > Long.MAX_VALUE - frameCount) {
            throw new IllegalArgumentException("Timeline frame range is invalid.");
        }
        if (stereoPcm == null || offsetFrames < 0 ||
            ((long) offsetFrames + frameCount) * 2L > stereoPcm.length) {
            throw new IllegalArgumentException("PCM frame range is outside the supplied stereo buffer.");
        }

        int accepted;
        synchronized (producerLocks[trackIndex]) {
            long cursor = nextTimelineFrame[trackIndex];
            if (pendingGapEndFrame[trackIndex] >= 0L) {
                if (timelineStartFrame != pendingGapEndFrame[trackIndex]) {
                    throw new IllegalArgumentException("A partially queued timeline gap must be resumed at its original target frame.");
                }
            } else if (timelineStartFrame < cursor) {
                throw new IllegalArgumentException("Timeline PCM blocks must not overlap or arrive out of order.");
            } else if (timelineStartFrame > cursor) {
                pendingGapEndFrame[trackIndex] = timelineStartFrame;
            }
            while (cursor < timelineStartFrame) {
                int gapFrames = (int) Math.min(
                    Math.min(timelineStartFrame - cursor, silenceBlock.length / 2),
                    Integer.MAX_VALUE
                );
                int silenceAccepted = queues[trackIndex].writeFrames(silenceBlock, 0, gapFrames);
                cursor += silenceAccepted;
                nextTimelineFrame[trackIndex] = cursor;
                if (silenceAccepted < gapFrames) {
                    nextTimelineFrame[trackIndex] = cursor;
                    notifyOutputWorker();
                    return 0;
                }
            }
            pendingGapEndFrame[trackIndex] = -1L;
            accepted = queues[trackIndex].writeFrames(stereoPcm, offsetFrames, frameCount);
            nextTimelineFrame[trackIndex] = cursor + accepted;
        }
        notifyOutputWorker();
        return accepted;
    }

    /**
     * Advances a track's producer cursor to an absolute output-sample-frame
     * position by enqueueing silence. Returns the number of silence frames
     * accepted; callers must retry until the requested position is reached.
     */
    public int enqueueSilenceUntil(int trackIndex, long timelineEndFrame) {
        ensureActive();
        if (trackIndex < 0 || trackIndex >= queues.length) {
            throw new IllegalArgumentException("Track index is out of range.");
        }
        if (timelineEndFrame < 0L) throw new IllegalArgumentException("Timeline end frame must not be negative.");
        synchronized (producerLocks[trackIndex]) {
            if (pendingGapEndFrame[trackIndex] >= 0L) {
                throw new IllegalStateException("Finish the pending timestamp gap before enqueueing explicit silence.");
            }
            long cursor = nextTimelineFrame[trackIndex];
            if (timelineEndFrame < cursor) {
                throw new IllegalArgumentException("Timeline silence cannot move a producer cursor backwards.");
            }
            int totalAccepted = 0;
            while (cursor < timelineEndFrame) {
                int requested = (int) Math.min(timelineEndFrame - cursor, silenceBlock.length / 2);
                int accepted = queues[trackIndex].writeFrames(silenceBlock, 0, requested);
                cursor += accepted;
                totalAccepted += accepted;
                nextTimelineFrame[trackIndex] = cursor;
                if (accepted < requested) break;
            }
            notifyOutputWorker();
            return totalAccepted;
        }
    }

    /**
     * Stops playback, clears every track queue, and positions all producer
     * cursors at the same absolute output-sample-frame. Call before start/seek
     * scheduling; subsequent producers must enqueue from this frame or later.
     */
    public void resetTimeline(long startFrame) {
        synchronized (releaseLock) {
            ensureActive();
            if (startFrame < 0L) throw new IllegalArgumentException("Timeline start frame must not be negative.");
            stop();
            for (int i = 0; i < queues.length; i++) {
                synchronized (producerLocks[i]) {
                    queues[i].clear();
                    nextTimelineFrame[i] = startFrame;
                    pendingGapEndFrame[i] = -1L;
                }
            }
            synchronized (stateLock) {
                timelineFrame = startFrame;
            }
        }
    }

    private void notifyOutputWorker() {
        synchronized (stateLock) {
            stateLock.notifyAll();
        }
    }

    public void setTrackMix(int trackIndex, float gain, float pan) {
        ensureActive();
        mixer.setTrackMix(trackIndex, gain, pan);
    }

    /**
     * Enables or disables a source at the current mixed-timeline boundary.
     * Buffered PCM is discarded on either transition to prevent stale audio
     * from being replayed after a pause or delayed decoder resumes.
     */
    public void setTrackActive(int trackIndex, boolean active) {
        ensureActive();
        if (trackIndex < 0 || trackIndex >= queues.length) {
            throw new IllegalArgumentException("Track index is out of range.");
        }
        synchronized (producerLocks[trackIndex]) {
            synchronized (stateLock) {
                if (mixer.isSourceActive(trackIndex) == active) return;
                mixer.setSourceActive(trackIndex, active);
                nextTimelineFrame[trackIndex] = timelineFrame;
                pendingGapEndFrame[trackIndex] = -1L;
                stateLock.notifyAll();
            }
        }
    }

    /**
     * Marks a producer complete. Its already-queued tail is preserved; after
     * that tail drains it contributes silence and no longer blocks live tracks.
     */
    public void setTrackEnded(int trackIndex) {
        ensureActive();
        if (trackIndex < 0 || trackIndex >= queues.length) {
            throw new IllegalArgumentException("Track index is out of range.");
        }
        synchronized (producerLocks[trackIndex]) {
            synchronized (stateLock) {
                mixer.setSourceEnded(trackIndex);
                stateLock.notifyAll();
            }
        }
    }

    public void start() {
        synchronized (releaseLock) {
            synchronized (stateLock) {
                ensureActive();
                if (worker != null && worker.isAlive()) {
                    throw new IllegalStateException("The shared native audio output is already running.");
                }
                lastError = null;
                paused = false;
                running = true;
                output.play();
                worker = new Thread(this::runOutputLoop, "Vanguard-Mixed-Audio");
                worker.start();
            }
        }
    }

    public void pause() {
        synchronized (releaseLock) {
            synchronized (stateLock) {
                ensureActive();
                if (!running || paused) return;
                paused = true;
                output.pause();
                stateLock.notifyAll();
            }
        }
    }

    public void resume() {
        synchronized (releaseLock) {
            synchronized (stateLock) {
                ensureActive();
                if (!running || !paused) return;
                output.play();
                paused = false;
                stateLock.notifyAll();
            }
        }
    }

    public void stop() {
        synchronized (releaseLock) {
            Thread current;
            synchronized (stateLock) {
                if (released) return;
                running = false;
                paused = false;
                stateLock.notifyAll();
                current = worker;
            }
            output.pause();
            output.flush();
            if (current != null && current != Thread.currentThread()) {
                current.interrupt();
                try {
                    current.join(3000);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException("Interrupted while stopping the shared audio output.", interrupted);
                }
                if (current.isAlive()) {
                    throw new IllegalStateException("The shared audio output worker did not stop within the safety timeout.");
                }
            }
            synchronized (stateLock) {
                if (worker == current) worker = null;
            }
            for (int i = 0; i < queues.length; i++) {
                synchronized (producerLocks[i]) {
                    queues[i].clear();
                    nextTimelineFrame[i] = 0L;
                    pendingGapEndFrame[i] = -1L;
                }
            }
            synchronized (stateLock) {
                timelineFrame = 0L;
            }
            blockInFlight = false;
            writtenFrames = 0L;
        }
    }

    /** Frames accepted by the PCM output since the last stop or timeline reset, including silence. */
    public long getWrittenFrames() {
        return writtenFrames;
    }

    /**
     * True when no queued or in-progress block remains to be written. The output
     * device may still be playing frames it has already accepted.
     */
    public boolean isDrained() {
        for (NativePcmRingBuffer queue : queues) {
            if (queue.availableFrames() > 0) return false;
        }
        // Read after the queues: the worker raises this before it consumes them.
        return !blockInFlight;
    }

    public void release() {
        synchronized (releaseLock) {
            synchronized (stateLock) {
                if (released) return;
            }
            stop();
            output.release();
            synchronized (stateLock) {
                released = true;
            }
        }
    }

    public String getLastError() {
        return lastError;
    }

    public int getTrackCount() {
        return queues.length;
    }

    private void runOutputLoop() {
        try {
            while (running) {
                synchronized (stateLock) {
                    while (running && paused) stateLock.wait();
                }
                if (!running) break;

                int frames;
                synchronized (stateLock) {
                    blockInFlight = true;
                    frames = mixer.mixNext(outputBlock, blockFrames);
                    if (frames > 0) timelineFrame += frames;
                }
                if (frames == 0) {
                    blockInFlight = false;
                    synchronized (stateLock) {
                        if (running && !paused) stateLock.wait(3L);
                    }
                    continue;
                }

                int sampleOffset = 0;
                int sampleCount = frames * 2;
                while (sampleOffset < sampleCount && running) {
                    synchronized (stateLock) {
                        while (running && paused) stateLock.wait();
                    }
                    if (!running) break;
                    int written = output.write(outputBlock, sampleOffset, sampleCount - sampleOffset);
                    if (written < 0 || written % 2 != 0) {
                        throw new IllegalStateException("PCM output returned an invalid sample count: " + written);
                    }
                    if (written == 0) {
                        Thread.sleep(2L);
                    } else {
                        sampleOffset += written;
                        writtenFrames += written / 2;
                    }
                }
                blockInFlight = false;
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException error) {
            lastError = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
            running = false;
        } finally {
            synchronized (stateLock) {
                stateLock.notifyAll();
            }
        }
    }

    private void ensureActive() {
        if (released) throw new IllegalStateException("The shared native audio output has been released.");
    }
}
