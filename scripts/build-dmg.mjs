#!/usr/bin/env node
/**
 * Builds a polished macOS DMG installer for JackYun Desktop with:
 * - Retina (1320x880 @ 144 DPI) Apple-style dark glass background with drag guide & non-developer onboarding
 * - Positioned JackYun Desktop.app -> Applications + one-click first-launch quarantine fixer (.command)
 * - Compressed UDZO DMG output ready for GitHub Releases
 */
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(join(root, 'package.json'), 'utf8')));
const version = process.env.JACKYUN_DMG_VERSION || pkg.version || '0.4.1';
const appPath = resolve(
  process.env.JACKYUN_APP_PATH || join(root, 'src-tauri', 'target', 'release', 'bundle', 'macos', 'JackYun Desktop.app'),
);
const outDmg = resolve(
  process.env.JACKYUN_DMG_OUT || `/tmp/jackyun-release-v${version}/JackYun-Desktop-${version}-macos-arm64.dmg`,
);
const bgPngPath = join(root, 'src-tauri', 'icons', 'dmg-background.png');
const iconPngPath = join(root, 'src-tauri', 'icons', 'icon.png');
const bgOnly = process.argv.includes('--bg-only');

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with status ${res.status}`);
  }
  return res;
}

function generateRetinaBackground() {
  const swiftCode = `
import AppKit
import CoreGraphics
import Foundation

let width = 1320
let height = 880
let outPath = CommandLine.arguments[1]
let version = CommandLine.arguments[2]
let iconPath = CommandLine.arguments[3]

guard let rep = NSBitmapImageRep(
  bitmapDataPlanes: nil,
  pixelsWide: width,
  pixelsHigh: height,
  bitsPerSample: 8,
  samplesPerPixel: 4,
  hasAlpha: true,
  isPlanar: false,
  colorSpaceName: .deviceRGB,
  bytesPerRow: 0,
  bitsPerPixel: 0
) else {
  fatalError("Failed to create bitmap")
}
rep.size = NSSize(width: width / 2, height: height / 2) // 144 DPI Retina

NSGraphicsContext.saveGraphicsState()
let baseCtx = NSGraphicsContext(bitmapImageRep: rep)!
let cg = baseCtx.cgContext
cg.translateBy(x: 0, y: 440)
cg.scaleBy(x: 1, y: -1)
let ctx = NSGraphicsContext(cgContext: cg, flipped: true)
NSGraphicsContext.current = ctx

// 1. Deep Apple Midnight Slate background gradient
let bgColors = [
  NSColor(calibratedRed: 0.067, green: 0.090, blue: 0.145, alpha: 1.0).cgColor,
  NSColor(calibratedRed: 0.098, green: 0.129, blue: 0.204, alpha: 1.0).cgColor,
  NSColor(calibratedRed: 0.075, green: 0.102, blue: 0.165, alpha: 1.0).cgColor,
] as CFArray
let colorSpace = CGColorSpaceCreateDeviceRGB()
let bgGrad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.55, 1.0])!
cg.drawLinearGradient(bgGrad, start: CGPoint(x: 0, y: 0), end: CGPoint(x: 660, y: 440), options: [])

// Subtle ambient radial glows (Apple blue & violet)
let glow1 = CGGradient(
  colorsSpace: colorSpace,
  colors: [
    NSColor(calibratedRed: 0.22, green: 0.48, blue: 0.98, alpha: 0.22).cgColor,
    NSColor(calibratedRed: 0.22, green: 0.48, blue: 0.98, alpha: 0.0).cgColor,
  ] as CFArray,
  locations: [0.0, 1.0]
)!
cg.drawRadialGradient(glow1, startCenter: CGPoint(x: 180, y: 150), startRadius: 0, endCenter: CGPoint(x: 180, y: 150), endRadius: 240, options: [])

let glow2 = CGGradient(
  colorsSpace: colorSpace,
  colors: [
    NSColor(calibratedRed: 0.45, green: 0.34, blue: 0.96, alpha: 0.16).cgColor,
    NSColor(calibratedRed: 0.45, green: 0.34, blue: 0.96, alpha: 0.0).cgColor,
  ] as CFArray,
  locations: [0.0, 1.0]
)!
cg.drawRadialGradient(glow2, startCenter: CGPoint(x: 500, y: 190), startRadius: 0, endCenter: CGPoint(x: 500, y: 190), endRadius: 220, options: [])

// Helper to draw rounded rect
func drawRoundedRect(_ rect: CGRect, radius: CGFloat, fill: NSColor?, stroke: NSColor?, lineWidth: CGFloat = 1, dashed: Bool = false) {
  let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
  if let f = fill {
    f.setFill()
    path.fill()
  }
  if let s = stroke {
    s.setStroke()
    path.lineWidth = lineWidth
    if dashed {
      path.setLineDash([5, 4], count: 2, phase: 0)
    }
    path.stroke()
  }
}

func drawText(_ text: String, at point: CGPoint, font: NSFont, color: NSColor, maxWidth: CGFloat = 600, align: NSTextAlignment = .left) {
  let para = NSMutableParagraphStyle()
  para.alignment = align
  para.lineSpacing = 3
  let attrs: [NSAttributedString.Key: Any] = [
    .font: font,
    .foregroundColor: color,
    .paragraphStyle: para,
  ]
  let str = NSAttributedString(string: text, attributes: attrs)
  str.draw(in: CGRect(x: point.x, y: point.y, width: maxWidth, height: 80))
}

// 2. Top Header: Brand icon + Title + Version Pill
if let appIcon = NSImage(contentsOfFile: iconPath) {
  cg.saveGState()
  let iconClip = NSBezierPath(roundedRect: CGRect(x: 34, y: 26, width: 34, height: 34), xRadius: 8, yRadius: 8)
  iconClip.addClip()
  appIcon.draw(in: CGRect(x: 34, y: 26, width: 34, height: 34), from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
  cg.restoreGState()
}

let titleFont = NSFont(name: "PingFangSC-Semibold", size: 20) ?? NSFont.systemFont(ofSize: 20, weight: .semibold)
let subFont = NSFont(name: "PingFangSC-Regular", size: 11.5) ?? NSFont.systemFont(ofSize: 11.5, weight: .regular)
let badgeFont = NSFont(name: "SFProText-Medium", size: 10.5) ?? NSFont.systemFont(ofSize: 10.5, weight: .medium)

drawText("JackYun Desktop", at: CGPoint(x: 78, y: 24), font: titleFont, color: .white, maxWidth: 260)
drawText("本地优先 AI 学习工作台 · 拖拽左侧图标到右侧文件夹即可完成安装", at: CGPoint(x: 78, y: 49), font: subFont, color: NSColor(white: 1.0, alpha: 0.72), maxWidth: 460)

// Version pill on top-right
drawRoundedRect(
  CGRect(x: 496, y: 28, width: 130, height: 24),
  radius: 12,
  fill: NSColor(calibratedRed: 0.24, green: 0.51, blue: 0.98, alpha: 0.18),
  stroke: NSColor(calibratedRed: 0.42, green: 0.66, blue: 1.0, alpha: 0.42),
  lineWidth: 1
)
drawText("v\\(version) · Apple Silicon", at: CGPoint(x: 496, y: 33), font: badgeFont, color: NSColor(calibratedRed: 0.76, green: 0.87, blue: 1.0, alpha: 1.0), maxWidth: 130, align: .center)

// 3. Main Drag Zone Pedestals (centered around (180, 182) and (480, 182))
drawRoundedRect(
  CGRect(x: 112, y: 104, width: 136, height: 152),
  radius: 22,
  fill: NSColor(white: 1.0, alpha: 0.055),
  stroke: NSColor(white: 1.0, alpha: 0.16),
  lineWidth: 1
)
drawRoundedRect(
  CGRect(x: 412, y: 104, width: 136, height: 152),
  radius: 22,
  fill: NSColor(calibratedRed: 0.22, green: 0.50, blue: 0.98, alpha: 0.08),
  stroke: NSColor(calibratedRed: 0.45, green: 0.68, blue: 1.0, alpha: 0.36),
  lineWidth: 1.2,
  dashed: true
)

// Center arrow pointing from left pedestal -> right pedestal
let arrowPath = NSBezierPath()
arrowPath.move(to: CGPoint(x: 278, y: 176))
arrowPath.line(to: CGPoint(x: 374, y: 176))
arrowPath.lineWidth = 3.0
arrowPath.lineCapStyle = .round
NSColor(calibratedRed: 0.48, green: 0.72, blue: 1.0, alpha: 0.90).setStroke()
arrowPath.stroke()

let headPath = NSBezierPath()
headPath.move(to: CGPoint(x: 363, y: 165))
headPath.line(to: CGPoint(x: 376, y: 176))
headPath.line(to: CGPoint(x: 363, y: 187))
headPath.lineWidth = 3.0
headPath.lineCapStyle = .round
headPath.lineJoinStyle = .round
NSColor(calibratedRed: 0.48, green: 0.72, blue: 1.0, alpha: 0.95).setStroke()
headPath.stroke()

let dragLabelFont = NSFont(name: "PingFangSC-Medium", size: 11) ?? NSFont.systemFont(ofSize: 11, weight: .medium)
drawText("拖入安装", at: CGPoint(x: 266, y: 194), font: dragLabelFont, color: NSColor(calibratedRed: 0.76, green: 0.87, blue: 1.0, alpha: 0.92), maxWidth: 128, align: .center)
drawText("Drag to Applications", at: CGPoint(x: 266, y: 210), font: NSFont.systemFont(ofSize: 9.5, weight: .regular), color: NSColor(white: 1.0, alpha: 0.48), maxWidth: 128, align: .center)

// 4. Bottom Friendly Non-Developer Onboarding Guide Card
drawRoundedRect(
  CGRect(x: 34, y: 286, width: 592, height: 126),
  radius: 18,
  fill: NSColor(white: 1.0, alpha: 0.05),
  stroke: NSColor(white: 1.0, alpha: 0.13),
  lineWidth: 1
)

// Guide Header & Steps (left column)
let guideTitleFont = NSFont(name: "PingFangSC-Semibold", size: 12.5) ?? NSFont.systemFont(ofSize: 12.5, weight: .semibold)
let guideBodyFont = NSFont(name: "PingFangSC-Regular", size: 11) ?? NSFont.systemFont(ofSize: 11, weight: .regular)
drawText("安装与首次打开指引（普通用户看这里）", at: CGPoint(x: 52, y: 300), font: guideTitleFont, color: NSColor(calibratedRed: 0.75, green: 0.88, blue: 1.0, alpha: 1.0), maxWidth: 420)
drawText("1. 将上方 JackYun Desktop 拖入右侧 Applications 文件夹完成安装。", at: CGPoint(x: 52, y: 325), font: guideBodyFont, color: NSColor(white: 1.0, alpha: 0.88), maxWidth: 430)
drawText("2. 首次打开如 macOS 提示“无法验证开发者 / 已损坏”属于正常现象：", at: CGPoint(x: 52, y: 347), font: guideBodyFont, color: NSColor(white: 1.0, alpha: 0.88), maxWidth: 430)
drawText("   请直接双击右侧「首次无法打开修复」一键放行并启动（或右键应用→打开）。", at: CGPoint(x: 52, y: 367), font: guideBodyFont, color: NSColor(calibratedRed: 0.55, green: 0.92, blue: 0.76, alpha: 0.95), maxWidth: 435)
drawText("3. 所有学习数据、笔记与 AI 均默认保存在本机，不上传云端。", at: CGPoint(x: 52, y: 389), font: NSFont(name: "PingFangSC-Regular", size: 10) ?? NSFont.systemFont(ofSize: 10), color: NSColor(white: 1.0, alpha: 0.55), maxWidth: 430)

// Dedicated slot for the one-click fixer script on the right of the guide card (centered at x=556, y=346)
drawRoundedRect(
  CGRect(x: 500, y: 298, width: 112, height: 102),
  radius: 14,
  fill: NSColor(calibratedRed: 0.16, green: 0.72, blue: 0.52, alpha: 0.11),
  stroke: NSColor(calibratedRed: 0.34, green: 0.85, blue: 0.65, alpha: 0.35),
  lineWidth: 1
)

NSGraphicsContext.restoreGraphicsState()

guard let pngData = rep.representation(using: .png, properties: [:]) else {
  fatalError("Failed to encode PNG")
}
try pngData.write(to: URL(fileURLWithPath: outPath))
print("[build-dmg] Generated Retina background at \\(outPath)")
`;
  const tmpSwift = `/tmp/jackyun-dmg-bg-${Date.now()}.swift`;
  writeFileSync(tmpSwift, swiftCode, 'utf8');
  try {
    run('swift', ['-module-cache-path', '/tmp/swift-module-cache', tmpSwift, bgPngPath, version, iconPngPath], {
      env: { ...process.env, CLANG_MODULE_CACHE_PATH: '/tmp/swift-module-cache', TMPDIR: '/tmp' },
    });
  } finally {
    rmSync(tmpSwift, { force: true });
  }
}

function createFirstLaunchFixerScript(targetPath) {
  const script = `#!/bin/bash
clear
echo "======================================================"
echo "  JackYun Desktop 首次打开一键修复工具"
echo "======================================================"
echo ""
APP_PATH="/Applications/JackYun Desktop.app"
if [ ! -d "$APP_PATH" ]; then
  echo "⚠️  未在「应用程序 (Applications)」文件夹中找到 JackYun Desktop.app。"
  echo "👉 请先将安装窗口左侧的 JackYun Desktop 拖入右侧 Applications 文件夹，再重新双击本工具。"
  echo ""
  read -p "按回车键退出..."
  exit 1
fi

echo "正在移除 macOS 下载隔离属性（仅用于首次放行未公证的开源客户端）..."
xattr -cr "$APP_PATH" 2>/dev/null || true
echo "✅ 修复完成！正在为你启动 JackYun Desktop..."
open "$APP_PATH"
echo ""
echo "如果仍弹出系统拦截提示，请打开「系统设置 → 隐私与安全性」底部点击「仍要打开」。"
sleep 2
`;
  writeFileSync(targetPath, script, 'utf8');
  chmodSync(targetPath, 0o755);
}

generateRetinaBackground();
if (bgOnly) process.exit(0);

if (!existsSync(appPath)) {
  console.error(`[build-dmg] Missing app bundle at ${appPath}`);
  process.exit(1);
}

const stageDir = `/tmp/jackyun-dmg-stage-${Date.now()}`;
const rwDmg = `/tmp/jackyun-dmg-rw-${Date.now()}.dmg`;
const volName = `JackYun Desktop ${version}`;
const mountPoint = `/Volumes/${volName}`;

mkdirSync(dirname(outDmg), { recursive: true });
rmSync(stageDir, { recursive: true, force: true });
rmSync(rwDmg, { force: true });
rmSync(outDmg, { force: true });

mkdirSync(join(stageDir, '.background'), { recursive: true });
cpSync(appPath, join(stageDir, 'JackYun Desktop.app'), { recursive: true });
symlinkSync('/Applications', join(stageDir, 'Applications'));
cpSync(bgPngPath, join(stageDir, '.background', 'background.png'));
createFirstLaunchFixerScript(join(stageDir, '首次无法打开修复.command'));

// 1. Create temporary Read-Write DMG
run('hdiutil', ['create', '-volname', volName, '-srcfolder', stageDir, '-ov', '-format', 'UDRW', rwDmg]);

// 2. Mount Read-Write DMG and style Finder window via AppleScript
run('hdiutil', ['attach', '-readwrite', '-noverify', '-noautoopen', rwDmg]);

const appleScript = `
tell application "Finder"
  tell disk "${volName}"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {180, 120, 840, 560}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 96
    set text size of viewOptions to 12
    set background picture of viewOptions to file ".background:background.png"
    set position of item "JackYun Desktop.app" of container window to {180, 174}
    set position of item "Applications" of container window to {480, 174}
    set position of item "首次无法打开修复.command" of container window to {556, 344}
    close
    open
    update without registering applications
    delay 2
    close
  end tell
end tell
`;

try {
  run('osascript', ['-e', appleScript]);
  run('sync', []);
} finally {
  spawnSync('hdiutil', ['detach', mountPoint, '-force'], { stdio: 'inherit' });
}

// 3. Convert to compressed read-only UDZO DMG
run('hdiutil', ['convert', rwDmg, '-format', 'UDZO', '-imagekey', 'zlib-level=9', '-o', outDmg]);
rmSync(stageDir, { recursive: true, force: true });
rmSync(rwDmg, { force: true });
console.log(`[build-dmg] Built polished DMG: ${outDmg}`);
