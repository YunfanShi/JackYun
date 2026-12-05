use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const PORT: u16 = 45817;
const DESKTOP_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const MAX_CRASH_RESTARTS: usize = 3;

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
) -> Result<Child, String> {
    log_line(data_dir, "INFO", &format!("Starting portal ({})", launch.source));
    let mut child = Command::new(runtime)
        .arg("--require")
        .arg(guard)
        .arg(&launch.entry)
        .current_dir(&launch.dir)
        .env("HOSTNAME", "127.0.0.1")
        .env("PORT", PORT.to_string())
        .env("NODE_ENV", "production")
        .env("JACKYUN_DESKTOP", "1")
        .env("JACKYUN_DESKTOP_VERSION", DESKTOP_VERSION)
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
) -> Result<Child, String> {
    let launch = resolve_portal(runtime, control, data_dir, bundled_dir);
    match spawn_and_wait(runtime, guard, &launch, secret, data_dir, restart_tx.clone()) {
        Ok(child) => Ok(child),
        Err(first_err) if launch.source != "bundled" => {
            let fallback = rollback_portal(runtime, control, data_dir, bundled_dir, &launch.source);
            match spawn_and_wait(runtime, guard, &fallback, secret, data_dir, restart_tx.clone()) {
                Ok(child) => Ok(child),
                Err(_) if fallback.source != "bundled" => {
                    let bundled = bundled_launch(
                        bundled_dir,
                        format!("更新包 {} 与上一版本均启动失败，已回退到内置版本。", launch.source),
                    );
                    spawn_and_wait(runtime, guard, &bundled, secret, data_dir, restart_tx)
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
    let encoded: String = html
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    let url = format!("data:text/html;charset=utf-8,{encoded}");
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
        .title("JackYun Desktop · 启动诊断")
        .inner_size(760.0, 520.0)
        .build()?;
    Ok(())
}

fn main() {
    let shutting_down = Arc::new(AtomicBool::new(false));
    let shutting_down_setup = Arc::clone(&shutting_down);

    let app = tauri::Builder::default()
        .setup(move |app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            log_line(&data_dir, "INFO", &format!("JackYun Desktop v{DESKTOP_VERSION} starting"));

            let address = format!("127.0.0.1:{PORT}");
            if TcpListener::bind(&address).is_err() {
                let err = format!("本地端口 {PORT} 已被占用，无法启动 JackYun 本地服务。");
                log_line(&data_dir, "ERROR", &err);
                show_diagnostic_window(app, "启动受阻：本地端口被占用", &err, &data_dir)?;
                return Ok(());
            }

            let mut random = [0u8; 32];
            File::open("/dev/urandom")?.read_exact(&mut random)?;
            let secret: String = random.iter().map(|byte| format!("{byte:02x}")).collect();

            let resources = app.path().resource_dir()?.join("resources");
            let bundled_dir = resources.join("portal");
            let guard = bundled_dir.join("desktop-guard.cjs");
            let control = bundled_dir.join("portal-control.cjs");
            let runtime = resources.join("runtime").join("node");

            let (restart_tx, restart_rx) = mpsc::channel::<()>();
            let child = match start_portal_with_fallback(
                &runtime,
                &guard,
                &control,
                &bundled_dir,
                &secret,
                &data_dir,
                restart_tx.clone(),
            ) {
                Ok(child) => child,
                Err(err) => {
                    log_line(&data_dir, "ERROR", &format!("Fatal portal startup failure: {err}"));
                    show_diagnostic_window(app, "启动失败：本地服务异常", &err, &data_dir)?;
                    return Ok(());
                }
            };

            app.manage(Portal(Mutex::new(Some(child))));

            let url = format!("http://{address}/__desktop_bootstrap?token={secret}");
            let nav_log_dir = data_dir.clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("JackYun Desktop")
                .inner_size(1360.0, 880.0)
                .min_inner_size(1040.0, 680.0)
                .center()
                .on_navigation(move |url| {
                    if url.scheme() == "http"
                        && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(PORT)
                    {
                        return true;
                    }
                    if url.scheme() == "https" {
                        log_line(&nav_log_dir, "INFO", &format!("Opening external link in system browser: {}", url.as_str()));
                        let _ = Command::new("open").arg(url.as_str()).spawn();
                    }
                    false
                })
                .build()?;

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
                    ) {
                        Ok(new_child) => {
                            if let Some(portal) = handle.try_state::<Portal>() {
                                if let Ok(mut guard_child) = portal.0.lock() {
                                    *guard_child = Some(new_child);
                                }
                            }
                            if let Some(window) = handle.get_webview_window("main") {
                                let _ = window.eval("window.location.reload()");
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

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Failed to start JackYun Desktop");

    app.run(move |handle, event| {
        if let tauri::RunEvent::Exit = event {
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
    });
}
