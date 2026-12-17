(function (root) {
  "use strict";
  var receive = function () {}, updateListener = function () {};
  var voiceRequest = null, voiceId = 0;
  function command(action, values) {
    root.EmberAndroid.command(JSON.stringify(Object.assign({ action: action }, values || {})));
  }
  var seerrJobs = {}, seerrId = 0;
  root.EmberFireTV = {
    voiceSearchResult: function (result) {
      if (!voiceRequest || result.id !== voiceRequest.id) return;
      var resolve = voiceRequest.resolve;
      voiceRequest = null;
      resolve(result);
    },
    updateResult: function (data) { updateListener(data); },
    seerrResult: function (result) {
      var job = seerrJobs[result.id];
      if (!job) return;
      delete seerrJobs[result.id]; clearTimeout(job.timer);
      if (result.status >= 200 && result.status < 300) job.resolve(result.data);
      else { var error = new Error(result.error || "Could not connect to Seerr."); error.status = result.status; job.reject(error); }
    },
    receive: function (data) { receive(data); },
    key: function (code, phase, repeat) {
      phase = phase === "keyup" ? "keyup" : "keydown";
      if (phase === "keydown" && code === 457 && !document.getElementById("player").hidden && !document.body.classList.contains("live-preview")) {
        document.getElementById("player-options").click();
        return;
      }
      // Bubble from the focused control so nested menus can handle Back first.
      (document.activeElement || document).dispatchEvent(new KeyboardEvent(phase, { keyCode: code, which: code, repeat: !!repeat, bubbles: true, cancelable: true }));
    },
  };
  function capabilities() {
    try { return JSON.parse(root.EmberAndroid.capabilities()); } catch (_) { return {}; }
  }
  function supportsHomeSearch() {
    try { return root.EmberAndroid.supportsHomeSearch(); } catch (_) { return false; }
  }
  function hdrOptions() {
    try { return JSON.parse(localStorage.getItem("ember-hdr-options")) || {}; } catch (_) { return {}; }
  }
  function playbackCapabilities() { return root.EmberFirePlayback.effectiveCapabilities(capabilities(), hdrOptions()); }
  // HTTPS WebViews block HTTP <img> requests even with mixed-content enabled.
  // Fetch keeps LAN HTTP support, while blob URLs remain local to this page.
  var imageRequests = new WeakMap();
  function loadImage(img, url) {
    var previous = imageRequests.get(img);
    if (previous && previous.abort) previous.abort();
    if (!/^http:\/\//i.test(url)) {
      imageRequests.delete(img);
      img.src = url;
      return;
    }
    var token = typeof AbortController === "function" ? new AbortController() : {};
    imageRequests.set(img, token);
    fetch(url, { signal: token.signal, credentials: "omit", referrerPolicy: "no-referrer" })
      .then(function (response) {
        if (!response.ok) throw new Error("Image unavailable");
        return response.blob();
      })
      .then(function (blob) {
        if (imageRequests.get(img) !== token) return;
        var source = URL.createObjectURL(blob);
        imageRequests.delete(img);
        function release() {
          URL.revokeObjectURL(source);
          img.removeEventListener("load", release);
          img.removeEventListener("error", release);
        }
        img.addEventListener("load", release);
        img.addEventListener("error", release);
        img.src = source;
      })
      .catch(function () {
        if (imageRequests.get(img) !== token) return;
        imageRequests.delete(img);
        img.dispatchEvent(new Event("error"));
      });
  }
  var deviceIdentity = capabilities(),
    deviceName = deviceIdentity.deviceName || "Fire TV",
    playbackName = deviceIdentity.playbackName || deviceName + " Media3";
  root.EmberPlatform = {
    homeSearch: supportsHomeSearch() ? {
      profile: function (profile) { root.EmberAndroid.homeSearchProfile(profile); },
      publish: function (profile, items) { root.EmberAndroid.publishHomeTitles(profile, JSON.stringify(items)); },
      takeTitle: function (profile) { return JSON.parse(root.EmberAndroid.takeHomeTitle(profile) || "null"); },
    } : null,
    voiceSearch: root.EmberAndroid && typeof root.EmberAndroid.voiceSearch === "function"
      ? function () {
          if (voiceRequest) return Promise.resolve({status: "cancelled"});
          return new Promise(function (resolve) {
            var id = ++voiceId;
            voiceRequest = {id: id, resolve: resolve};
            try { root.EmberAndroid.voiceSearch(id); }
            catch (_) { voiceRequest = null; resolve({status: "unavailable"}); }
          });
        }
      : null,
    setSystemProfile: function (profile) {
      try { root.EmberAndroid.systemProfile(profile); } catch (_) {}
    },
    syncContinueWatching: function (request) {
      try { root.EmberAndroid.syncWatchNext(JSON.stringify(request)); } catch (_) {}
    },
    takeSystemResume: function (profile) {
      try { return JSON.parse(root.EmberAndroid.takeSystemResume(profile) || "null"); } catch (_) { return null; }
    },
    appVersion: function () { try { return root.EmberAndroid.appVersion(); } catch (_) { return ""; } },
    updateApp: function (action, callback) {
      if (callback) updateListener = callback;
      root.EmberAndroid.updateCommand(action);
    },
    seerrRequest: function (values) {
      return new Promise(function (resolve, reject) {
        var id = ++seerrId;
        seerrJobs[id] = {resolve: resolve, reject: reject, timer: setTimeout(function () { delete seerrJobs[id]; reject(new Error("Seerr request timed out. Try again.")); }, 45000)};
        try { root.EmberAndroid.seerrRequest(JSON.stringify(Object.assign({id: id}, values))); }
        catch (_) { clearTimeout(seerrJobs[id].timer); delete seerrJobs[id]; reject(new Error("Update the Ember app to connect to Seerr.")); }
      });
    },
    displayMatching: function () { var modes = capabilities().displayMatching; return modes && (modes.rate || modes.resolution) ? modes : null; },
    configureDisplay: function (mode) {
      // Optional bridge capability must never prevent playback in older wrappers.
      try { command("displayPreferences", {mode: mode}); } catch (_) {}
    },
    loadImage: loadImage,
    hdrOptions: hdrOptions,
    saveHdrOptions: function (value) { localStorage.setItem("ember-hdr-options", JSON.stringify(value)); },
    playbackDiagnostics: capabilities,
    nativeSubtitle: function (source, index) { return root.EmberFirePlayback.nativeSubtitle(source, index); },
    supportsMpv: deviceIdentity.mpv === true,
    playbackPolicy: function (source, options, index) { return root.EmberFirePlayback.policy(source, options, index, playbackCapabilities()); },
    playbackProfile: function (fallback, source, policy) { return root.EmberFirePlayback.profile(playbackCapabilities(), fallback, source, policy && policy.mpv); },
    playbackTracks: function () { return root.EmberFirePlayback.tracks.apply(null, arguments); },
    id: "firetv",
    deviceName: deviceName,
    playbackName: playbackName,
    nativePlayback: false,
    keyCode: function (event) { return event.keyCode; },
    exit: function () { command("exit"); },
    createPlayer: function (element) {
      var source = "", id = 0, ready = false, paused = true, seeking = false,
        time = 0, duration = NaN, width = 0, height = 0, error = null, trackChange = null,
        range = null, format = null, diagnostics = null, pending = [], lastRect = "", media = {}, mediaKey = "", tracks = { audio: -1, subtitle: -1 };
      function settleTracks(reason) {
        if (!trackChange) return;
        root.clearTimeout(trackChange.timer);
        var change = trackChange; trackChange = null;
        if (reason) change.reject(reason); else change.resolve();
      }
      function emit(type) { element.dispatchEvent(new Event(type)); }
      function settle(reason) {
        var jobs = pending;
        pending = [];
        jobs.forEach(function (job) { if (reason) job.reject(reason); else job.resolve(); });
      }
      function send(action, values) { command(action, Object.assign({ id: id }, values || {})); }
      function rect() {
        if (!source || element.parentNode.hidden) return;
        var bounds = element.parentNode.getBoundingClientRect(),
          values = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
            viewportWidth: innerWidth, viewportHeight: innerHeight, fill: element.style.objectFit === "cover" },
          key = JSON.stringify(values);
        if (key !== lastRect) { send("rect", values); lastRect = key; }
      }
      receive = function (data) {
        if (data.id !== id || !source) return;
        if (data.type === "media-command") {
          element.dispatchEvent(new CustomEvent("ember-media-command", {detail: {action: data.action, position: data.position}}));
          return;
        }
        if (data.type === "trackschanged" || data.type === "tracksfailed") {
          settleTracks(data.type === "tracksfailed" ? new Error("Native subtitle track is unavailable") : null);
          return;
        }
        time = Math.max(0, Number(data.position) || 0) / 1000;
        duration = data.live ? Infinity : data.duration > 0 ? data.duration / 1000 : NaN;
        if (typeof data.paused === "boolean") paused = data.paused;
        width = data.width || 0; height = data.height || 0;
        format = data.format || null;
        diagnostics = data.diagnostics || null;
        range = data.seekEnd > data.seekStart ? [data.seekStart / 1000, data.seekEnd / 1000] : null;
        if (data.type === "loadedmetadata") ready = true;
        if (data.type === "seeked") seeking = false;
        if (data.type === "playing") settle();
        if (data.type === "ended") paused = true;
        if (data.type === "error") {
          ready = false;
          seeking = false;
          range = null;
          error = { code: 4, message: deviceName + " playback failed." };
          settleTracks(new Error(error.message));
          settle(new Error(error.message));
        }
        rect();
        emit(data.type);
      };
      var player = {
        style: element.style,
        addEventListener: element.addEventListener.bind(element),
        removeEventListener: element.removeEventListener.bind(element),
        configure: function (value) { tracks = value; },
        setMediaInfo: function (value) {
          media = value;
          var key = JSON.stringify(value);
          if (key !== mediaKey && source && ready) send("mediaInfo", {media: value});
          mediaKey = key;
        },
        nativeFormat: function () { return format; },
        nativeDiagnostics: function () { return diagnostics; },
        setArtwork: function (request) {
          try { root.EmberAndroid.artwork(JSON.stringify(request)); } catch (_) {}
        },
        getVideoPlaybackQuality: function () {
          return { droppedVideoFrames: diagnostics && diagnostics.dropped,
            totalVideoFrames: diagnostics && Number.isFinite(diagnostics.rendered) && Number.isFinite(diagnostics.dropped)
              ? diagnostics.rendered + diagnostics.dropped : null };
        },
        selectTracks: function (value) {
          if (!source || !ready || value.unavailable) return Promise.reject(new Error("Native tracks are unavailable"));
          settleTracks(new Error("Track change replaced"));
          return new Promise(function (resolve, reject) {
            trackChange = { resolve: resolve, reject: reject, timer: root.setTimeout(function () { settleTracks(new Error("Track change timed out")); }, 5000) };
            send("tracks", { tracks: value });
          });
        },
        load: function () {
          settle(new Error("Playback cancelled."));
          settleTracks(new Error("Playback cancelled."));
          send("close");
          id++;
          ready = false; paused = true; seeking = false;
          width = height = 0;
          time = 0; duration = NaN; range = null; format = null; diagnostics = null; error = null; lastRect = "";
          if (source) { send("load", { url: source.split("#")[0], tracks: tracks, media: media }); rect(); }
        },
        play: function () {
          return new Promise(function (resolve, reject) {
            if (error) return reject(new Error(error.message));
            if (!source) return reject(new Error("No playback source."));
            pending.push({ resolve: resolve, reject: reject });
            send("play");
          });
        },
        pause: function () { paused = true; send("pause"); },
        removeAttribute: function (name) { if (name === "src") source = ""; },
      };
      Object.defineProperties(player, {
        src: { get: function () { return source; }, set: function (value) { source = value; } },
        currentTime: { get: function () { return time; }, set: function (value) {
          if (!ready || !Number.isFinite(value)) return;
          seeking = true; send("seek", { ms: Math.max(0, Math.round(value * 1000)) });
        } },
        duration: { get: function () { return duration; } },
        paused: { get: function () { return paused; } },
        seeking: { get: function () { return seeking; } },
        readyState: { get: function () { return ready ? 4 : 0; } },
        error: { get: function () { return error; } },
        videoWidth: { get: function () { return width; } },
        videoHeight: { get: function () { return height; } },
        seekable: { get: function () { return { length: range ? 1 : 0,
          start: function () { return range[0]; }, end: function () { return range[1]; } }; } },
      });
      ["loadedmetadata", "seeked", "timeupdate", "playing", "play", "pause", "ended", "error"].forEach(function (name) {
        Object.defineProperty(player, "on" + name, {
          get: function () { return element["on" + name]; },
          set: function (handler) { element["on" + name] = handler; },
        });
      });
      // Only player geometry and the body preview mode affect the native surface.
      var observer = new MutationObserver(rect);
      observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
      observer.observe(element.parentNode, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
      observer.observe(element, { attributes: true, attributeFilter: ["style"] });
      root.addEventListener("resize", rect);
      return player;
    },
  };
  document.documentElement.classList.add("platform-firetv");
  if (!root.CSS || !CSS.supports("display", "grid")) document.documentElement.classList.add("legacy-grid");
})(window);
