package com.fer.vanguardcut;

import org.junit.Test;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static org.junit.Assert.*;

public class NativeAudioMixerOutputTest {
    private static final class FakePcmOutput implements NativeAudioMixerOutput.PcmOutput {
        final CountDownLatch wroteBlock = new CountDownLatch(1);
        final List<Short> samples = new ArrayList<>();
        final int maxSamplesPerWrite;
        boolean released;

        FakePcmOutput(int maxSamplesPerWrite) {
            this.maxSamplesPerWrite = maxSamplesPerWrite;
        }

        @Override public void play() {}
        @Override public void pause() {}
        @Override public void flush() {}

        @Override
        public synchronized int write(short[] source, int offset, int count) {
            int accepted = Math.min(count, maxSamplesPerWrite);
            for (int i = 0; i < accepted; i++) samples.add(source[offset + i]);
            if (samples.size() >= 4) wroteBlock.countDown();
            return accepted;
        }

        @Override public synchronized void release() { released = true; }

        synchronized short[] snapshot() {
            short[] result = new short[samples.size()];
            for (int i = 0; i < samples.size(); i++) result[i] = samples.get(i);
            return result;
        }
    }

    private static final class PauseGatePcmOutput implements NativeAudioMixerOutput.PcmOutput {
        final CountDownLatch firstWriteEntered = new CountDownLatch(1);
        final CountDownLatch pauseReleasedWrite = new CountDownLatch(1);
        final CountDownLatch secondWrite = new CountDownLatch(1);
        private int writes;

        @Override public void play() {}
        @Override public void pause() { pauseReleasedWrite.countDown(); }
        @Override public void flush() {}
        @Override public void release() {}

        @Override
        public synchronized int write(short[] source, int offset, int count) {
            writes++;
            if (writes == 1) {
                firstWriteEntered.countDown();
                try {
                    if (!pauseReleasedWrite.await(2, TimeUnit.SECONDS)) return 0;
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return 0;
                }
            } else {
                secondWrite.countDown();
            }
            return count;
        }
    }

    private static final class BlockingPcmOutput implements NativeAudioMixerOutput.PcmOutput {
        final CountDownLatch writeEntered = new CountDownLatch(1);
        final CountDownLatch pauseCalled = new CountDownLatch(1);

        @Override public void play() {}
        @Override public void pause() { pauseCalled.countDown(); }
        @Override public void flush() {}
        @Override public void release() {}

        @Override
        public int write(short[] source, int offset, int count) {
            writeEntered.countDown();
            try {
                if (!pauseCalled.await(2, TimeUnit.SECONDS)) return 0;
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return 0;
            }
            return 0;
        }
    }

    @Test
    public void concurrentReleaseCallsReleaseUnderlyingOutputOnlyOnce() throws Exception {
        final CountDownLatch pauseCalls = new CountDownLatch(2);
        final java.util.concurrent.atomic.AtomicInteger releaseCount =
            new java.util.concurrent.atomic.AtomicInteger();
        NativeAudioMixerOutput.PcmOutput fake = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {}
            @Override public void pause() {
                pauseCalls.countDown();
                try { pauseCalls.await(300, TimeUnit.MILLISECONDS); }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            }
            @Override public void flush() {}
            @Override public int write(short[] source, int offset, int count) { return count; }
            @Override public void release() { releaseCount.incrementAndGet(); }
        };
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 8, 2, fake);
        Thread first = new Thread(output::release, "mixer-release-a");
        Thread second = new Thread(output::release, "mixer-release-b");
        first.start();
        second.start();
        first.join(2000);
        second.join(2000);

        assertFalse("first release call did not finish", first.isAlive());
        assertFalse("second release call did not finish", second.isAlive());
        assertEquals("concurrent release must free the underlying output once", 1, releaseCount.get());
    }

    @Test
    public void concurrentStartAndReleaseCannotStartAnAlreadyReleasedOutput() throws Exception {
        final CountDownLatch startEnteredOutput = new CountDownLatch(1);
        final CountDownLatch releaseRequested = new CountDownLatch(1);
        final java.util.concurrent.atomic.AtomicInteger releaseCount =
            new java.util.concurrent.atomic.AtomicInteger();
        NativeAudioMixerOutput.PcmOutput fake = new NativeAudioMixerOutput.PcmOutput() {
            @Override public void play() {
                startEnteredOutput.countDown();
                try { releaseRequested.await(2, TimeUnit.SECONDS); }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            }
            @Override public void pause() {}
            @Override public void flush() {}
            @Override public int write(short[] source, int offset, int count) { return count; }
            @Override public void release() { releaseCount.incrementAndGet(); }
        };
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 8, 2, fake);
        Thread starter = new Thread(output::start, "mixer-start-race");
        Thread releaser = new Thread(() -> {
            try {
                if (!startEnteredOutput.await(2, TimeUnit.SECONDS)) return;
                releaseRequested.countDown();
                output.release();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        }, "mixer-release-race");
        starter.start();
        releaser.start();
        starter.join(3000);
        releaser.join(3000);

        assertFalse("start call did not finish", starter.isAlive());
        assertFalse("release call did not finish", releaser.isAlive());
        assertEquals("racing release must release the output once", 1, releaseCount.get());
        try {
            output.start();
            fail("A released output must not be restarted.");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("released"));
        }
    }

    @Test
    public void pauseStopsMixerFromConsumingFurtherQueuedBlocksUntilResume() throws Exception {
        PauseGatePcmOutput fake = new PauseGatePcmOutput();
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 8, 1, fake);
        try {
            assertEquals(2, output.enqueueFramesAt(
                0, 0L, new short[] {100, 100, 200, 200}, 0, 2
            ));
            output.start();
            assertTrue("worker did not enter first output write",
                fake.firstWriteEntered.await(2, TimeUnit.SECONDS));

            output.pause();

            assertFalse("worker consumed another block while paused",
                fake.secondWrite.await(100, TimeUnit.MILLISECONDS));
            output.resume();
            assertTrue("worker did not continue after resume",
                fake.secondWrite.await(2, TimeUnit.SECONDS));
        } finally {
            output.release();
        }
    }

    @Test
    public void writesMixedTracksThroughOneOutputEvenWhenWritesArePartial() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(2);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 2, 8, 2, fake);
        try {
            assertEquals(2, output.enqueueFramesAt(0, 0L, new short[] {1000, 1000, 2000, 2000}, 0, 2));
            assertEquals(2, output.enqueueFramesAt(1, 0L, new short[] {3000, 3000, 4000, 4000}, 0, 2));
            output.start();
            assertTrue(fake.wroteBlock.await(2, TimeUnit.SECONDS));
            assertArrayEquals(new short[] {4000, 4000, 6000, 6000}, fake.snapshot());
        } finally {
            output.release();
        }
        assertTrue(fake.released);
    }

    @Test
    public void stopUnblocksWorkerWhenPcmWriteIsWaitingForPause() throws Exception {
        BlockingPcmOutput fake = new BlockingPcmOutput();
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 8, 2, fake);
        try {
            assertEquals(2, output.enqueueFramesAt(0, 0L, new short[] {100, 100, 200, 200}, 0, 2));
            output.start();
            assertTrue("worker did not enter PCM write", fake.writeEntered.await(2, TimeUnit.SECONDS));

            output.stop();

            assertEquals("stop must signal pause before joining the worker",
                0L, fake.pauseCalled.getCount());
        } finally {
            output.release();
        }
    }

    @Test
    public void enqueueReportsBackpressureInsteadOfGrowingQueues() {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 2, 2, fake);
        try {
            assertEquals(2, output.enqueueFramesAt(0, 0L, new short[] {1, 2, 3, 4, 5, 6}, 0, 3));
            assertEquals(0, output.enqueueFramesAt(0, 2L, new short[] {7, 8}, 0, 1));
        } finally {
            output.release();
        }
    }

    @Test
    public void rejectsInvalidTrackAndSampleRate() {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 2, 2, fake);
        try {
            try {
                output.enqueueFramesAt(1, 0L, new short[] {1, 2}, 0, 1);
                fail("Expected invalid track index to be rejected.");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("Track"));
            }
        } finally {
            output.release();
        }
        try {
            new NativeAudioMixerOutput(1000, 1, 2, 2, fake);
            fail("Expected unsupported sample rate to be rejected.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("sample rate"));
        }
    }

    @Test
    public void timelineEnqueuePadsTrackGapsBeforeMixing() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 2, 8, 3, fake);
        try {
            assertEquals(1, output.enqueueFramesAt(0, 2L, new short[] {1000, 1000}, 0, 1));
            assertEquals(3, output.enqueueSilenceUntil(1, 3L));
            output.start();
            assertTrue(fake.wroteBlock.await(2, TimeUnit.SECONDS));
            assertArrayEquals(new short[] {0, 0, 0, 0, 1000, 1000}, fake.snapshot());
        } finally {
            output.release();
        }
    }

    @Test
    public void timelineEnqueueRejectsOverlappingOrOutOfOrderBlocks() {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 8, 2, fake);
        try {
            assertEquals(2, output.enqueueFramesAt(0, 0L, new short[] {10, 10, 20, 20}, 0, 2));
            try {
                output.enqueueFramesAt(0, 1L, new short[] {30, 30}, 0, 1);
                fail("Expected overlapping timeline data to be rejected.");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("overlap"));
            }
        } finally {
            output.release();
        }
    }

    @Test
    public void timelineResetMovesEveryProducerToTheSameAbsoluteFrame() {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 2, 8, 2, fake);
        try {
            output.resetTimeline(500L);
            assertEquals(1, output.enqueueFramesAt(0, 500L, new short[] {100, 100}, 0, 1));
            assertEquals(2, output.enqueueSilenceUntil(1, 502L));
            try {
                output.enqueueFramesAt(0, 499L, new short[] {200, 200}, 0, 1);
                fail("Expected a block before the reset cursor to be rejected.");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("overlap"));
            }
        } finally {
            output.release();
        }
    }


    @Test
    public void inactiveTrackDoesNotBlockSharedOutputWorker() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 2, 8, 2, fake);
        try {
            assertEquals(1, output.enqueueFramesAt(
                1, 0L, new short[] {9000, 9000}, 0, 1
            ));
            output.setTrackActive(1, false);
            assertEquals(2, output.enqueueFramesAt(
                0, 0L, new short[] {1000, 1000, 2000, 2000}, 0, 2
            ));

            output.start();

            assertTrue("inactive source blocked the shared output",
                fake.wroteBlock.await(2, TimeUnit.SECONDS));
            assertArrayEquals("inactive source must not leak buffered samples",
                new short[] {1000, 1000, 2000, 2000}, fake.snapshot());
        } finally {
            output.release();
        }
    }

    @Test
    public void reactivatedOutputTrackRequiresFreshPcmAtSharedCursor() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 2, 8, 2, fake);
        try {
            assertEquals(2, output.enqueueFramesAt(
                0, 0L, new short[] {1000, 1000, 2000, 2000}, 0, 2
            ));
            assertEquals(2, output.enqueueFramesAt(
                1, 0L, new short[] {9000, 9000, 9000, 9000}, 0, 2
            ));

            output.setTrackActive(1, false);
            output.setTrackActive(1, true);

            // The stale samples were cleared and the source cursor is reset.
            assertEquals(2, output.enqueueFramesAt(
                1, 0L, new short[] {500, 500, 500, 500}, 0, 2
            ));
            output.start();

            assertTrue("reactivated source did not reach the output",
                fake.wroteBlock.await(2, TimeUnit.SECONDS));
            assertArrayEquals(new short[] {1500, 1500, 2500, 2500}, fake.snapshot());
        } finally {
            output.release();
        }
    }

    @Test
    public void completedTrackDrainsTailWithoutBlockingLongerTrack() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 2, 8, 1, fake);
        try {
            assertEquals(1, output.enqueueFramesAt(
                0, 0L, new short[] {100, 100}, 0, 1
            ));
            assertEquals(2, output.enqueueFramesAt(
                1, 0L, new short[] {1000, 1000, 2000, 2000}, 0, 2
            ));
            output.setTrackEnded(0);
            output.start();

            assertTrue("completed track tail and remaining live track were not written",
                fake.wroteBlock.await(2, TimeUnit.SECONDS));
            assertArrayEquals(new short[] {1100, 1100, 2000, 2000}, fake.snapshot());
        } finally {
            output.release();
        }
    }

    @Test
    public void timestampedCoordinatorPreservesPtsGapsAsSilence() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(16);
        NativeAudioMixerCoordinator coordinator = new NativeAudioMixerCoordinator(
            48000, 1, 8, 4, fake
        );
        java.nio.ByteBuffer first = java.nio.ByteBuffer.wrap(new byte[] {100, 0});
        java.nio.ByteBuffer second = java.nio.ByteBuffer.wrap(new byte[] {(byte) 200, 0});
        short[] conversion = new short[8];
        try {
            assertEquals(1, coordinator.enqueueDecodedPcmAtTimestamp(
                0, 0L, 0L, 0L, first, 0, first.remaining(),
                48000, 1, android.media.AudioFormat.ENCODING_PCM_16BIT,
                conversion, 0, 4
            ));
            assertEquals(1, coordinator.enqueueDecodedPcmAtTimestamp(
                0, 63L, 0L, 0L, second, 0, second.remaining(),
                48000, 1, android.media.AudioFormat.ENCODING_PCM_16BIT,
                conversion, 0, 4
            ));
            coordinator.start();
            assertTrue("timestamped PCM did not reach the shared output",
                fake.wroteBlock.await(2, TimeUnit.SECONDS));
            assertArrayEquals(new short[] {
                100, 100, 0, 0, 0, 0, 200, 200
            }, fake.snapshot());
        } finally {
            coordinator.release();
        }
    }

    @Test
    public void timestampGapCanResumeAfterQueueBackpressure() throws Exception {
        FakePcmOutput fake = new FakePcmOutput(8);
        NativeAudioMixerOutput output = new NativeAudioMixerOutput(48000, 1, 2, 1, fake);
        try {
            assertEquals(0, output.enqueueFramesAt(
                0, 3L, new short[] {200, 200}, 0, 1
            ));
            output.start();

            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            int accepted = 0;
            while (accepted == 0 && System.nanoTime() < deadline) {
                accepted = output.enqueueFramesAt(
                    0, 3L, new short[] {200, 200}, 0, 1
                );
                if (accepted == 0) Thread.sleep(2L);
            }
            assertEquals("PCM block was not accepted after its timeline gap drained", 1, accepted);

            while (fake.snapshot().length < 8 && System.nanoTime() < deadline) {
                Thread.sleep(2L);
            }
            assertArrayEquals(new short[] {
                0, 0, 0, 0, 0, 0, 200, 200
            }, fake.snapshot());
        } finally {
            output.release();
        }
    }
}
