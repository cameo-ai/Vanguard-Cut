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
    public void zeroFillsUnderrunFromOneTrackWithoutShiftingOtherTrack() {
        NativePcmRingBuffer active = new NativePcmRingBuffer(4);
        NativePcmRingBuffer underrun = new NativePcmRingBuffer(4);
        active.writeFrames(new short[] {1000, 1000, 2000, 2000}, 0, 2);
        underrun.writeFrames(new short[] {500, 500}, 0, 1);
        NativePcmTimelineMixer mixer = new NativePcmTimelineMixer(
            new NativePcmRingBuffer[] {active, underrun},
            new float[] {1f, 1f},
            new float[] {0f, 0f},
            2
        );
        short[] output = new short[4];
        assertEquals(2, mixer.mixNext(output, 2));
        assertArrayEquals(new short[] {1500, 1500, 2000, 2000}, output);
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
}
