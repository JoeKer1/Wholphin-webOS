(function (root) {
  "use strict";
  root.EmberPlatform = {
    id: "tizen",
    deviceName: "Samsung TV",
    nativePlayback: false,
    playbackName: "Samsung AVPlay",
    playbackPolicy: function (source, options, subtitleIndex, audioIndex) {
      var fallback = { native: false, reason: "Samsung AVPlay compatibility playback" };
      if (!options.native || !root.webapis || !root.webapis.avplay ||
          !source || !/^(mkv|mp4)$/i.test(source.Container) || (subtitleIndex != null && subtitleIndex >= 0))
        return fallback;

      var streams = source.MediaStreams || [];
      var video = streams.find(function (s) { return s.Type === "Video"; });
      if (!video || !/^hevc$/i.test(video.Codec) || !/^(main|main 10)$/i.test(video.Profile) ||
          video.BitDepth > 10 || video.RealFrameRate > 60) return fallback;

      var mkv = /^mkv$/i.test(source.Container);
      // AVPlay can use the HDR10 base layer of Profile 8.1, not arbitrary DV files.
      var baseLayer = mkv && video.VideoRangeType === "DOVIWithHDR10Plus" &&
        video.DvProfile === 8 && video.DvBlSignalCompatibilityId === 1;
      var hdr = video.VideoRangeType === "HDR10" || baseLayer;
      if ((!hdr && (!mkv || video.VideoRangeType !== "SDR")) ||
          !(video.Width > 0 && video.Width <= (hdr ? 3840 : 1920) &&
            video.Height > 0 && video.Height <= (hdr ? 2160 : 1080)) ||
          (hdr && (video.BitDepth !== 10 || !/^main 10$/i.test(video.Profile))) ||
          video.Level > (hdr ? 153 : 123)) return fallback;

      var audio = streams.filter(function (s) { return s.Type === "Audio" && !s.IsExternal; });
      var embedded = audio.find(function (s) { return s.IsDefault; }) || audio[0];
      var selected = audioIndex == null ? source.DefaultAudioStreamIndex : audioIndex;
      var track = selected == null ? embedded : audio.find(function (s) { return s.Index === selected; });
      if (!track) return fallback;
      if (mkv && hdr && !baseLayer && /^(truehd|dts|dca)$/i.test(track.Codec)) {
        return { native: true, audioRemux: true, maxAudioChannels: 2,
          reason: "Samsung AVPlay HDR10 video with AAC audio conversion" };
      }
      // Static playback cannot select another embedded language.
      if (track !== embedded || !(hdr ? /^ac3$/i : /^aac$/i).test(track.Codec) ||
          !(track.Channels > 0 && track.Channels <= 6)) return fallback;
      return { native: true, maxAudioChannels: 6, hdr: hdr,
        reason: baseLayer ? "Samsung AVPlay HDR10 base layer (Profile 8.1 MKV)"
          : hdr ? "Samsung AVPlay HDR10 " + source.Container.toUpperCase() : "Samsung AVPlay HEVC MKV" };
    },
    playbackProfile: function (profile, source, policy) {
      profile.Name = policy.reason;
      if (policy.audioRemux) {
        // Keep the HEVC ranges and dimensions from the native codec profile.
        var hls = profile.TranscodingProfiles[0];
        hls.Container = "ts";
        hls.AudioCodec = "aac";
        hls.MaxAudioChannels = "2";
        profile.DirectPlayProfiles = [];
      } else {
        if (policy.hdr) profile.MaxStreamingBitrate = 60000000;
        profile.DirectPlayProfiles.push({
          Type: "Video", Container: source.Container.toLowerCase(), VideoCodec: "hevc",
          AudioCodec: policy.hdr ? "ac3" : "aac",
        });
      }
      return profile;
    },
    keyCode: function (event) {
      return event.keyCode === 10009
        ? 27
        : event.keyCode === 10252
          ? 179
          : event.keyCode;
    },
    exit: function () {
      root.tizen.application.getCurrentApplication().exit();
    },
    createPlayer: function (element) {
      return root.webapis && root.webapis.avplay
        ? root.EmberAVPlay(element, root.webapis.avplay)
        : element;
    },
  };
  document.documentElement.classList.add("platform-tizen");
  if (!root.CSS || !CSS.supports("display", "grid"))
    document.documentElement.classList.add("legacy-grid");
  try {
    [
      "MediaPlay",
      "MediaPause",
      "MediaPlayPause",
      "MediaStop",
      "MediaRewind",
      "MediaFastForward",
    ].forEach(function (key) {
      try {
        root.tizen.tvinputdevice.registerKey(key);
      } catch (_) {}
    });
  } catch (_) {}
})(window);
