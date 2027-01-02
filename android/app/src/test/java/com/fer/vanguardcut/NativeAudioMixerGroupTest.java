package com.fer.vanguardcut;

import org.junit.Test;

import android.media.AudioFormat;
import java.nio.ByteBuffer;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.*;

public class NativeAudioMixerGroupTest {
    private static final class SilentOutput implements NativeAudioMixerOutput.PcmOutput {
        @Override public void play() {}
        @Override public void pause() {}
        @Override public void flush() {}
        @Override public void release() {}
        @Override public int write(short[] samples, int offset, int count) { return count; }
    }

    @Test
    public void assignsOneStableLanePerDecoderSession() {
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(
            48000, 3, 64, 16, new SilentOutput()
        );
        try {
            int first = group.registerSession("decoder-a");
            int second = group.registerSession("decoder-b");
            assertEquals(0, first);
            assertEquals(1, second);
            assertEquals(first, group.registerSession("decoder-a"));
            assertEquals(first, group.getTrackIndex("decoder-a"));
            assertEquals(second, group.getTrackIndex("decoder-b"));
        } finally {
            group.release();
        }
    }

    @Test
    public void refusesToReuseEndedLaneWhileGroupMayStillBeDraining() {
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(
            48000, 3, 64, 16, new SilentOutput()
        );
        try {
            assertEquals(0, group.registerSession("decoder-a"));
            assertEquals(1, group.registerSession("decoder-b"));
            group.endSession("decoder-a");
            assertEquals(2, group.registerSession("decoder-c"));
            try {
                group.registerSession("decoder-d");
                fail("An ended lane must remain reserved until group teardown.");
            } catch (IllegalStateException expected) {
                assertTrue(expected.getMessage().contains("no free decoder tracks"));
            }
        } finally {
            group.release();
        }
    }

    @Test
    public void rejectsInvalidRegistrationAndUseAfterRelease() {
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(
            48000, 1, 64, 16, new SilentOutput()
        );
        try {
            try {
                group.registerSession(" ");
                fail("Blank decoder IDs must be rejected.");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("session ID"));
            }
            group.registerSession("decoder-a");
        } finally {
            group.release();
        }
        try {
            group.registerSession("decoder-b");
            fail("Released mixer groups must reject new sessions.");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("released"));
        }
    }

    @Test
    public void twoDecoderSessionsCanFeedOneSharedPcmOutput() throws Exception {
        final CountDownLatch wrote = new CountDownLatch(1);
        final java.util.List<Short> captured = java.util.Collections.synchronizedList(new java.util.ArrayList<>());
        NativeAudioMixerOutput.PcmOutput output = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public void release() {}
            @Override public int write(short[] samples, int offset, int count) {
                for (int i = 0; i < count; i++) captured.add(samples[offset + i]);
                wrote.countDown();
                return count;
            }
        };
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(48000, 2, 8, 2, output);
        short[] scratch = new short[2];
        try {
            group.registerSession("decoder-a");
            group.registerSession("decoder-b");
            assertEquals(1, group.enqueueDecodedPcm(
                "decoder-a", 0L, ByteBuffer.wrap(new byte[] {(byte) 0xe8, 0x03}),
                0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
            ));
            assertEquals(1, group.enqueueDecodedPcm(
                "decoder-b", 0L, ByteBuffer.wrap(new byte[] {(byte) 0xd0, 0x07}),
                0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
            ));
            group.start();
            assertTrue("shared output did not receive mixed PCM", wrote.await(2, TimeUnit.SECONDS));
            assertEquals(2, captured.size());
            assertEquals(3000, (int) captured.get(0));
            assertEquals(3000, (int) captured.get(1));
        } finally {
            group.release();
        }
    }


    @Test
    public void inactiveTrackDoesNotContributeToSharedOutput() throws Exception {
        final CountDownLatch wrote = new CountDownLatch(1);
        final java.util.List<Short> captured = java.util.Collections.synchronizedList(new java.util.ArrayList<>());
        NativeAudioMixerOutput.PcmOutput output = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public void release() {}
            @Override public int write(short[] samples, int offset, int count) {
                for (int i = 0; i < count; i++) captured.add(samples[offset + i]);
                wrote.countDown();
                return count;
            }
        };
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(48000, 2, 8, 2, output);
        short[] scratch = new short[2];
        try {
            assertEquals(2, group.getTrackCount());
            group.registerSession("decoder-a");
            group.registerSession("decoder-b");
            group.setTrackActive("decoder-a", false);
            assertEquals(1, group.enqueueDecodedPcm(
                "decoder-a", 0L, ByteBuffer.wrap(new byte[] {(byte) 0xe8, 0x03}),
                0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
            ));
            assertEquals(1, group.enqueueDecodedPcm(
                "decoder-b", 0L, ByteBuffer.wrap(new byte[] {(byte) 0xd0, 0x07}),
                0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
            ));
            group.start();
            assertTrue("shared output did not receive active track PCM", wrote.await(2, TimeUnit.SECONDS));
            assertEquals(2, captured.size());
            assertEquals(2000, (int) captured.get(0));
            assertEquals(2000, (int) captured.get(1));
        } finally {
            group.release();
        }
    }

    @Test
    public void acceptsPcmUsingPresentationTimestampAndClipPlacement() throws Exception {
        final CountDownLatch wrote = new CountDownLatch(1);
        final java.util.List<Short> captured = java.util.Collections.synchronizedList(new java.util.ArrayList<>());
        NativeAudioMixerOutput.PcmOutput output = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public void release() {}
            @Override public int write(short[] samples, int offset, int count) {
                for (int i = 0; i < count; i++) captured.add(samples[offset + i]);
                wrote.countDown();
                return count;
            }
        };
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(8000, 1, 8, 2, output);
        short[] scratch = new short[2];
        try {
            group.registerSession("decoder-a");
            assertEquals(1, group.enqueueDecodedPcmAtTimestamp(
                "decoder-a", 10_000_125L, 10_000_000L, 0L,
                ByteBuffer.wrap(new byte[] {(byte) 0xe8, 0x03}),
                0, 2, 8000, 1, AudioFormat.ENCODING_PCM_16BIT,
                scratch, 0, 1
            ));
            group.start();
            assertTrue("timestamp-aligned PCM did not reach shared output", wrote.await(2, TimeUnit.SECONDS));
            assertEquals(4, captured.size());
            assertEquals(0, (int) captured.get(0));
            assertEquals(0, (int) captured.get(1));
            assertEquals(1000, (int) captured.get(2));
            assertEquals(1000, (int) captured.get(3));
        } finally {
            group.release();
        }
    }


    @Test
    public void alignsTwoSessionsWithDifferentPtsAndClipOriginsOnOneTimeline() throws Exception {
        final CountDownLatch wrote = new CountDownLatch(1);
        final java.util.List<Short> captured = java.util.Collections.synchronizedList(new java.util.ArrayList<>());
        NativeAudioMixerOutput.PcmOutput output = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public void release() {}
            @Override public int write(short[] samples, int offset, int count) {
                for (int i = 0; i < count; i++) captured.add(samples[offset + i]);
                wrote.countDown();
                return count;
            }
        };
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(8000, 2, 8, 2, output);
        short[] scratch = new short[2];
        try {
            group.registerSession("decoder-a");
            group.registerSession("decoder-b");
            assertEquals(1, group.enqueueDecodedPcmAtTimestamp(
                "decoder-a", 10_000_125L, 10_000_000L, 0L,
                ByteBuffer.wrap(new byte[] {(byte) 0xe8, 0x03}),
                0, 2, 8000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
            ));
            assertEquals(1, group.enqueueDecodedPcmAtTimestamp(
                "decoder-b", 20_000_000L, 20_000_000L, 1L,
                ByteBuffer.wrap(new byte[] {(byte) 0xd0, 0x07}),
                0, 2, 8000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
            ));
            group.start();
            assertTrue("aligned sessions did not reach shared output", wrote.await(2, TimeUnit.SECONDS));
            assertEquals(4, captured.size());
            assertEquals(0, (int) captured.get(0));
            assertEquals(0, (int) captured.get(1));
            assertEquals(3000, (int) captured.get(2));
            assertEquals(3000, (int) captured.get(3));
        } finally {
            group.release();
        }
    }


    @Test
    public void endedSessionCannotEnqueueMorePcm() {
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(
            48000, 1, 64, 16, new SilentOutput()
        );
        short[] scratch = new short[2];
        try {
            group.registerSession("decoder-a");
            group.endSession("decoder-a");
            try {
                group.enqueueDecodedPcm(
                    "decoder-a", 0L, ByteBuffer.wrap(new byte[] {0, 0}),
                    0, 2, 48000, 1, AudioFormat.ENCODING_PCM_16BIT, scratch, 0, 1
                );
                fail("An ended decoder session must not enqueue additional PCM.");
            } catch (IllegalStateException expected) {
                assertTrue(expected.getMessage().contains("not registered"));
            }
        } finally {
            group.release();
        }
    }


    @Test
    public void releasesTheSingleSharedOutputExactlyOnce() {
        final java.util.concurrent.atomic.AtomicInteger releaseCount =
            new java.util.concurrent.atomic.AtomicInteger();
        NativeAudioMixerOutput.PcmOutput output = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public void release() { releaseCount.incrementAndGet(); }
            @Override public int write(short[] samples, int offset, int count) { return count; }
        };
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(48000, 2, 64, 16, output);
        group.registerSession("decoder-a");
        group.registerSession("decoder-b");

        group.release();
        group.release();

        assertEquals("one group must own and release exactly one PCM output", 1, releaseCount.get());
    }

    @Test
    public void lifecycleOperationsRejectUseAfterRelease() {
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(
            48000, 1, 64, 16, new SilentOutput()
        );
        group.release();
        try {
            group.start();
            fail("A released mixer group must not restart its coordinator.");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("released"));
        }
        try {
            group.getTrackCount();
            fail("A released mixer group must not expose active track state.");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("released"));
        }
    }


    @Test
    public void concurrentGroupStartAndReleaseCompletesWithSingleOutputRelease() throws Exception {
        final java.util.concurrent.atomic.AtomicInteger releaseCount =
            new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.CountDownLatch startGate =
            new java.util.concurrent.CountDownLatch(1);
        final java.util.concurrent.CountDownLatch finished =
            new java.util.concurrent.CountDownLatch(2);
        final java.util.concurrent.atomic.AtomicReference<Throwable> unexpected =
            new java.util.concurrent.atomic.AtomicReference<>();
        NativeAudioMixerOutput.PcmOutput output = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public void release() { releaseCount.incrementAndGet(); }
            @Override public int write(short[] samples, int offset, int count) { return count; }
        };
        final NativeAudioMixerGroup group = new NativeAudioMixerGroup(48000, 1, 64, 16, output);
        Thread starter = new Thread(() -> {
            try {
                startGate.await();
                try { group.start(); } catch (IllegalStateException expectedAfterRelease) {
                    if (!expectedAfterRelease.getMessage().contains("released")) throw expectedAfterRelease;
                }
            } catch (Throwable error) {
                unexpected.compareAndSet(null, error);
            } finally {
                finished.countDown();
            }
        });
        Thread releaser = new Thread(() -> {
            try {
                startGate.await();
                group.release();
            } catch (Throwable error) {
                unexpected.compareAndSet(null, error);
            } finally {
                finished.countDown();
            }
        });
        try {
            starter.start();
            releaser.start();
            startGate.countDown();
            assertTrue("concurrent lifecycle operations did not finish",
                finished.await(2, TimeUnit.SECONDS));
            if (unexpected.get() != null) throw new AssertionError(unexpected.get());
            assertEquals("the group must release its single output once", 1, releaseCount.get());
            try {
                group.start();
                fail("a released group must not restart");
            } catch (IllegalStateException expected) {
                assertTrue(expected.getMessage().contains("released"));
            }
        } finally {
            group.release();
        }
    }

}
