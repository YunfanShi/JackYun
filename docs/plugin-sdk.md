# JackYun Desktop 开放插件开发指南（SDK v1.2.0）

JackYun Desktop 提供开放、隔离的本地扩展平台：你可以编写自己的工具、局域网协同插件、学习辅助卡片，一键打包并安装到桌面端中运行，无需修改主网站仓库。

## 1. 一键创建自定义插件

```sh
npm run create:plugin my-timer "我的局域网计时器"
```

命令会自动完成两件事：
1. 在 `examples/my-timer/index.html` 生成包含 `SDK v1.2.0` 的源码模板。
2. 在 `dist-packages/my-timer-1.0.0/` 生成带 SHA-256 `manifest.json` 的可直接安装软件包。

随后在桌面端「设置 → 关于 → 扩展与更新」填入 `dist-packages/my-timer-1.0.0`，点击「预览清单与权限」→「确认安装」即可运行。

## 2. 安全沙箱与权限声明

所有插件运行在严格空源沙箱（`sandbox="allow-scripts allow-forms"`，禁用 `allow-same-origin`）与受限 CSP 中，**无法**直接读取主站 Cookie、`localStorage` 或绕过权限调用桌面接口；只能通过 `window.JackYunDesktop` SDK 的 `postMessage` 桥接访问在 `manifest.json` 中显式声明的能力：

| 权限 (`permissions`) | SDK 方法 | 说明 |
|---|---|---|
| `module-storage` | `JackYunDesktop.storage.list / get / set / remove` | 读写本插件专属的物理隔离 SQLite（`module-data/<id>/kv.sqlite`） |
| `read-cues` | `JackYunDesktop.cues.search / stats` | 只读检索桌面端 SQL 学习索引库中的 CUE 与学科统计 |
| `lan-sync` | `JackYunDesktop.lan.status / broadcast` | 读取局域网协同主机状态，并向同 Wi-Fi 终端广播实时事件（如 `music:sync` 或 `plugin:<id>`） |
| *(默认只读)* | `JackYunDesktop.system.health` | 读取桌面核心版本与运行时长 |

## 3. 内置示例插件

运行 `npm run pack:sample` 可一次性打包 3 个不同能力的官方示例插件：
- `sample-notes`（`v1.0.0` / `v1.1.0`）：演示隔离 SQLite 存储、升级保留数据与回退。
- `cue-explorer`（`v1.0.0`）：演示 `read-cues` + `module-storage`，即时检索 SQL CUE 并收藏。
- `lan-music-sync`（`v1.0.0`）：演示 `lan-sync` + `module-storage`，向局域网内手机/平板广播同步音乐播放指令。
