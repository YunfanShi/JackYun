# JackYun Web Edition (网页版 / 自托管 PWA)

JackYun Web 版将桌面端几乎全部核心功能完整移植到浏览器与跨平台服务器（macOS / Linux / Windows / Docker / NAS），并支持局域网手机与 Android 客户端直接连接。

## 快速启动

### 方式一：直接从 GitHub Release 下载运行（推荐）

```bash
tar -xzf jackyun-web-0.4.5.tar.gz -C jackyun-web
cd jackyun-web
node start.cjs
```

启动后在浏览器访问本机端口 `45817` 的 `/dashboard` 页面，手机或平板可在同一局域网下打开终端输出的 LAN 地址。

### 方式二：从源码构建并运行

```bash
npm install
npm run prepare:portal
npm run build:web
npm run start:web
```

### 方式三：Docker Compose 部署

```bash
npm run build:web
docker compose -f web/docker-compose.yml up -d --build
```

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `45817` | Web 服务监听端口 |
| `HOSTNAME` | `0.0.0.0` | 监听地址（默认允许局域网访问） |
| `JACKYUN_DESKTOP_DATA_DIR` | `~/.jackyun-web-data` | SQLite、笔记、插件与备份存储目录 |
| `JACKYUN_WEB_PASSCODE` | 空 | 设置后启用 `/__web_login` 访问口令保护 |

## Web 版核心能力

- **学习与记忆**：CUE 智能复习引擎（FSRS）、任务看板、Markdown 笔记库、离线学习资料
- **AI 工作台**：本地大模型桥接（Ollama / LM Studio）+ 云端 OpenAI 兼容模型、RAG 知识库、AI 记忆与角色、MCP 工具
- **插件系统**：内置 `plugins/` 官方插件并支持通过 **GitHub 插件市场** 一键下载与更新
- **同步与备份**：Google Drive 双向同步、统一 Time Machine 备份导入导出、局域网多端互通
- **PWA 支持**：支持 Chrome / Edge / Safari「添加到主屏幕」，获得近似原生应用的独立窗口体验
