package com.fer.vanguardcut;

import org.junit.Test;

import static org.junit.Assert.*;

public class NativePcm16ResamplerTest {
    @Test
    public void equalSampleRatesPreserveEveryStereoFrame() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(48000, 48000);
        short[] input = new short[] {10, -10, 20, -20, 30, -30};
        short[] output = new short[6];
        int[] counts = new int[2];

        resampler.process(input, 0, 3, output, 0, 3, counts);

        assertArrayEquals(new int[] {3, 3}, counts);
        assertArrayEquals(input, output);
    }

    @Test
    public void upsamplesWithLinearInterpolationAcrossBlockBoundary() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(24000, 48000);
        short[] firstInput = new short[] {0, 0, 1000, 1000, 2000, 2000};
        short[] firstOutput = new short[12];
        int[] counts = new int[2];

        resampler.process(firstInput, 0, 3, firstOutput, 0, 6, counts);

        assertArrayEquals(new int[] {2, 5}, counts);
        assertArrayEquals(new short[] {0, 0, 500, 500, 1000, 1000, 1500, 1500, 2000, 2000, 0, 0}, firstOutput);

        // The caller retains the unconsumed last frame and appends the next decoder frame.
        short[] nextInput = new short[] {2000, 2000, 3000, 3000};
        short[] nextOutput = new short[4];
        resampler.process(nextInput, 0, 2, nextOutput, 0, 2, counts);

        assertArrayEquals(new int[] {1, 2}, counts);
        assertArrayEquals(new short[] {2500, 2500, 3000, 3000}, nextOutput);
    }

    @Test
    public void flushesFinalFractionalIntervalAtEndOfInput() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(24000, 48000);
        short[] input = new short[] {0, 0, 1000, 1000, 2000, 2000};
        short[] output = new short[12];
        int[] counts = new int[2];

        resampler.process(input, 0, 3, output, 0, 6, true, counts);

        assertArrayEquals(new int[] {3, 6}, counts);
        assertArrayEquals(
            new short[] {0, 0, 500, 500, 1000, 1000, 1500, 1500, 2000, 2000, 2000, 2000},
            output
        );
    }

    @Test
    public void finalFlushCanBeDrainedAcrossBoundedOutputBuffersWithoutLosingInput() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(24000, 48000);
        short[] input = new short[] {0, 0, 1000, 1000, 2000, 2000};
        short[] output = new short[12];
        int[] counts = new int[2];

        // The first bounded call cannot finish the stream and must retain its suffix.
        resampler.process(input, 0, 3, output, 0, 2, true, counts);
        assertArrayEquals(new int[] {1, 2}, counts);
        assertArrayEquals(new short[] {0, 0, 500, 500}, new short[] {
            output[0], output[1], output[2], output[3]
        });

        // Continue with exactly the unconsumed suffix. The final endpoint is emitted once.
        resampler.process(input, counts[0], 3 - counts[0], output, 2, 4, true, counts);
        assertArrayEquals(new int[] {1, 4}, counts);
        assertArrayEquals(new short[] {
            1000, 1000, 1500, 1500, 2000, 2000, 2000, 2000
        }, new short[] {
            output[4], output[5], output[6], output[7],
            output[8], output[9], output[10], output[11]
        });

        // The caller retains the final source frame until the resampler reports it consumed.
        resampler.process(input, 2, 1, output, 6, 2, true, counts);
        assertArrayEquals(new int[] {1, 0}, counts);
    }

    @Test
    public void endOfInputDoesNotConsumeFramesWhenOutputBufferIsFullBeforeTheirUse() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(24000, 48000);
        short[] input = new short[] {10, 10, 20, 20, 30, 30};
        short[] output = new short[2];
        int[] counts = new int[2];

        resampler.process(input, 0, 3, output, 0, 1, true, counts);

        assertArrayEquals(new int[] {0, 1}, counts);
        assertArrayEquals(new short[] {10, 10}, output);
    }

    @Test
    public void downsamplesWithoutInventingFrames() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(48000, 24000);
        short[] input = new short[] {0, 0, 1000, 1000, 2000, 2000, 3000, 3000};
        short[] output = new short[8];
        int[] counts = new int[2];

        resampler.process(input, 0, 4, output, 0, 4, counts);

        assertArrayEquals(new int[] {4, 2}, counts);
        assertArrayEquals(new short[] {0, 0, 2000, 2000, 0, 0, 0, 0}, output);
    }

    @Test
    public void boundedOutputLeavesInputSuffixForTheNextCall() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(48000, 48000);
        short[] input = new short[] {1, 1, 2, 2, 3, 3, 4, 4};
        short[] firstOutput = new short[4];
        short[] secondOutput = new short[4];
        int[] counts = new int[2];

        resampler.process(input, 0, 4, firstOutput, 0, 2, counts);
        assertArrayEquals(new int[] {2, 2}, counts);
        assertArrayEquals(new short[] {1, 1, 2, 2}, firstOutput);

        resampler.process(input, 2, 2, secondOutput, 0, 2, counts);
        assertArrayEquals(new int[] {2, 2}, counts);
        assertArrayEquals(new short[] {3, 3, 4, 4}, secondOutput);
    }

    @Test
    public void resetStartsTheResamplingClockAtTheFirstInputFrame() {
        NativePcm16Resampler resampler = new NativePcm16Resampler(48000, 48000);
        short[] input = new short[] {1, 1, 2, 2};
        short[] output = new short[2];
        int[] counts = new int[2];

        resampler.process(input, 0, 1, output, 0, 1, counts);
        assertArrayEquals(new int[] {1, 1}, counts);

        resampler.reset();
        resampler.process(input, 1, 1, output, 0, 1, counts);
        assertArrayEquals(new int[] {1, 1}, counts);
        assertArrayEquals(new short[] {2, 2}, output);
    }

    @Test
    public void rejectsInvalidRatesAndBufferRanges() {
        try {
            new NativePcm16Resampler(1000, 48000);
            fail("Expected invalid input sample rate to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("sample rates"));
        }

        try {
            new NativePcm16Resampler(48000, 48000).process(
                new short[2], 0, 2, new short[2], 0, 1, new int[2]
            );
            fail("Expected an invalid input range to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("range"));
        }
    }
}
