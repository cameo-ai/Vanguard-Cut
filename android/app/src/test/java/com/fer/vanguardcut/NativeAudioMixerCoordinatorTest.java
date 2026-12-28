package com.fer.vanguardcut;

import android.media.AudioFormat;

import org.junit.Test;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.*;

public class NativeAudioMixerCoordinatorTest {
    private static final class FakePcmOutput implements NativeAudioMixerOutput.PcmOutput {
        final CountDownLatch wrote = new CountDownLatch(1);
        final CountDownLatch secondWrite = new CountDownLatch(1);
        final List<Short> samples = new ArrayList<>();
        private int writeCalls;

        @Override public void play() {}
        @Override public void pause() {}
        @Override public void flush() {}
        @Override public void release() {}

        @Override
        public synchronized int write(short[] source, int offset, int count) {
            for (int i = 0; i < count; i++) samples.add(source[offset + i]);
            writeCalls++;
            wrote.countDown();
            if (writeCalls >= 2) secondWrite.countDown();
            return count;
        }

        synchronized short[] snapshot() {
            short[] result = new short[samples.size()];
            for (int i = 0; i < samples.size(); i++) result[i] = samples.get(i);
            return result;
        }
    }

    @Test
    public void convertsAndMixesDecodedMonoAndStereoPcmThroughOneOutput() throws Exception {
        FakePcmOutput fake = new FakePcmOutput();
        NativeAudioMixerCoordinator coordinator = new NativeAudioMixerCoordinator(
            48000, 2, 8, 2, fake
        );
        short[] scratch = new short[4];
        try {
            ByteBuffer mono = ByteBuffer.wrap(new byte[] {(byte) 0xe8, 0x03});
            ByteBuffer stereo = ByteBuffer.wrap(new byte[] {(byte) 0xd0, 0x07, (byte) 0xd0, 0x07});

            assertEquals(1, coordinator.enqueueDecodedPcm(
                0, 0L, mono, 0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT,
                scratch, 0, 2
            ));
            assertEquals(1, coordinator.enqueueDecodedPcm(
                1, 0L, stereo, 0, 4, 48000, 2, AudioFormat.ENCODING_PCM_16BIT,
                scratch, 0, 2
            ));

            coordinator.start();
            assertTrue(fake.wrote.await(2, TimeUnit.SECONDS));
            assertArrayEquals(new short[] {3000, 3000}, fake.snapshot());
        } finally {
            coordinator.release();
        }
    }

    @Test
    public void preservesUnacceptedDecodedFramesForCallerRetry() throws Exception {
        FakePcmOutput fake = new FakePcmOutput();
        NativeAudioMixerCoordinator coordinator = new NativeAudioMixerCoordinator(
            48000, 1, 2, 2, fake
        );
        short[] scratch = new short[6];
        ByteBuffer pcm = ByteBuffer.wrap(new byte[] {
            1, 0, 2, 0, 3, 0
        });
        try {
            assertEquals(2, coordinator.enqueueDecodedPcm(
                0, 0L, pcm, 0, 6, 48000, 1, AudioFormat.ENCODING_PCM_16BIT,
                scratch, 0, 3
            ));
            coordinator.start();
            assertTrue("first bounded queue block was not drained", fake.wrote.await(2, TimeUnit.SECONDS));
            assertEquals(1, coordinator.enqueueDecodedPcm(
                0, 2L, pcm, 4, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT,
                scratch, 0, 1
            ));
            assertTrue("retried frame was not drained", fake.secondWrite.await(2, TimeUnit.SECONDS));
            assertArrayEquals("backpressure retry must preserve every source frame exactly once",
                new short[] {1, 1, 2, 2, 3, 3}, fake.snapshot());
        } finally {
            coordinator.release();
        }
    }

    @Test
    public void mapsMediaCodecPresentationTimestampIntoSharedTimelineFrames() throws Exception {
        FakePcmOutput fake = new FakePcmOutput();
        NativeAudioMixerCoordinator coordinator = new NativeAudioMixerCoordinator(
            48000, 1, 4, 2, fake
        );
        short[] scratch = new short[2];
        try {
            ByteBuffer pcm = ByteBuffer.wrap(new byte[] {0x34, 0x12});
            assertEquals(1, coordinator.enqueueDecodedPcmAtTimestamp(
                0, 1_000_021L, 1_000_000L, 0L,
                pcm, 0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT,
                scratch, 0, 1
            ));

            coordinator.start();
            assertTrue("timestamp-aligned PCM was not written", fake.wrote.await(2, TimeUnit.SECONDS));
            assertArrayEquals("one frame of timeline silence must precede the decoded frame",
                new short[] {0, 0, 0x1234, 0x1234}, fake.snapshot());
        } finally {
            coordinator.release();
        }
    }

    @Test
    public void rejectsSampleRateMismatchUntilResamplingIsAvailable() {
        FakePcmOutput fake = new FakePcmOutput();
        NativeAudioMixerCoordinator coordinator = new NativeAudioMixerCoordinator(
            48000, 1, 2, 2, fake
        );
        try {
            try {
                coordinator.enqueueDecodedPcm(
                    0, 0L, ByteBuffer.wrap(new byte[] {0, 0}), 0, 2,
                    44100, 1, AudioFormat.ENCODING_PCM_16BIT,
                    new short[2], 0, 1
                );
                fail("Expected source sample-rate mismatch to be rejected.");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("sample rate"));
            }
        } finally {
            coordinator.release();
        }
    }
}
