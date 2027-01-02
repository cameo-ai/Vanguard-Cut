package com.fer.vanguardcut;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;

/** PCM16 stereo AudioTrack adapter used by the shared native mixer output. */
public final class AndroidAudioTrackOutput implements NativeAudioMixerOutput.PcmOutput {
    private final AudioTrack audioTrack;
    private volatile boolean released;

    public AndroidAudioTrackOutput(int sampleRate, int blockFrames) {
        if (sampleRate < 8000 || sampleRate > 192000 || blockFrames <= 0 || blockFrames > 8192) {
            throw new IllegalArgumentException("AudioTrack sample rate or block size is invalid.");
        }
        int minBuffer = AudioTrack.getMinBufferSize(
            sampleRate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT
        );
        if (minBuffer <= 0) throw new IllegalStateException("Android rejected the shared PCM16 stereo output format.");
        int requestedBufferBytes = blockFrames * 16;
        audioTrack = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build())
            .setAudioFormat(new AudioFormat.Builder()
                .setSampleRate(sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .build())
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(Math.max(minBuffer, requestedBufferBytes))
            .build();
        if (audioTrack.getState() != AudioTrack.STATE_INITIALIZED) {
            audioTrack.release();
            throw new IllegalStateException("Android could not initialize the shared native audio output.");
        }
    }

    @Override
    public synchronized void play() {
        ensureActive();
        audioTrack.play();
    }

    @Override
    public synchronized void pause() {
        if (released) return;
        audioTrack.pause();
    }

    @Override
    public synchronized void flush() {
        if (released) return;
        audioTrack.flush();
    }

    @Override
    public int write(short[] samples, int sampleOffset, int sampleCount) {
        // Do not hold this adapter's monitor across a blocking write. stop()/pause()
        // must be able to call AudioTrack.pause() from the control thread so that
        // a pending WRITE_BLOCKING operation can finish and the worker can join.
        ensureActive();
        return audioTrack.write(samples, sampleOffset, sampleCount, AudioTrack.WRITE_BLOCKING);
    }

    @Override
    public synchronized void release() {
        if (released) return;
        released = true;
        audioTrack.release();
    }

    private void ensureActive() {
        if (released) throw new IllegalStateException("The Android AudioTrack output has been released.");
    }
}
