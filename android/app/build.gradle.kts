import java.io.File
import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("com.google.gms.google-services")
}

val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) {
        FileInputStream(keystorePropertiesFile).use { load(it) }
    }
}

val syncWebAssets by tasks.registering(Sync::class) {
    from(rootProject.file("../frontend/dist")) {
        exclude("*.apk")
    }
    into(layout.projectDirectory.dir("src/main/assets/web"))
}

val syncBackendSources by tasks.registering(Sync::class) {
    from(rootProject.file("../backend/src/main/kotlin")) {
        exclude("com/cineapp/Application.kt")
        exclude("com/cineapp/routes/ApiRoutes.kt")
        exclude("com/cineapp/services/DomainResolver.kt")
    }
    into(layout.buildDirectory.dir("generated/velaBackend/kotlin"))
}

android {
    namespace = "com.vela.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.luma.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 17
        versionName = "1.2.2"
    }

    sourceSets {
        getByName("main") {
            kotlin.srcDir(layout.buildDirectory.dir("generated/velaBackend/kotlin"))
        }
    }

    signingConfigs {
        val storePath = keystoreProperties.getProperty("storeFile") ?: System.getenv("KEYSTORE_FILE")
        if (!storePath.isNullOrBlank()) {
            create("release") {
                storeFile = File(storePath).let { if (it.isAbsolute) it else rootProject.file(storePath) }
                storePassword = keystoreProperties.getProperty("storePassword") ?: System.getenv("KEYSTORE_PASSWORD")
                keyAlias = keystoreProperties.getProperty("keyAlias") ?: System.getenv("KEY_ALIAS")
                keyPassword = keystoreProperties.getProperty("keyPassword") ?: System.getenv("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlin {
        compilerOptions {
            jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        }
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/INDEX.LIST",
                "META-INF/io.netty.versions.properties",
                "META-INF/*.kotlin_module",
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/AL2.0",
                "META-INF/LGPL2.1"
            )
        }
    }
}

tasks.named("preBuild") {
    dependsOn(syncWebAssets, syncBackendSources)
}

val ktorVersion = "3.5.2"

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.0")

    implementation("io.ktor:ktor-client-core-jvm:$ktorVersion")
    implementation("io.ktor:ktor-client-okhttp-jvm:$ktorVersion")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.slf4j:slf4j-nop:2.0.16")
    implementation("com.google.firebase:firebase-messaging:24.1.1")
}
