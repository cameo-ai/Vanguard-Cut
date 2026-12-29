package com.fer.vanguardcut;

import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;

/**
 * Owns one native timeline mixer and assigns stable mixer lanes to decoder
 * sessions. A lane is not recycled after a session ends: queued tail PCM may
 * still be draining, and reusing it could mix a new source into that tail.
 *
 * Decoder workers remain responsible for supplying timeline-aligned PCM and
 * honoring enqueue backpressure. This class centralizes lane ownership and
 * group-level output lifecycle; it does not itself own MediaCodec sessions.
 */
public final class NativeAudioMixerGroup {
    private final NativeAudioMixerCoordinator coordinator;
    private final Map<String, Integer> sessionTracks = new HashMap<>();
    private final boolean[] allocated;
    private boolean released;

    public NativeAudioMixerGroup(int outputSampleRate, int trackCount,
                                 int queueCapacityFrames, int blockFrames,
                                 NativeAudioMixerOutput.PcmOutput output) {
        if (trackCount < 1 || trackCount > 64) {
            throw new IllegalArgumentException("A native audio mixer group must contain between 1 and 64 tracks.");
        }
        allocated = new boolean[trackCount];
        coordinator = new NativeAudioMixerCoordinator(
            outputSampleRate, trackCount, queueCapacityFrames, blockFrames, output
        );
        // The mixer waits for every active lane, so a lane must stay inactive until a session owns it.
        for (int i = 0; i < trackCount; i++) coordinator.setTrackActive(i, false);
    }

    /** Allocates one stable lane per decoder session; repeated registration is idempotent. */
    public synchronized int registerSession(String sessionId) {
        ensureActive();
        if (sessionId == null || sessionId.trim().isEmpty()) {
            throw new IllegalArgumentException("A non-empty decoder session ID is required.");
        }
        Integer existing = sessionTracks.get(sessionId);
        if (existing != null) return existing;
        for (int i = 0; i < allocated.length; i++) {
            if (!allocated[i]) {
                coordinator.setTrackActive(i, true);
                allocated[i] = true;
                sessionTracks.put(sessionId, i);
                return i;
            }
        }
        throw new IllegalStateException("The shared native audio mixer has no free decoder tracks.");
    }

    public synchronized int getTrackIndex(String sessionId) {
        ensureActive();
        Integer index = sessionTracks.get(sessionId);
        if (index == null) throw new IllegalStateException("The decoder session is not registered with this mixer group.");
        return index;
    }

    /** Marks the lane ended but keeps it reserved until the group is released. */
    public synchronized void endSession(String sessionId) {
        ensureActive();
        Integer index = sessionTracks.get(sessionId);
        if (index == null) return;
        coordinator.setTrackEnded(index);
        sessionTracks.remove(sessionId);
    }

    public synchronized void setTrackMix(String sessionId, float gain, float pan) {
        coordinator.setTrackMix(getTrackIndex(sessionId), gain, pan);
    }

    /** Enables or disables one source at the shared output timeline boundary. */
    public synchronized void setTrackActive(String sessionId, boolean active) {
        coordinator.setTrackActive(getTrackIndex(sessionId), active);
    }

    /** Returns the fixed number of decoder lanes owned by this group. */
    public synchronized int getTrackCount() {
        ensureActive();
        return allocated.length;
    }

    public synchronized int enqueueDecodedPcm(String sessionId, long timelineStartFrame,
                                 ByteBuffer pcm, int offsetBytes, int sizeBytes,
                                 int sourceSampleRate, int channelCount, int pcmEncoding,
                                 short[] conversionBuffer, int conversionOffsetFrames,
                                 int maxFrames) {
        return coordinator.enqueueDecodedPcm(
            getTrackIndex(sessionId), timelineStartFrame, pcm, offsetBytes, sizeBytes,
            sourceSampleRate, channelCount, pcmEncoding,
            conversionBuffer, conversionOffsetFrames, maxFrames
        );
    }

    /**
     * Enqueues decoded PCM using the decoder's presentation timestamp and the
     * clip's source-in/timeline placement. All sessions in a group therefore
     * target the same absolute output-frame clock.
     */
    public synchronized int enqueueDecodedPcmAtTimestamp(String sessionId, long presentationTimeUs,
                                            long sourceStartTimeUs, long timelineStartFrame,
                                            ByteBuffer pcm, int offsetBytes, int sizeBytes,
                                            int sourceSampleRate, int channelCount, int pcmEncoding,
                                            short[] conversionBuffer, int conversionOffsetFrames,
                                            int maxFrames) {
        int trackIndex = getTrackIndex(sessionId);
        return coordinator.enqueueDecodedPcmAtTimestamp(
            trackIndex, presentationTimeUs, sourceStartTimeUs, timelineStartFrame,
            pcm, offsetBytes, sizeBytes, sourceSampleRate, channelCount, pcmEncoding,
            conversionBuffer, conversionOffsetFrames, maxFrames
        );
    }

    public synchronized int enqueueSilenceUntil(String sessionId, long timelineEndFrame) {
        return coordinator.enqueueSilenceUntil(getTrackIndex(sessionId), timelineEndFrame);
    }

    public synchronized void start() { ensureActive(); coordinator.start(); }
    public synchronized void pause() { ensureActive(); coordinator.pause(); }
    public synchronized void resume() { ensureActive(); coordinator.resume(); }
    public synchronized void resetTimeline(long startFrame) { ensureActive(); coordinator.resetTimeline(startFrame); }
    public synchronized boolean isDrained() { ensureActive(); return coordinator.isDrained(); }
    public synchronized long getWrittenFrames() { ensureActive(); return coordinator.getWrittenFrames(); }
    public synchronized String getLastError() { ensureActive(); return coordinator.getLastError(); }

    public synchronized void release() {
        if (released) return;
        released = true;
        sessionTracks.clear();
        coordinator.release();
    }

    private synchronized void ensureActive() {
        if (released) throw new IllegalStateException("The shared native audio mixer group has been released.");
    }
}
