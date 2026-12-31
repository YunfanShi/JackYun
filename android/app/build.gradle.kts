plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "top.jackyun.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "top.jackyun.android"
        minSdk = 24
        targetSdk = 35
        versionCode = 608
        versionName = "0.6.8"
    }

    signingConfigs {
        val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
        if (!keystorePath.isNullOrBlank() && file(keystorePath).exists()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "jackyun"
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            val hasReleaseKeystore = signingConfigs.findByName("release") != null
            val releaseTrack = (System.getenv("JACKYUN_CHANNEL") ?: System.getenv("JACKYUN_RELEASE_TRACK") ?: "").lowercase()
            val isReleaseTask = gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }
            if (isReleaseTask && !hasReleaseKeystore && (System.getenv("ANDROID_REQUIRE_RELEASE_SIGNING") == "true" || releaseTrack == "stable")) {
                throw GradleException("Stable Android release requires ANDROID_KEYSTORE_PATH; refusing debug signing fallback.")
            }
            if (!hasReleaseKeystore) {
                applicationIdSuffix = ".unsigned"
                logger.warn("WARNING: ANDROID_KEYSTORE_PATH not configured; falling back to debug signing with .unsigned applicationIdSuffix (cannot overwrite production top.jackyun.android).")
            }
            isMinifyEnabled = System.getenv("ANDROID_ENABLE_MINIFY") == "true"
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ".debug"
        }
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
