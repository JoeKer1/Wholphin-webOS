const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
function fixture() {
  const events = [],
    calls = [],
    parent = {
      hidden: false,
      insertBefore() {},
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 1920, height: 1080 };
      },
    },
    element = {
      style: { objectFit: "contain" },
      parentNode: parent,
      dispatchEvent(e) {
        events.push(e.type);
        this["on" + e.type]?.(e);
      },
      addEventListener() {},
      removeEventListener() {},
      removeAttribute() {},
    };
  let listener,
    prepared,
    seekSuccess,
    state = "NONE",
    live = false;
  const av = {
    getState: () => state,
    stop() {
      calls.push("stop");
      state = "IDLE";
    },
    close() {
      calls.push("close");
      state = "NONE";
    },
    open(url) {
      calls.push(["open", url]);
      state = "IDLE";
    },
    setListener(x) {
      listener = x;
    },
    setDisplayRect(...r) {
      calls.push(["rect", ...r]);
    },
    setDisplayMethod(x) {
      calls.push(["fit", x]);
    },
    prepareAsync(ok) {
      prepared = () => {
        state = "READY";
        ok();
      };
    },
    play() {
      calls.push("play");
      state = "PLAYING";
    },
    pause() {
      calls.push("pause");
      state = "PAUSED";
    },
    seekTo(ms, ok) {
      calls.push(["seek", ms]);
      seekSuccess = ok;
    },
    getDuration: () => 120000,
    getStreamingProperty: (k) =>
      k === "IS_LIVE" ? String(live) : "10000|60000",
    setSilentSubtitle() {},
  };
  const root = { innerWidth: 1920, addEventListener() {} };
  const context = {
    window: root,
    document: {
      createElement() {
        return {};
      },
      body: {},
    },
    MutationObserver: class {
      observe() {}
    },
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    Number,
    Promise,
    Error,
  };
  vm.runInNewContext(
    fs.readFileSync("platforms/tizen/avplay.js", "utf8"),
    context,
  );
  return {
    av,
    p: root.EmberAVPlay(element, av),
    events,
    calls,
    ready: () => prepared(),
    time: (ms) => listener.oncurrentplaytime(ms),
    fail: reason => listener.onerror(reason),
    seekDone: () => seekSuccess(),
    ended: () => listener.onstreamcompleted(),
    setLive: () => (live = true),
    capture: () => ({ ready: prepared, time: listener.oncurrentplaytime }),
    parent,
  };
}
test("AVPlay prepares asynchronously, seeks in milliseconds and preserves paused state", async () => {
  const f = fixture();
  f.p.src = "https://media.test/movie.m3u8#t=30";
  f.p.load();
  let played = false;
  const ready = f.p.play().then(() => (played = true));
  assert.equal(played, false);
  f.ready();
  await ready;
  assert.equal(f.p.paused, false);
  assert.ok(
    f.calls.some(
      (x) =>
        Array.isArray(x) &&
        x[0] === "open" &&
        x[1] === "https://media.test/movie.m3u8",
    ),
  );
  f.p.currentTime = 30;
  assert.equal(f.p.seeking, true);
  f.seekDone();
  assert.equal(f.p.currentTime, 30);
  assert.ok(
    f.calls.some((x) => Array.isArray(x) && x[0] === "seek" && x[1] === 30000),
  );
  f.p.pause();
  f.p.currentTime = 45;
  f.seekDone();
  assert.equal(f.p.paused, true);
  assert.equal(f.p.duration, 120);
  assert.ok(f.events.includes("loadedmetadata"));
  f.p.removeAttribute("src");
  f.p.load();
  assert.equal(f.p.src, "");
  assert.ok(f.calls.includes("close"));
});
test("AVPlay ignores stale preparation and time callbacks after source replacement", async () => {
  const f = fixture();
  f.p.src = "https://media.test/old";
  f.p.load();
  const old = f.capture(),
    oldReady = old.ready,
    oldTime = old.time;
  const pending = f.p.play();
  f.p.src = "https://media.test/new";
  f.p.load();
  await assert.rejects(pending, /cancelled/);
  oldReady();
  oldTime(90000);
  assert.equal(f.p.currentTime, 0);
  assert.equal(f.calls.filter((x) => x === "play").length, 0);
});
test("AVPlay exposes only a valid live seek range and updates preview bounds", async () => {
  const f = fixture();
  f.setLive();
  f.p.src = "https://media.test/live";
  f.p.load();
  const ready = f.p.play();
  f.ready();
  await ready;
  assert.equal(f.p.duration, Infinity);
  assert.equal(f.p.seekable.length, 0);
  f.time(30000);
  assert.equal(f.p.seekable.length, 1);
  assert.equal(f.p.seekable.start(0), 10);
  assert.equal(f.p.seekable.end(0), 60);
  f.parent.getBoundingClientRect = () => ({
    left: 1400,
    top: 24,
    width: 480,
    height: 270,
  });
  f.time(31000);
  assert.ok(
    f.calls.some(
      (x) =>
        Array.isArray(x) && x[0] === "rect" && x[1] === 1400 && x[3] === 480,
    ),
  );
});
test("AVPlay applies a pause requested during an outstanding seek", async () => {
  const f = fixture();
  f.p.src = "https://media.test/movie";
  f.p.load();
  assert.equal(f.p.readyState, 0);
  f.ready();
  assert.equal(f.p.readyState, 4);
  await f.p.play();
  f.p.currentTime = 30;
  f.p.pause();
  assert.equal(f.p.paused, true);
  assert.equal(f.calls.includes("pause"), false);
  f.seekDone();
  assert.equal(f.calls.at(-1), "pause");
  assert.equal(f.p.seeking, false);
  await f.p.play();
  assert.equal(f.calls.at(-1), "play");
});
test("Samsung MKV direct play requires AVPlay, supported SDR and matching AAC audio", () => {
  const root = {webapis: {avplay: {}}};
  const document = {documentElement: {classList: {add() {}}}};
  vm.runInNewContext(fs.readFileSync("platforms/tizen/platform.js", "utf8"), {window: root, document});
  const video = {Type: "Video", Codec: "hevc", Profile: "Main 10", Level: 120, BitDepth: 10,
    VideoRangeType: "SDR", Width: 1920, Height: 1080};
  const audio = {Type: "Audio", Codec: "aac", Index: 2, Channels: 6, IsDefault: true};
  const source = {Container: "mkv", DefaultAudioStreamIndex: 2, MediaStreams: [video, audio]};
  const eligible = (subtitle = -1, track, enabled = true) =>
    root.EmberPlatform.playbackPolicy(source, {native: enabled}, subtitle, track).native;
  assert.equal(eligible(), true);
  assert.equal(eligible(4), false);
  assert.equal(eligible(-1, 3), false);
  assert.equal(eligible(-1, 2, false), false);
  source.DefaultAudioStreamIndex = 3;
  assert.equal(eligible(), false);
  source.DefaultAudioStreamIndex = 2;
  for (const change of [{Width: 3840}, {VideoRangeType: "HDR10"}, {BitDepth: 12}, {Codec: "av1"}]) {
    source.MediaStreams = [{...video, ...change}, audio];
    assert.equal(eligible(), false);
  }
  source.MediaStreams = [video, {...audio, Codec: "dts"}];
  assert.equal(eligible(), false);
  source.MediaStreams = [video, audio];
  source.Container = "mp4";
  const hdr = {...video, Width: 3840, Height: 1600, Level: 153, VideoRangeType: "HDR10"};
  source.MediaStreams = [hdr, {...audio, Codec: "ac3"}];
  assert.equal(eligible(), true);
  assert.equal(eligible(4), false);
  assert.equal(eligible(-1, 3), false);
  for (const change of [{Width: 4096}, {Level: 156}, {VideoRangeType: "DOVI"}, {BitDepth: 12}]) {
    source.MediaStreams[0] = {...hdr, ...change};
    assert.equal(eligible(), false);
  }
  source.MediaStreams = [hdr, audio];
  assert.equal(eligible(), false);
  source.Container = "mkv";
  source.MediaStreams = [video, audio];
  delete root.webapis;
  assert.equal(eligible(), false);
});

test("AVPlay measures MKV landings, corrects once and retains the latest queued seek", async () => {
  const f = fixture();
  f.p.setDirectContainer("mkv");
  f.p.src = "https://media.test/stream?static=true";
  f.p.load();
  f.ready();
  await f.p.play();
  let clock = 41750;
  f.av.getCurrentTime = () => clock;
  f.p.currentTime = 34;
  f.seekDone();
  assert.equal(f.p.seeking, true);
  clock = 31323;
  f.seekDone();
  assert.equal(f.p.currentTime, 31.323);
  assert.equal(f.p.seeking, false);
  f.p.currentTime = 60;
  f.p.currentTime = 70;
  f.p.currentTime = 80;
  f.seekDone();
  assert.deepEqual(f.calls.at(-1), ["seek", 80000]);
  f.seekDone();
  f.seekDone();
  assert.equal(f.p.seeking, false);
  assert.equal(f.events.filter(e => e === "seeked").length, 2);
});

test("AVPlay restores the closer MKV keyframe when reversing makes the miss worse", async () => {
  const f = fixture();
  f.p.setDirectContainer("mkv");
  f.p.src = "https://media.test/stream?static=true";
  f.p.load();
  f.ready();
  await f.p.play();
  const times = [44000, 31000, 44000];
  f.av.getCurrentTime = () => times.shift();
  f.p.currentTime = 38;
  f.seekDone();
  f.seekDone();
  assert.equal(f.p.seeking, true);
  f.seekDone();
  assert.equal(f.p.currentTime, 44);
  assert.equal(f.p.seeking, false);
  assert.equal(f.events.filter(e => e === "seeked").length, 1);
});

test("Samsung preserves HDR10 MKV video with audio conversion and gates Profile 8.1 direct play", () => {
  const root = {webapis: {avplay: {}}};
  const document = {documentElement: {classList: {add() {}}}};
  vm.runInNewContext(fs.readFileSync("platforms/tizen/platform.js", "utf8"), {window: root, document});
  const C = require("../webos/app/core.js");
  const video = {Type:"Video", Codec:"hevc", Profile:"Main 10", Level:150, BitDepth:10,
    VideoRangeType:"HDR10", Width:3840, Height:2160, RealFrameRate:23.976};
  const audio = {Type:"Audio", Codec:"truehd", Channels:8, Index:1, IsDefault:true};
  const source = {Container:"mkv", DefaultAudioStreamIndex:1, MediaStreams:[video, audio]};
  const platform = root.EmberPlatform;
  const policy = (index = 1, sub = -1) => platform.playbackPolicy(source,{native:true},sub,index);
  for (const codec of ["truehd", "dts"]) {
    audio.Codec = codec;
    assert.equal(policy().audioRemux, true);
    const profile = platform.playbackProfile(C.profile({native:true}),source,policy());
    const target = profile.TranscodingProfiles[0];
    assert.equal(profile.MaxStreamingBitrate, 60000000);
    assert.equal(target.Container, "ts");
    assert.equal(target.AudioCodec, "aac");
    assert.match(target.VideoCodec, /hevc/);
    assert.equal(profile.DirectPlayProfiles.length, 0);
    assert.equal(policy(1, 5).native, false);
  }
  Object.assign(video, {VideoRangeType:"DOVIWithHDR10Plus", DvProfile:8, DvBlSignalCompatibilityId:1});
  assert.equal(policy().native,false);
  Object.assign(audio, {Codec:"ac3", Channels:6});
  assert.equal(policy().native,true);
  assert.equal(policy(2).native,false);
  const profile = platform.playbackProfile(C.profile(),source,policy());
  assert.equal(profile.DirectPlayProfiles.at(-1).Container,"mkv");
  assert.equal(profile.DirectPlayProfiles.at(-1).AudioCodec,"ac3");
  video.DvBlSignalCompatibilityId = 4;
  assert.equal(policy().native,false);
  video.DvBlSignalCompatibilityId = 1;
  video.DvProfile = 7;
  assert.equal(policy().native,false);
});

test("Only explicit AVPlay codec errors can teach the playback policy", () => {
  for (const [reason, code] of [["PLAYER_ERROR_CONNECTION_FAILED", 0],
      ["PLAYER_ERROR_NOT_SUPPORTED_VIDEO_CODEC", 4], [undefined, 0]]) {
    const f = fixture();
    f.p.src = "https://media.test/movie.mkv";
    f.p.load();
    f.fail(reason);
    assert.equal(f.p.error.code, code);
  }
});
