package com.fer.vanguardcut;

/**
 * Fixed-capacity, thread-safe stereo PCM16 ring buffer.
 * Writes are non-blocking and may accept fewer frames than requested; callers
 * must apply backpressure and retry rather than growing the queue.
 */
public final class NativePcmRingBuffer {
    public static final int MAX_CAPACITY_FRAMES = 131072;
    private final short[] samples;
    private final int capacityFrames;
    private int readFrame;
    private int writeFrame;
    private int queuedFrames;
    private boolean closed;

    public NativePcmRingBuffer(int capacityFrames) {
        if (capacityFrames <= 0 || capacityFrames > MAX_CAPACITY_FRAMES) {
            throw new IllegalArgumentException("Ring buffer capacity must be a positive, bounded frame count.");
        }
        this.capacityFrames = capacityFrames;
        this.samples = new short[capacityFrames * 2];
    }

    public synchronized int writeFrames(short[] source, int sourceOffsetFrames, int frameCount) {
        validateRange(source, sourceOffsetFrames, frameCount);
        if (closed) throw new IllegalStateException("The PCM ring buffer is closed.");
        int accepted = Math.min(frameCount, capacityFrames - queuedFrames);
        if (accepted == 0) return 0;
        int firstFrames = Math.min(accepted, capacityFrames - writeFrame);
        System.arraycopy(source, sourceOffsetFrames * 2, samples, writeFrame * 2, firstFrames * 2);
        int remainingFrames = accepted - firstFrames;
        if (remainingFrames > 0) {
            System.arraycopy(source, (sourceOffsetFrames + firstFrames) * 2, samples, 0, remainingFrames * 2);
        }
        writeFrame = (writeFrame + accepted) % capacityFrames;
        queuedFrames += accepted;
        notifyAll();
        return accepted;
    }

    public synchronized int readFrames(short[] destination, int destinationOffsetFrames, int maxFrames) {
        validateRange(destination, destinationOffsetFrames, maxFrames);
        int count = Math.min(maxFrames, queuedFrames);
        if (count == 0) return 0;
        int firstFrames = Math.min(count, capacityFrames - readFrame);
        System.arraycopy(samples, readFrame * 2, destination, destinationOffsetFrames * 2, firstFrames * 2);
        int remainingFrames = count - firstFrames;
        if (remainingFrames > 0) {
            System.arraycopy(samples, 0, destination, (destinationOffsetFrames + firstFrames) * 2, remainingFrames * 2);
        }
        readFrame = (readFrame + count) % capacityFrames;
        queuedFrames -= count;
        notifyAll();
        return count;
    }

    public synchronized boolean awaitReadable(long timeoutMs) throws InterruptedException {
        if (timeoutMs < 0L) throw new IllegalArgumentException("Timeout must not be negative.");
        long deadline = System.nanoTime() + timeoutMs * 1000000L;
        while (queuedFrames == 0 && !closed) {
            long remainingNanos = deadline - System.nanoTime();
            if (remainingNanos <= 0L) return false;
            long waitMs = remainingNanos / 1000000L;
            int waitNs = (int) (remainingNanos % 1000000L);
            wait(waitMs, waitNs);
        }
        return queuedFrames > 0;
    }

    public synchronized boolean awaitWritable(long timeoutMs) throws InterruptedException {
        if (timeoutMs < 0L) throw new IllegalArgumentException("Timeout must not be negative.");
        long deadline = System.nanoTime() + timeoutMs * 1000000L;
        while (queuedFrames == capacityFrames && !closed) {
            long remainingNanos = deadline - System.nanoTime();
            if (remainingNanos <= 0L) return false;
            long waitMs = remainingNanos / 1000000L;
            int waitNs = (int) (remainingNanos % 1000000L);
            wait(waitMs, waitNs);
        }
        return !closed && queuedFrames < capacityFrames;
    }

    public synchronized void clear() {
        readFrame = 0;
        writeFrame = 0;
        queuedFrames = 0;
        notifyAll();
    }

    public synchronized void close() {
        closed = true;
        notifyAll();
    }

    public synchronized int availableFrames() {
        return queuedFrames;
    }

    public int capacityFrames() {
        return capacityFrames;
    }

    public synchronized boolean isClosed() {
        return closed;
    }

    private static void validateRange(short[] buffer, int offsetFrames, int frameCount) {
        if (buffer == null || offsetFrames < 0 || frameCount < 0 ||
            ((long) offsetFrames + frameCount) * 2L > buffer.length) {
            throw new IllegalArgumentException("PCM frame range is outside the supplied stereo buffer.");
        }
    }
}
