package com.fer.vanguardcut;

import org.junit.Test;
import static org.junit.Assert.*;

public class NativePcmTimelineMixerTest {
    @Test
    public void mixesTimelineAlignedSourcesIntoOneStereoBlock() {
        NativePcmRingBuffer first = new NativePcmRingBuffer(4);
        NativePcmRingBuffer second = new NativePcmRingBuffer(4);
        first.writeFrames(new short[] {1000, 1000, 2000, 2000}, 0, 2);
        second.writeFrames(new short[] {3000, 3000, 4000, 4000}, 0, 2);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {first, second},
            new float[] {1f, 1f},
            new float[] {0f, 0f},
            2
        );
        short[] output = new short[4];
        assertEquals(2, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {4000, 4000, 6000, 6000}, output);
    }

    @Test
    public void waitsForTheSlowestSourceWithoutAdvancingOtherTimelineCursors() {
        NativePcmRingBuffer active = new NativePcmRingBuffer(4);
        NativePcmRingBuffer delayed = new NativePcmRingBuffer(4);
        active.writeFrames(new short[] {1000, 1000, 2000, 2000}, 0, 2);
        delayed.writeFrames(new short[] {500, 500}, 0, 1);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {active, delayed},
            new float[] {1f, 1f},
            new float[] {0f, 0f},
            2
        );
        short[] output = new short[4];

        assertEquals(1, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {1500, 1500, 0, 0}, output);
        assertEquals(1, active.availableFrames());
        assertEquals(0, delayed.availableFrames());

        delayed.writeFrames(new short[] {700, 700}, 0, 1);
        assertEquals(1, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {2700, 2700, 0, 0}, output);
        assertEquals(0, active.availableFrames());
        assertEquals(0, delayed.availableFrames());
    }

    @Test
    public void doesNotConsumeAnySourceWhenOneTimelineQueueIsEmpty() {
        NativePcmRingBuffer active = new NativePcmRingBuffer(4);
        NativePcmRingBuffer empty = new NativePcmRingBuffer(4);
        active.writeFrames(new short[] {1000, 1000, 2000, 2000}, 0, 2);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {active, empty},
            new float[] {1f, 1f}, new float[] {0f, 0f}, 2
        );
        short[] output = new short[] {9, 9, 9, 9};
        assertEquals(0, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {0, 0, 0, 0}, output);
        assertEquals(2, active.availableFrames());
    }

    @Test
    public void appliesPerTrackGainAndPanUpdates() {
        NativePcmRingBuffer source = new NativePcmRingBuffer(2);
        source.writeFrames(new short[] {1000, 1000}, 0, 1);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {source}, new float[] {1f}, new float[] {0f}, 1
        );
        mixer.setTrackMix(0, 2f, 1f);
        short[] output = new short[2];
        assertEquals(1, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {0, 2000}, output);
    }

    @Test
    public void returnsZeroAndClearsOutputWhenEveryTrackIsEmpty() {
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {new NativePcmRingBuffer(2)},
            new float[] {1f}, new float[] {0f}, 2
        );
        short[] output = new short[] {9, 9, 9, 9};
        assertEquals(0, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {0, 0, 0, 0}, output);
    }

    @Test
    public void emptyMixerProducesSilenceWithoutRejectingConfiguredBlockSize() {
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[0], new float[0], new float[0], 2
        );
        short[] output = new short[] {7, 7, 7, 7};
        assertEquals(0, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {0, 0, 0, 0}, output);
    }

    @Test
    public void rejectsInvalidTrackMixValuesAndBlockSizes() {
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {new NativePcmRingBuffer(2)},
            new float[] {1f}, new float[] {0f}, 2
        );
        try {
            mixer.setTrackMix(0, Float.NaN, 0f);
            fail("Expected invalid gain to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("gain"));
        }
        try {
            mixer.mixNext(new short[2], 2);
            fail("Expected an oversized block to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("Output"));
        }
    }

    @Test
    public void inactiveSourceDoesNotBlockActiveTimelineAndContributesSilence() {
        NativePcmRingBuffer active = new NativePcmRingBuffer(4);
        NativePcmRingBuffer inactive = new NativePcmRingBuffer(4);
        active.writeFrames(new short[] {1000, 1000, 2000, 2000}, 0, 2);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {active, inactive},
            new float[] {1f, 1f}, new float[] {0f, 0f}, 2
        );
        mixer.setSourceActive(1, false);
        short[] output = new short[4];

        assertEquals(2, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {1000, 1000, 2000, 2000}, output);
        assertEquals(0, inactive.availableFrames());
    }

    @Test
    public void reactivatedSourceMustSupplyFreshFramesInsteadOfReplayingStalePcm() {
        NativePcmRingBuffer first = new NativePcmRingBuffer(4);
        NativePcmRingBuffer second = new NativePcmRingBuffer(4);
        first.writeFrames(new short[] {1000, 1000}, 0, 1);
        second.writeFrames(new short[] {9000, 9000}, 0, 1);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {first, second},
            new float[] {1f, 1f}, new float[] {0f, 0f}, 1
        );
        mixer.setSourceActive(1, false);
        mixer.setSourceActive(1, true);
        short[] output = new short[2];

        assertEquals(0, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {0, 0}, output);
        assertEquals(1, first.availableFrames());

        second.writeFrames(new short[] {500, 500}, 0, 1);
        assertEquals(1, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {1500, 1500}, output);
    }

    @Test
    public void allInactiveSourcesDoNotAdvanceTimeline() {
        NativePcmRingBuffer source = new NativePcmRingBuffer(2);
        source.writeFrames(new short[] {1000, 1000}, 0, 1);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {source},
            new float[] {1f}, new float[] {0f}, 1
        );
        mixer.setSourceActive(0, false);
        short[] output = new short[] {7, 7};

        assertEquals(0, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {0, 0}, output);
        assertEquals(0, source.availableFrames());
    }

    @Test
    public void endedSourceDrainsItsTailThenStopsBlockingLongerSources() {
        NativePcmRingBuffer shortTrack = new NativePcmRingBuffer(4);
        NativePcmRingBuffer longTrack = new NativePcmRingBuffer(4);
        shortTrack.writeFrames(new short[] {100, 100}, 0, 1);
        longTrack.writeFrames(new short[] {1000, 1000, 2000, 2000}, 0, 2);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {shortTrack, longTrack},
            new float[] {1f, 1f}, new float[] {0f, 0f}, 1
        );
        mixer.setSourceEnded(0);
        short[] output = new short[2];

        assertEquals(1, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {1100, 1100}, output);
        assertEquals(0, shortTrack.availableFrames());

        assertEquals(1, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {2000, 2000}, output);
        assertEquals(0, longTrack.availableFrames());
    }

    @Test
    public void endedSourceWithNoQueuedTailContributesSilenceImmediately() {
        NativePcmRingBuffer ended = new NativePcmRingBuffer(4);
        NativePcmRingBuffer live = new NativePcmRingBuffer(4);
        live.writeFrames(new short[] {700, 700}, 0, 1);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {ended, live},
            new float[] {1f, 1f}, new float[] {0f, 0f}, 1
        );
        mixer.setSourceEnded(0);
        short[] output = new short[2];

        assertEquals(1, mixer.mixNext(output, 1));
        assertArrayEquals(new short[] {700, 700}, output);
    }

    @Test
    public void reactivatingSourceClearsItsEndedState() {
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {new NativePcmRingBuffer(2)},
            new float[] {1f}, new float[] {0f}, 1
        );
        mixer.setSourceEnded(0);
        assertTrue(mixer.isSourceEnded(0));
        mixer.setSourceActive(0, false);
        mixer.setSourceActive(0, true);
        assertFalse(mixer.isSourceEnded(0));
    }
}
