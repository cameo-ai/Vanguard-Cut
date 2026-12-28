package com.fer.vanguardcut;

/**
 * Small, allocation-free PCM16 mixing primitive for the native timeline audio engine.
 * Inputs are interleaved mono or stereo frames; output is interleaved stereo PCM16.
 */
public final class NativePcmMixer {
    private NativePcmMixer() {}

    public static void mixPcm16(
        short[][] sources,
        int[] channelCounts,
        float[] gains,
        float[] pans,
        short[] outputStereo,
        int frameCount
    ) {
        if (sources == null || channelCounts == null || gains == null || pans == null || outputStereo == null) {
            throw new IllegalArgumentException("Mixer inputs must not be null.");
        }
        int sourceCount = sources.length;
        if (channelCounts.length != sourceCount || gains.length != sourceCount || pans.length != sourceCount) {
            throw new IllegalArgumentException("Each source requires a channel count, gain, and pan value.");
        }
        if (frameCount < 0 || outputStereo.length < frameCount * 2L) {
            throw new IllegalArgumentException("The stereo output buffer is too small for the requested frame count.");
        }

        for (int source = 0; source < sourceCount; source++) {
            if (sources[source] == null || (channelCounts[source] != 1 && channelCounts[source] != 2) ||
                sources[source].length < frameCount * channelCounts[source]) {
                throw new IllegalArgumentException("Each source must contain enough interleaved mono or stereo PCM16 frames.");
            }
            if (!Float.isFinite(gains[source]) || gains[source] < 0f || gains[source] > 8f) {
                throw new IllegalArgumentException("Source gain must be finite and between 0 and 8.");
            }
            if (!Float.isFinite(pans[source]) || pans[source] < -1f || pans[source] > 1f) {
                throw new IllegalArgumentException("Source pan must be finite and between -1 and 1.");
            }
        }

        for (int frame = 0; frame < frameCount; frame++) {
            float mixedLeft = 0f;
            float mixedRight = 0f;
            for (int source = 0; source < sourceCount; source++) {
                short[] pcm = sources[source];
                float gain = gains[source];
                float pan = pans[source];
                if (channelCounts[source] == 1) {
                    float left = (float) Math.sqrt((1f - pan) * 0.5f);
                    float right = (float) Math.sqrt((1f + pan) * 0.5f);
                    float sample = pcm[frame];
                    mixedLeft += sample * gain * left;
                    mixedRight += sample * gain * right;
                } else {
                    int offset = frame * 2;
                    float leftBalance = pan > 0f ? 1f - pan : 1f;
                    float rightBalance = pan < 0f ? 1f + pan : 1f;
                    mixedLeft += pcm[offset] * gain * leftBalance;
                    mixedRight += pcm[offset + 1] * gain * rightBalance;
                }
            }
            outputStereo[frame * 2] = saturatePcm16(mixedLeft);
            outputStereo[frame * 2 + 1] = saturatePcm16(mixedRight);
        }
    }

    private static short saturatePcm16(float sample) {
        int rounded = Math.round(sample);
        if (rounded > Short.MAX_VALUE) return Short.MAX_VALUE;
        if (rounded < Short.MIN_VALUE) return Short.MIN_VALUE;
        return (short) rounded;
    }
}
