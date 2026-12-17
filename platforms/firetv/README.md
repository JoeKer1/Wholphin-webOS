# Ember for Fire TV (experimental)

An isolated APK project for **Android-based Fire OS 6 and later** (Android API 25+), including Fire TV Stick 4K and compatible Fire TV televisions. Vega OS devices cannot install this APK.

The APK bundles Ember's shared UI from `webos/app` with a Fire TV platform adapter. AndroidX Media3 1.11.1 (matching upstream Wholphin) plays video underneath a transparent WebView, with Ember's remote controls, subtitle overlay and live-guide preview on top. Automatic playback now builds a Jellyfin profile from detected hardware video decoders and Media3's current Fire OS/HDMI audio capabilities. Supported files can direct-play (including 4K HDR10/HLG when reported by the decoder and connected display); unsupported audio can be converted while copying supported video. Decoded audio channel limits are queried per codec separately from HDMI passthrough. Compatibility remains selectable in Settings → Device and is retried automatically on playback errors. Native video uses SurfaceView to preserve HDR output. Dolby Vision remains on Compatibility pending profile-specific validation.

## Playback integration

- Hardware decoder probing bounds codec, resolution, frame rate, bit depth, bitrate and AVC/HEVC level. Missing capabilities retain conservative compatibility playback.
- Dolby AC-3/E-AC-3 are advertised only when decoding or the current audio route supports them. Output channels are bounded by that route; DTS/TrueHD are not advertised.
- Media3 decoder initialization fallback is enabled. Runtime failures retry Jellyfin compatibility negotiation at the same position, with the selected tracks and paused state retained.
- Direct-play audio and embedded subtitle selection maps Jellyfin stream indices to native track ordinals. Unsupported/mismatched native tracks fail into compatibility instead of silently selecting a different language.
- Embedded PGS, SRT/WebVTT and MOV text use native Media3 subtitle rendering. SSA/ASS uses libass 0.5.1 with a canvas overlay and MKV font attachment support, matching Wholphin on older Fire OS devices. Supported external ASS/SSA, SRT, WebVTT and TTML sidecars can retain Direct Play. Styled SRT/WebVTT web overlays remain available. Supported, already-loaded native subtitles switch on/off without restarting the video; unsupported tracks retain server conversion fallback. External PGS sidecars and MPV are not supported.
- Find subtitles in the pre-play subtitle menu or player to search configured Jellyfin providers for SRT/WebVTT downloads. The server stores downloads and must grant the user subtitle management permission. Newly downloaded native sidecars may require a brief player reload at the current position; existing subtitle switches stay in place.
- Live TV keeps its existing compatibility HLS and preview/tuner lifecycle.

These changes follow the device-profile and renderer-fallback approach in upstream Wholphin's `PlayerFactory` and `DeviceProfileService`; the bundled interface stays shared across platforms. Direct Play and embedded PGS on/off have been exercised on Fire TV hardware. ASS styling/font fidelity, audio passthrough and subtitle timing still need broader device validation.

## Build

Install JDK 17 and the official Android SDK with platform 36 and build-tools 35.0.0, and set `JAVA_HOME` and `ANDROID_HOME`. From the repository root:

```sh
npm ci
npm run package:firetv
```

The isolated Gradle wrapper downloads Gradle 8.11.1. The APK is written to `dist/ember-firetv-<version>-debug.apk`; staged web assets are in `dist/firetv`. `GRADLE` can override the wrapper executable.

This is a debug-signed sideload/test build, with application ID `tv.ember.jellyfin.debug`. It does not overwrite upstream Wholphin, Jellyfin or either TV-platform app. Back up your local Android debug keystore if you need to update this test installation consistently. Appstore distribution needs a separately configured release signing key; never commit signing keys or passwords.

## Sideload

Enable ADB debugging on the Fire TV and approve the computer's connection prompt:

```sh
adb connect FIRE_TV_IP:5555
adb -s FIRE_TV_IP:5555 install -r dist/ember-firetv-VERSION-debug.apk
adb -s FIRE_TV_IP:5555 shell am start -n tv.ember.jellyfin.debug/tv.ember.jellyfin.MainActivity
```

## Validation

```sh
npm test
npm run build
# With Playwright installed (or PLAYWRIGHT_MODULE pointing to it):
node test/firetv-browser.cjs
node test/navigation-browser.cjs
platforms/firetv/gradlew -p platforms/firetv lintDebug
```

The bridge tests cover asynchronous start, resume seek units, cancellation/stale events, preview bounds and live seek ranges. Browser tests cover app startup, server negotiation, remote pause, background cleanup, native ASS selection, audio switching, device-profile negotiation, same-position compatibility retry, platform settings and shared sidebar order. APK assembly/signature checks and Android lint pass. Physical Fire TV playback and remote/keyboard behavior still need device validation.

## Security and lifecycle

Only the bundled `appassets.androidplatform.net/assets/index.html` page can navigate in the WebView. Local file/content access and popups are disabled; default TLS validation stays enabled. The native bridge checks the current page before handling commands, allows only HTTP(S) media sources, keeps credentials out of playback errors, and ignores commands/events from replaced streams. HTTP/mixed content is deliberately enabled for user-configured Jellyfin LAN servers. LAN HTTP artwork is fetched as blobs to avoid Chromium mixed-image blocking; temporary blob URLs are released after decoding. The Fire TV CSP permits these local image blobs. The existing UI CSP and inert metadata rendering remain in effect.

On backgrounding, Ember stops its session/tuner and pauses native playback. Audio focus is handled by Media3. App data backup/transfer is disabled; sessions and settings remain local to this APK. WebView inspection is enabled only in debug builds.

Media3, AndroidX WebKit and their dependencies retain their upstream licenses. The shared Ember UI retains the repository's GPL license and Wholphin attribution.

## Android TV system integration (0.2.99)

Now Playing includes title, episode subtitle, artwork fetched with the active Jellyfin session, and a return-to-Ember action. Authentication stays inside Ember; public system metadata and launcher links contain no access token.

Android TV Watch Next receives up to 12 resumable videos for the active profile when Home loads and after playback stops. Cards resume from Jellyfin's current bookmark. Switching profiles or signing out clears published cards; a launcher link waits for its matching profile instead of bypassing profile selection. Android TV providers and launcher support vary, especially on DIRECTV and Fire TV. Playback information shows provider synchronization status; successful synchronization does not establish that the launcher displays a row.

Playback information updates native buffer depth, player state, dropped/rendered frame counts, rebuffer count/time, decoder names, selected audio format/channels, and video frame rate while the panel is open. These describe Media3's native playback, not measured receiver output or HDMI passthrough.

## Experimental mpv playback

On DIRECTV Android TV and Fire TV, open **Settings → Device → Playback mode → mpv (experimental)**. The choice is saved per profile. mpv handles eligible SDR direct-play files, including embedded ASS/SSA subtitles and fonts. Its audio decoder can handle additional formats such as DTS and TrueHD and downmix them when needed. Media3 handles HDR, Live TV, server-converted streams, and automatic Compatibility retry. **Options → Playback info** shows when mpv is active.

The APK links the native libraries from [Wholphin extensions v0.2.4](https://github.com/damontecres/wholphin-extensions/tree/v0.2.4/wholphin-mpv), including [mpv](https://github.com/mpv-player/mpv), FFmpeg and libass. The upstream repository contains the corresponding build scripts and dependency revisions. The extension includes ARM 32-bit, ARM 64-bit and x86-64 libraries.

For local builds, get the v0.2.4 release AAR from [upstream GitHub Packages](https://github.com/damontecres/wholphin-extensions/packages) or extract it from the [tagged upstream CI build](https://github.com/damontecres/wholphin-extensions/actions/runs/34638348625). Use the release AAR at `wholphin-mpv/build/outputs/aar/wholphin-mpv-release.aar` inside the CI archive. Put it at `platforms/firetv/app/libs/wholphin-mpv-release.aar` or set `EMBER_MPV_AAR` to its absolute path. Gradle verifies its SHA-256 before building.

```text
5a3853dc64f2938bbfbb635f92261d0a9f4587f60fc82c31b0a69a39d5da6432
```
