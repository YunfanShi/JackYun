#!/usr/bin/env bash
set -euo pipefail

# JackYun 一键全平台发布与本机 MacBook 更新脚本
# 用法：
#   bash scripts/release-all.sh                # 运行完整 release:gate + 打包插件 + 推送双仓与不可变 tag
#   bash scripts/release-all.sh --install-mac  # 推送后同步在本机构建 Portal + Stable .app + DMG 并安装到 /Applications
#   bash scripts/release-all.sh --dry-run      # 仅预览执行步骤，不推送也不修改应用
#   bash scripts/release-all.sh --skip-tests   # 跳过质量门禁（仅限紧急调试）
#   bash scripts/release-all.sh --skip-push    # 仅打包测试（搭配 --install-mac 可纯本地更新 MacBook）
#   bash scripts/release-all.sh --force-tag    # 仅允许在非 stable (beta/dev) 标签上覆盖已存在标签

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.cargo/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
WEB_DIR="${JACKYUN_WEB_DIR:-$(cd "$DESKTOP_DIR/.." && pwd)/JackYun-Web-Main}"

DRY_RUN=0
SKIP_TESTS=0
SKIP_PUSH=0
INSTALL_MAC=0
FORCE_TAG=0

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --skip-tests) SKIP_TESTS=1 ;;
    --skip-push) SKIP_PUSH=1 ;;
    --install-mac) INSTALL_MAC=1 ;;
    --force-tag) FORCE_TAG=1 ;;
    -h|--help)
      sed -n '3,11p' "$0"
      exit 0
      ;;
    *)
      echo "未知参数：$arg" >&2
      exit 1
      ;;
  esac
done

run_step() {
  echo "▸ $1"
  shift
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "  [dry-run] $*"
  else
    "$@"
  fi
}

VERSION="$(node -p "require('$DESKTOP_DIR/package.json').version")"
TAG="v${VERSION}"
CHANNEL="stable"
if [[ "$TAG" == *-dev* || "$TAG" == *-nightly* ]]; then
  CHANNEL="dev"
elif [[ "$TAG" == *-beta* || "$TAG" == *-rc* ]]; then
  CHANNEL="beta"
fi

echo "============================================================"
echo "  JackYun 全平台一键发布器 · ${TAG} (${CHANNEL})"
echo "  Desktop 仓库: ${DESKTOP_DIR}"
echo "  Web 仓库:     ${WEB_DIR}"
echo "============================================================"

cd "$DESKTOP_DIR"

# Immutable tag protection: refuse to overwrite existing local or remote tags
LOCAL_TAG_EXISTS=0
REMOTE_TAG_EXISTS=0
if git rev-parse -q --verify "refs/tags/${TAG}" >/dev/null 2>&1; then
  LOCAL_TAG_EXISTS=1
fi
if [[ "$SKIP_PUSH" -eq 0 ]]; then
  if git ls-remote --exit-code --tags origin "refs/tags/${TAG}" >/dev/null 2>&1; then
    REMOTE_TAG_EXISTS=1
  fi
fi

if [[ "$LOCAL_TAG_EXISTS" -eq 1 || "$REMOTE_TAG_EXISTS" -eq 1 ]]; then
  if [[ "$CHANNEL" == "stable" ]]; then
    echo "✗ 拒绝覆盖已存在的 Stable 标签 ${TAG}（local=${LOCAL_TAG_EXISTS}, origin=${REMOTE_TAG_EXISTS}）。Stable 标签必须不可变，请升级版本号后再发布。" >&2
    exit 1
  fi
  if [[ "$FORCE_TAG" -eq 0 ]]; then
    echo "✗ 标签 ${TAG} 已存在（local=${LOCAL_TAG_EXISTS}, origin=${REMOTE_TAG_EXISTS}）。如需在非 Stable 轨道覆盖，请显式传入 --force-tag。" >&2
    exit 1
  fi
fi

if [[ "$SKIP_TESTS" -eq 0 ]]; then
  run_step "运行完整发布质量门禁 (npm run release:gate -- --track=${CHANNEL})" \
    npm run release:gate -- --track="$CHANNEL"
fi

run_step "重新打包 12 款官方插件与 plugins/registry.json" npm run pack:plugins

if [[ "$DRY_RUN" -eq 0 ]]; then
  if [[ -n "$(git status --porcelain -- plugins/registry.json)" ]]; then
    echo "▸ 检测到 plugins/registry.json 有更新，自动提交"
    git add plugins/registry.json
    git commit -m "chore(plugins): refresh registry for ${TAG}"
  fi
fi

if [[ "$FORCE_TAG" -eq 1 && "$CHANNEL" != "stable" ]]; then
  run_step "强制更新非 Stable 发布标签 ${TAG}" git tag -f -a "$TAG" -m "JackYun Desktop ${TAG} (${CHANNEL})"
else
  run_step "创建不可变发布标签 ${TAG}" git tag -a "$TAG" -m "JackYun Desktop ${TAG} (${CHANNEL})"
fi

if [[ "$SKIP_PUSH" -eq 0 ]]; then
  if [[ "$FORCE_TAG" -eq 1 && "$CHANNEL" != "stable" ]]; then
    run_step "推送 JackYun 主仓 main 与非 Stable 标签 ${TAG}（--force-tag）" \
      bash -c "git push origin main && git push -f origin '${TAG}'"
  else
    run_step "推送 JackYun 主仓 main 与不可变标签 ${TAG}（触发 macOS / Android / Web 三端 Release）" \
      bash -c "git push origin main && git push origin '${TAG}'"
  fi

  if [[ -e "$WEB_DIR/.git" ]]; then
    run_step "推送官网仓 main（触发 Vercel 自动部署 Portal /products / Companion）" \
      git -C "$WEB_DIR" push origin main
  else
    echo "⚠ 未找到官网仓目录：${WEB_DIR}（可通过环境变量 JACKYUN_WEB_DIR 指定）"
  fi
fi

if [[ "$INSTALL_MAC" -eq 1 ]]; then
  echo ""
  echo "▸ 开始为当前 MacBook 本机构建并安装 JackYun Desktop ${TAG}..."
  run_step "编译最新 Portal 产物 (build:portal)" npm run build:portal
  run_step "准备内嵌 Portal (prepare:portal)" npm run prepare:portal
  run_step "编译 Tauri Stable 原生应用 (build:stable)" npm run build:stable
  run_step "打包 macOS DMG (pack:dmg)" npm run pack:dmg

  if [[ "$DRY_RUN" -eq 0 ]]; then
    DMG_PATH="$(ls -t "$DESKTOP_DIR"/dist/*.dmg "$DESKTOP_DIR"/src-tauri/target/release/bundle/dmg/*.dmg 2>/dev/null | head -n 1 || true)"
    if [[ -z "$DMG_PATH" ]]; then
      echo "✗ 未找到生成的 .dmg 文件，请检查上方构建日志" >&2
      exit 1
    fi
    echo "▸ 挂载镜像：$(basename "$DMG_PATH")"
    MOUNT_DIR="$(mktemp -d /tmp/jackyun-dmg.XXXXXX)"
    hdiutil attach "$DMG_PATH" -nobrowse -quiet -mountpoint "$MOUNT_DIR"
    APP_SRC="$(find "$MOUNT_DIR" -maxdepth 2 -name "*.app" | head -n 1 || true)"
    if [[ -z "$APP_SRC" ]]; then
      hdiutil detach "$MOUNT_DIR" -quiet || true
      rmdir "$MOUNT_DIR" || true
      echo "✗ 镜像中未找到 .app 文件" >&2
      exit 1
    fi
    echo "▸ 关闭旧版 JackYun Desktop（如正在运行）并更新 /Applications/JackYun Desktop.app"
    osascript -e 'tell application "JackYun Desktop" to quit' >/dev/null 2>&1 || true
    sleep 1
    rm -rf "/Applications/JackYun Desktop.app"
    ditto "$APP_SRC" "/Applications/JackYun Desktop.app"
    xattr -dr com.apple.quarantine "/Applications/JackYun Desktop.app" >/dev/null 2>&1 || true
    hdiutil detach "$MOUNT_DIR" -quiet || true
    rmdir "$MOUNT_DIR" || true
    echo "▸ 启动新版 JackYun Desktop ${TAG}"
    open "/Applications/JackYun Desktop.app"
  fi
fi

echo ""
echo "✓ 全部完成！（版本：${TAG}）"
