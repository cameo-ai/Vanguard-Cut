package com.fer.vanguardcut;

import java.nio.ByteBuffer;

/**
 * Bounded bridge from decoded MediaCodec PCM blocks to the shared timeline
 * mixer. The caller owns decoder scheduling and supplies absolute output-frame
 * positions derived from the clip timeline and decoded presentation timestamps.
 *
 * Source PCM must already use the mixer's output sample rate. Resampling and
 * decoder lifecycle coordination are intentionally separate responsibilities.
 */
public final class NativeAudioMixerCoordinator {
    private final int outputSampleRate;
    private final NativeAudioMixerOutput mixerOutput;

    public NativeAudioMixerCoordinator(int outputSampleRate, int trackCount,
                                        int queueCapacityFrames, int blockFrames,
                                        NativeAudioMixerOutput.PcmOutput pcmOutput) {
        this.outputSampleRate = outputSampleRate;
        this.mixerOutput = new NativeAudioMixerOutput(
            outputSampleRate, trackCount, queueCapacityFrames, blockFrames, pcmOutput
        );
    }

    /** Creates the shared Android AudioTrack-backed coordinator. */
    public static NativeAudioMixerCoordinator createAndroid(int outputSampleRate,
                                                              int trackCount,
                                                              int queueCapacityFrames,
                                                              int blockFrames) {
        return new NativeAudioMixerCoordinator(
            outputSampleRate, trackCount, queueCapacityFrames, blockFrames,
            new AndroidAudioTrackOutput(outputSampleRate, blockFrames)
        );
    }

    /**
     * Converts and enqueues at most maxFrames from one decoded PCM block.
     *
     * @return source frames accepted by the bounded timeline queue. The caller
     * must advance the source byte offset and absolute timeline frame by this
     * returned count, then retry any remaining frames. A zero result means
     * backpressure; it never means the input block was consumed.
     */
    public int enqueueDecodedPcm(int trackIndex, long timelineStartFrame,
                                 ByteBuffer decodedPcm, int offsetBytes, int sizeBytes,
                                 int sourceSampleRate, int channelCount, int pcmEncoding,
                                 short[] conversionBuffer, int conversionOffsetFrames,
                                 int maxFrames) {
        if (sourceSampleRate != outputSampleRate) {
            throw new IllegalArgumentException(
                "Decoded PCM sample rate must match the shared output rate; resampling is not enabled."
            );
        }
        int convertedFrames = NativePcm16Converter.convertToStereo(
            decodedPcm, offsetBytes, sizeBytes, channelCount, pcmEncoding,
            conversionBuffer, conversionOffsetFrames, maxFrames
        );
        if (convertedFrames == 0) return 0;
        return mixerOutput.enqueueFramesAt(
            trackIndex, timelineStartFrame, conversionBuffer,
            conversionOffsetFrames, convertedFrames
        );
    }

    /**
     * Timestamp-based variant for MediaCodec output. sourceStartTimeUs is the
     * clip's source-in timestamp and timelineStartFrame is the clip's timeline
     * placement. The returned count is still the number of input frames accepted.
     */
    public int enqueueDecodedPcmAtTimestamp(int trackIndex, long presentationTimeUs,
                                            long sourceStartTimeUs, long timelineStartFrame,
                                            ByteBuffer decodedPcm, int offsetBytes, int sizeBytes,
                                            int sourceSampleRate, int channelCount, int pcmEncoding,
                                            short[] conversionBuffer, int conversionOffsetFrames,
                                            int maxFrames) {
        long outputFrame = NativeAudioTimelineClock.frameForPresentationTimeUs(
            presentationTimeUs, sourceStartTimeUs, timelineStartFrame, outputSampleRate
        );
        return enqueueDecodedPcm(
            trackIndex, outputFrame, decodedPcm, offsetBytes, sizeBytes,
            sourceSampleRate, channelCount, pcmEncoding,
            conversionBuffer, conversionOffsetFrames, maxFrames
        );
    }

    /** Keeps a track aligned while its clip is silent or has not started. */
    public int enqueueSilenceUntil(int trackIndex, long timelineEndFrame) {
        return mixerOutput.enqueueSilenceUntil(trackIndex, timelineEndFrame);
    }

    public void setTrackMix(int trackIndex, float gain, float pan) {
        mixerOutput.setTrackMix(trackIndex, gain, pan);
    }

    /** Enables or disables a source at the shared output timeline boundary. */
    public void setTrackActive(int trackIndex, boolean active) {
        mixerOutput.setTrackActive(trackIndex, active);
    }

    /** Marks a decoded source complete while preserving its queued PCM tail. */
    public void setTrackEnded(int trackIndex) {
        mixerOutput.setTrackEnded(trackIndex);
    }

    public void start() {
        mixerOutput.start();
    }

    public void pause() {
        mixerOutput.pause();
    }

    public void resume() {
        mixerOutput.resume();
    }

    public void resetTimeline(long startFrame) {
        mixerOutput.resetTimeline(startFrame);
    }

    public void stop() {
        mixerOutput.stop();
    }

    public long getWrittenFrames() {
        return mixerOutput.getWrittenFrames();
    }

    public boolean isDrained() {
        return mixerOutput.isDrained();
    }

    public String getLastError() {
        return mixerOutput.getLastError();
    }

    public int getTrackCount() {
        return mixerOutput.getTrackCount();
    }

    public void release() {
        mixerOutput.release();
    }
}
