package com.fer.vanguardcut;

/**
 * Stateful linear resampler for interleaved stereo PCM16.
 *
 * The caller must retain the unconsumed input suffix and prepend it to the
 * next decoded block. A two-element counts array receives consumed input
 * frames at index 0 and produced output frames at index 1. This allows bounded
 * output buffers without dropping source samples at block boundaries.
 */
public final class NativePcm16Resampler {
    private final int inputSampleRate;
    private final int outputSampleRate;
    private long totalInputFramesConsumed;
    private long nextOutputPositionNumerator;
    private short previousLeft;
    private short previousRight;
    private boolean hasPrevious;

    public NativePcm16Resampler(int inputSampleRate, int outputSampleRate) {
        validateRate(inputSampleRate);
        validateRate(outputSampleRate);
        this.inputSampleRate = inputSampleRate;
        this.outputSampleRate = outputSampleRate;
    }

    public synchronized void reset() {
        totalInputFramesConsumed = 0L;
        nextOutputPositionNumerator = 0L;
        previousLeft = 0;
        previousRight = 0;
        hasPrevious = false;
    }

    /**
     * Resamples a bounded input prefix. counts[0] is the number of input frames
     * the caller may discard; counts[1] is the number of output frames written.
     */
    public synchronized void process(short[] inputStereo, int inputOffsetFrames,
                                      int inputFrameCount, short[] outputStereo,
                                      int outputOffsetFrames, int maxOutputFrames,
                                      int[] counts) {
        process(inputStereo, inputOffsetFrames, inputFrameCount, outputStereo,
            outputOffsetFrames, maxOutputFrames, false, counts);
    }

    /**
     * Finalizes the current input block when endOfInput is true. Fractional
     * output positions beyond the last source frame use endpoint extension,
     * ensuring the final partial interpolation interval is not silently lost.
     */
    public synchronized void process(short[] inputStereo, int inputOffsetFrames,
                                      int inputFrameCount, short[] outputStereo,
                                      int outputOffsetFrames, int maxOutputFrames,
                                      boolean endOfInput, int[] counts) {
        if (inputStereo == null || outputStereo == null || counts == null || counts.length < 2 ||
            inputOffsetFrames < 0 || inputFrameCount < 0 ||
            outputOffsetFrames < 0 || maxOutputFrames < 0 ||
            ((long) inputOffsetFrames + inputFrameCount) * 2L > inputStereo.length ||
            ((long) outputOffsetFrames + maxOutputFrames) * 2L > outputStereo.length) {
            throw new IllegalArgumentException("Resampler input, output, or count range is invalid.");
        }
        long blockStart = totalInputFramesConsumed;
        long blockEnd = Math.addExact(blockStart, inputFrameCount);
        int produced = 0;

        while (produced < maxOutputFrames) {
            long sourceIndex = nextOutputPositionNumerator / outputSampleRate;
            long fraction = nextOutputPositionNumerator % outputSampleRate;
            if (sourceIndex < blockStart - (hasPrevious ? 1L : 0L) || sourceIndex >= blockEnd) {
                break;
            }
            long nextSourceIndex = fraction == 0L ? sourceIndex : sourceIndex + 1L;
            if (nextSourceIndex >= blockEnd && !endOfInput) break;
            if (nextSourceIndex >= blockEnd) nextSourceIndex = blockEnd - 1L;

            short leftA = sampleAt(inputStereo, inputOffsetFrames, blockStart, sourceIndex, true);
            short rightA = sampleAt(inputStereo, inputOffsetFrames, blockStart, sourceIndex, false);
            short left;
            short right;
            if (fraction == 0L) {
                left = leftA;
                right = rightA;
            } else {
                short leftB = sampleAt(inputStereo, inputOffsetFrames, blockStart, nextSourceIndex, true);
                short rightB = sampleAt(inputStereo, inputOffsetFrames, blockStart, nextSourceIndex, false);
                left = interpolate(leftA, leftB, fraction, outputSampleRate);
                right = interpolate(rightA, rightB, fraction, outputSampleRate);
            }

            int outputIndex = (outputOffsetFrames + produced) * 2;
            outputStereo[outputIndex] = left;
            outputStereo[outputIndex + 1] = right;
            produced++;
            nextOutputPositionNumerator = Math.addExact(
                nextOutputPositionNumerator, inputSampleRate
            );
        }

        long nextSourceIndex = nextOutputPositionNumerator / outputSampleRate;
        long consumable = Math.max(0L, nextSourceIndex - blockStart);
        boolean endFlushed = endOfInput &&
            nextOutputPositionNumerator / outputSampleRate >= blockEnd;
        int consumed = endFlushed ? inputFrameCount :
            (int) Math.min(inputFrameCount, consumable);
        if (consumed > 0) {
            int previousIndex = (inputOffsetFrames + consumed - 1) * 2;
            previousLeft = inputStereo[previousIndex];
            previousRight = inputStereo[previousIndex + 1];
            hasPrevious = true;
            totalInputFramesConsumed = Math.addExact(totalInputFramesConsumed, consumed);
        }
        counts[0] = consumed;
        counts[1] = produced;
    }

    private short sampleAt(short[] input, int inputOffsetFrames, long blockStart,
                           long absoluteFrame, boolean leftChannel) {
        if (absoluteFrame == blockStart - 1L && hasPrevious) {
            return leftChannel ? previousLeft : previousRight;
        }
        int index = (inputOffsetFrames + (int) (absoluteFrame - blockStart)) * 2;
        return input[index + (leftChannel ? 0 : 1)];
    }

    private static short interpolate(short first, short second, long numerator, int denominator) {
        double fraction = numerator / (double) denominator;
        long value = Math.round(first + (second - first) * fraction);
        return (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, value));
    }

    private static void validateRate(int sampleRate) {
        if (sampleRate < 8000 || sampleRate > 192000) {
            throw new IllegalArgumentException("Resampler sample rates must be between 8 and 192 kHz.");
        }
    }
}
