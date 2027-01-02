package com.fer.vanguardcut;

import org.junit.Test;
import static org.junit.Assert.*;

public class NativePcmRingBufferTest {
    @Test
    public void preservesStereoFramesAcrossRingWraparound() {
        NativePcmRingBuffer ring = new NativePcmRingBuffer(3);
        assertEquals(3, ring.writeFrames(new short[] {1, 2, 3, 4, 5, 6}, 0, 3));
        short[] first = new short[4];
        assertEquals(2, ring.readFrames(first, 0, 2));
        assertArrayEquals(new short[] {1, 2, 3, 4}, first);

        assertEquals(2, ring.writeFrames(new short[] {7, 8, 9, 10}, 0, 2));
        short[] rest = new short[6];
        assertEquals(3, ring.readFrames(rest, 0, 3));
        assertArrayEquals(new short[] {5, 6, 7, 8, 9, 10}, rest);
    }

    @Test
    public void appliesBoundedBackpressureInsteadOfGrowing() throws Exception {
        NativePcmRingBuffer ring = new NativePcmRingBuffer(2);
        assertEquals(2, ring.writeFrames(new short[] {1, 2, 3, 4, 5, 6}, 0, 3));
        assertEquals(2, ring.availableFrames());
        assertFalse(ring.awaitWritable(0));
        short[] one = new short[2];
        assertEquals(1, ring.readFrames(one, 0, 1));
        assertTrue(ring.awaitWritable(0));
        assertEquals(1, ring.writeFrames(new short[] {7, 8}, 0, 1));
        assertEquals(2, ring.availableFrames());
    }

    @Test
    public void supportsSourceAndDestinationFrameOffsets() {
        NativePcmRingBuffer ring = new NativePcmRingBuffer(2);
        assertEquals(1, ring.writeFrames(new short[] {99, 99, 11, 12, 99, 99}, 1, 1));
        short[] destination = new short[] {0, 0, 0, 0, 77, 77};
        assertEquals(1, ring.readFrames(destination, 1, 1));
        assertArrayEquals(new short[] {0, 0, 11, 12, 77, 77}, destination);
    }

    @Test
    public void clearDiscardsQueuedFramesAndReopensCapacity() {
        NativePcmRingBuffer ring = new NativePcmRingBuffer(1);
        assertEquals(1, ring.writeFrames(new short[] {1, 2}, 0, 1));
        ring.clear();
        assertEquals(0, ring.availableFrames());
        assertEquals(1, ring.writeFrames(new short[] {3, 4}, 0, 1));
    }

    @Test
    public void closeWakesWaitersAndRejectsFurtherWrites() throws Exception {
        NativePcmRingBuffer ring = new NativePcmRingBuffer(1);
        ring.close();
        assertFalse(ring.awaitReadable(0));
        assertFalse(ring.awaitWritable(0));
        assertTrue(ring.isClosed());
        try {
            ring.writeFrames(new short[] {1, 2}, 0, 1);
            fail("Expected a closed ring buffer to reject writes.");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("closed"));
        }
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsExcessiveQueueCapacityBeforeAllocatingMemory() {
        new NativePcmRingBuffer(NativePcmRingBuffer.MAX_CAPACITY_FRAMES + 1);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsOutOfRangeFrameOffsets() {
        new NativePcmRingBuffer(2).writeFrames(new short[] {1, 2}, 1, 1);
    }
}
