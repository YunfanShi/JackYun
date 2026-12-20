# JackYun Android Edition

JackYun Android 正式版采用与 **macOS 桌面端完全一致的架构思路**：原生 Android 应用外壳内嵌完整 **JackYun Portal（PWA）**，在手机和平板屏幕上提供与桌面端、网页端 **100% 一致的完整功能与云端/本地同步体验**，并补齐 Android 原生系统能力。

## 核心特性

- **完整 JackYun Portal 体验**：默认直接加载完整工作台（`jackyun.top/dashboard`），包含 CUE 智能复习、任务与课表、Markdown 笔记、词汇、记忆、音乐、AI 工作台、GitHub 插件市场（`/plugins`）以及完整账号同步。
- **Android 原生外壳增强**：
  - 持久化登录 Cookie 与 PWA 离线缓存（断网时自动使用本地缓存继续访问）
  - 移动端视口与安全区（Safe Area）自动适配、硬件返回键与页面历史无缝联动
  - 原生文件上传 / 相机 / 麦克风权限、系统 `DownloadManager` 下载器
  - 原生系统通知、学习专注屏幕常亮（`setKeepScreenOn`）、系统分享面板
  - 支持随时切换为自托管 / 局域网 JackYun Web 服务器地址
- **无额外维护负担**：网页端更新后，Android 端即刻同步获得最新功能与界面。

## 从源码构建 APK

在 Android Studio 中直接打开 `android/` 目录，或运行：

```bash
cd android
gradle assembleRelease
# 输出：android/app/build/outputs/apk/release/app-release.apk
```
