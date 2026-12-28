package com.fer.vanguardcut;

import java.util.Arrays;

/**
 * Reusable, allocation-free per-block mixer for timeline-aligned stereo PCM queues.
 *
 * Every source queue represents the same output timeline cursor. Producers must
 * insert silence for gaps and continue supplying frames for inactive clips.
 * Mixing waits for the shortest queue so one producer can never advance the
 * shared timeline cursor farther than another producer.
 */
public final class NativePcmTimelineMixer {
    private final NativePcmRingBuffer[] sources;
    private final short[][] scratch;
    private final int[] channelCounts;
    private final float[] gains;
    private final float[] pans;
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
        Arrays.fill(this.channelCounts, 2);
        this.gains = gains.clone();
        this.pans = pans.clone();
        for (int i = 0; i < sources.length; i++) {
            if (sources[i] == null) throw new IllegalArgumentException("Timeline source queues must not be null.");
            validateMix(this.gains[i], this.pans[i]);
        }
    }

    /**
     * Mixes only frames already available from every timeline source. Returns
     * zero without consuming any queue if one source has no aligned frames.
     * Producers must enqueue silence for timeline gaps and inactive sources.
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

        int alignedFrames = maxBlockFrames;
        for (NativePcmRingBuffer source : sources) {
            alignedFrames = Math.min(alignedFrames, source.availableFrames());
            if (alignedFrames == 0) {
                Arrays.fill(outputStereo, 0, maxBlockFrames * 2, (short) 0);
                return 0;
            }
        }

        for (int i = 0; i < sources.length; i++) {
            int read = sources[i].readFrames(scratch[i], 0, alignedFrames);
            if (read != alignedFrames) {
                throw new IllegalStateException("A timeline source changed while an aligned PCM block was being consumed.");
            }
            Arrays.fill(scratch[i], alignedFrames * 2, maxBlockFrames * 2, (short) 0);
        }
        NativePcmMixer.mixPcm16(scratch, channelCounts, gains, pans, outputStereo, alignedFrames);
        if (alignedFrames < maxBlockFrames) {
            Arrays.fill(outputStereo, alignedFrames * 2, maxBlockFrames * 2, (short) 0);
        }
        return alignedFrames;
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
