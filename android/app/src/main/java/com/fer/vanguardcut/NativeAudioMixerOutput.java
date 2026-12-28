package com.fer.vanguardcut;

/**
 * Single-output worker that drains timeline-aligned track queues, mixes each
 * block natively, and writes the result to one PCM output.
 *
 * Producers must enqueue stereo PCM16 frames aligned to the same timeline
 * cursor and handle partial enqueue results as backpressure.
 */
public final class NativeAudioMixerOutput {
    public interface PcmOutput {
        void play();
        void pause();
        void flush();
        int write(short[] samples, int sampleOffset, int sampleCount);
        void release();
    }

    private final Object stateLock = new Object();
    private final NativePcmRingBuffer[] queues;
    private final NativePcmTimelineMixer mixer;
    private final PcmOutput output;
    private final short[] outputBlock;
    private final int blockFrames;
    private Thread worker;
    private volatile boolean running;
    private volatile boolean paused;
    private volatile boolean released;
    private volatile String lastError;

    public NativeAudioMixerOutput(int sampleRate, int trackCount, int queueCapacityFrames,
                                  int blockFrames, PcmOutput output) {
        if (sampleRate < 8000 || sampleRate > 192000) {
            throw new IllegalArgumentException("Output sample rate must be between 8 and 192 kHz.");
        }
        if (trackCount < 1 || trackCount > 64 || queueCapacityFrames <= 0 ||
            queueCapacityFrames > NativePcmRingBuffer.MAX_CAPACITY_FRAMES ||
            blockFrames <= 0 || blockFrames > 8192 || blockFrames > queueCapacityFrames) {
            throw new IllegalArgumentException("Track count, queue capacity, or block size is invalid.");
        }
        if (output == null) throw new IllegalArgumentException("PCM output must not be null.");
        this.output = output;
        this.blockFrames = blockFrames;
        this.queues = new NativePcmRingBuffer[trackCount];
        float[] gains = new float[trackCount];
        float[] pans = new float[trackCount];
        for (int i = 0; i < trackCount; i++) {
            queues[i] = new NativePcmRingBuffer(queueCapacityFrames);
            gains[i] = 1f;
        }
        this.mixer = new NativePcmTimelineMixer(queues, gains, pans, blockFrames);
        this.outputBlock = new short[blockFrames * 2];
    }

    public int enqueueFrames(int trackIndex, short[] stereoPcm, int offsetFrames, int frameCount) {
        ensureActive();
        if (trackIndex < 0 || trackIndex >= queues.length) {
            throw new IllegalArgumentException("Track index is out of range.");
        }
        int accepted = queues[trackIndex].writeFrames(stereoPcm, offsetFrames, frameCount);
        synchronized (stateLock) {
            stateLock.notifyAll();
        }
        return accepted;
    }

    public void setTrackMix(int trackIndex, float gain, float pan) {
        ensureActive();
        mixer.setTrackMix(trackIndex, gain, pan);
    }

    public void start() {
        synchronized (stateLock) {
            ensureActive();
            if (worker != null && worker.isAlive()) {
                throw new IllegalStateException("The shared native audio output is already running.");
            }
            lastError = null;
            paused = false;
            running = true;
            output.play();
            worker = new Thread(this::runOutputLoop, "Vanguard-Mixed-Audio");
            worker.start();
        }
    }

    public void pause() {
        synchronized (stateLock) {
            ensureActive();
            if (!running || paused) return;
            paused = true;
            output.pause();
            stateLock.notifyAll();
        }
    }

    public void resume() {
        synchronized (stateLock) {
            ensureActive();
            if (!running || !paused) return;
            output.play();
            paused = false;
            stateLock.notifyAll();
        }
    }

    public void stop() {
        Thread current;
        synchronized (stateLock) {
            if (released) return;
            running = false;
            paused = false;
            stateLock.notifyAll();
            current = worker;
        }
        output.pause();
        output.flush();
        if (current != null && current != Thread.currentThread()) {
            current.interrupt();
            try {
                current.join(3000);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted while stopping the shared audio output.", interrupted);
            }
            if (current.isAlive()) {
                throw new IllegalStateException("The shared audio output worker did not stop within the safety timeout.");
            }
        }
        synchronized (stateLock) {
            if (worker == current) worker = null;
        }
        for (NativePcmRingBuffer queue : queues) queue.clear();
    }

    public void release() {
        synchronized (stateLock) {
            if (released) return;
        }
        stop();
        output.release();
        synchronized (stateLock) {
            released = true;
        }
    }

    public String getLastError() {
        return lastError;
    }

    public int getTrackCount() {
        return queues.length;
    }

    private void runOutputLoop() {
        try {
            while (running) {
                synchronized (stateLock) {
                    while (running && paused) stateLock.wait();
                }
                if (!running) break;

                int frames = mixer.mixNext(outputBlock, blockFrames);
                if (frames == 0) {
                    synchronized (stateLock) {
                        if (running && !paused) stateLock.wait(3L);
                    }
                    continue;
                }

                int sampleOffset = 0;
                int sampleCount = frames * 2;
                while (sampleOffset < sampleCount && running) {
                    synchronized (stateLock) {
                        while (running && paused) stateLock.wait();
                    }
                    if (!running) break;
                    int written = output.write(outputBlock, sampleOffset, sampleCount - sampleOffset);
                    if (written < 0 || written % 2 != 0) {
                        throw new IllegalStateException("PCM output returned an invalid sample count: " + written);
                    }
                    if (written == 0) {
                        Thread.sleep(2L);
                    } else {
                        sampleOffset += written;
                    }
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException error) {
            lastError = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
            running = false;
        } finally {
            synchronized (stateLock) {
                stateLock.notifyAll();
            }
        }
    }

    private void ensureActive() {
        if (released) throw new IllegalStateException("The shared native audio output has been released.");
    }
}
