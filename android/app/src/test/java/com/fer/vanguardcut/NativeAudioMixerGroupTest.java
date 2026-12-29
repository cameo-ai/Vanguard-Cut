package com.fer.vanguardcut;

import org.junit.Test;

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
}
