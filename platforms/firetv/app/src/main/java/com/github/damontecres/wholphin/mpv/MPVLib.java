package com.github.damontecres.wholphin.mpv;

/*
Adapted from the v0.2.4 Wholphin extensions MPVLib binding:
https://github.com/damontecres/wholphin-extensions/tree/v0.2.4/wholphin-mpv

Originally from https://github.com/mpv-android/mpv-android

Copyright (c) 2016 Ilya Zhuravlev
Copyright (c) 2016 sfan5 <sfan5@live.de>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import android.content.Context;
import android.view.Surface;

/** Java entry points for the pinned Wholphin libplayer JNI ABI. */
public final class MPVLib {
    public static final int FORMAT_FLAG = 3;
    public static final int EVENT_FILE_LOADED = 8;
    public static final int EVENT_PLAYBACK_RESTART = 21;
    public static final int END_FILE_EOF = 0;
    public static final int END_FILE_ERROR = 4;

    public interface EventObserver {
        void event(int event);
        void eventEndFile(int reason, int error);
        void eventProperty(String property, boolean value);
    }

    public static final MPVLib INSTANCE = new MPVLib();
    private static volatile EventObserver observer;

    static {
        System.loadLibrary("mpv");
        System.loadLibrary("player");
    }

    private MPVLib() {}

    public native void create(Context context);
    public native void init();
    public native void destroy();
    public native void attachSurface(Surface surface);
    public native void detachSurface();
    public native void command(String[] args);
    public native int setOptionString(String name, String value);
    public native Integer getPropertyInt(String property);
    public native Double getPropertyDouble(String property);
    public native Boolean getPropertyBoolean(String property);
    public native String getPropertyString(String property);
    public native void setPropertyBoolean(String property, boolean value);
    public native void setPropertyDouble(String property, double value);
    public native void setPropertyInt(String property, int value);
    public native void setPropertyString(String property, String value);
    public native void observeProperty(String property, int format);

    public static void setObserver(EventObserver value) { observer = value; }

    // The symbols and signatures below are looked up by libplayer during initialization.
    public static void event(int event) {
        EventObserver active = observer;
        if (active != null) active.event(event);
    }

    public static void eventEndFile(int reason, int error) {
        EventObserver active = observer;
        if (active != null) active.eventEndFile(reason, error);
    }

    public static void eventProperty(String property, boolean value) {
        EventObserver active = observer;
        if (active != null) active.eventProperty(property, value);
    }

    public static void eventProperty(String property) {}
    public static void eventProperty(String property, long value) {}
    public static void eventProperty(String property, double value) {}
    public static void eventProperty(String property, String value) {}
    public static void logMessage(String prefix, int level, String message) {}
}
