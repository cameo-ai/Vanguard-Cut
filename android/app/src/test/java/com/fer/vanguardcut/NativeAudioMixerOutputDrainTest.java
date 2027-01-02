package com.fer.vanguardcut;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class NativeAudioMixerOutputDrainTest {
    private static final class GatedOutput implements NativeAudioMixerOutput.PcmOutput {
        final CountDownLatch writing = new CountDownLatch(1);
        final CountDownLatch gate = new CountDownLatch(1);
        @Override public void play() {}
        @Override public void pause() {}
        @Override public void flush() {}
        @Override public void release() {}
        @Override public int write(short[] samples, int offset, int count) {
            writing.countDown();
            try { gate.await(); } catch (InterruptedException stop) { return 0; }
            return count;
        }
    }

    @Test
    public void reportsDrainedOnlyAfterTheLastBlockIsWritten() throws Exception {
        GatedOutput output = new GatedOutput();
        NativeAudioMixerOutput mixer = new NativeAudioMixerOutput(48000, 1, 64, 16, output);
        try {
            assertTrue(mixer.isDrained());
            mixer.enqueueFramesAt(0, 0L, new short[32], 0, 16);
            assertFalse(mixer.isDrained());
            mixer.start();
            assertTrue(output.writing.await(2, TimeUnit.SECONDS));
            assertFalse(mixer.isDrained());
            output.gate.countDown();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while ((mixer.getWrittenFrames() < 16 || !mixer.isDrained()) && System.nanoTime() < deadline) {
                Thread.sleep(1);
            }
            assertTrue(mixer.isDrained());
            assertEquals(16L, mixer.getWrittenFrames());
            mixer.stop();
            assertEquals(0L, mixer.getWrittenFrames());
        } finally {
            output.gate.countDown();
            mixer.release();
        }
    }
}
