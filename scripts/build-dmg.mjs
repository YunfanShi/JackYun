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

// 1. Signature JackYun Obsidian (#09090d) Fluid Ambient Mesh Backdrop
let colorSpace = CGColorSpaceCreateDeviceRGB()
NSColor(calibratedRed: 0.035, green: 0.035, blue: 0.051, alpha: 1.0).setFill()
cg.fill(CGRect(x: 0, y: 0, width: 660, height: 440))

func drawOrb(_ center: CGPoint, _ radius: CGFloat, _ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat) {
  let grad = CGGradient(
    colorsSpace: colorSpace,
    colors: [
      NSColor(calibratedRed: r, green: g, blue: b, alpha: a).cgColor,
      NSColor(calibratedRed: r, green: g, blue: b, alpha: a * 0.35).cgColor,
      NSColor(calibratedRed: r, green: g, blue: b, alpha: 0.0).cgColor,
    ] as CFArray,
    locations: [0.0, 0.45, 1.0]
  )!
  cg.drawRadialGradient(grad, startCenter: center, startRadius: 0, endCenter: center, endRadius: radius, options: [])
}

// 4 Fluid Ambient Orbs matching JackYunMusic & AI Chat (Indigo / Violet / Ocean Cyan / Rose)
drawOrb(CGPoint(x: 90, y: 60), 290, 0.216, 0.188, 0.639, 0.52)   // #3730a3
drawOrb(CGPoint(x: 590, y: 390), 310, 0.345, 0.110, 0.529, 0.48) // #581c87
drawOrb(CGPoint(x: 340, y: 175), 250, 0.012, 0.412, 0.631, 0.30) // #0369a1
drawOrb(CGPoint(x: 150, y: 360), 220, 0.616, 0.090, 0.302, 0.20) // #9d174d

// Soft vertical obsidian vignette for crisp contrast
let vignette = CGGradient(
  colorsSpace: colorSpace,
  colors: [
    NSColor(calibratedRed: 0.0, green: 0.0, blue: 0.0, alpha: 0.18).cgColor,
    NSColor(calibratedRed: 0.0, green: 0.0, blue: 0.0, alpha: 0.0).cgColor,
    NSColor(calibratedRed: 0.0, green: 0.0, blue: 0.0, alpha: 0.42).cgColor,
  ] as CFArray,
  locations: [0.0, 0.45, 1.0]
)!
cg.drawLinearGradient(vignette, start: CGPoint(x: 0, y: 0), end: CGPoint(x: 0, y: 440), options: [])

// Helper to draw frosted glass rounded rect with subtle top specular sheen
func drawGlassCard(_ rect: CGRect, radius: CGFloat, fillAlpha: CGFloat = 0.055, strokeAlpha: CGFloat = 0.14, strokeColor: NSColor? = nil, lineWidth: CGFloat = 1, dashed: Bool = false) {
  let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
  cg.saveGState()
  path.addClip()
  // Frosted surface gradient (slightly brighter at top edge like glass catching light)
  let cardGrad = CGGradient(
    colorsSpace: colorSpace,
    colors: [
      NSColor(white: 1.0, alpha: fillAlpha * 1.45).cgColor,
      NSColor(white: 1.0, alpha: fillAlpha * 0.75).cgColor,
    ] as CFArray,
    locations: [0.0, 1.0]
  )!
  cg.drawLinearGradient(cardGrad, start: CGPoint(x: rect.minX, y: rect.minY), end: CGPoint(x: rect.minX, y: rect.maxY), options: [])
  cg.restoreGState()

  let stroke = strokeColor ?? NSColor(white: 1.0, alpha: strokeAlpha)
  stroke.setStroke()
  path.lineWidth = lineWidth
  if dashed {
    path.setLineDash([5, 4], count: 2, phase: 0)
  }
  path.stroke()

  // Crisp 1px top inner specular highlight
  if !dashed {
    let highlight = NSBezierPath()
    highlight.move(to: CGPoint(x: rect.minX + radius, y: rect.minY + 0.8))
    highlight.line(to: CGPoint(x: rect.maxX - radius, y: rect.minY + 0.8))
    highlight.lineWidth = 0.8
    NSColor(white: 1.0, alpha: min(0.28, strokeAlpha * 1.6)).setStroke()
    highlight.stroke()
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

// 2. Top Header: Brand icon + Title + Frosted Glass Version Pill
if let appIcon = NSImage(contentsOfFile: iconPath) {
  cg.saveGState()
  appIcon.draw(in: CGRect(x: 32, y: 24, width: 38, height: 38), from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
  cg.restoreGState()
}

let titleFont = NSFont(name: "PingFangSC-Semibold", size: 19.5) ?? NSFont.systemFont(ofSize: 19.5, weight: .semibold)
let subFont = NSFont(name: "PingFangSC-Regular", size: 11.2) ?? NSFont.systemFont(ofSize: 11.2, weight: .regular)
let badgeFont = NSFont(name: "SFProText-Medium", size: 10.5) ?? NSFont.systemFont(ofSize: 10.5, weight: .medium)

drawText("JackYun Desktop", at: CGPoint(x: 78, y: 24), font: titleFont, color: NSColor(white: 1.0, alpha: 0.96), maxWidth: 260)
drawText("拖拽左侧应用到右侧 Applications 文件夹完成安装", at: CGPoint(x: 78, y: 48), font: subFont, color: NSColor(white: 1.0, alpha: 0.56), maxWidth: 420)

// Frosted glass version pill on top-right
drawGlassCard(
  CGRect(x: 492, y: 28, width: 134, height: 24),
  radius: 12,
  fillAlpha: 0.075,
  strokeAlpha: 0.16
)
drawText("v\\(version) · Apple Silicon", at: CGPoint(x: 492, y: 33), font: badgeFont, color: NSColor(white: 1.0, alpha: 0.86), maxWidth: 134, align: .center)

// 3. Main Drag Zone Frosted Glass Pedestals (centered around (180, 182) and (480, 182))
drawGlassCard(
  CGRect(x: 112, y: 104, width: 136, height: 152),
  radius: 24,
  fillAlpha: 0.06,
  strokeAlpha: 0.14
)
drawGlassCard(
  CGRect(x: 412, y: 104, width: 136, height: 152),
  radius: 24,
  fillAlpha: 0.055,
  strokeAlpha: 0.24,
  strokeColor: NSColor(white: 1.0, alpha: 0.24),
  lineWidth: 1.15,
  dashed: true
)

// Center frosted glass chevron pill between pedestals
drawGlassCard(
  CGRect(x: 310, y: 156, width: 40, height: 40),
  radius: 20,
  fillAlpha: 0.09,
  strokeAlpha: 0.18
)
let arrowPath = NSBezierPath()
arrowPath.move(to: CGPoint(x: 322, y: 176))
arrowPath.line(to: CGPoint(x: 338, y: 176))
arrowPath.move(to: CGPoint(x: 332, y: 170))
arrowPath.line(to: CGPoint(x: 338, y: 176))
arrowPath.line(to: CGPoint(x: 332, y: 182))
arrowPath.lineWidth = 2.1
arrowPath.lineCapStyle = .round
arrowPath.lineJoinStyle = .round
NSColor(white: 1.0, alpha: 0.92).setStroke()
arrowPath.stroke()

let dragLabelFont = NSFont(name: "PingFangSC-Medium", size: 11) ?? NSFont.systemFont(ofSize: 11, weight: .medium)
drawText("拖入安装", at: CGPoint(x: 266, y: 204), font: dragLabelFont, color: NSColor(white: 1.0, alpha: 0.85), maxWidth: 128, align: .center)
drawText("Drag to Applications", at: CGPoint(x: 266, y: 220), font: NSFont.systemFont(ofSize: 9.5, weight: .regular), color: NSColor(white: 1.0, alpha: 0.42), maxWidth: 128, align: .center)

// 4. Bottom Floating Obsidian Glass Onboarding Dock
drawGlassCard(
  CGRect(x: 34, y: 284, width: 592, height: 128),
  radius: 22,
  fillAlpha: 0.05,
  strokeAlpha: 0.12
)

let guideTitleFont = NSFont(name: "PingFangSC-Semibold", size: 12.2) ?? NSFont.systemFont(ofSize: 12.2, weight: .semibold)
let guideBodyFont = NSFont(name: "PingFangSC-Regular", size: 10.8) ?? NSFont.systemFont(ofSize: 10.8, weight: .regular)
drawText("首次打开说明", at: CGPoint(x: 54, y: 300), font: guideTitleFont, color: NSColor(white: 1.0, alpha: 0.92), maxWidth: 420)
drawText("1. 将上方 JackYun Desktop 拖入右侧 Applications 文件夹完成安装。", at: CGPoint(x: 54, y: 325), font: guideBodyFont, color: NSColor(white: 1.0, alpha: 0.72), maxWidth: 430)
drawText("2. 若首次启动提示“无法验证开发者 / 已损坏”，双击右侧修复工具一键放行。", at: CGPoint(x: 54, y: 348), font: guideBodyFont, color: NSColor(calibratedRed: 0.45, green: 0.90, blue: 0.74, alpha: 0.92), maxWidth: 435)
drawText("3. 所有笔记、题库与 AI 数据均默认存储在本地，隐私零上传。", at: CGPoint(x: 54, y: 373), font: NSFont(name: "PingFangSC-Regular", size: 10) ?? NSFont.systemFont(ofSize: 10), color: NSColor(white: 1.0, alpha: 0.45), maxWidth: 430)

// Dedicated frosted glass slot for the one-click fixer script (centered at x=556, y=346)
drawGlassCard(
  CGRect(x: 500, y: 297, width: 112, height: 102),
  radius: 16,
  fillAlpha: 0.065,
  strokeAlpha: 0.28,
  strokeColor: NSColor(calibratedRed: 0.34, green: 0.85, blue: 0.65, alpha: 0.36)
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
