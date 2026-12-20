# JackYun Android Edition

JackYun Android 版采用 **双模式架构（离线本地 + 局域网/自托管全功能直连）**，让你在手机和平板上随时随地使用 JackYun。

## 双模式体验

1. **离线移动工作台（开箱即用）**
   - 内置 Obsidian Fluid Glass 移动端界面，完全离线运行、数据保存在本机。
   - 包含：**CUE 智能记忆卡（间隔重复复习）**、**任务清单**、**Markdown 笔记库**、**番茄专注 + 环境音合成器**、**AI 对话（兼容 OpenAI / 局域网 Ollama）**、**GitHub 插件市场**（直接从 `YunfanShi/JackYun` 下载与更新插件）、**JSON 全量备份/恢复**。
2. **连接 JackYun Web / macOS 服务（100% 完整功能）**
   - 在「设置 → 连接服务器」中输入局域网或公网 JackYun Web 地址，立即切换到完整 Next.js + SQLite + RAG + 音乐 + Google Drive 同步工作台。
   - 若网络断开，应用会自动回退至离线模式，保障学习不中断。

## 从 GitHub Release 安装

在 GitHub Releases 下载 `JackYun-Android-0.4.5-universal.apk` 直接安装到 Android 7.0+ (API 24+) 设备。

## 从源码构建 APK

需要 JDK 17、Android SDK (API 35) 与 Gradle 8.10+：

```bash
cd android
gradle assembleRelease
# 输出路径：android/app/build/outputs/apk/release/app-release.apk
```
