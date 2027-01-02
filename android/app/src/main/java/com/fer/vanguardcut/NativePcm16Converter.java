package com.fer.vanguardcut;

import android.media.AudioFormat;

import java.nio.ByteBuffer;

/**
 * Converts MediaCodec interleaved mono/stereo PCM into the mixer's canonical
 * stereo PCM16 format. Android PCM samples are little-endian on supported
 * Android ABIs. Conversion is bounded by the caller-provided destination.
 */
public final class NativePcm16Converter {
    private NativePcm16Converter() {}

    public static int convertToStereo(ByteBuffer source, int offsetBytes, int sizeBytes,
                                      int channelCount, int encoding,
                                      short[] destination, int destinationOffsetFrames,
                                      int maxFrames) {
        if (source == null || destination == null) {
            throw new IllegalArgumentException("PCM source and destination must not be null.");
        }
        if (channelCount != 1 && channelCount != 2) {
            throw new IllegalArgumentException("Only mono and stereo PCM are supported.");
        }
        if (offsetBytes < 0 || sizeBytes < 0 ||
            (long) offsetBytes + sizeBytes > source.limit()) {
            throw new IllegalArgumentException("PCM byte range is outside the source buffer.");
        }
        if (destinationOffsetFrames < 0 || maxFrames < 0) {
            throw new IllegalArgumentException("PCM destination range must not be negative.");
        }

        final int bytesPerSample;
        if (encoding == AudioFormat.ENCODING_PCM_8BIT) {
            bytesPerSample = 1;
        } else if (encoding == AudioFormat.ENCODING_PCM_16BIT) {
            bytesPerSample = 2;
        } else if (encoding == AudioFormat.ENCODING_PCM_FLOAT) {
            bytesPerSample = 4;
        } else {
            throw new IllegalArgumentException("Unsupported decoded PCM encoding: " + encoding);
        }

        int bytesPerFrame = bytesPerSample * channelCount;
        if (sizeBytes % bytesPerFrame != 0) {
            throw new IllegalArgumentException("PCM byte count is not aligned to a complete audio frame.");
        }
        int frames = Math.min(sizeBytes / bytesPerFrame, maxFrames);
        if (((long) destinationOffsetFrames + frames) * 2L > destination.length) {
            throw new IllegalArgumentException("PCM destination does not have room for the converted frames.");
        }

        int cursor = offsetBytes;
        for (int frame = 0; frame < frames; frame++) {
            short left = readSample(source, cursor, encoding);
            cursor += bytesPerSample;
            short right = channelCount == 1 ? left : readSample(source, cursor, encoding);
            if (channelCount == 2) cursor += bytesPerSample;
            int destinationIndex = (destinationOffsetFrames + frame) * 2;
            destination[destinationIndex] = left;
            destination[destinationIndex + 1] = right;
        }
        return frames;
    }

    private static short readSample(ByteBuffer source, int offset, int encoding) {
        if (encoding == AudioFormat.ENCODING_PCM_8BIT) {
            return (short) (((source.get(offset) & 0xff) - 128) << 8);
        }
        if (encoding == AudioFormat.ENCODING_PCM_16BIT) {
            int low = source.get(offset) & 0xff;
            int high = source.get(offset + 1);
            return (short) ((high << 8) | low);
        }

        int bits = (source.get(offset) & 0xff) |
            ((source.get(offset + 1) & 0xff) << 8) |
            ((source.get(offset + 2) & 0xff) << 16) |
            ((source.get(offset + 3) & 0xff) << 24);
        float value = Float.intBitsToFloat(bits);
        if (Float.isNaN(value)) return 0;
        if (value >= 1f) return Short.MAX_VALUE;
        if (value <= -1f) return Short.MIN_VALUE;
        return (short) Math.round(value * (value < 0f ? 32768f : 32767f));
    }
}
