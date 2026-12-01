# Luma Android — R8 / ProGuard rules

-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, Exceptions, RuntimeVisibleAnnotations, RuntimeInvisibleAnnotations

# WebView @JavascriptInterface bridge
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.vela.app.MainActivity$VelaAndroidBridge { *; }
-keepclassmembers class com.vela.app.MainActivity$VelaAndroidBridge { *; }

# Keep Android components declared in AndroidManifest.xml
-keep public class com.vela.app.MainActivity { *; }
-keep public class com.vela.app.VelaInstallReceiver { *; }

# kotlinx.serialization models
-keep,includedescriptorclasses class com.cineapp.models.** { *; }
-keep,includedescriptorclasses class com.vela.app.UpdateStatusPayload** { *; }
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class **$$serializer { *; }
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}
-if @kotlinx.serialization.Serializable class **
-keepclassmembers class <1> {
    static <1>$Companion Companion;
}
-if @kotlinx.serialization.Serializable class **
-keepclassmembers class <1>$Companion {
    kotlinx.serialization.KSerializer serializer(...);
}

# Ktor Client OkHttp, OkHttp & Coroutines
-keep class io.ktor.** { *; }
-keep class kotlinx.coroutines.** { *; }
-dontwarn io.ktor.**
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn kotlinx.atomicfu.**
-dontwarn org.slf4j.**
-dontwarn java.lang.management.**
