(function (root) {
  "use strict";
  root.EmberAVPlay = function (element, av) {
    var source = "",
      generation = 0,
      ready = false,
      paused = true,
      wantPlay = false,
      nativePlaying = false,
      clock = 0,
      duration = NaN,
      seeking = false,
      queuedSeek = null,
      directMkv = false,
      error = null,
      pending = [],
      lastRect = "";
    var object = document.createElement("object");
    object.type = "application/avplayer";
    object.id = "av-player";
    element.parentNode.insertBefore(object, element);
    function emit(name) {
      element.dispatchEvent(new Event(name));
    }
    function rejectPending(reason) {
      var jobs = pending;
      pending = [];
      jobs.forEach(function (job) {
        job.reject(reason);
      });
    }
    function fail(reason) {
      ready = false;
      // AVPlay also reports transport and cancellation errors. Only explicit
      // format failures should influence the next playback decision.
      var unsupported = /^PLAYER_ERROR_NOT_SUPPORTED_(FORMAT|VIDEO_CODEC|AUDIO_CODEC)$/.test(reason);
      error = { code: unsupported ? 4 : 0, message: "Samsung playback failed." };
      rejectPending(new Error(error.message));
      emit("error");
    }
    function close() {
      generation++;
      ready = false;
      paused = true;
      wantPlay = false;
      nativePlaying = false;
      seeking = false;
      queuedSeek = null;
      lastRect = "";
      rejectPending(new Error("Playback cancelled."));
      try {
        if (av.getState() !== "NONE") av.stop();
        av.close();
      } catch (_) {}
    }
    function syncRect() {
      if (
        !source ||
        !element.parentNode ||
        element.parentNode.hidden ||
        seeking
      )
        return;
      var rect = element.parentNode.getBoundingClientRect(),
        scale = 1920 / root.innerWidth,
        key = [
          rect.left,
          rect.top,
          rect.width,
          rect.height,
          element.style.objectFit,
        ].join(":");
      if (key === lastRect) return;
      try {
        av.setDisplayRect(
          Math.round(rect.left * scale),
          Math.round(rect.top * scale),
          Math.max(1, Math.round(rect.width * scale)),
          Math.max(1, Math.round(rect.height * scale)),
        );
        av.setDisplayMethod(
          element.style.objectFit === "cover"
            ? "PLAYER_DISPLAY_MODE_FULL_SCREEN"
            : "PLAYER_DISPLAY_MODE_LETTER_BOX",
        );
        lastRect = key;
      } catch (_) {}
    }
    function syncPlayback() {
      if (!ready || seeking) return;
      if (!wantPlay) {
        if (nativePlaying) {
          try {
            av.pause();
            nativePlaying = false;
          } catch (_) {
            fail();
            return;
          }
        }
        var waiting = pending;
        pending = [];
        waiting.forEach(function (job) {
          job.resolve();
        });
        return;
      }
      try {
        if (!nativePlaying) av.play();
        nativePlaying = true;
        paused = false;
        syncRect();
        emit("play");
        emit("playing");
        var jobs = pending;
        pending = [];
        jobs.forEach(function (job) {
          job.resolve();
        });
      } catch (_) {
        fail();
      }
    }
    function load() {
      close();
      clock = 0;
      duration = NaN;
      error = null;
      if (!source) return;
      var token = generation;
      try {
        av.open(source.split("#")[0]);
        av.setListener({
          oncurrentplaytime: function (ms) {
            if (token !== generation) return;
            if (seeking) return;
            clock = ms / 1000;
            syncRect();
            emit("timeupdate");
          },
          onstreamcompleted: function () {
            if (token !== generation) return;
            nativePlaying = false;
            paused = true;
            emit("ended");
          },
          onerror: function (reason) {
            if (token === generation) fail(reason);
          },
          onbufferingstart: function () {
            if (token === generation) emit("waiting");
          },
          onbufferingcomplete: function () {
            if (token === generation && !paused) emit("playing");
          },
        });
        syncRect();
        av.prepareAsync(
          function () {
            if (token !== generation) return;
            ready = true;
            try {
              duration =
                av.getStreamingProperty("IS_LIVE").toLowerCase() === "true"
                  ? Infinity
                  : av.getDuration() / 1000;
              av.setSilentSubtitle(true);
            } catch (_) {
              duration = av.getDuration() / 1000;
            }
            emit("loadedmetadata");
            if (pending.length) syncPlayback();
          },
          function (reason) {
            if (token === generation) fail(reason);
          },
        );
      } catch (_) {
        if (token === generation) fail();
      }
    }
    function videoDimension(key) {
      if (!ready) return 0;
      try {
        var stream = av.getCurrentStreamInfo().find(function (track) { return track.type === "VIDEO"; });
        return Number(JSON.parse(stream.extra_info)[key]) || 0;
      } catch (_) { return 0; }
    }
    var player = {
      setDirectContainer: function (container) {
        directMkv = /^mkv$/i.test(container);
      },
      style: element.style,
      load: load,
      play: function () {
        return new Promise(function (resolve, reject) {
          if (error) {
            reject(new Error(error.message));
            return;
          }
          wantPlay = true;
          pending.push({ resolve: resolve, reject: reject });
          syncPlayback();
        });
      },
      pause: function () {
        wantPlay = false;
        syncPlayback();
        paused = true;
        emit("pause");
      },
      removeAttribute: function (name) {
        if (name === "src") source = "";
        else element.removeAttribute(name);
      },
      addEventListener: element.addEventListener.bind(element),
      removeEventListener: element.removeEventListener.bind(element),
    };
    Object.defineProperties(player, {
      src: {
        get: function () {
          return source;
        },
        set: function (value) {
          source = value || "";
        },
      },
      currentTime: {
        get: function () {
          return clock;
        },
        set: function (seconds) {
          if (!ready || !Number.isFinite(seconds)) return;
          seconds = Math.max(0, seconds);
          if (seeking) {
            queuedSeek = seconds;
            return;
          }
          var token = generation, firstLanding = null, restoring = false;
          function finishSeek(success) {
            if (token !== generation || !ready) return;
            if (success) {
              var landed = seconds;
              try {
                var ms = av.getCurrentTime();
                if (Number.isFinite(ms) && ms >= 0) landed = ms / 1000;
              } catch (_) {}
              clock = landed;
            }
            seeking = false;
            if (queuedSeek != null) {
              var next = queuedSeek;
              queuedSeek = null;
              player.currentTime = next;
              return;
            }
            // AVPlay snaps in the direction of travel on long-GOP MKVs.
            // Compare both neighbouring frames. If reversing was worse,
            // return once to the first side. Never retry a queued target.
            if (success && directMkv && Number.isFinite(duration) && !restoring) {
              var miss = Math.abs(clock - seconds);
              if (firstLanding == null && miss > 5) {
                firstLanding = clock;
                requestSeek();
                return;
              }
              if (firstLanding != null && miss > Math.abs(firstLanding - seconds) + 0.25 &&
                  (firstLanding - seconds) * (clock - seconds) < 0) {
                restoring = true;
                requestSeek();
                return;
              }
            }
            if (pending.length || (!wantPlay && nativePlaying)) syncPlayback();
            if (token !== generation) return;
            emit("seeked");
            if (success) emit("timeupdate");
          }
          function requestSeek() {
            seeking = true;
            try {
              av.seekTo(
                Math.round(seconds * 1000),
                function () { finishSeek(true); },
                function () { finishSeek(false); },
              );
            } catch (_) {
              finishSeek(false);
            }
          }
          requestSeek();
        },
      },
      duration: {
        get: function () {
          return duration;
        },
      },
      readyState: {
        get: function () { return ready ? 4 : 0; },
      },
      paused: {
        get: function () {
          return paused;
        },
      },
      seeking: {
        get: function () {
          return seeking;
        },
      },
      error: {
        get: function () {
          return error;
        },
      },
      videoWidth: {
        get: function () {
          return videoDimension("Width");
        },
      },
      videoHeight: {
        get: function () {
          return videoDimension("Height");
        },
      },
      seekable: {
        get: function () {
          var from = 0,
            to = duration;
          try {
            if (duration === Infinity) {
              var values = av
                .getStreamingProperty("GET_LIVE_DURATION")
                .split("|");
              from = Number(values[0]) / 1000;
              to = Number(values[1]) / 1000;
            }
          } catch (_) {
            to = NaN;
          }
          var valid =
            ready &&
            Number.isFinite(from) &&
            Number.isFinite(to) &&
            to > from &&
            clock >= from - 1 &&
            clock <= to + 5;
          return {
            length: valid ? 1 : 0,
            start: function () {
              return from;
            },
            end: function () {
              return to;
            },
          };
        },
      },
    });
    [
      "loadedmetadata",
      "timeupdate",
      "playing",
      "play",
      "pause",
      "ended",
      "error",
    ].forEach(function (name) {
      Object.defineProperty(player, "on" + name, {
        get: function () {
          return element["on" + name];
        },
        set: function (handler) {
          element["on" + name] = handler;
        },
      });
    });
    // Only player geometry and the body preview mode affect the native surface.
    var observer = new MutationObserver(syncRect);
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    observer.observe(element.parentNode, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
    observer.observe(element, { attributes: true, attributeFilter: ["style"] });
    root.addEventListener("resize", syncRect);
    return player;
  };
})(window);
