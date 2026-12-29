package com.fer.vanguardcut;

import java.util.Arrays;

/**
 * Reusable, allocation-free per-block mixer for timeline-aligned stereo PCM queues.
 *
 * Active sources share one output timeline. An inactive source is excluded from
 * readiness checks and contributes silence; changing its active state discards
 * queued samples so stale audio cannot be replayed when the source is reactivated.
 */
public final class NativePcmTimelineMixer {
    private final NativePcmRingBuffer[] sources;
    private final short[][] scratch;
    private final int[] channelCounts;
    private final float[] gains;
    private final float[] pans;
    private final boolean[] active;
    private final boolean[] ended;
    private final int maxBlockFrames;

    public NativePcmTimelineMixer(NativePcmRingBuffer[] sources, float[] gains, float[] pans, int maxBlockFrames) {
        if (sources == null || gains == null || pans == null ||
            sources.length != gains.length || sources.length != pans.length) {
            throw new IllegalArgumentException("Each timeline source requires a queue, gain, and pan value.");
        }
        if (sources.length > 64 || maxBlockFrames <= 0 || maxBlockFrames > 8192) {
            throw new IllegalArgumentException("Maximum block size must be a positive, bounded frame count.");
        }
        this.sources = sources.clone();
        this.maxBlockFrames = maxBlockFrames;
        this.scratch = new short[sources.length][maxBlockFrames * 2];
        this.channelCounts = new int[sources.length];
        this.active = new boolean[sources.length];
        this.ended = new boolean[sources.length];
        Arrays.fill(this.channelCounts, 2);
        Arrays.fill(this.active, true);
        this.gains = gains.clone();
        this.pans = pans.clone();
        for (int i = 0; i < sources.length; i++) {
            if (sources[i] == null) throw new IllegalArgumentException("Timeline source queues must not be null.");
            validateMix(this.gains[i], this.pans[i]);
        }
    }

    /**
     * Mixes frames available from every active, non-ended source. An ended
     * source contributes its queued tail, then silence without blocking longer
     * sources. A live source with no aligned frames still applies backpressure.
     */
    public synchronized int mixNext(short[] outputStereo, int maxBlockFrames) {
        if (outputStereo == null || maxBlockFrames < 0 ||
            maxBlockFrames > scratchCapacityFrames() ||
            outputStereo.length < maxBlockFrames * 2L) {
            throw new IllegalArgumentException("Output buffer or block size is invalid.");
        }
        if (maxBlockFrames == 0 || sources.length == 0) {
            if (maxBlockFrames > 0) Arrays.fill(outputStereo, 0, maxBlockFrames * 2, (short) 0);
            return 0;
        }

        int participatingCount = 0;
        int alignedFrames = maxBlockFrames;
        for (int i = 0; i < sources.length; i++) {
            if (!active[i]) continue;
            int available = sources[i].availableFrames();
            if (ended[i] && available == 0) continue;
            participatingCount++;
            alignedFrames = Math.min(alignedFrames, available);
            if (!ended[i] && available == 0) {
                Arrays.fill(outputStereo, 0, maxBlockFrames * 2, (short) 0);
                return 0;
            }
        }
        if (participatingCount == 0 || alignedFrames == 0) {
            Arrays.fill(outputStereo, 0, maxBlockFrames * 2, (short) 0);
            return 0;
        }

        for (int i = 0; i < sources.length; i++) {
            int available = sources[i].availableFrames();
            if (active[i] && (!ended[i] || available > 0)) {
                int read = sources[i].readFrames(scratch[i], 0, alignedFrames);
                if (read != alignedFrames) {
                    throw new IllegalStateException("A timeline source changed while an aligned PCM block was being consumed.");
                }
            } else {
                Arrays.fill(scratch[i], 0, alignedFrames * 2, (short) 0);
            }
            Arrays.fill(scratch[i], alignedFrames * 2, maxBlockFrames * 2, (short) 0);
        }
        NativePcmMixer.mixPcm16(scratch, channelCounts, gains, pans, outputStereo, alignedFrames);
        if (alignedFrames < maxBlockFrames) {
            Arrays.fill(outputStereo, alignedFrames * 2, maxBlockFrames * 2, (short) 0);
        }
        return alignedFrames;
    }

    /** Activating or deactivating a source discards buffered audio from its prior state. */
    public synchronized void setSourceActive(int sourceIndex, boolean sourceActive) {
        if (sourceIndex < 0 || sourceIndex >= sources.length) {
            throw new IllegalArgumentException("Timeline source index is out of range.");
        }
        if (active[sourceIndex] == sourceActive) return;
        sources[sourceIndex].clear();
        active[sourceIndex] = sourceActive;
        ended[sourceIndex] = false;
    }

    /** Marks a source complete: its queued tail is mixed, then it contributes silence. */
    public synchronized void setSourceEnded(int sourceIndex) {
        if (sourceIndex < 0 || sourceIndex >= sources.length) {
            throw new IllegalArgumentException("Timeline source index is out of range.");
        }
        if (!active[sourceIndex]) {
            throw new IllegalStateException("An inactive timeline source cannot be marked ended.");
        }
        ended[sourceIndex] = true;
    }

    public synchronized boolean isSourceEnded(int sourceIndex) {
        if (sourceIndex < 0 || sourceIndex >= sources.length) {
            throw new IllegalArgumentException("Timeline source index is out of range.");
        }
        return ended[sourceIndex];
    }

    public synchronized boolean isSourceActive(int sourceIndex) {
        if (sourceIndex < 0 || sourceIndex >= sources.length) {
            throw new IllegalArgumentException("Timeline source index is out of range.");
        }
        return active[sourceIndex];
    }

    public synchronized void setTrackMix(int sourceIndex, float gain, float pan) {
        if (sourceIndex < 0 || sourceIndex >= sources.length) {
            throw new IllegalArgumentException("Timeline source index is out of range.");
        }
        validateMix(gain, pan);
        gains[sourceIndex] = gain;
        pans[sourceIndex] = pan;
    }

    public int sourceCount() {
        return sources.length;
    }

    private int scratchCapacityFrames() {
        return maxBlockFrames;
    }

    private static void validateMix(float gain, float pan) {
        if (!Float.isFinite(gain) || gain < 0f || gain > 8f) {
            throw new IllegalArgumentException("Source gain must be finite and between 0 and 8.");
        }
        if (!Float.isFinite(pan) || pan < -1f || pan > 1f) {
            throw new IllegalArgumentException("Source pan must be finite and between -1 and 1.");
        }
    }
}
