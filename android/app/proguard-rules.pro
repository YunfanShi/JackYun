# Keep JackYun Android JS Bridge methods intact
-keepclassmembers class top.jackyun.android.MainActivity$JackYunBridge {
    @android.webkit.JavascriptInterface <methods>;
}
