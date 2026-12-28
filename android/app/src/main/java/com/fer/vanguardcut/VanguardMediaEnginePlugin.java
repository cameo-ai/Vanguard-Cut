package com.fer.vanguardcut;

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

    private static void copyInteger(MediaFormat source, JSObject target, String key, String outputKey) {
        if (source.containsKey(key)) target.put(outputKey, source.getInteger(key));
    }
}
