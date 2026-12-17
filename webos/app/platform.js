(function (root) {
  "use strict";
  root.EmberPlatform = {
    id: "webos",
    deviceName: "LG TV",
    nativePlayback: true,
    defaultNativePlayback: true,
    keyCode: function (event) {
      if (event.key === "GoBack" || event.key === "BrowserBack") return 461;
      return event.keyCode;
    },
    createPlayer: function (element) {
      return element;
    },
  };
})(window);
