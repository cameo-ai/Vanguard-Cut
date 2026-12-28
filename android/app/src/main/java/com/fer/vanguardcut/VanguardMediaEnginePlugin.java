package com.fer.vanguardcut;

import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.util.Base64;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Locale;

@CapacitorPlugin(name = "VanguardMediaEngine")
public class VanguardMediaEnginePlugin extends Plugin {
    @PluginMethod
    public void getCapabilities(PluginCall call) {
        JSArray decoders = new JSArray();
        JSArray encoders = new JSArray();
        MediaCodecList codecList = new MediaCodecList(MediaCodecList.ALL_CODECS);

        for (MediaCodecInfo codec : codecList.getCodecInfos()) {
            for (String supportedType : codec.getSupportedTypes()) {
                if (!supportedType.toLowerCase(Locale.ROOT).startsWith("video/")) continue;
                JSObject entry = new JSObject();
                entry.put("name", codec.getName());
                entry.put("mimeType", supportedType.toLowerCase(Locale.ROOT));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    entry.put("hardwareAccelerated", codec.isHardwareAccelerated());
                    entry.put("softwareOnly", codec.isSoftwareOnly());
                    entry.put("vendor", codec.isVendor());
                }
                if (codec.isEncoder()) encoders.put(entry);
                else decoders.put(entry);
            }
        }

        JSObject result = new JSObject();
        result.put("platform", "android");
        result.put("apiLevel", Build.VERSION.SDK_INT);
        result.put("videoDecoders", decoders);
        result.put("videoEncoders", encoders);
        call.resolve(result);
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

        getBridge().executeOnThreadPool(() -> {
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
            } catch (IOException | RuntimeException error) {
                call.reject("Android could not decode this video frame: " + error.getMessage(), error);
            } finally {
                if (scaled != null && scaled != original) scaled.recycle();
                if (original != null) original.recycle();
                retriever.release();
            }
        });
    }

    private static void copyInteger(MediaFormat source, JSObject target, String key, String outputKey) {
        if (source.containsKey(key)) target.put(outputKey, source.getInteger(key));
    }
}
