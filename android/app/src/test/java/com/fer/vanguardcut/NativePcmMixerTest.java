package com.fer.vanguardcut;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class NativePcmMixerTest {
    @Test
    public void mixesCenteredMonoSourcesWithEqualPowerPan() {
        short[] output = new short[2];
        NativePcmMixer.mixPcm16(
            new short[][] { { 10000 }, { 10000 } },
            new int[] { 1, 1 },
            new float[] { 1f, 1f },
            new float[] { 0f, 0f },
            output,
            1
        );
        assertEquals(14142, output[0]);
        assertEquals(14142, output[1]);
    }

    @Test
    public void appliesStereoBalanceWithoutChangingTheOppositeChannel() {
        short[] output = new short[2];
        NativePcmMixer.mixPcm16(
            new short[][] { { 12000, 9000 } },
            new int[] { 2 },
            new float[] { 1f },
            new float[] { 1f },
            output,
            1
        );
        assertEquals(0, output[0]);
        assertEquals(9000, output[1]);
    }

    @Test
    public void saturatesClippedMixesInsteadOfWrapping() {
        short[] output = new short[2];
        NativePcmMixer.mixPcm16(
            new short[][] { { 30000 }, { 30000 } },
            new int[] { 1, 1 },
            new float[] { 2f, 2f },
            new float[] { 0f, 0f },
            output,
            1
        );
        assertEquals(Short.MAX_VALUE, output[0]);
        assertEquals(Short.MAX_VALUE, output[1]);
    }

    @Test
    public void writesSilenceWhenThereAreNoSources() {
        short[] output = new short[] { 123, 456, 789, 321 };
        NativePcmMixer.mixPcm16(new short[0][], new int[0], new float[0], new float[0], output, 2);
        assertEquals(0, output[0]);
        assertEquals(0, output[1]);
        assertEquals(0, output[2]);
        assertEquals(0, output[3]);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsInvalidSourceLayout() {
        NativePcmMixer.mixPcm16(
            new short[][] { { 1, 2, 3 } },
            new int[] { 3 },
            new float[] { 1f },
            new float[] { 0f },
            new short[2],
            1
        );
    }
}
