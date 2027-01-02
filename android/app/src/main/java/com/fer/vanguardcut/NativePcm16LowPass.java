package com.fer.vanguardcut;

/**
 * Streaming anti-alias filter for interleaved stereo PCM16. Run it before
 * NativePcm16Resampler when the output rate is lower than the input rate.
 *
 * The output lags the input by delayFrames(). The caller must drop that many
 * leading frames and feed that many silent frames at end of input.
 */
public final class NativePcm16LowPass {
    private static final int TAPS = 127;
    private final float[] coefficients = new float[TAPS];
    private final short[] history = new short[TAPS * 2];
    private int newest;

    public NativePcm16LowPass(int inputSampleRate, int outputSampleRate) {
        if (inputSampleRate < 8000 || inputSampleRate > 192000 ||
            outputSampleRate < 8000 || outputSampleRate >= inputSampleRate) {
            throw new IllegalArgumentException("Low-pass is only for downsampling between 8 and 192 kHz.");
        }
        // Windowed sinc with its cutoff slightly below the output Nyquist frequency.
        double cutoff = 0.45 * outputSampleRate / inputSampleRate;
        double sum = 0;
        double[] taps = new double[TAPS];
        for (int i = 0; i < TAPS; i++) {
            int n = i - TAPS / 2;
            double sinc = n == 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n);
            double window = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (TAPS - 1))
                + 0.08 * Math.cos(4 * Math.PI * i / (TAPS - 1));
            taps[i] = sinc * window;
            sum += taps[i];
        }
        for (int i = 0; i < TAPS; i++) coefficients[i] = (float) (taps[i] / sum);
    }

    public int delayFrames() {
        return TAPS / 2;
    }

    public synchronized void reset() {
        java.util.Arrays.fill(history, (short) 0);
        newest = 0;
    }

    /** Filters frameCount frames in place. */
    public synchronized void process(short[] stereo, int offsetFrames, int frameCount) {
        if (stereo == null || offsetFrames < 0 || frameCount < 0 ||
            ((long) offsetFrames + frameCount) * 2L > stereo.length) {
            throw new IllegalArgumentException("Low-pass range is invalid.");
        }
        for (int frame = offsetFrames; frame < offsetFrames + frameCount; frame++) {
            newest = (newest + 1) % TAPS;
            history[newest * 2] = stereo[frame * 2];
            history[newest * 2 + 1] = stereo[frame * 2 + 1];
            float left = 0f;
            float right = 0f;
            int index = newest;
            for (int tap = 0; tap < TAPS; tap++) {
                left += coefficients[tap] * history[index * 2];
                right += coefficients[tap] * history[index * 2 + 1];
                index = index == 0 ? TAPS - 1 : index - 1;
            }
            stereo[frame * 2] = clamp(left);
            stereo[frame * 2 + 1] = clamp(right);
        }
    }

    private static short clamp(float value) {
        return (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, Math.round(value)));
    }
}
