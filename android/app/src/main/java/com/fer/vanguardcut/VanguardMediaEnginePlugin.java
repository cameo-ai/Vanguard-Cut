package com.fer.vanguardcut;

import android.app.Activity;
import android.graphics.Bitmap;
import android.content.Intent;
import android.media.MediaMetadataRetriever;
import android.util.Base64;
import android.media.MediaCodecInfo;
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
