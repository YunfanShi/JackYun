use std::{
    fs::File,
    io::{BufRead, BufReader, Read},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const PORT: u16 = 45817;
const DESKTOP_VERSION: &str = env!("CARGO_PKG_VERSION");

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
    let _ = Command::new(runtime)
        .arg(control)
        .arg("rollback")
        .arg(data_dir)
        .env("JACKYUN_DESKTOP_VERSION", DESKTOP_VERSION)
        .output();
    let mut next = resolve_portal(runtime, control, data_dir, bundled_dir);
    next.rollback_notice = format!("更新包 {failed_source} 启动失败，已自动回退到可用版本。");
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
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("Failed to spawn portal: {err}"))?;

    let stdout = child.stdout.take().ok_or("Cannot read portal startup status")?;
    let (ready_tx, ready_rx) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) if line == "JACKYUN_DESKTOP_READY" => {
                    let _ = ready_tx.send(());
                }
                Ok(line) if line == "JACKYUN_DESKTOP_RESTART_PORTAL" => {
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
            return Err(format!("Portal exited during startup: {status}"));
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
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

fn main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let address = format!("127.0.0.1:{PORT}");
            let listener = TcpListener::bind(&address)
                .map_err(|_| format!("Local port {PORT} is already in use."))?;
            drop(listener);

            let mut random = [0u8; 32];
            File::open("/dev/urandom")?.read_exact(&mut random)?;
            let secret: String = random.iter().map(|byte| format!("{byte:02x}")).collect();

            let resources = app.path().resource_dir()?.join("resources");
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;

            let bundled_dir = resources.join("portal");
            let guard = bundled_dir.join("desktop-guard.cjs");
            let control = bundled_dir.join("portal-control.cjs");
            let runtime = resources.join("runtime").join("node");

            let (restart_tx, restart_rx) = mpsc::channel::<()>();
            let child = start_portal_with_fallback(
                &runtime,
                &guard,
                &control,
                &bundled_dir,
                &secret,
                &data_dir,
                restart_tx.clone(),
            )?;

            app.manage(Portal(Mutex::new(Some(child))));

            let url = format!("http://{address}/__desktop_bootstrap?token={secret}");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("JackYun Desktop")
                .inner_size(1280.0, 850.0)
                .on_navigation(|url| {
                    url.scheme() == "http"
                        && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(PORT)
                })
                .build()?;

            let handle = app.handle().clone();
            let supervisor_secret = secret.clone();
            let supervisor_address = address.clone();
            thread::spawn(move || {
                while restart_rx.recv().is_ok() {
                    if let Some(portal) = handle.try_state::<Portal>() {
                        if let Ok(mut guard_child) = portal.0.lock() {
                            if let Some(mut old_child) = guard_child.take() {
                                let _ = old_child.kill();
                                let _ = old_child.wait();
                            }
                        }
                    }
                    wait_port_free(&supervisor_address);
                    if let Ok(new_child) = start_portal_with_fallback(
                        &runtime,
                        &guard,
                        &control,
                        &bundled_dir,
                        &supervisor_secret,
                        &data_dir,
                        restart_tx.clone(),
                    ) {
                        if let Some(portal) = handle.try_state::<Portal>() {
                            if let Ok(mut guard_child) = portal.0.lock() {
                                *guard_child = Some(new_child);
                            }
                        }
                        if let Some(window) = handle.get_webview_window("main") {
                            let _ = window.eval("window.location.reload()");
                        }
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Failed to start JackYun Desktop");

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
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
