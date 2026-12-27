# MaoriApp Android ProGuard / R8 Rules
-keepattributes Signature, InnerClasses, EnclosingMethod, *Annotation*
-keepattributes SourceFile, LineNumberTable
-keep class it.maori.presenziario.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
