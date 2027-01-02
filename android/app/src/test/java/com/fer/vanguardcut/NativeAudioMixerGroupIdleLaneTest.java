package com.fer.vanguardcut;

import static org.junit.Assert.assertEquals;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

public class NativeAudioMixerGroupIdleLaneTest {
    @Test
    public void unregisteredLanesDoNotStallRegisteredSessions() throws Exception {
        AtomicInteger written = new AtomicInteger();
        NativeAudioMixerGroup group = new NativeAudioMixerGroup(48000, 4, 4096, 256,
            new NativeAudioMixerOutput.PcmOutput() {
                @Override public void play() {}
                @Override public void pause() {}
                @Override public void flush() {}
                @Override public void release() {}
                @Override public int write(short[] samples, int offset, int count) {
                    written.addAndGet(count / 2);
                    return count;
                }
            });
        try {
            ByteBuffer pcm = ByteBuffer.allocate(4096).order(ByteOrder.LITTLE_ENDIAN);
            for (String id : new String[] {"first", "second"}) {
                group.registerSession(id);
                group.enqueueDecodedPcm(id, 0L, pcm, 0, 4096, 48000, 2,
                    android.media.AudioFormat.ENCODING_PCM_16BIT, new short[2048], 0, 1024);
            }
            // A session that ended must not block the mix again after a seek.
            group.endSession("second");
            group.resetTimeline(0L);
            group.enqueueDecodedPcm("first", 0L, pcm, 0, 4096, 48000, 2,
                android.media.AudioFormat.ENCODING_PCM_16BIT, new short[2048], 0, 1024);
            group.start();
            long deadline = System.nanoTime() + 2_000_000_000L;
            while (written.get() < 1024 && System.nanoTime() < deadline) Thread.sleep(1);
            assertEquals(1024, written.get());
        } finally {
            group.release();
        }
    }
}
