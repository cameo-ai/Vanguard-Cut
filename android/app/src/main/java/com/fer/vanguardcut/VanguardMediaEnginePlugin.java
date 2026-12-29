package com.fer.vanguardcut;

import android.app.Activity;
import android.graphics.Bitmap;
import android.content.Intent;
import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.util.Base64;
import android.media.MediaCodecInfo;
import android.media.MediaCodec;
import android.media.AudioFormat;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.AudioTimestamp;
import java.nio.ByteBuffer;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import android.media.MediaCodecList;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.Build;

import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.database.Cursor;
import android.provider.OpenableColumns;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;

@CapacitorPlugin(name = "VanguardMediaEngine")
public class VanguardMediaEnginePlugin extends Plugin {

    private final Map<String, AudioDecoderSession> audioDecoderSessions = new ConcurrentHashMap<>();

    private static final class AudioDecoderSession {
        final MediaExtractor extractor;
        final MediaCodec codec;
        final String mimeType;
        final int trackIndex;
        int sampleRate;
        int channelCount;
        int pcmEncoding = AudioFormat.ENCODING_PCM_16BIT;
        boolean inputEos;
        boolean outputEos;
        private final AtomicBoolean playbackRequested = new AtomicBoolean(false);
        private volatile boolean playbackPaused;
        private boolean userPaused;
        private boolean focusPaused;
        private boolean ducked;
        private AudioManager audioManager;
        private AudioFocusRequest audioFocusRequest;
        private volatile String playbackState = "idle";
        private volatile String playbackError;
        private volatile AudioTrack audioTrack;
        // Opt-in path: the shared native mixer writes the samples. AudioTrack still owns pause, focus and clock.
        private boolean useNativeMixer;
        private NativeAudioMixerCoordinator mixer;
        private short[] conversionBuffer;
        private long mixerCursorFrame;
        private long mixerSourceStartTimeUs = -1L;
        private Thread playbackThread;
        private long playbackStartedAtUs;
        private long playbackBaseTimeUs;
        private long totalFramesWritten;
        private boolean released;

        AudioDecoderSession(MediaExtractor extractor, MediaCodec codec, String mimeType,
                            int trackIndex, int sampleRate, int channelCount) {
            this.extractor = extractor;
            this.codec = codec;
            this.mimeType = mimeType;
            this.trackIndex = trackIndex;
            this.sampleRate = sampleRate;
            this.channelCount = channelCount;
        }

        synchronized JSObject startPlayback(AudioManager manager, boolean nativeMixer) {
            if (released) throw new IllegalStateException("The Android audio decoder session has been released.");
            if (playbackThread != null && playbackThread.isAlive()) {
                throw new IllegalStateException("Native audio playback is already active for this decoder session.");
            }
            if (inputEos || "completed".equals(playbackState)) {
                throw new IllegalStateException("Seek the decoder session before starting playback again.");
            }
            if (manager == null) throw new IllegalStateException("Android audio focus service is unavailable.");
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            AudioFocusRequest focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(this::handleAudioFocusChange)
                .build();
            if (manager.requestAudioFocus(focusRequest) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                throw new IllegalStateException("Android did not grant audio focus.");
            }
            audioManager = manager;
            audioFocusRequest = focusRequest;
            playbackRequested.set(true);
            playbackPaused = false;
            userPaused = false;
            focusPaused = false;
            ducked = false;
            playbackError = null;
            playbackState = "preparing";
            playbackStartedAtUs = 0L;
            totalFramesWritten = 0L;
            useNativeMixer = nativeMixer;
            mixerCursorFrame = 0L;
            mixerSourceStartTimeUs = -1L;
            playbackThread = new Thread(this::runPlayback, "Vanguard-Audio-" + trackIndex);
            playbackThread.start();
            JSObject result = new JSObject();
            result.put("state", playbackState);
            result.put("trackIndex", trackIndex);
            return result;
        }

        private void handleAudioFocusChange(int change) {
            synchronized (this) {
                AudioTrack current = audioTrack;
                if (change == AudioManager.AUDIOFOCUS_LOSS) {
                    playbackRequested.set(false);
                    playbackPaused = false;
                    playbackState = "interrupted";
                    if (current != null) current.pause();
                    if (mixer != null) mixer.pause();
                    notifyAll();
                } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                    focusPaused = true;
                    playbackPaused = true;
                    playbackState = "paused";
                    if (current != null) current.pause();
                    if (mixer != null) mixer.pause();
                    notifyAll();
                } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                    ducked = true;
                    if (current != null) current.setVolume(0.2f);
                } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
                    if (ducked && current != null) current.setVolume(1.0f);
                    ducked = false;
                    focusPaused = false;
                    playbackPaused = userPaused;
                    if (!playbackPaused && current != null) current.play();
                    if (mixer != null) {
                        if (playbackPaused) mixer.pause();
                        else mixer.resume();
                    }
                    playbackState = playbackPaused ? "paused" : (current == null ? "preparing" : "playing");
                    notifyAll();
                }
            }
            if (change == AudioManager.AUDIOFOCUS_LOSS) releaseAudioFocus();
        }

        private void releaseAudioFocus() {
            AudioManager manager;
            AudioFocusRequest request;
            synchronized (this) {
                manager = audioManager;
                request = audioFocusRequest;
                audioManager = null;
                audioFocusRequest = null;
            }
            if (manager != null && request != null) {
                try { manager.abandonAudioFocusRequest(request); } catch (RuntimeException ignored) {}
            }
        }

        synchronized JSObject setPlaybackPaused(boolean paused) {
            if (playbackThread == null || !playbackThread.isAlive()) {
                throw new IllegalStateException("Native audio playback is not active.");
            }
            userPaused = paused;
            playbackPaused = userPaused || focusPaused;
            AudioTrack current = audioTrack;
            if (current != null) {
                if (playbackPaused) current.pause();
                else current.play();
            }
            if (mixer != null) {
                if (playbackPaused) mixer.pause();
                else mixer.resume();
            }
            playbackState = playbackPaused ? "paused" : (current == null ? "preparing" : "playing");
            notifyAll();
            JSObject result = new JSObject();
            result.put("state", playbackState);
            return result;
        }

        synchronized JSObject playbackClock() {
            JSObject result = new JSObject();
            result.put("state", playbackState);
            result.put("sampleRate", sampleRate);
            result.put("channelCount", channelCount);
            if (playbackError != null) result.put("error", playbackError);
            AudioTrack current = audioTrack;
            if (current != null && sampleRate > 0) {
                AudioTimestamp timestamp = new AudioTimestamp();
                if (current.getTimestamp(timestamp)) {
                    result.put("positionUs", playbackBaseTimeUs + (long) ((timestamp.framePosition * 1000000.0) / sampleRate));
                    result.put("timestampNanoTime", timestamp.nanoTime);
                    result.put("timestampValid", true);
                } else {
                    result.put("positionUs", playbackBaseTimeUs + (long) ((current.getPlaybackHeadPosition() & 0xffffffffL) * 1000000.0 / sampleRate));
                    result.put("timestampValid", false);
                }
            } else {
                result.put("positionUs", playbackStartedAtUs);
                result.put("timestampValid", false);
            }
            return result;
        }

        private void runPlayback() {
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            try {
                while (playbackRequested.get()) {
                    synchronized (this) {
                        while (playbackPaused && playbackRequested.get()) wait();
                    }
                    if (!playbackRequested.get()) break;

                    if (!inputEos) {
                        int inputIndex = codec.dequeueInputBuffer(10000);
                        if (inputIndex >= 0) {
                            ByteBuffer input = codec.getInputBuffer(inputIndex);
                            if (input == null) throw new IllegalStateException("Decoder input buffer is unavailable.");
                            input.clear();
                            int sampleSize = extractor.readSampleData(input, 0);
                            if (sampleSize < 0) {
                                codec.queueInputBuffer(inputIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                inputEos = true;
                            } else {
                                long pts = Math.max(0L, extractor.getSampleTime());
                                codec.queueInputBuffer(inputIndex, 0, sampleSize, pts, 0);
                                extractor.advance();
                            }
                        }
                    }

                    int outputIndex = codec.dequeueOutputBuffer(info, 10000);
                    if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        configureAudioTrack(codec.getOutputFormat());
                    } else if (outputIndex >= 0) {
                        try {
                            AudioTrack current = audioTrack;
                            if (info.size > 0) {
                                if (current == null) throw new IllegalStateException("Audio output format was not configured by the decoder.");
                                ByteBuffer output = codec.getOutputBuffer(outputIndex);
                                if (output == null) throw new IllegalStateException("Decoded PCM output buffer is unavailable.");
                                output.position(info.offset);
                                output.limit(info.offset + info.size);
                                if (current.getPlayState() != AudioTrack.PLAYSTATE_PLAYING && !playbackPaused) current.play();
                                if (useNativeMixer) writeThroughMixer(output, info.presentationTimeUs);
                                int bytesPerSample = pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT ? 4 :
                                    (pcmEncoding == AudioFormat.ENCODING_PCM_8BIT ? 1 : 2);
                                while (output.hasRemaining() && playbackRequested.get()) {
                                    if (playbackPaused) {
                                        synchronized (this) {
                                            while (playbackPaused && playbackRequested.get()) wait();
                                        }
                                        if (!playbackRequested.get()) break;
                                    }
                                    int written = current.write(output, output.remaining(), AudioTrack.WRITE_BLOCKING);
                                    if (written < 0) throw new IllegalStateException("AudioTrack write failed with code " + written);
                                    if (written == 0) Thread.yield();
                                    else totalFramesWritten += written / (bytesPerSample * channelCount);
                                }
                                playbackStartedAtUs = info.presentationTimeUs;
                            }
                            if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                                playbackRequested.set(false);
                                playbackState = "draining";
                                if (mixer != null) mixer.setTrackEnded(0);
                            } else if (!playbackPaused) {
                                playbackState = "playing";
                            }
                        } finally {
                            codec.releaseOutputBuffer(outputIndex, false);
                        }
                    }
                }

                if ("draining".equals(playbackState)) {
                    AudioTrack current = audioTrack;
                    if (mixer != null) {
                        while ("draining".equals(playbackState) && !mixer.isDrained()) {
                            checkMixer();
                            Thread.sleep(5);
                        }
                        checkMixer();
                        totalFramesWritten = mixer.getWrittenFrames();
                    }
                    if (current != null) {
                        while ("draining".equals(playbackState) &&
                            (current.getPlaybackHeadPosition() & 0xffffffffL) < totalFramesWritten) {
                            Thread.sleep(10);
                        }
                    }
                    if ("draining".equals(playbackState)) playbackState = "completed";
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                if (playbackRequested.get()) {
                    playbackError = "Native audio playback was interrupted.";
                    playbackState = "error";
                }
            } catch (Exception error) {
                playbackError = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
                playbackState = "error";
                playbackRequested.set(false);
            } finally {
                AudioTrack current = audioTrack;
                if (current != null && !"completed".equals(playbackState)) {
                    try { current.pause(); } catch (RuntimeException ignored) {}
                    try { current.flush(); } catch (RuntimeException ignored) {}
                }
                if (!"error".equals(playbackState) && !"completed".equals(playbackState) &&
                    !"interrupted".equals(playbackState)) playbackState = "stopped";
                releaseMixer();
                releaseAudioFocus();
            }
        }

        private void writeThroughMixer(ByteBuffer output, long presentationTimeUs) throws InterruptedException {
            if (mixer == null) throw new IllegalStateException("The native audio mixer was not configured by the decoder.");
            if (mixerSourceStartTimeUs < 0L) mixerSourceStartTimeUs = presentationTimeUs;
            long timestampFrame = NativeAudioTimelineClock.frameForPresentationTimeUs(
                presentationTimeUs, mixerSourceStartTimeUs, 0L, sampleRate
            );
            // Codec PTS values are quantized to microseconds; tolerate a one-frame
            // rounding overlap while rejecting genuinely out-of-order PCM blocks.
            if (timestampFrame < mixerCursorFrame &&
                mixerCursorFrame - timestampFrame > 1L) {
                throw new IllegalStateException("Decoded PCM presentation timestamps moved backwards.");
            }
            long targetFrame = Math.max(timestampFrame, mixerCursorFrame);
            while (mixerCursorFrame < targetFrame && playbackRequested.get()) {
                checkMixer();
                int silenceAccepted = mixer.enqueueSilenceUntil(0, targetFrame);
                mixerCursorFrame += silenceAccepted;
                if (silenceAccepted == 0) Thread.sleep(2);
            }

            int bytesPerSample = pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT ? 4 :
                (pcmEncoding == AudioFormat.ENCODING_PCM_8BIT ? 1 : 2);
            int frameBytes = bytesPerSample * channelCount;
            int offset = output.position();
            while (offset < output.limit() && playbackRequested.get()) {
                checkMixer();
                int accepted = mixer.enqueueDecodedPcm(0, mixerCursorFrame, output, offset, output.limit() - offset,
                    sampleRate, channelCount, pcmEncoding, conversionBuffer, 0, conversionBuffer.length / 2);
                if (accepted == 0) Thread.sleep(2);
                offset += accepted * frameBytes;
                mixerCursorFrame += accepted;
            }
            // Everything was handed to the mixer, so the direct AudioTrack loop has nothing left to write.
            output.position(output.limit());
        }

        private void checkMixer() {
            String error = mixer.getLastError();
            if (error != null) throw new IllegalStateException("Native audio mixer failed: " + error);
        }

        private void releaseMixer() {
            NativeAudioMixerCoordinator current = mixer;
            mixer = null;
            if (current == null) return;
            try { current.release(); } catch (RuntimeException ignored) {}
        }

        private void startMixer() {
            conversionBuffer = new short[4096 * 2];
            mixer = new NativeAudioMixerCoordinator(sampleRate, 1, Math.max(4096, sampleRate / 4), 1024,
                new NativeAudioMixerOutput.PcmOutput() {
                    // The session controls the track state, so the mixer must not override a pause.
                    @Override public void play() {}
                    @Override public void pause() {}
                    @Override public void flush() {}
                    @Override public void release() {}
                    @Override public int write(short[] samples, int sampleOffset, int sampleCount) {
                        AudioTrack track = audioTrack;
                        return track == null ? 0 :
                            track.write(samples, sampleOffset, sampleCount, AudioTrack.WRITE_BLOCKING);
                    }
                });
            mixer.start();
        }

        private synchronized void configureAudioTrack(MediaFormat format) {
            if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) channelCount = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && format.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                pcmEncoding = format.getInteger(MediaFormat.KEY_PCM_ENCODING);
            }
            if (sampleRate < 8000 || sampleRate > 192000 || (channelCount != 1 && channelCount != 2)) {
                throw new IllegalStateException("This Android audio output currently supports 8–192 kHz mono or stereo PCM only.");
            }
            if (pcmEncoding != AudioFormat.ENCODING_PCM_8BIT &&
                pcmEncoding != AudioFormat.ENCODING_PCM_16BIT &&
                pcmEncoding != AudioFormat.ENCODING_PCM_FLOAT) {
                throw new IllegalStateException("The decoded PCM encoding is not supported by the native audio output.");
            }
            if (useNativeMixer && mixer != null) {
                throw new IllegalStateException("The native audio mixer does not support a format change during playback.");
            }
            // The mixer always produces stereo PCM16.
            int trackEncoding = useNativeMixer ? AudioFormat.ENCODING_PCM_16BIT : pcmEncoding;
            int channelMask = !useNativeMixer && channelCount == 1
                ? AudioFormat.CHANNEL_OUT_MONO : AudioFormat.CHANNEL_OUT_STEREO;
            int minBuffer = AudioTrack.getMinBufferSize(sampleRate, channelMask, trackEncoding);
            if (minBuffer <= 0) throw new IllegalStateException("Android rejected the decoded PCM output format.");
            AudioTrack previous = audioTrack;
            AudioTrack next = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build())
                .setAudioFormat(new AudioFormat.Builder()
                    .setSampleRate(sampleRate)
                    .setChannelMask(channelMask)
                    .setEncoding(trackEncoding)
                    .build())
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setBufferSizeInBytes(minBuffer * 2)
                .build();
            if (next.getState() != AudioTrack.STATE_INITIALIZED) {
                next.release();
                throw new IllegalStateException("Android could not initialize the native audio output.");
            }
            audioTrack = next;
            if (previous != null) previous.release();
            if (!playbackPaused) next.play();
            if (useNativeMixer) startMixer();
        }

        synchronized JSObject readChunk(int maxBytes) {
            if (released) throw new IllegalStateException("The Android audio decoder session has been released.");
            if (playbackThread != null && playbackThread.isAlive()) {
                throw new IllegalStateException("PCM diagnostic reads cannot run while native AudioTrack playback is active.");
            }
            JSObject result = new JSObject();
            if (outputEos) {
                result.put("dataBase64", "");
                result.put("eos", true);
                result.put("pending", false);
                return result;
            }

            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            for (int attempt = 0; attempt < 4; attempt++) {
                if (!inputEos) {
                    int inputIndex = codec.dequeueInputBuffer(10000);
                    if (inputIndex >= 0) {
                        ByteBuffer input = codec.getInputBuffer(inputIndex);
                        if (input == null) throw new IllegalStateException("Decoder input buffer is unavailable.");
                        input.clear();
                        int sampleSize = extractor.readSampleData(input, 0);
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(inputIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputEos = true;
                        } else {
                            long presentationTimeUs = extractor.getSampleTime();
                            codec.queueInputBuffer(inputIndex, 0, sampleSize, Math.max(0L, presentationTimeUs), 0);
                            extractor.advance();
                        }
                    }
                }

                int outputIndex = codec.dequeueOutputBuffer(info, 10000);
                if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outputFormat = codec.getOutputFormat();
                    if (outputFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        sampleRate = outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    }
                    if (outputFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        channelCount = outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
                        outputFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                        pcmEncoding = outputFormat.getInteger(MediaFormat.KEY_PCM_ENCODING);
                    }
                    continue;
                }
                if (outputIndex >= 0) {
                    try {
                        if (info.size > maxBytes) {
                            throw new IllegalStateException("Decoded PCM block exceeds the requested transfer limit.");
                        }
                        ByteBuffer output = codec.getOutputBuffer(outputIndex);
                        if (info.size > 0 && output == null) {
                            throw new IllegalStateException("Decoded PCM output buffer is unavailable.");
                        }
                        byte[] bytes = new byte[info.size];
                        if (output != null && info.size > 0) {
                            output.position(info.offset);
                            output.limit(info.offset + info.size);
                            output.get(bytes);
                        }
                        outputEos = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                        result.put("dataBase64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP));
                        result.put("presentationTimeUs", info.presentationTimeUs);
                        result.put("sampleRate", sampleRate);
                        result.put("channelCount", channelCount);
                        result.put("pcmEncoding", pcmEncoding);
                        result.put("eos", outputEos);
                        result.put("pending", false);
                        return result;
                    } finally {
                        codec.releaseOutputBuffer(outputIndex, false);
                    }
                }
                if (outputIndex == MediaCodec.INFO_TRY_AGAIN_LATER) break;
            }

            result.put("dataBase64", "");
            result.put("eos", outputEos);
            result.put("pending", !outputEos);
            result.put("sampleRate", sampleRate);
            result.put("channelCount", channelCount);
            result.put("pcmEncoding", pcmEncoding);
            return result;
        }

        void seekTo(long timeUs) {
            stopPlaybackWorker();
            synchronized (this) {
                if (released) throw new IllegalStateException("The Android audio decoder session has been released.");
                AudioTrack current = audioTrack;
                audioTrack = null;
                if (current != null) {
                    try { current.pause(); } catch (RuntimeException ignored) {}
                    try { current.flush(); } catch (RuntimeException ignored) {}
                    current.release();
                }
                extractor.seekTo(timeUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
                codec.flush();
                inputEos = false;
                outputEos = false;
                playbackState = "idle";
                playbackStartedAtUs = timeUs;
                playbackBaseTimeUs = timeUs;
                totalFramesWritten = 0L;
            }
        }

        private void stopPlaybackWorker() {
            Thread worker;
            AudioTrack current;
            synchronized (this) {
                playbackRequested.set(false);
                playbackPaused = false;
                notifyAll();
                worker = playbackThread;
                current = audioTrack;
            }
            if (current != null) {
                try { current.pause(); } catch (RuntimeException ignored) {}
                try { current.flush(); } catch (RuntimeException ignored) {}
            }
            if (worker != null && worker != Thread.currentThread()) {
                worker.interrupt();
                try {
                    worker.join(3000);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException("Interrupted while stopping the Android audio decoder worker.", interrupted);
                }
                if (worker.isAlive()) {
                    throw new IllegalStateException("The Android audio decoder worker did not stop within the safety timeout.");
                }
            }
            synchronized (this) {
                if (playbackThread == worker) playbackThread = null;
            }
            releaseAudioFocus();
        }

        void release() {
            stopPlaybackWorker();
            synchronized (this) {
                if (released) return;
                released = true;
                AudioTrack current = audioTrack;
                audioTrack = null;
                if (current != null) {
                    try { current.pause(); } catch (RuntimeException ignored) {}
                    try { current.flush(); } catch (RuntimeException ignored) {}
                    try { current.release(); } catch (RuntimeException ignored) {}
                }
                try { codec.stop(); } catch (RuntimeException ignored) {}
                try { codec.release(); } catch (RuntimeException ignored) {}
                try { extractor.release(); } catch (RuntimeException ignored) {}
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        AudioDecoderSession[] sessions = audioDecoderSessions.values().toArray(new AudioDecoderSession[0]);
        audioDecoderSessions.clear();
        for (AudioDecoderSession session : sessions) {
            if (session != null) session.release();
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void pickMedia(PluginCall call) {
        String kind = call.getString("kind", "video");
        String mimeType;
        if ("video".equals(kind)) {
            mimeType = "video/*";
        } else if ("audio".equals(kind)) {
            mimeType = "audio/*";
        } else {
            call.reject("Media kind must be video or audio.");
            return;
        }

        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickedMedia");
    }

    @ActivityCallback
    private void handlePickedMedia(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (uri == null || !"content".equalsIgnoreCase(uri.getScheme())) {
            call.reject("The Android document picker did not return a content URI.");
            return;
        }

        int grantedFlags = data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
        if (grantedFlags == 0) {
            call.reject("The selected media did not grant read access.");
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, grantedFlags);
        } catch (SecurityException error) {
            call.reject("Android could not persist access to the selected media.", error);
            return;
        }

        String name = uri.getLastPathSegment() == null ? "Media" : uri.getLastPathSegment();
        Long size = null;
        try (Cursor cursor = getContext().getContentResolver().query(
            uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
            null, null, null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (nameIndex >= 0 && !cursor.isNull(nameIndex)) name = cursor.getString(nameIndex);
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex);
            }
        } catch (RuntimeException ignored) {
            // Some document providers omit optional metadata; the URI remains usable.
        }

        String mimeType = getContext().getContentResolver().getType(uri);
        JSObject selected = new JSObject();
        selected.put("cancelled", false);
        selected.put("uri", uri.toString());
        selected.put("name", name);
        selected.put("mimeType", mimeType == null ? "application/octet-stream" : mimeType);
        if (size != null && size >= 0L) selected.put("size", size);
        selected.put("persistedReadPermission", true);
        call.resolve(selected);
    }


    @PluginMethod
    public void hashMedia(PluginCall call) {
        String source = call.getString("uri");
        if (source == null || source.trim().isEmpty()) {
            call.reject("A content:// or file:// media URI is required.");
            return;
        }
        Uri uri = Uri.parse(source);
        String scheme = uri.getScheme();
        if (scheme == null || (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme))) {
            call.reject("Only app-accessible content:// and file:// media URIs are supported.");
            return;
        }
        getBridge().execute(() -> {
            try {
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long byteCount = 0L;
                byte[] buffer = new byte[1024 * 1024];
                try (InputStream input = "content".equalsIgnoreCase(scheme)
                    ? getContext().getContentResolver().openInputStream(uri)
                    : new java.io.FileInputStream(uri.getPath())) {
                    if (input == null) throw new IOException("The selected media source could not be opened.");
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        digest.update(buffer, 0, read);
                        byteCount += read;
                    }
                }
                StringBuilder hex = new StringBuilder(64);
                for (byte value : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", value & 0xff));
                JSObject result = new JSObject();
                result.put("uri", source);
                result.put("sha256", hex.toString());
                result.put("size", byteCount);
                call.resolve(result);
            } catch (IOException | NoSuchAlgorithmException | RuntimeException error) {
                call.reject("Android could not calculate the media SHA-256 digest: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        JSArray videoDecoders = new JSArray();
        JSArray videoEncoders = new JSArray();
        JSArray audioDecoders = new JSArray();
        JSArray audioEncoders = new JSArray();
        MediaCodecList codecList = new MediaCodecList(MediaCodecList.ALL_CODECS);

        for (MediaCodecInfo codec : codecList.getCodecInfos()) {
            for (String supportedType : codec.getSupportedTypes()) {
                String mimeType = supportedType.toLowerCase(Locale.ROOT);
                boolean video = mimeType.startsWith("video/");
                boolean audio = mimeType.startsWith("audio/");
                if (!video && !audio) continue;
                JSObject entry = new JSObject();
                entry.put("name", codec.getName());
                entry.put("mimeType", mimeType);
                if (audio) {
                    MediaCodecInfo.AudioCapabilities audioCapabilities =
                        codec.getCapabilitiesForType(supportedType).getAudioCapabilities();
                    if (audioCapabilities != null) {
                        int[] sampleRates = audioCapabilities.getSupportedSampleRates();
                        if (sampleRates != null) {
                            JSArray supportedSampleRates = new JSArray();
                            for (int sampleRate : sampleRates) supportedSampleRates.put(sampleRate);
                            entry.put("supportedSampleRates", supportedSampleRates);
                        }
                        entry.put("maxInputChannelCount", audioCapabilities.getMaxInputChannelCount());
                    }
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    entry.put("hardwareAccelerated", codec.isHardwareAccelerated());
                    entry.put("softwareOnly", codec.isSoftwareOnly());
                    entry.put("vendor", codec.isVendor());
                }
                if (audio) {
                    if (codec.isEncoder()) audioEncoders.put(entry);
                    else audioDecoders.put(entry);
                } else if (codec.isEncoder()) {
                    videoEncoders.put(entry);
                } else {
                    videoDecoders.put(entry);
                }
            }
        }

        JSObject result = new JSObject();
        result.put("platform", "android");
        result.put("apiLevel", Build.VERSION.SDK_INT);
        result.put("videoDecoders", videoDecoders);
        result.put("videoEncoders", videoEncoders);
        result.put("audioDecoders", audioDecoders);
        result.put("audioEncoders", audioEncoders);
        call.resolve(result);
    }

    @PluginMethod
    public void openAudioDecoder(PluginCall call) {
        String source = call.getString("uri");
        Integer requestedTrack = call.getInt("trackIndex");
        if (source == null || source.trim().isEmpty()) {
            call.reject("A content:// or file:// audio URI is required.");
            return;
        }
        Uri uri = Uri.parse(source);
        String scheme = uri.getScheme();
        if (scheme == null || (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme))) {
            call.reject("Only app-accessible content:// and file:// media URIs are supported.");
            return;
        }
        getBridge().execute(() -> {
            MediaExtractor extractor = new MediaExtractor();
            MediaCodec codec = null;
            try {
                if ("content".equalsIgnoreCase(scheme)) {
                    extractor.setDataSource(getContext(), uri, null);
                } else {
                    String path = uri.getPath();
                    if (path == null || path.isEmpty()) throw new IOException("The file URI does not contain a path.");
                    extractor.setDataSource(path);
                }
                int selectedTrack = -1;
                MediaFormat selectedFormat = null;
                for (int i = 0; i < extractor.getTrackCount(); i++) {
                    MediaFormat format = extractor.getTrackFormat(i);
                    String mime = format.containsKey(MediaFormat.KEY_MIME) ? format.getString(MediaFormat.KEY_MIME) : "";
                    if (mime != null && mime.startsWith("audio/") &&
                        (requestedTrack == null || requestedTrack == i)) {
                        selectedTrack = i;
                        selectedFormat = format;
                        break;
                    }
                }
                if (selectedTrack < 0 || selectedFormat == null) {
                    throw new IllegalArgumentException("The selected source does not contain the requested audio track.");
                }
                String mime = selectedFormat.getString(MediaFormat.KEY_MIME);
                int sampleRate = selectedFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)
                    ? selectedFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 0;
                int channelCount = selectedFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)
                    ? selectedFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 0;
                extractor.selectTrack(selectedTrack);
                codec = MediaCodec.createDecoderByType(mime);
                codec.configure(selectedFormat, null, null, 0);
                codec.start();
                AudioDecoderSession session = new AudioDecoderSession(
                    extractor, codec, mime, selectedTrack, sampleRate, channelCount
                );
                String sessionId = UUID.randomUUID().toString();
                audioDecoderSessions.put(sessionId, session);
                JSObject result = new JSObject();
                result.put("sessionId", sessionId);
                result.put("trackIndex", selectedTrack);
                result.put("mimeType", mime);
                result.put("sampleRate", sampleRate);
                result.put("channelCount", channelCount);
                result.put("durationUs", selectedFormat.containsKey(MediaFormat.KEY_DURATION)
                    ? selectedFormat.getLong(MediaFormat.KEY_DURATION) : 0L);
                call.resolve(result);
                codec = null;
                extractor = null;
            } catch (Exception error) {
                call.reject("Android could not open the audio decoder session: " + error.getMessage(), error);
            } finally {
                if (codec != null) {
                    try { codec.release(); } catch (RuntimeException ignored) {}
                }
                if (extractor != null) {
                    try { extractor.release(); } catch (RuntimeException ignored) {}
                }
            }
        });
    }

    @PluginMethod
    public void startAudioPlayback(PluginCall call) {
        String sessionId = call.getString("sessionId");
        AudioDecoderSession session = sessionId == null ? null : audioDecoderSessions.get(sessionId);
        if (session == null) {
            call.reject("The Android audio decoder session does not exist or has been closed.");
            return;
        }
        boolean nativeMixer = Boolean.TRUE.equals(call.getBoolean("useNativeMixer", false));
        getBridge().execute(() -> {
            try {
                AudioManager manager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                JSObject result = session.startPlayback(manager, nativeMixer);
                result.put("sessionId", sessionId);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Android native audio playback could not start: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void setAudioPlaybackPaused(PluginCall call) {
        String sessionId = call.getString("sessionId");
        Boolean paused = call.getBoolean("paused");
        AudioDecoderSession session = sessionId == null ? null : audioDecoderSessions.get(sessionId);
        if (session == null || paused == null) {
            call.reject("A valid decoder session ID and paused flag are required.");
            return;
        }
        getBridge().execute(() -> {
            try {
                JSObject result = session.setPlaybackPaused(paused);
                result.put("sessionId", sessionId);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Android native audio playback control failed: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void getAudioPlaybackClock(PluginCall call) {
        String sessionId = call.getString("sessionId");
        AudioDecoderSession session = sessionId == null ? null : audioDecoderSessions.get(sessionId);
        if (session == null) {
            call.reject("The Android audio decoder session does not exist or has been closed.");
            return;
        }
        JSObject result = session.playbackClock();
        result.put("sessionId", sessionId);
        call.resolve(result);
    }

    @PluginMethod
    public void readAudioPcmChunk(PluginCall call) {
        String sessionId = call.getString("sessionId");
        Integer requestedMaxBytes = call.getInt("maxBytes");
        int maxBytes = requestedMaxBytes == null ? 65536 : requestedMaxBytes;
        if (sessionId == null || sessionId.trim().isEmpty() || maxBytes < 1024 || maxBytes > 262144) {
            call.reject("A valid decoder session ID and maxBytes between 1024 and 262144 are required.");
            return;
        }
        AudioDecoderSession session = audioDecoderSessions.get(sessionId);
        if (session == null) {
            call.reject("The Android audio decoder session does not exist or has been closed.");
            return;
        }
        getBridge().execute(() -> {
            try {
                call.resolve(session.readChunk(maxBytes));
            } catch (Exception error) {
                call.reject("Android audio decoding failed: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void seekAudioDecoder(PluginCall call) {
        String sessionId = call.getString("sessionId");
        Long timeUs = call.getLong("timeUs");
        if (sessionId == null || sessionId.trim().isEmpty() || timeUs == null || timeUs < 0L) {
            call.reject("A decoder session ID and non-negative timeUs are required.");
            return;
        }
        AudioDecoderSession session = audioDecoderSessions.get(sessionId);
        if (session == null) {
            call.reject("The Android audio decoder session does not exist or has been closed.");
            return;
        }
        getBridge().execute(() -> {
            try {
                session.seekTo(timeUs);
                JSObject result = new JSObject();
                result.put("sessionId", sessionId);
                result.put("timeUs", timeUs);
                result.put("flushed", true);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Android audio decoder seek failed: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void closeAudioDecoder(PluginCall call) {
        String sessionId = call.getString("sessionId");
        if (sessionId == null || sessionId.trim().isEmpty()) {
            call.reject("A decoder session ID is required.");
            return;
        }
        AudioDecoderSession session = audioDecoderSessions.remove(sessionId);
        getBridge().execute(() -> {
            if (session != null) session.release();
            JSObject result = new JSObject();
            result.put("sessionId", sessionId);
            result.put("closed", true);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void inspectMedia(PluginCall call) {
        String source = call.getString("uri");
        if (source == null || source.trim().isEmpty()) {
            call.reject("A content:// or file:// media URI is required.");
            return;
        }

        Uri uri = Uri.parse(source);
        String scheme = uri.getScheme();
        if (scheme == null || (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme))) {
            call.reject("Only app-accessible content:// and file:// media URIs are supported.");
            return;
        }

        MediaExtractor extractor = new MediaExtractor();
        try {
            if ("content".equalsIgnoreCase(scheme)) {
                extractor.setDataSource(getContext(), uri, null);
            } else {
                String path = uri.getPath();
                if (path == null || path.isEmpty()) {
                    call.reject("The file URI does not contain a path.");
                    return;
                }
                extractor.setDataSource(path);
            }

            JSArray tracks = new JSArray();
            long durationUs = 0L;
            for (int index = 0; index < extractor.getTrackCount(); index++) {
                MediaFormat format = extractor.getTrackFormat(index);
                JSObject track = new JSObject();
                String mime = format.containsKey(MediaFormat.KEY_MIME)
                    ? format.getString(MediaFormat.KEY_MIME) : "application/octet-stream";
                track.put("index", index);
                track.put("mimeType", mime);
                if (format.containsKey(MediaFormat.KEY_DURATION)) {
                    long trackDuration = format.getLong(MediaFormat.KEY_DURATION);
                    track.put("durationUs", trackDuration);
                    durationUs = Math.max(durationUs, trackDuration);
                }
                copyInteger(format, track, MediaFormat.KEY_WIDTH, "width");
                copyInteger(format, track, MediaFormat.KEY_HEIGHT, "height");
                copyInteger(format, track, MediaFormat.KEY_FRAME_RATE, "frameRate");
                copyInteger(format, track, MediaFormat.KEY_SAMPLE_RATE, "sampleRate");
                copyInteger(format, track, MediaFormat.KEY_CHANNEL_COUNT, "channelCount");
                copyInteger(format, track, MediaFormat.KEY_BIT_RATE, "bitRate");
                tracks.put(track);
            }

            JSObject result = new JSObject();
            result.put("uri", source);
            result.put("trackCount", tracks.length());
            result.put("durationUs", durationUs);
            result.put("tracks", tracks);
            call.resolve(result);
        } catch (IOException | RuntimeException error) {
            call.reject("Android could not inspect this media source: " + error.getMessage(), error);
        } finally {
            extractor.release();
        }
    }


    @PluginMethod
    public void decodeVideoFrame(PluginCall call) {
        String source = call.getString("uri");
        Long requestedTime = call.getLong("timeUs");
        Integer requestedWidth = call.getInt("maxWidth");
        Integer requestedHeight = call.getInt("maxHeight");
        Integer requestedQuality = call.getInt("quality");
        long timeUs = requestedTime == null ? 0L : requestedTime;
        int maxWidth = requestedWidth == null ? 1280 : requestedWidth;
        int maxHeight = requestedHeight == null ? 720 : requestedHeight;
        int quality = requestedQuality == null ? 82 : requestedQuality;

        if (source == null || source.trim().isEmpty()) {
            call.reject("A content:// or file:// media URI is required.");
            return;
        }
        Uri uri = Uri.parse(source);
        String scheme = uri.getScheme();
        if (scheme == null || (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme))) {
            call.reject("Only app-accessible content:// and file:// media URIs are supported.");
            return;
        }
        if (timeUs < 0L || maxWidth < 64 || maxWidth > 4096 ||
            maxHeight < 64 || maxHeight > 4096 || quality < 50 || quality > 90) {
            call.reject("Invalid frame time, dimensions, or JPEG quality.");
            return;
        }

        getBridge().execute(() -> {
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            Bitmap original = null;
            Bitmap scaled = null;
            try {
                if ("content".equalsIgnoreCase(scheme)) {
                    retriever.setDataSource(getContext(), uri);
                } else {
                    String path = uri.getPath();
                    if (path == null || path.isEmpty()) {
                        call.reject("The file URI does not contain a path.");
                        return;
                    }
                    retriever.setDataSource(path);
                }
                // Decode the closest presentation frame, not only the closest keyframe.
                // API 27+ can scale during extraction to avoid allocating a full-resolution bitmap.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    original = retriever.getScaledFrameAtTime(
                        timeUs, MediaMetadataRetriever.OPTION_CLOSEST, maxWidth, maxHeight
                    );
                } else {
                    original = retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST);
                }
                if (original == null) {
                    call.reject("Android could not decode a video frame at the requested time.");
                    return;
                }
                float scale = Math.min(1f, Math.min(
                    (float) maxWidth / original.getWidth(),
                    (float) maxHeight / original.getHeight()
                ));
                int width = Math.max(1, Math.round(original.getWidth() * scale));
                int height = Math.max(1, Math.round(original.getHeight() * scale));
                scaled = (width == original.getWidth() && height == original.getHeight())
                    ? original : Bitmap.createScaledBitmap(original, width, height, true);

                ByteArrayOutputStream output = new ByteArrayOutputStream();
                if (!scaled.compress(Bitmap.CompressFormat.JPEG, quality, output)) {
                    call.reject("Android could not encode the decoded video frame.");
                    return;
                }
                byte[] bytes = output.toByteArray();
                if (bytes.length > 8 * 1024 * 1024) {
                    call.reject("The decoded frame exceeds the 8 MB transfer limit.");
                    return;
                }
                JSObject result = new JSObject();
                result.put("uri", source);
                result.put("timeUs", timeUs);
                result.put("width", width);
                result.put("height", height);
                result.put("mimeType", "image/jpeg");
                result.put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                call.resolve(result);
            } catch (RuntimeException error) {
                call.reject("Android could not decode this video frame: " + error.getMessage(), error);
            } finally {
                if (scaled != null && scaled != original) scaled.recycle();
                if (original != null) original.recycle();
                try {
                    retriever.release();
                } catch (IOException ignored) {
                    // A release failure must not mask a successfully decoded frame or its original error.
                }
            }
        });
    }

    private static void copyInteger(MediaFormat source, JSObject target, String key, String outputKey) {
        if (source.containsKey(key)) target.put(outputKey, source.getInteger(key));
    }
}
