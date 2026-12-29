package com.fer.vanguardcut;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NativePcm16LowPassTest {
    private static short[] tone(int hz, int rate, int frames) {
        short[] samples = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            samples[i * 2] = samples[i * 2 + 1] = (short) Math.round(10000 * Math.cos(2 * Math.PI * hz * i / rate));
        }
        return samples;
    }

    private static int settledPeak(short[] samples) {
        int peak = 0;
        for (int i = 400; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
        return peak;
    }

    @Test
    public void removesTonesAboveTheOutputBandAndKeepsAudibleOnes() {
        short[] high = tone(36000, 96000, 2000);
        short[] low = tone(1000, 96000, 2000);
        new NativePcm16LowPass(96000, 48000).process(high, 0, 2000);
        new NativePcm16LowPass(96000, 48000).process(low, 0, 2000);
        assertTrue("alias peak " + settledPeak(high), settledPeak(high) < 100);
        assertTrue("passband peak " + settledPeak(low), settledPeak(low) > 9800);
    }

    @Test
    public void blockBoundariesDoNotChangeTheResult() {
        short[] whole = tone(5000, 48000, 1000);
        short[] chunked = whole.clone();
        new NativePcm16LowPass(48000, 44100).process(whole, 0, 1000);
        NativePcm16LowPass filter = new NativePcm16LowPass(48000, 44100);
        for (int offset = 0; offset < 1000; offset += 37) {
            filter.process(chunked, offset, Math.min(37, 1000 - offset));
        }
        assertArrayEquals(whole, chunked);
    }

    @Test
    public void rejectsInputRatesBelowSupportedRange() {
        try {
            new NativePcm16LowPass(4000, 8000);
            throw new AssertionError("Expected unsupported input rate to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("downsampling"));
        }
    }
}
