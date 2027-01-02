package com.fer.vanguardcut;

import org.junit.Test;

import static org.junit.Assert.*;

public class NativeAudioTimelineClockTest {
    @Test
    public void mapsWholeAndFractionalTimestampsToOutputFrames() {
        assertEquals(48000L, NativeAudioTimelineClock.frameForPresentationTimeUs(
            1_000_000L, 0L, 0L, 48000
        ));
        assertEquals(124000L, NativeAudioTimelineClock.frameForPresentationTimeUs(
            2_500_000L, 500_000L, 28000L, 48000
        ));
        assertEquals(44L, NativeAudioTimelineClock.frameForPresentationTimeUs(
            1_000L, 0L, 0L, 44100
        ));
    }

    @Test
    public void mapsClipSourceInToItsTimelinePlacement() {
        assertEquals(96000L, NativeAudioTimelineClock.frameForPresentationTimeUs(
            12_000_000L, 10_000_000L, 0L, 48000
        ));
        assertEquals(192000L, NativeAudioTimelineClock.frameForPresentationTimeUs(
            12_000_000L, 10_000_000L, 96000L, 48000
        ));
    }

    @Test
    public void rejectsTimestampsBeforeSourceInAndInvalidRates() {
        try {
            NativeAudioTimelineClock.frameForPresentationTimeUs(9L, 10L, 0L, 48000);
            fail("Expected PTS before source-in to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("precedes"));
        }
        try {
            NativeAudioTimelineClock.frameForPresentationTimeUs(10L, 10L, 0L, 1000);
            fail("Expected invalid sample rate to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("sample rate"));
        }
    }

    @Test
    public void rejectsFrameClockOverflow() {
        try {
            NativeAudioTimelineClock.frameForPresentationTimeUs(
                Long.MAX_VALUE, 0L, Long.MAX_VALUE, 192000
            );
            fail("Expected frame-clock overflow to be rejected.");
        } catch (ArithmeticException expected) {
            // Overflow is explicit rather than silently wrapping the timeline.
        }
    }
}
