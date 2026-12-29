use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU16, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder},
    tray::TrayIconBuilder,
    Manager, TitleBarStyle, WebviewUrl, WebviewWindowBuilder,
};

const PORT: u16 = 45817;
const FALLBACK_PORT_END: u16 = 45845;
const DESKTOP_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const MAX_CRASH_RESTARTS: usize = 3;

static ACTIVE_PORT: AtomicU16 = AtomicU16::new(PORT);
static ACTIVE_LAN_PORT: AtomicU16 = AtomicU16::new(45820);
static ISLAND_GHOST_MODE: AtomicBool = AtomicBool::new(false);
static ISLAND_EXPANDED: AtomicBool = AtomicBool::new(false);

fn active_port() -> u16 {
    ACTIVE_PORT.load(Ordering::SeqCst)
}

fn resolve_channel_spec(identifier: &str) -> (&'static str, u16, u16, u16, &'static str) {
    if let Ok(env_ch) = std::env::var("JACKYUN_CHANNEL") {
        let lower = env_ch.trim().to_ascii_lowercase();
        if lower == "dev" {
            return ("dev", 45827, 45829, 45830, "JackYun Dev");
        }
        if lower == "beta" {
            return ("beta", 45822, 45824, 45825, "JackYun Beta");
        }
    }
    let id = identifier.to_ascii_lowercase();
    if id.ends_with(".dev") {
        ("dev", 45827, 45829, 45830, "JackYun Dev")
    } else if id.ends_with(".beta") {
        ("beta", 45822, 45824, 45825, "JackYun Beta")
    } else {
        ("stable", 45817, 45819, 45820, "JackYun Desktop")
    }
}

fn active_channel_name(data_dir: &Path) -> &'static str {
    if let Ok(env_ch) = std::env::var("JACKYUN_CHANNEL") {
        let lower = env_ch.trim().to_ascii_lowercase();
        if lower == "dev" { return "dev"; }
        if lower == "beta" { return "beta"; }
    }
    let s = data_dir.to_string_lossy().to_ascii_lowercase();
    if s.ends_with(".dev") { "dev" } else if s.ends_with(".beta") { "beta" } else { "stable" }
}

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Copy, Clone)]
struct CGPoint {
    x: f64,
    y: f64,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventCreate(source: *const std::ffi::c_void) -> *const std::ffi::c_void;
    fn CGEventGetLocation(event: *const std::ffi::c_void) -> CGPoint;
    fn CGEventSourceFlagsState(state_id: i32) -> u64;
}

#[cfg(target_os = "macos")]
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const std::ffi::c_void);
    fn CFDictionaryCreate(
        allocator: *const std::ffi::c_void,
        keys: *const *const std::ffi::c_void,
        values: *const *const std::ffi::c_void,
        num_values: isize,
        key_callbacks: *const std::ffi::c_void,
        value_callbacks: *const std::ffi::c_void,
    ) -> *const std::ffi::c_void;
    static kCFBooleanTrue: *const std::ffi::c_void;
    static kCFTypeDictionaryKeyCallBacks: u8;
    static kCFTypeDictionaryValueCallBacks: u8;
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    static kAXTrustedCheckOptionPrompt: *const std::ffi::c_void;
    fn AXIsProcessTrustedWithOptions(options: *const std::ffi::c_void) -> bool;
}

#[cfg(target_os = "macos")]
#[link(name = "objc")]
extern "C" {
    fn objc_getClass(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
    fn sel_registerName(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
    fn objc_msgSend();
}

#[cfg(target_os = "macos")]
#[link(name = "UserNotifications", kind = "framework")]
extern "C" {}

#[cfg(target_os = "macos")]
#[link(name = "AVFoundation", kind = "framework")]
extern "C" {
    static AVMediaTypeAudio: *mut std::ffi::c_void;
}

#[cfg(target_os = "macos")]
extern "C" {
    static _NSConcreteGlobalBlock: *const std::ffi::c_void;
}

#[cfg(target_os = "macos")]
#[repr(C)]
struct ObjcBlockDescriptor {
    reserved: usize,
    size: usize,
}

#[cfg(target_os = "macos")]
#[repr(C)]
struct ObjcGlobalBlock {
    isa: *const std::ffi::c_void,
    flags: i32,
    reserved: i32,
    invoke: *const std::ffi::c_void,
    descriptor: *const ObjcBlockDescriptor,
}

#[cfg(target_os = "macos")]
unsafe extern "C" fn noop_un_auth_block_invoke(_block: *mut std::ffi::c_void, _granted: i8, _err: *mut std::ffi::c_void) {}

#[cfg(target_os = "macos")]
unsafe extern "C" fn noop_av_auth_block_invoke(_block: *mut std::ffi::c_void, _granted: i8) {}

#[cfg(target_os = "macos")]
static NOOP_BLOCK_DESCRIPTOR: ObjcBlockDescriptor = ObjcBlockDescriptor {
    reserved: 0,
    size: std::mem::size_of::<ObjcGlobalBlock>(),
};

#[cfg(target_os = "macos")]
static NOOP_UN_AUTH_BLOCK: std::sync::OnceLock<usize> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
static NOOP_AV_AUTH_BLOCK: std::sync::OnceLock<usize> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
fn get_noop_un_auth_block() -> *const ObjcGlobalBlock {
    let ptr = *NOOP_UN_AUTH_BLOCK.get_or_init(|| {
        let boxed = Box::new(ObjcGlobalBlock {
            isa: unsafe { &_NSConcreteGlobalBlock as *const *const std::ffi::c_void as *const std::ffi::c_void },
            flags: 1 << 28, // BLOCK_IS_GLOBAL — must live in static/leaked memory, NEVER on the stack
            reserved: 0,
            invoke: noop_un_auth_block_invoke as *const std::ffi::c_void,
            descriptor: &NOOP_BLOCK_DESCRIPTOR,
        });
        Box::into_raw(boxed) as usize
    });
    ptr as *const ObjcGlobalBlock
}

#[cfg(target_os = "macos")]
fn get_noop_av_auth_block() -> *const ObjcGlobalBlock {
    let ptr = *NOOP_AV_AUTH_BLOCK.get_or_init(|| {
        let boxed = Box::new(ObjcGlobalBlock {
            isa: unsafe { &_NSConcreteGlobalBlock as *const *const std::ffi::c_void as *const std::ffi::c_void },
            flags: 1 << 28, // BLOCK_IS_GLOBAL — must live in static/leaked memory, NEVER on the stack
            reserved: 0,
            invoke: noop_av_auth_block_invoke as *const std::ffi::c_void,
            descriptor: &NOOP_BLOCK_DESCRIPTOR,
        });
        Box::into_raw(boxed) as usize
    });
    ptr as *const ObjcGlobalBlock
}

#[cfg(target_os = "macos")]
fn macos_request_accessibility_prompt() {
    unsafe {
        let keys = [kAXTrustedCheckOptionPrompt];
        let values = [kCFBooleanTrue];
        let dict = CFDictionaryCreate(
            std::ptr::null(),
            keys.as_ptr(),
            values.as_ptr(),
            1,
            &kCFTypeDictionaryKeyCallBacks as *const u8 as *const std::ffi::c_void,
            &kCFTypeDictionaryValueCallBacks as *const u8 as *const std::ffi::c_void,
        );
        if !dict.is_null() {
            let _ = AXIsProcessTrustedWithOptions(dict);
            CFRelease(dict);
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_request_notifications_prompt() {
    unsafe {
        let cls = objc_getClass(b"UNUserNotificationCenter\0".as_ptr() as *const std::ffi::c_char);
        if cls.is_null() {
            return;
        }
        let sel_current = sel_registerName(b"currentNotificationCenter\0".as_ptr() as *const std::ffi::c_char);
        let msg_no_arg: extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void) -> *mut std::ffi::c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let center = msg_no_arg(cls, sel_current);
        if center.is_null() {
            return;
        }
        let sel_req = sel_registerName(
            b"requestAuthorizationWithOptions:completionHandler:\0".as_ptr() as *const std::ffi::c_char,
        );
        let block = get_noop_un_auth_block();
        let msg_req: extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void, usize, *const ObjcGlobalBlock) =
            std::mem::transmute(objc_msgSend as *const ());
        // UNAuthorizationOptionBadge (1) | UNAuthorizationOptionSound (2) | UNAuthorizationOptionAlert (4) = 7
        msg_req(center, sel_req, 7, block);
    }
}

#[cfg(target_os = "macos")]
fn macos_request_microphone_prompt() {
    unsafe {
        let cls = objc_getClass(b"AVCaptureDevice\0".as_ptr() as *const std::ffi::c_char);
        if cls.is_null() || AVMediaTypeAudio.is_null() {
            return;
        }
        let sel_req = sel_registerName(
            b"requestAccessForMediaType:completionHandler:\0".as_ptr() as *const std::ffi::c_char,
        );
        let block = get_noop_av_auth_block();
        let msg_req: extern "C" fn(
            *mut std::ffi::c_void,
            *mut std::ffi::c_void,
            *mut std::ffi::c_void,
            *const ObjcGlobalBlock,
        ) = std::mem::transmute(objc_msgSend as *const ());
        msg_req(cls, sel_req, AVMediaTypeAudio, block);
    }
}

#[cfg(target_os = "macos")]
fn macos_request_automation_prompt() {
    thread::spawn(|| {
        let _ = Command::new("/usr/bin/osascript")
            .args(["-e", "tell application \"System Events\" to get name of first process whose frontmost is true"])
            .output();
    });
}

#[cfg(target_os = "macos")]
fn macos_cursor_and_option() -> Option<(f64, f64, bool)> {
    unsafe {
        let ev = CGEventCreate(std::ptr::null());
        if ev.is_null() {
            return None;
        }
        let loc = CGEventGetLocation(ev);
        CFRelease(ev);
        // kCGEventSourceStateCombinedSessionState = 1, kCGEventFlagMaskAlternate (Option) = 0x00080000
        let flags = CGEventSourceFlagsState(1);
        let option_held = (flags & 0x0008_0000) != 0;
        Some((loc.x, loc.y, option_held))
    }
}

struct Portal(Mutex<Option<Child>>);
impl Drop for Portal {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

struct DesktopBootstrapState {
    address: String,
    secret: String,
    data_dir: PathBuf,
    shutting_down: Arc<AtomicBool>,
}

#[derive(Debug, Clone)]
struct SavedMainWindowState {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    maximized: bool,
}

fn window_state_path(data_dir: &Path) -> PathBuf {
    data_dir.join("window-state.txt")
}

fn load_main_window_state(data_dir: &Path) -> Option<SavedMainWindowState> {
    let raw = fs::read_to_string(window_state_path(data_dir)).ok()?;
    let (mut x, mut y, mut width, mut height, mut maximized) = (None, None, None, None, false);
    for line in raw.lines() {
        let Some((k, v)) = line.split_once('=') else { continue };
        match k.trim() {
            "x" => x = v.trim().parse::<f64>().ok(),
            "y" => y = v.trim().parse::<f64>().ok(),
            "width" => width = v.trim().parse::<f64>().ok(),
            "height" => height = v.trim().parse::<f64>().ok(),
            "maximized" => maximized = v.trim() == "1" || v.trim() == "true",
            _ => {}
        }
    }
    let state = SavedMainWindowState {
        x: x?,
        y: y?,
        width: width?,
        height: height?,
        maximized,
    };
    if !state.x.is_finite()
        || !state.y.is_finite()
        || !state.width.is_finite()
        || !state.height.is_finite()
        || state.width < 1040.0
        || state.height < 680.0
        || state.width > 7680.0
        || state.height > 4320.0
    {
        return None;
    }
    Some(state)
}

fn is_rect_visible_on_monitors(handle: &tauri::AppHandle, state: &SavedMainWindowState) -> bool {
    let Ok(monitors) = handle.available_monitors() else {
        return false;
    };
    for m in monitors {
        let scale = m.scale_factor().max(1.0);
        let mx = m.position().x as f64 / scale;
        let my = m.position().y as f64 / scale;
        let mw = m.size().width as f64 / scale;
        let mh = m.size().height as f64 / scale;
        let overlap_w = (state.x + state.width).min(mx + mw) - state.x.max(mx);
        let overlap_h = (state.y + state.height).min(my + mh) - state.y.max(my);
        if overlap_w >= 240.0 && overlap_h >= 180.0 {
            return true;
        }
    }
    false
}

fn save_main_window_state(data_dir: &Path, win: &tauri::WebviewWindow) {
    if win.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    let scale = win.scale_factor().unwrap_or(1.0).max(1.0);
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let Ok(size) = win.inner_size() else {
        return;
    };
    let width = (size.width as f64 / scale).round();
    let height = (size.height as f64 / scale).round();
    if width < 1040.0 || height < 680.0 {
        return;
    }
    let x = (pos.x as f64 / scale).round();
    let y = (pos.y as f64 / scale).round();
    let content = format!(
        "x={x}\ny={y}\nwidth={width}\nheight={height}\nmaximized={}\n",
        if maximized { 1 } else { 0 }
    );
    let target = window_state_path(data_dir);
    let tmp = data_dir.join("window-state.txt.tmp");
    if fs::write(&tmp, content).is_ok() {
        let _ = fs::rename(&tmp, &target);
    }
}

fn show_or_recreate_main_window(
    handle: &tauri::AppHandle,
    address: &str,
    secret: &str,
    data_dir: &Path,
    next_path: Option<&str>,
) {
    let safe_next = next_path
        .filter(|p| p.starts_with('/') && !p.starts_with("//"));

    if let Some(win) = handle.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if let Some(p) = safe_next {
            let escaped = p.replace('\\', "\\\\").replace('\'', "\\'");
            let _ = win.eval(&format!(
                "if (window.location.pathname + window.location.search !== '{escaped}') window.location.href = '{escaped}';"
            ));
        }
        return;
    }

    let bootstrap_url = match safe_next {
        Some(p) => format!(
            "http://{address}/__desktop_bootstrap?token={secret}&next={}",
            encode_uri_component(p)
        ),
        None => format!("http://{address}/__desktop_bootstrap?token={secret}"),
    };
    let Ok(parsed_url) = bootstrap_url.parse() else {
        log_line(data_dir, "ERROR", "Failed to parse main window bootstrap URL");
        return;
    };

    let nav_log_dir = data_dir.to_path_buf();
    let saved_state = load_main_window_state(data_dir);
    let mut main_builder = WebviewWindowBuilder::new(handle, "main", WebviewUrl::External(parsed_url))
        .title("JackYun Desktop")
        .min_inner_size(1040.0, 680.0);

    if let Some(ref st) = saved_state {
        main_builder = main_builder.inner_size(st.width, st.height);
        if is_rect_visible_on_monitors(handle, st) {
            main_builder = main_builder.position(st.x, st.y);
        } else {
            main_builder = main_builder.center();
        }
    } else {
        main_builder = main_builder.inner_size(1380.0, 880.0).center();
    }

    #[cfg(target_os = "macos")]
    {
        main_builder = main_builder
            .title_bar_style(TitleBarStyle::Overlay)
            .hidden_title(true);
    }

    let built = main_builder
        .on_navigation(move |url| {
            if url.scheme() == "about" || url.scheme() == "blob" || url.scheme() == "data" {
                return true;
            }
            if url.scheme() == "http"
                && (url.host_str() == Some("127.0.0.1") || url.host_str() == Some("localhost"))
                && (url.port() == Some(active_port()) || url.port() == Some(3080))
            {
                return true;
            }
            if url.scheme() == "https" {
                log_line(&nav_log_dir, "INFO", &format!("Opening external link in system browser: {}", url.as_str()));
                let _ = Command::new("open").arg(url.as_str()).spawn();
            }
            false
        })
        .build();

    if let Ok(win) = built {
        if saved_state.as_ref().map(|s| s.maximized).unwrap_or(false) {
            let _ = win.maximize();
        }
        let win_clone = win.clone();
        let handle_clone = handle.clone();
        let state_dir = data_dir.to_path_buf();
        let last_saved_at = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(5)));
        win.on_window_event(move |event| match event {
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                if let Ok(mut last) = last_saved_at.lock() {
                    if last.elapsed() >= Duration::from_millis(600) {
                        *last = Instant::now();
                        save_main_window_state(&state_dir, &win_clone);
                    }
                }
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                save_main_window_state(&state_dir, &win_clone);
                #[cfg(target_os = "macos")]
                {
                    let is_quitting = handle_clone
                        .try_state::<DesktopBootstrapState>()
                        .map(|s| s.shutting_down.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !is_quitting {
                        // Standard macOS behavior: red X / Cmd+W hides main window so Dock click or menu instantly restores it
                        api.prevent_close();
                        let _ = win_clone.hide();
                    }
                }
            }
            _ => {}
        });
        let _ = win.show();
        let _ = win.set_focus();
    } else if let Err(err) = built {
        log_line(data_dir, "ERROR", &format!("Failed to build main window: {err}"));
    }
}

struct PortalLaunch {
    dir: PathBuf,
    entry: PathBuf,
    source: String,
    rollback_notice: String,
}

fn log_line(data_dir: &Path, level: &str, message: &str) {
    let log_dir = data_dir.join("logs");
    if fs::create_dir_all(&log_dir).is_err() {
        return;
    }
    let log_file = log_dir.join("desktop.log");
    if let Ok(meta) = fs::metadata(&log_file) {
        if meta.len() >= MAX_LOG_BYTES {
            let _ = fs::rename(&log_file, log_dir.join("desktop.log.1"));
        }
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_file) {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(file, "[{ts}] [{level}] {message}");
    }
}

fn extract_json_string(raw: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = raw.find(&needle)? + needle.len();
    let rest = &raw[start..];
    let mut out = String::new();
    let mut chars = rest.chars();
    while let Some(ch) = chars.next() {
        if ch == '"' {
            return Some(out);
        }
        if ch == '\\' {
            let escaped = chars.next()?;
            match escaped {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                other => out.push(other),
            }
        } else {
            out.push(ch);
        }
    }
    None
}

fn extract_json_f64(raw: &str, key: &str) -> Option<f64> {
    let needle = format!("\"{key}\":");
    let start = raw.find(&needle)? + needle.len();
    let rest = raw[start..].trim_start();
    let num_str: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == '-')
        .collect();
    if num_str.is_empty() {
        None
    } else {
        num_str.parse::<f64>().ok()
    }
}

fn extract_json_bool(raw: &str, key: &str) -> Option<bool> {
    let needle = format!("\"{key}\":");
    let start = raw.find(&needle)? + needle.len();
    let rest = raw[start..].trim_start();
    if rest.starts_with("true") {
        Some(true)
    } else if rest.starts_with("false") {
        Some(false)
    } else {
        None
    }
}

fn encode_uri_component(input: &str) -> String {
    input
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn handle_window_command(
    handle: &tauri::AppHandle,
    raw_json: &str,
    address: &str,
    secret: &str,
    data_dir: &Path,
) {
    let cmd = match extract_json_string(raw_json, "cmd") {
        Some(c) => c,
        None => return,
    };

    if cmd == "focus_enforce" {
        #[cfg(target_os = "macos")]
        if let Some(target_app) = extract_json_string(raw_json, "target") {
            let clean = target_app.replace('\\', "").replace('"', "");
            if !clean.is_empty() && !clean.to_lowercase().contains("jackyun") {
                let action = extract_json_string(raw_json, "action").unwrap_or_else(|| "hide".to_string());
                let script = if action == "quit" {
                    format!("tell application \"{clean}\" to quit")
                } else {
                    format!("tell application \"System Events\" to set visible of process \"{clean}\" to false")
                };
                let log_dir = data_dir.to_path_buf();
                let app_handle = handle.clone();
                let clean_target = clean.clone();
                thread::spawn(move || {
                    match Command::new("/usr/bin/osascript").args(["-e", &script]).output() {
                        Ok(out) if out.status.success() => {
                            log_line(&log_dir, "INFO", &format!("Focus enforce ({action}) succeeded on '{clean_target}'"));
                        }
                        Ok(out) => {
                            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                            let perm_hint = if stderr.contains("-1743") || stderr.to_lowercase().contains("not authorized") {
                                "（缺少 macOS 自动化/辅助功能权限，请在系统设置中授权）"
                            } else {
                                ""
                            };
                            log_line(&log_dir, "WARN", &format!("Focus enforce ({action}) failed on '{clean_target}': {stderr} {perm_hint}"));
                            let msg = format!("专注拦截未完全生效（{clean_target}）：{}{perm_hint}", if stderr.is_empty() { "执行失败" } else { &stderr });
                            let escaped = msg.replace('\\', "\\\\").replace('\'', "\\'").replace('\n', " ");
                            let ui_handle = app_handle.clone();
                            let _ = app_handle.run_on_main_thread(move || {
                                if let Some(win) = ui_handle.get_webview_window("float-focus-guard").or_else(|| ui_handle.get_webview_window("main")) {
                                    let _ = win.eval(&format!("window.dispatchEvent(new CustomEvent('jackyun:focus-enforce-error', {{ detail: '{escaped}' }}));"));
                                }
                            });
                        }
                        Err(err) => {
                            log_line(&log_dir, "ERROR", &format!("Failed to invoke osascript for '{clean_target}': {err}"));
                        }
                    }
                });
            }
        }
        if let Some(win) = handle.get_webview_window("float-focus-guard") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_always_on_top(true);
            let _ = win.set_focus();
        } else {
            show_or_recreate_main_window(handle, address, secret, data_dir, None);
        }
        return;
    }

    if cmd == "open_system_settings" {
        let pane = extract_json_string(raw_json, "pane").unwrap_or_else(|| "accessibility".to_string());
        let url = match pane.as_str() {
            "automation" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
            "screen" => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            "microphone" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
            "notifications" => "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
            _ => "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
        };
        let _ = Command::new("open").arg(url).spawn();
        return;
    }

    if cmd == "request_permission" {
        #[cfg(target_os = "macos")]
        {
            let perm = extract_json_string(raw_json, "permission").unwrap_or_else(|| "all".to_string());
            match perm.as_str() {
                "notifications" => {
                    macos_request_notifications_prompt();
                }
                "microphone" => {
                    macos_request_microphone_prompt();
                }
                "accessibility" => {
                    macos_request_accessibility_prompt();
                }
                "automation" => {
                    macos_request_automation_prompt();
                }
                "all" => {
                    macos_request_notifications_prompt();
                    macos_request_microphone_prompt();
                    macos_request_accessibility_prompt();
                    macos_request_automation_prompt();
                }
                _ => {
                    macos_request_notifications_prompt();
                }
            }
        }
        return;
    }

    if cmd == "reveal_path" {
        let target = extract_json_string(raw_json, "target").unwrap_or_else(|| "data".to_string());
        let resolved = match target.as_str() {
            "logs" => {
                let log_file = data_dir.join("logs").join("desktop.log");
                if log_file.is_file() {
                    let _ = Command::new("open").args(["-R"]).arg(&log_file).spawn();
                    return;
                }
                data_dir.join("logs")
            }
            "packages" => data_dir.join("packages"),
            _ => data_dir.to_path_buf(),
        };
        let _ = fs::create_dir_all(&resolved);
        let _ = Command::new("open").arg(&resolved).spawn();
        return;
    }

    if cmd == "notify" {
        #[cfg(target_os = "macos")]
        {
            let sanitize = |s: String| -> String {
                s.replace('\\', "")
                    .replace('"', "'")
                    .replace(['\r', '\n'], " ")
                    .chars()
                    .take(180)
                    .collect()
            };
            let title = sanitize(extract_json_string(raw_json, "title").unwrap_or_else(|| "JackYun Desktop".to_string()));
            let subtitle = sanitize(extract_json_string(raw_json, "subtitle").unwrap_or_default());
            let body = sanitize(extract_json_string(raw_json, "body").unwrap_or_default());
            if !body.is_empty() {
                let script = if subtitle.is_empty() {
                    format!("display notification \"{body}\" with title \"{title}\"")
                } else {
                    format!("display notification \"{body}\" with title \"{title}\" subtitle \"{subtitle}\"")
                };
                thread::spawn(move || {
                    let _ = Command::new("/usr/bin/osascript").args(["-e", &script]).output();
                });
            }
        }
        return;
    }

    if cmd == "focus_main" {
        let next_path = extract_json_string(raw_json, "path");
        show_or_recreate_main_window(handle, address, secret, data_dir, next_path.as_deref());
        return;
    }

    let id = match extract_json_string(raw_json, "id") {
        Some(v) if !v.is_empty() && v != "main" => v,
        _ => return,
    };

    if cmd == "close" {
        if let Some(win) = handle.get_webview_window(&id) {
            let _ = win.close();
        }
        return;
    }

    if cmd == "toggle" {
        if let Some(win) = handle.get_webview_window(&id) {
            let _ = win.close();
            return;
        }
    }

    let center_top = |win: &tauri::WebviewWindow, w: f64| {
        if let Ok(Some(monitor)) = win.current_monitor().or_else(|_| handle.primary_monitor()) {
            let scale = monitor.scale_factor();
            let area = monitor.work_area();
            let area_x = area.position.x as f64 / scale;
            let area_y = area.position.y as f64 / scale;
            let area_w = area.size.width as f64 / scale;
            let x = area_x + ((area_w - w) / 2.0).max(0.0);
            let y = area_y + 1.0;
            let _ = win.set_position(tauri::Position::Logical(tauri::LogicalPosition { x, y }));
        }
    };

    let is_island = id == "float-timetable";
    let min_width = if is_island { 56.0 } else { 240.0 };

    if cmd == "ghost" {
        let enabled = extract_json_bool(raw_json, "enabled").unwrap_or(false);
        ISLAND_GHOST_MODE.store(enabled, Ordering::Relaxed);
        if let Some(win) = handle.get_webview_window("float-timetable") {
            if !enabled {
                let _ = win.set_ignore_cursor_events(false);
            }
            let _ = win.eval(&format!(
                "window.__jackyunGhostState && window.__jackyunGhostState({{ghost:{},faded:false,optionHeld:false}});",
                enabled
            ));
        }
        return;
    }

    if cmd == "resize" {
        let width = extract_json_f64(raw_json, "width").unwrap_or(396.0).clamp(min_width, 1400.0);
        let height = extract_json_f64(raw_json, "height").unwrap_or(48.0).clamp(44.0, 900.0);
        if is_island {
            // Expanded control center is always >= 348px tall; collapsed 1-line..3-line lyrics capsules are <= 100px.
            // Keep Ghost Passthrough Mode active for ALL collapsed heights (narrow AND tall/wide).
            let expanded = height >= 200.0;
            ISLAND_EXPANDED.store(expanded, Ordering::Relaxed);
            if expanded {
                if let Some(win) = handle.get_webview_window(&id) {
                    let _ = win.set_ignore_cursor_events(false);
                }
            }
        }
        if let Some(win) = handle.get_webview_window(&id) {
            let next_origin = if is_island {
                match (win.current_monitor().or_else(|_| handle.primary_monitor()), win.outer_position(), win.outer_size()) {
                    (Ok(Some(monitor)), Ok(origin), Ok(old)) => {
                        let scale = monitor.scale_factor().max(1.0);
                        let area = monitor.work_area();
                        let w = (width * scale).round() as i32;
                        let h = (height * scale).round() as i32;
                        let right = area.position.x + area.size.width as i32;
                        let bottom = area.position.y + area.size.height as i32;
                        let near_top = origin.y <= area.position.y + (64.0 * scale).round() as i32;
                        let on_bottom = origin.y + old.height as i32 / 2 >= area.position.y + area.size.height as i32 / 2;
                        let x = if near_top {
                            // Top-bar Dynamic Island always stays dead-center horizontally on its monitor
                            area.position.x + ((area.size.width as i32 - w) / 2).max(0)
                        } else {
                            let center_x = origin.x + old.width as i32 / 2;
                            center_x - w / 2
                        };
                        let y = if near_top {
                            area.position.y + (2.0 * scale).round() as i32
                        } else if on_bottom {
                            origin.y + old.height as i32 - h
                        } else {
                            origin.y
                        };
                        Some(tauri::PhysicalPosition {
                            x: x.clamp(area.position.x, (right - w).max(area.position.x)),
                            y: y.clamp(area.position.y, (bottom - h).max(area.position.y)),
                        })
                    }
                    _ => None,
                }
            } else {
                None
            };
            let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize { width, height }));
            if let Some(origin) = next_origin {
                let _ = win.set_position(tauri::Position::Physical(origin));
            }
        }
        return;
    }

    if cmd == "open" || cmd == "toggle" {
        let path = extract_json_string(raw_json, "path").unwrap_or_else(|| "/float/timetable".to_string());
        let safe_path = if path.starts_with('/') && !path.starts_with("//") {
            path
        } else {
            "/float/timetable".to_string()
        };
        let title = extract_json_string(raw_json, "title").unwrap_or_else(|| "JackYun Float".to_string());
        let width = extract_json_f64(raw_json, "width").unwrap_or(360.0).clamp(min_width, 1400.0);
        let height = extract_json_f64(raw_json, "height").unwrap_or(240.0).clamp(44.0, 900.0);
        let always_on_top = extract_json_bool(raw_json, "alwaysOnTop").unwrap_or(true);
        let all_workspaces = extract_json_bool(raw_json, "visibleOnAllWorkspaces").unwrap_or(true);
        let resizable = extract_json_bool(raw_json, "resizable").unwrap_or(true);
        let decorations = extract_json_bool(raw_json, "decorations").unwrap_or(true);
        let position_mode = extract_json_string(raw_json, "position").unwrap_or_default();

        if let Some(existing) = handle.get_webview_window(&id) {
            let _ = existing.unminimize();
            let _ = existing.show();
            let _ = existing.set_always_on_top(always_on_top);
            let _ = existing.set_visible_on_all_workspaces(all_workspaces);
            if position_mode == "top-center" {
                center_top(&existing, width);
            }
            if !is_island { let _ = existing.set_focus(); }
            let escaped = safe_path.replace('\\', "\\\\").replace('\'', "\\'");
            let _ = existing.eval(&format!(
                "if (window.location.pathname + window.location.search !== '{escaped}') window.location.href = '{escaped}';"
            ));
            return;
        }

        let bootstrap_url = format!(
            "http://{address}/__desktop_bootstrap?token={secret}&next={}",
            encode_uri_component(&safe_path)
        );
        let parsed_url = match bootstrap_url.parse() {
            Ok(u) => u,
            Err(err) => {
                log_line(data_dir, "ERROR", &format!("Invalid floating window URL: {err}"));
                return;
            }
        };

        let nav_log_dir = data_dir.to_path_buf();
        let mut builder = WebviewWindowBuilder::new(handle, &id, WebviewUrl::External(parsed_url))
            .title(&title)
            .inner_size(width, height)
            .min_inner_size(if is_island { 56.0 } else { 220.0 }, 52.0)
            .focused(!is_island)
            .transparent(is_island)
            .shadow(!is_island)
            .always_on_top(always_on_top)
            .visible_on_all_workspaces(all_workspaces)
            .decorations(decorations)
            .resizable(resizable)
            .minimizable(false)
            .maximizable(false)
            .on_navigation(move |url| {
                if url.scheme() == "about" || url.scheme() == "blob" || url.scheme() == "data" {
                    return true;
                }
                if url.scheme() == "http"
                    && url.host_str() == Some("127.0.0.1")
                    && url.port() == Some(active_port())
                {
                    return true;
                }
                if url.scheme() == "https" {
                    log_line(&nav_log_dir, "INFO", &format!("Opening external link from float window: {}", url.as_str()));
                    let _ = Command::new("open").arg(url.as_str()).spawn();
                }
                false
            });

        if position_mode == "top-center" {
            if let Ok(Some(monitor)) = handle.primary_monitor() {
                let scale = monitor.scale_factor();
                let area = monitor.work_area();
                let area_x = area.position.x as f64 / scale;
                let area_y = area.position.y as f64 / scale;
                let area_w = area.size.width as f64 / scale;
                let x = area_x + ((area_w - width) / 2.0).max(0.0);
                builder = builder.position(x, area_y + 4.0);
            }
        }

        if position_mode == "bottom-right" {
            if let Ok(Some(monitor)) = handle.primary_monitor() {
                let area = monitor.work_area();
                let scale = monitor.scale_factor();
                let x = (area.position.x as f64 + area.size.width as f64) / scale - width - 16.0;
                let y = (area.position.y as f64 + area.size.height as f64) / scale - height - 16.0;
                builder = builder.position(x, y);
            }
        }

        match builder.build() {
            Ok(win) => {
                let _ = win.set_always_on_top(always_on_top);
                let _ = win.set_visible_on_all_workspaces(all_workspaces);
                if position_mode == "top-center" {
                    center_top(&win, width);
                }
                log_line(data_dir, "INFO", &format!("Opened native floating window: {id} ({safe_path})"));
            }
            Err(err) => {
                log_line(data_dir, "ERROR", &format!("Failed to open floating window {id}: {err}"));
            }
        }
    }
}

fn bundled_launch(bundled_dir: &Path, rollback_notice: String) -> PortalLaunch {
    PortalLaunch {
        dir: bundled_dir.to_path_buf(),
        entry: bundled_dir.join("server.js"),
        source: "bundled".to_string(),
        rollback_notice,
    }
}

fn resolve_portal(runtime: &Path, control: &Path, data_dir: &Path, bundled_dir: &Path) -> PortalLaunch {
    let output = Command::new(runtime)
        .arg(control)
        .arg("resolve")
        .arg(data_dir)
        .env("JACKYUN_DESKTOP_VERSION", DESKTOP_VERSION)
        .output();
    if let Ok(output) = output {
        if output.status.success() {
            let raw = String::from_utf8_lossy(&output.stdout);
            if let (Some(dir), Some(entry), Some(version)) = (
                extract_json_string(&raw, "dir"),
                extract_json_string(&raw, "entry"),
                extract_json_string(&raw, "version"),
            ) {
                let dir_path = PathBuf::from(dir);
                let entry_path = dir_path.join(entry);
                if entry_path.is_file() {
                    return PortalLaunch {
                        dir: dir_path,
                        entry: entry_path,
                        source: format!("package:{version}"),
                        rollback_notice: String::new(),
                    };
                }
            }
        }
    }
    bundled_launch(bundled_dir, String::new())
}

fn rollback_portal(
    runtime: &Path,
    control: &Path,
    data_dir: &Path,
    bundled_dir: &Path,
    failed_source: &str,
) -> PortalLaunch {
    log_line(data_dir, "WARN", &format!("Rolling back portal after failure: {failed_source}"));
    let _ = Command::new(runtime)
        .arg(control)
        .arg("rollback")
        .arg(data_dir)
        .env("JACKYUN_DESKTOP_VERSION", DESKTOP_VERSION)
        .output();
    let mut next = resolve_portal(runtime, control, data_dir, bundled_dir);
    next.rollback_notice = format!("更新包 {failed_source} 启动或运行异常，已自动回退到可用版本。");
    next
}

fn spawn_and_wait(
    runtime: &Path,
    guard: &Path,
    launch: &PortalLaunch,
    secret: &str,
    data_dir: &Path,
    restart_tx: mpsc::Sender<()>,
    cmd_tx: mpsc::Sender<String>,
) -> Result<Child, String> {
    log_line(data_dir, "INFO", &format!("Starting portal ({})", launch.source));
    let mut child = Command::new(runtime)
        .arg("--require")
        .arg(guard)
        .arg(&launch.entry)
        .current_dir(&launch.dir)
        .env("HOSTNAME", "127.0.0.1")
        .env("PORT", active_port().to_string())
        .env("NODE_ENV", "production")
        .env("JACKYUN_DESKTOP", "1")
        .env("JACKYUN_DESKTOP_VERSION", DESKTOP_VERSION)
        .env("JACKYUN_CHANNEL", active_channel_name(data_dir))
        .env("JACKYUN_LAN_PORT", ACTIVE_LAN_PORT.load(Ordering::SeqCst).to_string())
        .env("JACKYUN_DESKTOP_SECRET", secret)
        .env("JACKYUN_DESKTOP_DATA_DIR", data_dir)
        .env("JACKYUN_PORTAL_SOURCE", &launch.source)
        .env("JACKYUN_PORTAL_ROLLBACK_NOTICE", &launch.rollback_notice)
        .env("NEXT_PUBLIC_SUPABASE_URL", "https://offline.invalid")
        .env("NEXT_PUBLIC_SUPABASE_ANON_KEY", "desktop-preview")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| format!("Failed to spawn portal: {err}"))?;

    let stdout = child.stdout.take().ok_or("Cannot read portal startup status")?;
    if let Some(stderr) = child.stderr.take() {
        let log_dir_clone = data_dir.to_path_buf();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    log_line(&log_dir_clone, "PORTAL_ERR", &line);
                }
            }
        });
    }

    let (ready_tx, ready_rx) = mpsc::channel();
    let log_dir_stdout = data_dir.to_path_buf();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) if line == "JACKYUN_DESKTOP_READY" => {
                    log_line(&log_dir_stdout, "INFO", "Portal reported JACKYUN_DESKTOP_READY");
                    let _ = ready_tx.send(());
                }
                Ok(line) if line == "JACKYUN_DESKTOP_RESTART_PORTAL" => {
                    log_line(&log_dir_stdout, "INFO", "Portal requested hot restart");
                    let _ = restart_tx.send(());
                }
                Ok(line) if line.starts_with("JACKYUN_DESKTOP_CMD:") => {
                    let payload = line["JACKYUN_DESKTOP_CMD:".len()..].to_string();
                    let _ = cmd_tx.send(payload);
                }
                Ok(_) => (),
                Err(_) => break,
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        if ready_rx.try_recv().is_ok() {
            return Ok(child);
        }
        if let Some(status) = child.try_wait().map_err(|err| err.to_string())? {
            let msg = format!("Portal exited during startup: {status}");
            log_line(data_dir, "ERROR", &msg);
            return Err(msg);
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            log_line(data_dir, "ERROR", "Portal startup timed out");
            return Err("Portal startup timed out".to_string());
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn wait_port_free(address: &str) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        if let Ok(listener) = TcpListener::bind(address) {
            drop(listener);
            return;
        }
        thread::sleep(Duration::from_millis(80));
    }
}

fn start_portal_with_fallback(
    runtime: &Path,
    guard: &Path,
    control: &Path,
    bundled_dir: &Path,
    secret: &str,
    data_dir: &Path,
    restart_tx: mpsc::Sender<()>,
    cmd_tx: mpsc::Sender<String>,
) -> Result<Child, String> {
    let launch = resolve_portal(runtime, control, data_dir, bundled_dir);
    match spawn_and_wait(runtime, guard, &launch, secret, data_dir, restart_tx.clone(), cmd_tx.clone()) {
        Ok(child) => Ok(child),
        Err(first_err) if launch.source != "bundled" => {
            let fallback = rollback_portal(runtime, control, data_dir, bundled_dir, &launch.source);
            match spawn_and_wait(runtime, guard, &fallback, secret, data_dir, restart_tx.clone(), cmd_tx.clone()) {
                Ok(child) => Ok(child),
                Err(_) if fallback.source != "bundled" => {
                    let bundled = bundled_launch(
                        bundled_dir,
                        format!("更新包 {} 与上一版本均启动失败，已回退到内置版本。", launch.source),
                    );
                    spawn_and_wait(runtime, guard, &bundled, secret, data_dir, restart_tx, cmd_tx)
                }
                Err(err) => Err(format!("{first_err}; rollback also failed: {err}")),
            }
        }
        Err(err) => Err(err),
    }
}

fn escape_html(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn show_diagnostic_window(app: &tauri::App, title: &str, detail: &str, data_dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let log_path = data_dir.join("logs").join("desktop.log");
    let html = format!(
        "<!doctype html><html lang='zh-CN'><meta charset='utf-8'><title>{}</title>\
        <body style='font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:680px;margin:48px auto;padding:0 24px;line-height:1.6;color:#171717'>\
        <h2>{}</h2><p>JackYun Desktop 未能正常启动本地网页服务。</p>\
        <pre style='background:#f3f4f6;padding:16px;border-radius:10px;white-space:pre-wrap'>{}</pre>\
        <p style='font-size:13px;color:#525252'>数据目录：{}</p>\
        <p style='font-size:13px;color:#525252'>日志文件：{}</p>\
        <p style='font-size:13px;color:#525252'>如果提示端口 {} 被占用，请先关闭已运行的 JackYun Desktop 实例后重新打开。</p></body></html>",
        escape_html(title),
        escape_html(title),
        escape_html(detail),
        escape_html(&data_dir.display().to_string()),
        escape_html(&log_path.display().to_string()),
        PORT
    );
    let diag_path = data_dir.join("logs").join("startup-diagnostic.html");
    let _ = fs::create_dir_all(data_dir.join("logs"));
    let _ = fs::write(&diag_path, &html);
    let file_url = format!("file://{}", diag_path.display());
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(file_url.parse()?))
        .title("JackYun Desktop · 启动诊断")
        .inner_size(760.0, 520.0)
        .build()?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn reclaim_stale_jackyun_port(port: u16, data_dir: &Path, expected_app_name: &str) {
    let port_spec = format!("TCP:{port}");
    let output = Command::new("/usr/sbin/lsof")
        .args(["-nP", "-i", &port_spec, "-sTCP:LISTEN", "-t"])
        .output();
    let Ok(out) = output else { return };
    if !out.status.success() {
        return;
    }
    let pids: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        .collect();
    let my_pid = std::process::id().to_string();
    let data_dir_str = data_dir.to_string_lossy().to_string();
    let mut signaled = Vec::new();
    for pid in pids {
        if pid == my_pid {
            continue;
        }
        let ps_out = Command::new("/bin/ps").args(["-p", &pid, "-o", "args="]).output();
        let cmdline = ps_out
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        // Strict channel isolation: only reclaim stale processes belonging to THIS channel's bundle or data_dir
        let belongs_to_other_channel =
            (expected_app_name != "JackYun Dev" && (cmdline.contains("JackYun Dev") || cmdline.contains("top.jackyun.desktop.dev"))) ||
            (expected_app_name != "JackYun Beta" && (cmdline.contains("JackYun Beta") || cmdline.contains("top.jackyun.desktop.beta"))) ||
            (expected_app_name != "JackYun Desktop" && cmdline.contains("JackYun Desktop.app"));
        if belongs_to_other_channel {
            continue;
        }
        if cmdline.contains(&data_dir_str) || cmdline.contains(expected_app_name) {
            log_line(data_dir, "WARN", &format!("Reclaiming stale {expected_app_name} process (pid {pid}) on port {port}"));
            let _ = Command::new("/bin/kill").args(["-TERM", &pid]).output();
            signaled.push(pid);
        }
    }
    if signaled.is_empty() {
        return;
    }
    let address = format!("127.0.0.1:{port}");
    let deadline = Instant::now() + Duration::from_millis(2000);
    while Instant::now() < deadline {
        if TcpListener::bind(&address).is_ok() {
            return;
        }
        thread::sleep(Duration::from_millis(120));
    }
    for pid in signaled {
        let _ = Command::new("/bin/kill").args(["-KILL", &pid]).output();
    }
    let kill_deadline = Instant::now() + Duration::from_millis(1000);
    while Instant::now() < kill_deadline {
        if TcpListener::bind(&address).is_ok() {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn ensure_port_available(address: &str, port: u16, data_dir: &Path, expected_app_name: &str) -> bool {
    if TcpListener::bind(address).is_ok() {
        return true;
    }
    // Brief grace period in case a previous instance is mid-shutdown
    let grace = Instant::now() + Duration::from_millis(1200);
    while Instant::now() < grace {
        thread::sleep(Duration::from_millis(120));
        if TcpListener::bind(address).is_ok() {
            return true;
        }
    }
    #[cfg(target_os = "macos")]
    reclaim_stale_jackyun_port(port, data_dir, expected_app_name);
    TcpListener::bind(address).is_ok()
}

fn pick_available_port(data_dir: &Path, preferred_port: u16, fallback_end: u16, expected_app_name: &str) -> Option<u16> {
    // 1. Prefer canonical channel port (45817 Stable / 45822 Beta / 45827 Dev)
    let primary_addr = format!("127.0.0.1:{preferred_port}");
    if ensure_port_available(&primary_addr, preferred_port, data_dir, expected_app_name) {
        return Some(preferred_port);
    }

    // 2. Strictly disjoint per-channel fallback scan (Stable 45817..=45819, Beta 45822..=45824, Dev 45827..=45829)
    for candidate in (preferred_port + 1)..=fallback_end {
        let addr = format!("127.0.0.1:{candidate}");
        if TcpListener::bind(&addr).is_ok() {
            log_line(
                data_dir,
                "WARN",
                &format!("Primary port {preferred_port} is busy; automatically switched to channel fallback port {candidate}"),
            );
            return Some(candidate);
        }
    }

    // 3. Last-resort OS-assigned ephemeral loopback port (guaranteed free)
    if let Ok(listener) = TcpListener::bind("127.0.0.1:0") {
        if let Ok(local) = listener.local_addr() {
            let ephemeral = local.port();
            drop(listener);
            log_line(
                data_dir,
                "WARN",
                &format!("Ports {PORT}..={FALLBACK_PORT_END} are busy; automatically switched to ephemeral port {ephemeral}"),
            );
            return Some(ephemeral);
        }
    }

    None
}

fn main() {
    let shutting_down = Arc::new(AtomicBool::new(false));
    let shutting_down_setup = Arc::clone(&shutting_down);

    let app = tauri::Builder::default()
        .setup(move |app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let (channel_name, preferred_port, fallback_end, lan_port, app_name) = resolve_channel_spec(&app.config().identifier);
            ACTIVE_LAN_PORT.store(lan_port, Ordering::SeqCst);
            log_line(&data_dir, "INFO", &format!("{app_name} v{DESKTOP_VERSION} [{channel_name}] starting (ports={preferred_port}..={fallback_end}, lan={lan_port})"));

            let chosen_port = match pick_available_port(&data_dir, preferred_port, fallback_end, app_name) {
                Some(p) => p,
                None => {
                    let err = format!("本地端口 {preferred_port} 及全部备用端口均无法绑定，无法启动 JackYun 本地服务。");
                    log_line(&data_dir, "ERROR", &err);
                    show_diagnostic_window(app, "启动受阻：本地端口不可用", &err, &data_dir)?;
                    return Ok(());
                }
            };
            ACTIVE_PORT.store(chosen_port, Ordering::SeqCst);
            let _ = fs::write(
                data_dir.join("runtime-port.json"),
                format!("{{\"port\":{chosen_port},\"pid\":{}}}\n", std::process::id()),
            );
            let address = format!("127.0.0.1:{chosen_port}");

            let mut random = [0u8; 32];
            File::open("/dev/urandom")?.read_exact(&mut random)?;
            let secret: String = random.iter().map(|byte| format!("{byte:02x}")).collect();

            let resources = app.path().resource_dir()?.join("resources");
            let bundled_dir = resources.join("portal");
            let guard = bundled_dir.join("desktop-guard.cjs");
            let control = bundled_dir.join("portal-control.cjs");
            let runtime = resources.join("runtime").join("node");

            let (restart_tx, restart_rx) = mpsc::channel::<()>();
            let (cmd_tx, cmd_rx) = mpsc::channel::<String>();

            // Native floating window command dispatcher
            let cmd_handle = app.handle().clone();
            let cmd_address = address.clone();
            let cmd_secret = secret.clone();
            let cmd_data_dir = data_dir.clone();
            let cmd_shutdown = Arc::clone(&shutting_down_setup);
            thread::spawn(move || {
                while let Ok(payload) = cmd_rx.recv() {
                    if cmd_shutdown.load(Ordering::SeqCst) {
                        break;
                    }
                    let h = cmd_handle.clone();
                    let addr = cmd_address.clone();
                    let sec = cmd_secret.clone();
                    let ddir = cmd_data_dir.clone();
                    let _ = cmd_handle.run_on_main_thread(move || {
                        handle_window_command(&h, &payload, &addr, &sec, &ddir);
                    });
                }
            });

            let child = match start_portal_with_fallback(
                &runtime,
                &guard,
                &control,
                &bundled_dir,
                &secret,
                &data_dir,
                restart_tx.clone(),
                cmd_tx.clone(),
            ) {
                Ok(child) => child,
                Err(err) => {
                    log_line(&data_dir, "ERROR", &format!("Fatal portal startup failure: {err}"));
                    show_diagnostic_window(app, "启动失败：本地服务异常", &err, &data_dir)?;
                    return Ok(());
                }
            };

            app.manage(Portal(Mutex::new(Some(child))));
            app.manage(DesktopBootstrapState {
                address: address.clone(),
                secret: secret.clone(),
                data_dir: data_dir.clone(),
                shutting_down: Arc::clone(&shutting_down_setup),
            });

            show_or_recreate_main_window(&app.handle().clone(), &address, &secret, &data_dir, None);

            // Native macOS Application Menu Bar with real native keyboard shortcuts
            let nav_dashboard = MenuItemBuilder::with_id("nav_dashboard", "今日工作台").accelerator("CmdOrCtrl+1").build(app)?;
            let nav_ai = MenuItemBuilder::with_id("nav_ai", "JackYun AI Studio").accelerator("CmdOrCtrl+2").build(app)?;
            let nav_focus = MenuItemBuilder::with_id("nav_focus", "课表与专注中心").accelerator("CmdOrCtrl+3").build(app)?;
            let nav_schedule = MenuItemBuilder::with_id("nav_schedule", "日程与 CUE 错题库").accelerator("CmdOrCtrl+4").build(app)?;
            let nav_plugins = MenuItemBuilder::with_id("nav_plugins", "插件与微内核中心").accelerator("CmdOrCtrl+5").build(app)?;
            let nav_tasks = MenuItemBuilder::with_id("nav_tasks", "任务工作台").accelerator("CmdOrCtrl+6").build(app)?;
            let nav_notes = MenuItemBuilder::with_id("nav_notes", "本地笔记库").accelerator("CmdOrCtrl+7").build(app)?;
            let nav_settings = MenuItemBuilder::with_id("nav_settings", "偏好设置与系统诊断…").accelerator("CmdOrCtrl+,").build(app)?;
            let open_data_dir = MenuItemBuilder::with_id("open_data_dir", "在 Finder 中打开数据目录").build(app)?;
            let open_logs_dir = MenuItemBuilder::with_id("open_logs_dir", "查看运行日志").build(app)?;

            let new_workspace_win = MenuItemBuilder::with_id("new_workspace_win", "新建工作台窗口").accelerator("CmdOrCtrl+N").build(app)?;
            let float_timetable = MenuItemBuilder::with_id("float_timetable", "显示 / 隐藏课表灵动岛").accelerator("CmdOrCtrl+Shift+T").build(app)?;
            let float_ghost = MenuItemBuilder::with_id("float_ghost", "灵动岛幽灵穿透模式（按 ⌥ 交互）").accelerator("CmdOrCtrl+Shift+G").build(app)?;
            let float_ai_quick = MenuItemBuilder::with_id("float_ai_quick", "AI 悬浮快问窗").accelerator("CmdOrCtrl+Shift+A").build(app)?;
            let float_guard = MenuItemBuilder::with_id("float_guard", "弹出专注守护窗").accelerator("CmdOrCtrl+Shift+F").build(app)?;
            let float_pomo = MenuItemBuilder::with_id("float_pomo", "弹出悬浮番茄钟").accelerator("CmdOrCtrl+Shift+O").build(app)?;
            let open_privacy = MenuItemBuilder::with_id("open_privacy", "打开 macOS 辅助功能权限…").build(app)?;
            let reload_win = MenuItemBuilder::with_id("reload_win", "重新加载当前页面").accelerator("CmdOrCtrl+R").build(app)?;

            let app_menu = SubmenuBuilder::new(app, "JackYun Desktop")
                .item(&nav_settings)
                .item(&open_data_dir)
                .item(&open_logs_dir)
                .separator()
                .item(&PredefinedMenuItem::hide(app, Some("隐藏 JackYun Desktop"))?)
                .item(&PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?)
                .item(&PredefinedMenuItem::show_all(app, Some("全部显示"))?)
                .separator()
                .item(&PredefinedMenuItem::quit(app, Some("退出 JackYun Desktop"))?)
                .build()?;

            let workspace_menu = SubmenuBuilder::new(app, "工作台")
                .item(&nav_dashboard)
                .item(&nav_ai)
                .item(&nav_focus)
                .item(&nav_schedule)
                .item(&nav_plugins)
                .item(&nav_tasks)
                .item(&nav_notes)
                .separator()
                .item(&new_workspace_win)
                .item(&reload_win)
                .build()?;

            let focus_menu = SubmenuBuilder::new(app, "专注与悬浮窗")
                .item(&float_timetable)
                .item(&float_ghost)
                .item(&float_ai_quick)
                .item(&float_guard)
                .item(&float_pomo)
                .separator()
                .item(&open_privacy)
                .build()?;

            let edit_menu = SubmenuBuilder::new(app, "编辑")
                .item(&PredefinedMenuItem::undo(app, Some("撤销"))?)
                .item(&PredefinedMenuItem::redo(app, Some("重做"))?)
                .separator()
                .item(&PredefinedMenuItem::cut(app, Some("剪切"))?)
                .item(&PredefinedMenuItem::copy(app, Some("拷贝"))?)
                .item(&PredefinedMenuItem::paste(app, Some("粘贴"))?)
                .item(&PredefinedMenuItem::select_all(app, Some("全选"))?)
                .build()?;

            let show_main_win = MenuItemBuilder::with_id("show_main", "显示主窗口").accelerator("CmdOrCtrl+0").build(app)?;
            let window_menu = SubmenuBuilder::new(app, "窗口")
                .item(&show_main_win)
                .separator()
                .item(&PredefinedMenuItem::minimize(app, Some("最小化"))?)
                .item(&PredefinedMenuItem::maximize(app, Some("缩放"))?)
                .item(&PredefinedMenuItem::fullscreen(app, Some("进入全屏幕"))?)
                .build()?;

            let menu = MenuBuilder::new(app)
                .item(&app_menu)
                .item(&workspace_menu)
                .item(&focus_menu)
                .item(&edit_menu)
                .item(&window_menu)
                .build()?;
            app.set_menu(menu)?;

            // Native macOS Menu Bar Tray Quick Controls
            let tray_show = MenuItemBuilder::with_id("show_main", "显示 JackYun 主窗口").build(app)?;
            let tray_tasks = MenuItemBuilder::with_id("nav_tasks", "打开任务工作台").build(app)?;
            let tray_island = MenuItemBuilder::with_id("float_timetable", "显示 / 隐藏课表灵动岛").build(app)?;
            let tray_ai = MenuItemBuilder::with_id("float_ai_quick", "AI 悬浮快问").build(app)?;
            let tray_pomo = MenuItemBuilder::with_id("float_pomo", "悬浮番茄钟 (25m)").build(app)?;
            let tray_guard = MenuItemBuilder::with_id("float_guard", "专注守护模式").build(app)?;
            let tray_quit = MenuItemBuilder::with_id("tray_quit", "退出 JackYun Desktop").build(app)?;
            if let Ok(tray_menu) = MenuBuilder::new(app)
                .item(&tray_show)
                .item(&tray_tasks)
                .separator()
                .item(&tray_island)
                .item(&tray_ai)
                .item(&tray_pomo)
                .item(&tray_guard)
                .separator()
                .item(&tray_quit)
                .build()
            {
                let mut tray_builder = TrayIconBuilder::with_id("jackyun-menubar")
                    .menu(&tray_menu)
                    .title("JY")
                    .tooltip("JackYun Desktop");
                if let Some(icon) = app.default_window_icon() {
                    tray_builder = tray_builder.icon(icon.clone()).icon_as_template(true);
                }
                let _ = tray_builder.build(app);
            }

            let menu_addr = address.clone();
            let menu_sec = secret.clone();
            let menu_ddir = data_dir.clone();
            app.on_menu_event(move |handle, event| {
                let id = event.id().as_ref();
                let nav_target = match id {
                    "nav_dashboard" => Some("/dashboard"),
                    "nav_ai" => Some("/ai"),
                    "nav_focus" => Some("/focus"),
                    "nav_schedule" => Some("/schedule"),
                    "nav_plugins" => Some("/plugins"),
                    "nav_tasks" => Some("/study/tasks"),
                    "nav_notes" => Some("/notes"),
                    "nav_settings" => Some("/settings"),
                    _ => None,
                };
                if let Some(route) = nav_target {
                    show_or_recreate_main_window(handle, &menu_addr, &menu_sec, &menu_ddir, Some(route));
                    return;
                }
                match id {
                    "show_main" => {
                        show_or_recreate_main_window(handle, &menu_addr, &menu_sec, &menu_ddir, None);
                    }
                    "reload_win" => {
                        let focused = handle
                            .webview_windows()
                            .into_values()
                            .find(|w| w.is_focused().unwrap_or(false));
                        if let Some(win) = focused.or_else(|| handle.get_webview_window("main")) {
                            let _ = win.eval("window.location.reload();");
                        }
                    }
                    "new_workspace_win" => {
                        let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() % 100000).unwrap_or(1);
                        let payload = format!(r#"{{"cmd":"open","id":"win-menu-{ts}","title":"JackYun Desktop","path":"/dashboard","width":1280,"height":840,"alwaysOnTop":false,"visibleOnAllWorkspaces":false,"resizable":true,"decorations":true}}"#);
                        handle_window_command(handle, &payload, &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "float_timetable" => {
                        let payload = r#"{"cmd":"toggle","id":"float-timetable","title":"JackYun · 课表灵动岛","path":"/float/timetable","width":396,"height":48,"alwaysOnTop":true,"visibleOnAllWorkspaces":true,"resizable":false,"decorations":false,"position":"top-center"}"#;
                        handle_window_command(handle, payload, &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "float_ghost" => {
                        let next = !ISLAND_GHOST_MODE.load(Ordering::Relaxed);
                        let payload = format!(r#"{{"cmd":"ghost","id":"float-timetable","enabled":{}}}"#, next);
                        handle_window_command(handle, &payload, &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "float_ai_quick" => {
                        let payload = r#"{"cmd":"toggle","id":"float-ai-quick","title":"JackYun · AI 悬浮快问","path":"/float/ai-quick","width":430,"height":600,"alwaysOnTop":true,"visibleOnAllWorkspaces":true,"resizable":true,"decorations":true}"#;
                        handle_window_command(handle, payload, &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "float_guard" => {
                        let payload = r#"{"cmd":"toggle","id":"float-focus-guard","title":"JackYun · 专注守护","path":"/float/focus-guard","width":390,"height":300,"alwaysOnTop":true,"visibleOnAllWorkspaces":true,"resizable":true}"#;
                        handle_window_command(handle, payload, &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "float_pomo" => {
                        let payload = r#"{"cmd":"toggle","id":"float-pomodoro","title":"JackYun · 悬浮番茄钟","path":"/float/plugin?id=pomodoro-focus","width":344,"height":400,"alwaysOnTop":true,"visibleOnAllWorkspaces":true,"resizable":true}"#;
                        handle_window_command(handle, payload, &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "open_data_dir" => {
                        handle_window_command(handle, r#"{"cmd":"reveal_path","target":"data"}"# , &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "open_logs_dir" => {
                        handle_window_command(handle, r#"{"cmd":"reveal_path","target":"logs"}"# , &menu_addr, &menu_sec, &menu_ddir);
                    }
                    "open_privacy" => {
                        let _ = Command::new("open")
                            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
                            .spawn();
                    }
                    "tray_quit" => {
                        handle.exit(0);
                    }
                    _ => {}
                }
            });

            // Native macOS Ghost Mode cursor-passthrough watcher for float-timetable (Option ⌥ key overrides to 100% interactive)
            #[cfg(target_os = "macos")]
            {
                let ghost_shutdown = Arc::clone(&shutting_down_setup);
                let ghost_handle = app.handle().clone();
                thread::spawn(move || {
                    let mut last_faded = false;
                    let mut last_option = false;
                    loop {
                        if ghost_shutdown.load(Ordering::SeqCst) {
                            break;
                        }
                        if !ISLAND_GHOST_MODE.load(Ordering::Relaxed) || ISLAND_EXPANDED.load(Ordering::Relaxed) {
                            if last_faded {
                                last_faded = false;
                                last_option = false;
                                if let Some(win) = ghost_handle.get_webview_window("float-timetable") {
                                    let _ = win.set_ignore_cursor_events(false);
                                    let _ = win.eval("window.__jackyunGhostState && window.__jackyunGhostState({ghost:true,faded:false,optionHeld:false});");
                                }
                            }
                            thread::sleep(Duration::from_millis(240));
                            continue;
                        }
                        thread::sleep(Duration::from_millis(75));
                        let Some(win) = ghost_handle.get_webview_window("float-timetable") else {
                            continue;
                        };
                        if !win.is_visible().unwrap_or(false) {
                            continue;
                        }
                        let Some((cx, cy, option_held)) = macos_cursor_and_option() else {
                            continue;
                        };
                        let scale = win.scale_factor().unwrap_or(2.0);
                        let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) else {
                            continue;
                        };
                        let wx = pos.x as f64 / scale;
                        let wy = pos.y as f64 / scale;
                        let ww = size.width as f64 / scale;
                        let wh = size.height as f64 / scale;
                        let inside = cx >= wx - 4.0 && cx <= wx + ww + 4.0 && cy >= wy - 4.0 && cy <= wy + wh + 4.0;
                        let should_fade = inside && !option_held;
                        if should_fade != last_faded || option_held != last_option {
                            last_faded = should_fade;
                            last_option = option_held;
                            let _ = win.set_ignore_cursor_events(should_fade);
                            let _ = win.eval(&format!(
                                "window.__jackyunGhostState && window.__jackyunGhostState({{ghost:true,faded:{},optionHeld:{}}});",
                                should_fade, option_held
                            ));
                        }
                    }
                });
            }

            // Native macOS frontmost app watcher for Focus Shield (authenticated with desktop session secret)
            #[cfg(target_os = "macos")]
            {
                let watcher_shutdown = Arc::clone(&shutting_down_setup);
                let watcher_addr = address.clone();
                let watcher_secret = secret.clone();
                thread::spawn(move || {
                    loop {
                        if watcher_shutdown.load(Ordering::SeqCst) {
                            break;
                        }
                        thread::sleep(Duration::from_secs(2));
                        if watcher_shutdown.load(Ordering::SeqCst) {
                            break;
                        }
                        let front_out = Command::new("/usr/bin/lsappinfo").arg("front").output();
                        let asn = match front_out {
                            Ok(o) if o.status.success() => {
                                String::from_utf8_lossy(&o.stdout).trim().to_string()
                            }
                            _ => continue,
                        };
                        if asn.is_empty() {
                            continue;
                        }
                        let info_out = Command::new("/usr/bin/lsappinfo")
                            .args(["info", "-only", "name", "-app", &asn])
                            .output();
                        let app_name = match info_out {
                            Ok(o) if o.status.success() => {
                                let raw = String::from_utf8_lossy(&o.stdout);
                                raw.split('"').nth(1).unwrap_or("").trim().to_string()
                            }
                            _ => continue,
                        };
                        if app_name.is_empty() {
                            continue;
                        }
                        let escaped = app_name.replace('\\', "\\\\").replace('"', "\\\"");
                        let body = format!("{{\"appName\":\"{escaped}\",\"mode\":\"enforce\"}}");
                        if let Ok(mut stream) = TcpStream::connect(&watcher_addr) {
                            let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
                            let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
                            let req = format!(
                                "POST /__desktop/v1/focus/public-check HTTP/1.1\r\nHost: {watcher_addr}\r\nX-JackYun-Desktop-Token: {watcher_secret}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                                body.len()
                            );
                            let _ = stream.write_all(req.as_bytes());
                            let mut sink = [0u8; 256];
                            let _ = stream.read(&mut sink);
                        }
                    }
                });
            }

            // Supervisor thread: handles both explicit hot-restart requests and unexpected runtime crash recovery.
            let handle = app.handle().clone();
            let supervisor_secret = secret.clone();
            let supervisor_address = address.clone();
            let supervisor_shutdown = Arc::clone(&shutting_down_setup);
            let supervisor_data_dir = data_dir.clone();
            thread::spawn(move || {
                let mut recent_crashes: Vec<Instant> = Vec::new();
                loop {
                    if supervisor_shutdown.load(Ordering::SeqCst) {
                        break;
                    }
                    let explicit_restart = match restart_rx.recv_timeout(Duration::from_secs(2)) {
                        Ok(()) => true,
                        Err(mpsc::RecvTimeoutError::Timeout) => false,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    };

                    if supervisor_shutdown.load(Ordering::SeqCst) {
                        break;
                    }

                    let mut crashed = false;
                    if !explicit_restart {
                        if let Some(portal) = handle.try_state::<Portal>() {
                            if let Ok(mut guard_child) = portal.0.lock() {
                                if let Some(child_ref) = guard_child.as_mut() {
                                    if let Ok(Some(status)) = child_ref.try_wait() {
                                        log_line(
                                            &supervisor_data_dir,
                                            "ERROR",
                                            &format!("Portal crashed unexpectedly: {status}"),
                                        );
                                        *guard_child = None;
                                        crashed = true;
                                    }
                                }
                            }
                        }
                        if !crashed {
                            continue;
                        }
                        let now = Instant::now();
                        recent_crashes.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
                        recent_crashes.push(now);
                        if recent_crashes.len() > MAX_CRASH_RESTARTS {
                            log_line(
                                &supervisor_data_dir,
                                "ERROR",
                                "Too many crashes within 60s; stopping auto-recovery.",
                            );
                            break;
                        }
                    } else if let Some(portal) = handle.try_state::<Portal>() {
                        if let Ok(mut guard_child) = portal.0.lock() {
                            if let Some(mut old_child) = guard_child.take() {
                                let _ = old_child.kill();
                                let _ = old_child.wait();
                            }
                        }
                    }

                    wait_port_free(&supervisor_address);
                    match start_portal_with_fallback(
                        &runtime,
                        &guard,
                        &control,
                        &bundled_dir,
                        &supervisor_secret,
                        &supervisor_data_dir,
                        restart_tx.clone(),
                        cmd_tx.clone(),
                    ) {
                        Ok(new_child) => {
                            if let Some(portal) = handle.try_state::<Portal>() {
                                if let Ok(mut guard_child) = portal.0.lock() {
                                    *guard_child = Some(new_child);
                                }
                            }
                            for (_label, window) in handle.webview_windows() {
                                let sec = supervisor_secret.clone();
                                let addr = supervisor_address.clone();
                                let _ = window.eval(&format!(
                                    "window.location.replace('http://{addr}/__desktop_bootstrap?token={sec}&next=' + encodeURIComponent(window.location.pathname + window.location.search))"
                                ));
                            }
                        }
                        Err(err) => {
                            log_line(
                                &supervisor_data_dir,
                                "ERROR",
                                &format!("Portal restart/recovery failed: {err}"),
                            );
                        }
                    }
                }
            });

            // Automatically request macOS Notification authorization on startup so task/class reminders
            // can deliver native banners and JackYun Desktop registers in System Settings → Notifications.
            #[cfg(target_os = "macos")]
            {
                let notify_handle = app.handle().clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(2));
                    let _ = notify_handle.run_on_main_thread(|| {
                        macos_request_notifications_prompt();
                    });
                });
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Failed to start JackYun Desktop");

    app.run(move |handle, event| {
        match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                // Always restore/recreate the main window on macOS Dock click, even if the floating island is visible
                if let Some(cfg) = handle.try_state::<DesktopBootstrapState>() {
                    show_or_recreate_main_window(handle, &cfg.address, &cfg.secret, &cfg.data_dir, None);
                } else if let Some(win) = handle.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            tauri::RunEvent::ExitRequested { .. } => {
                shutting_down.store(true, Ordering::SeqCst);
            }
            tauri::RunEvent::Exit => {
                shutting_down.store(true, Ordering::SeqCst);
                if let Some(portal) = handle.try_state::<Portal>() {
                    if let Ok(mut guard) = portal.0.lock() {
                        if let Some(mut child) = guard.take() {
                            let _ = child.kill();
                            let _ = child.wait();
                        }
                    }
                }
            }
            _ => {}
        }
    });
}
