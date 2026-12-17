package tv.ember.jellyfin;

import android.content.Context;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Surface;
import androidx.media3.common.Player;
import com.github.damontecres.wholphin.mpv.MPVLib;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import org.json.JSONArray;
import org.json.JSONObject;

/** Owns one libmpv file and translates its state into the existing Ember video bridge. */
final class MpvPlayback implements MPVLib.EventObserver {
    interface Events { void send(String type, Snapshot state); }

    static final class Snapshot {
        final long position, duration, buffer;
        final int width, height, state;
        final boolean paused, seekable;
        final double fps;
        Snapshot(MPVLib mpv, boolean ready, boolean paused, boolean ended) {
            this.paused = paused;
            position = milliseconds(mpv.getPropertyDouble("time-pos"), 0);
            duration = milliseconds(mpv.getPropertyDouble("duration"), -1);
            buffer = milliseconds(mpv.getPropertyDouble("demuxer-cache-duration"), 0);
            width = integer(mpv.getPropertyInt("width"));
            height = integer(mpv.getPropertyInt("height"));
            Double frameRate = mpv.getPropertyDouble("container-fps");
            fps = frameRate != null && Double.isFinite(frameRate) ? frameRate : -1;
            seekable = Boolean.TRUE.equals(mpv.getPropertyBoolean("seekable"));
            state = ended ? Player.STATE_ENDED : !ready || Boolean.TRUE.equals(mpv.getPropertyBoolean("paused-for-cache"))
                ? Player.STATE_BUFFERING : Player.STATE_READY;
        }
    }

    // The upstream JNI binding owns a process-wide mpv handle. Serialize destroy and create across sessions.
    private static final Handler WORKER;
    static {
        HandlerThread thread = new HandlerThread("Ember mpv");
        thread.start();
        WORKER = new Handler(thread.getLooper());
    }

    private final Context context;
    private final Handler main;
    private final Events events;
    private final Uri uri;
    private final AudioManager audio;
    private final AudioManager.OnAudioFocusChangeListener focus = change -> {
        if (change < 0) {
            if (change == AudioManager.AUDIOFOCUS_LOSS) hasFocus = false;
            pause();
        }
    };
    private final JSONObject initialTracks;
    private volatile boolean closed;
    private MPVLib mpv;
    private boolean created, attached, ready, paused = true, ended, failed, opened;
    private boolean fill, hasFocus, seeking;
    private String selectedSidecar;
    private int externalTrack = -1, lastState;
    private File trustBundle;

    MpvPlayback(Context context, Handler main, Uri uri, JSONObject tracks, Events events) {
        this.context = context.getApplicationContext();
        this.main = main;
        this.uri = uri;
        initialTracks = tracks;
        this.events = events;
        audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        WORKER.postDelayed(timeout, 20000);
    }

    void open(Surface surface) {
        WORKER.post(() -> {
            if (closed || opened || failed || !surface.isValid()) return;
            opened = true;
            try {
                if ("https".equals(uri.getScheme())) exportTrustAnchors();
                mpv = MPVLib.INSTANCE;
                mpv.create(context);
                created = true;
                try {
                    configure();
                } finally {
                    mpv.init();
                }
                MPVLib.setObserver(this);
                mpv.observeProperty("eof-reached", MPVLib.FORMAT_FLAG);
                mpv.attachSurface(surface);
                attached = true;
                mpv.setPropertyDouble("panscan", fill ? 1 : 0);
                mpv.setPropertyString("sid", "no");
                command("loadfile", uri.toString());
                sample();
            } catch (Exception | LinkageError error) {
                fail();
            }
        });
    }

    private void configure() {
        option("msg-level", "all=no");
        option("config", "no");
        option("load-scripts", "no");
        option("load-unsafe-playlists", "no");
        option("autoload-files", "no");
        option("sub-auto", "no");
        option("audio-file-auto", "no");
        option("pause", "yes");
        option("keep-open", "yes");
        option("hwdec", "mediacodec,mediacodec-copy");
        option("hwdec-codecs", "h264,hevc,vp9,av1");
        option("vo", "gpu");
        option("gpu-context", "android");
        option("opengl-es", "yes");
        option("audio-channels", "auto-safe");
        option("demuxer-max-bytes", "48MiB");
        option("demuxer-max-back-bytes", "16MiB");
        option("network-timeout", "15");
        option("tls-verify", "yes");
        if (trustBundle != null) option("tls-ca-file", trustBundle.getPath());
    }

    // FFmpeg's native TLS implementation needs the platform trust anchors in PEM form.
    private void exportTrustAnchors() throws Exception {
        TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        factory.init((java.security.KeyStore) null);
        trustBundle = File.createTempFile("mpv-ca-", ".pem", context.getCacheDir());
        try (FileOutputStream output = new FileOutputStream(trustBundle)) {
            for (TrustManager manager : factory.getTrustManagers()) {
                if (!(manager instanceof X509TrustManager)) continue;
                for (X509Certificate issuer : ((X509TrustManager) manager).getAcceptedIssuers()) {
                    String pem = "-----BEGIN CERTIFICATE-----\n"
                        + android.util.Base64.encodeToString(issuer.getEncoded(), android.util.Base64.DEFAULT)
                        + "-----END CERTIFICATE-----\n";
                    output.write(pem.getBytes(StandardCharsets.US_ASCII));
                }
            }
        }
    }

    private void option(String name, String value) {
        if (mpv.setOptionString(name, value) < 0) throw new IllegalStateException("mpv option " + name);
    }

    private void command(String... args) {
        mpv.command(args);
    }

    void play() {
        if (closed) return;
        if (audio != null && !hasFocus) {
            hasFocus = audio.requestAudioFocus(focus, AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            if (!hasFocus) { WORKER.post(this::fail); return; }
        }
        WORKER.post(() -> setPaused(false));
    }

    void pause() { WORKER.post(() -> setPaused(true)); }

    private void setPaused(boolean value) {
        if (!ready || closed || failed || ended || paused == value) return;
        paused = value;
        mpv.setPropertyBoolean("pause", value);
        Snapshot state = snapshot();
        emit(value ? "pause" : "play", state);
        if (!value && state.state == Player.STATE_READY) emit("playing", state);
    }

    void seek(long position) {
        WORKER.post(() -> {
            if (!ready || closed || failed || ended) return;
            seeking = true;
            command("seek", Double.toString(Math.max(0, position) / 1000.0), "absolute+exact");
            WORKER.removeCallbacks(seekTimeout);
            WORKER.postDelayed(seekTimeout, 5000);
        });
    }

    void fill(boolean value) {
        WORKER.post(() -> {
            fill = value;
            if (created && !closed && !failed) mpv.setPropertyDouble("panscan", value ? 1 : 0);
        });
    }

    void tracks(JSONObject selection) {
        WORKER.post(() -> {
            if (!ready || closed || failed) return;
            emit(selectTracks(selection) ? "trackschanged" : "tracksfailed");
        });
    }

    private boolean selectTracks(JSONObject selection) {
        if (selection == null || selection.optBoolean("unavailable")) return false;
        int audioOrdinal = selection.optInt("audio", -1), subtitleOrdinal = selection.optInt("subtitle", -1);
        int audioId = trackId("audio", audioOrdinal), subtitleId = trackId("sub", subtitleOrdinal);
        if ((audioOrdinal >= 0 && audioId < 0) || (subtitleOrdinal >= 0 && subtitleId < 0)) return false;

        int externalIndex = selection.optInt("externalIndex", -1);
        if (externalIndex >= 0) {
            Uri text = sidecar(selection.optJSONArray("external"), externalIndex);
            if (text == null) return false;
            String url = text.toString();
            if (!url.equals(selectedSidecar)) {
                command("sub-add", url, "select");
                Integer chosen = mpv.getPropertyInt("sid");
                if (chosen == null || chosen == externalTrack || !isExternalSubtitle(chosen)) return false;
                if (externalTrack >= 0) command("sub-remove", String.valueOf(externalTrack));
                externalTrack = chosen;
                selectedSidecar = url;
            }
            subtitleId = externalTrack;
        }
        mpv.setPropertyString("sid", subtitleId < 0 ? "no" : String.valueOf(subtitleId));
        if (audioId >= 0) mpv.setPropertyInt("aid", audioId);
        return true;
    }

    private int trackId(String type, int ordinal) {
        if (ordinal < 0) return -1;
        int count = integer(mpv.getPropertyInt("track-list/count"));
        for (int i = 0; i < count; i++) {
            String key = "track-list/" + i + "/";
            if (type.equals(mpv.getPropertyString(key + "type"))
                && !Boolean.TRUE.equals(mpv.getPropertyBoolean(key + "external")) && ordinal-- == 0) {
                Integer id = mpv.getPropertyInt(key + "id");
                return id == null ? -1 : id;
            }
        }
        return -1;
    }

    private boolean isExternalSubtitle(int id) {
        int count = integer(mpv.getPropertyInt("track-list/count"));
        for (int i = 0; i < count; i++) {
            String key = "track-list/" + i + "/";
            if ("sub".equals(mpv.getPropertyString(key + "type"))
                && Integer.valueOf(id).equals(mpv.getPropertyInt(key + "id"))
                && Boolean.TRUE.equals(mpv.getPropertyBoolean(key + "external"))) return true;
        }
        return false;
    }

    private Uri sidecar(JSONArray tracks, int index) {
        if (tracks == null) return null;
        for (int i = 0; i < Math.min(32, tracks.length()); i++) {
            JSONObject entry = tracks.optJSONObject(i);
            if (entry == null || entry.optInt("index", -1) != index) continue;
            Uri text = Uri.parse(entry.optString("url"));
            if (uri.getScheme().equals(text.getScheme()) && uri.getAuthority().equals(text.getAuthority())
                && text.getUserInfo() == null) return text;
        }
        return null;
    }

    private final Runnable seekTimeout = () -> { if (seeking) fail(); };
    private final Runnable timeout = () -> { if (!ready) fail(); };
    private final Runnable poll = this::sample;

    private void sample() {
        if (!created || closed || failed || ended) return;
        Snapshot state = snapshot();
        if (lastState != state.state && state.state == Player.STATE_BUFFERING) emit("waiting", state);
        if (lastState == Player.STATE_BUFFERING && state.state == Player.STATE_READY && !paused) emit("playing", state);
        lastState = state.state;
        emit("timeupdate", state);
        WORKER.postDelayed(poll, 250);
    }

    private Snapshot snapshot() { return new Snapshot(mpv, ready, paused, ended); }
    private void emit(String type) { emit(type, created && !failed ? snapshot() : null); }
    private void emit(String type, Snapshot snapshot) {
        main.post(() -> { if (!closed) events.send(type, snapshot); });
    }

    private void fail() {
        if (closed || failed) return;
        failed = true;
        emit("error", null);
    }

    void close() {
        closed = true;
        if (audio != null && hasFocus) audio.abandonAudioFocus(focus);
        WORKER.post(() -> {
            WORKER.removeCallbacks(poll);
            WORKER.removeCallbacks(timeout);
            WORKER.removeCallbacks(seekTimeout);
            if (created) {
                MPVLib.setObserver(null);
                if (attached) {
                    command("stop");
                    mpv.detachSurface();
                }
                mpv.destroy();
            }
            if (trustBundle != null) trustBundle.delete();
        });
    }

    @Override public void event(int event) {
        if (event == MPVLib.EVENT_PLAYBACK_RESTART) {
            WORKER.post(() -> {
                if (!closed && !failed && seeking && !Boolean.TRUE.equals(mpv.getPropertyBoolean("seeking"))) {
                    seeking = false;
                    WORKER.removeCallbacks(seekTimeout);
                    emit("seeked");
                }
            });
            return;
        }
        if (event != MPVLib.EVENT_FILE_LOADED) return;
        WORKER.post(() -> {
            if (closed || failed || ready) return;
            if (!selectTracks(initialTracks)) { fail(); return; }
            ready = true;
            WORKER.removeCallbacks(timeout);
            emit("loadedmetadata");
        });
    }

    @Override public void eventEndFile(int reason, int error) {
        WORKER.post(() -> {
            if (closed || failed) return;
            if (reason == MPVLib.END_FILE_ERROR) fail();
            else if (reason == MPVLib.END_FILE_EOF) end();
        });
    }

    private void end() {
        if (ended || !ready) return;
        ended = true;
        emit("ended");
    }

    @Override public void eventProperty(String property, boolean value) {
        if (value && "eof-reached".equals(property)) WORKER.post(() -> {
            if (!closed && !failed) end();
        });
    }

    private static long milliseconds(Double seconds, long fallback) {
        return seconds == null || !Double.isFinite(seconds) || seconds < 0 ? fallback : Math.round(seconds * 1000);
    }

    private static int integer(Integer value) { return value == null ? 0 : value; }
}
