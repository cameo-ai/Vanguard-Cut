package com.fer.vanguardcut;

/** Converts MediaCodec presentation timestamps into the mixer's absolute frame clock. */
public final class NativeAudioTimelineClock {
    private static final long MICROS_PER_SECOND = 1_000_000L;

    private NativeAudioTimelineClock() {}

    /**
     * Maps a decoded block PTS to the output frame at or immediately before
     * that timestamp. sourceStartTimeUs is the media-time origin for the clip;
     * timelineStartFrame is where that origin is placed on the output timeline.
     */
    public static long frameForPresentationTimeUs(long presentationTimeUs,
                                                   long sourceStartTimeUs,
                                                   long timelineStartFrame,
                                                   int outputSampleRate) {
        if (presentationTimeUs < 0L || sourceStartTimeUs < 0L || timelineStartFrame < 0L) {
            throw new IllegalArgumentException("Audio timestamps and timeline frame must not be negative.");
        }
        if (outputSampleRate < 8000 || outputSampleRate > 192000) {
            throw new IllegalArgumentException("Output sample rate must be between 8 and 192 kHz.");
        }
        if (presentationTimeUs < sourceStartTimeUs) {
            throw new IllegalArgumentException("Decoded PCM timestamp precedes the clip source-in time.");
        }

        long deltaUs = presentationTimeUs - sourceStartTimeUs;
        long wholeSeconds = deltaUs / MICROS_PER_SECOND;
        long remainingMicros = deltaUs % MICROS_PER_SECOND;
        long wholeFrames = Math.multiplyExact(wholeSeconds, (long) outputSampleRate);
        long fractionalFrames = (remainingMicros * outputSampleRate) / MICROS_PER_SECOND;
        return Math.addExact(timelineStartFrame, Math.addExact(wholeFrames, fractionalFrames));
    }
}
