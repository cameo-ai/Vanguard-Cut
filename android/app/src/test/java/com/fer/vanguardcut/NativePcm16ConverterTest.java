package com.fer.vanguardcut;

import android.media.AudioFormat;

import org.junit.Test;

import java.nio.ByteBuffer;

import static org.junit.Assert.*;

public class NativePcm16ConverterTest {
    @Test
    public void convertsMonoPcm16ToDuplicatedStereoWithoutMutatingSourcePosition() {
        ByteBuffer source = ByteBuffer.wrap(new byte[] {99, 0, 0, 0, (byte) 0x80, 77});
        source.position(1);
        short[] output = new short[4];

        int frames = NativePcm16Converter.convertToStereo(
            source, 1, 4, 1, AudioFormat.ENCODING_PCM_16BIT, output, 0, 2
        );

        assertEquals(2, frames);
        assertArrayEquals(new short[] {0, 0, Short.MIN_VALUE, Short.MIN_VALUE}, output);
        assertEquals(1, source.position());
    }

    @Test
    public void convertsStereoPcm8ToSignedPcm16() {
        ByteBuffer source = ByteBuffer.wrap(new byte[] {0, (byte) 128, (byte) 255, 127});
        short[] output = new short[4];

        int frames = NativePcm16Converter.convertToStereo(
            source, 0, 4, 2, AudioFormat.ENCODING_PCM_8BIT, output, 0, 2
        );

        assertEquals(2, frames);
        assertArrayEquals(new short[] {-32768, 0, 32512, -256}, output);
    }

    @Test
    public void convertsFloatPcmClampingNonFiniteAndOutOfRangeSamples() {
        ByteBuffer source = ByteBuffer.allocate(16).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        source.putFloat(0, -1.0f);
        source.putFloat(4, 1.0f);
        source.putFloat(8, Float.NaN);
        source.putFloat(12, 2.0f);
        short[] output = new short[4];

        int frames = NativePcm16Converter.convertToStereo(
            source, 0, 16, 2, AudioFormat.ENCODING_PCM_FLOAT, output, 0, 2
        );

        assertEquals(2, frames);
        assertArrayEquals(new short[] {-32768, 32767, 0, 32767}, output);
    }

    @Test
    public void conversionHonorsDestinationOffsetAndFrameLimit() {
        ByteBuffer source = ByteBuffer.wrap(new byte[] {1, 0, 2, 0, 3, 0, 4, 0});
        short[] output = new short[6];

        int frames = NativePcm16Converter.convertToStereo(
            source, 0, 8, 1, AudioFormat.ENCODING_PCM_16BIT, output, 1, 1
        );

        assertEquals(1, frames);
        assertArrayEquals(new short[] {0, 0, 1, 1, 0, 0}, output);
    }

    @Test
    public void rejectsMisalignedAndOutOfRangePcm() {
        short[] output = new short[4];
        try {
            NativePcm16Converter.convertToStereo(
                ByteBuffer.wrap(new byte[] {1, 2, 3}), 0, 3, 1,
                AudioFormat.ENCODING_PCM_16BIT, output, 0, 2
            );
            fail("Expected partial PCM frame to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("aligned"));
        }

        try {
            NativePcm16Converter.convertToStereo(
                ByteBuffer.wrap(new byte[] {1, 2}), 1, 2, 1,
                AudioFormat.ENCODING_PCM_16BIT, output, 0, 2
            );
            fail("Expected invalid source range to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("source buffer"));
        }
    }
}
