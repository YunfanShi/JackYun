# JackYun Official Plugins (`plugins/`)

本目录集中存放 JackYun 官方插件源码与插件市场注册表（`registry.json`），支持 **macOS / Web / Android** 三端按平台能力按需安装，并支持在 JackYun 客户端内**直接从 GitHub 下载与一键更新**。

## 目录结构

```text
plugins/
├── registry.json            # 官方 GitHub 插件市场索引（含版本号、平台支持、文件 SHA-256 与 Release 下载地址）
├── bionic-reader/           # Bionic Reading 仿生速读台 (macOS / Web / Android)
├── class-island/            # Class Island 课表灵动岛 (macOS / Web / Android)
├── cue-explorer/            # CUE SQL 检索器 (macOS / Web)
├── deep-calmness/           # Deep Calmness 专注声景工坊 (macOS / Web / Android)
├── jackyun-scanner/         # JackYun Scanner 4K 试卷扫描原生联动 (macOS)
├── keep-awake/              # Keep Awake 防休眠引擎 (macOS)
├── lan-file-drop/           # LocalDrop 校园免发现快传 (macOS / Web)
├── lan-music-sync/          # 局域网同步音乐室 (macOS / Web)
├── local-llm-studio/        # Local LLM Studio 本地模型台 (macOS / Web)
├── pomodoro-focus/          # Pomodoro Focus 番茄钟 (macOS / Web / Android)
├── python-study-engine/     # Python Study Engine 原生 Sidecar 后端 (macOS / Web)
└── sample-notes/            # 桌面随手记 (macOS / Web / Android)
```

## 打包与刷新注册表

修改任意插件源码或新增插件目录后，运行：

```sh
npm run pack:plugins
```

脚本会自动：
1. 重新计算每个插件目录下所有文件的 SHA-256 并更新 `plugins/<id>/manifest.json`；
2. 打包 `.tar.gz` 归档包到 `dist-packages/plugins-release/`；
3. 更新 `plugins/registry.json`（GitHub 仓库直连源）与 `dist-packages/plugins-release/plugins-registry.json`（GitHub Releases 产物）。

详细插件开发规范请参阅 [`../PLUGIN_SPEC.md`](../PLUGIN_SPEC.md)。
