use std::{fs::File, io::{BufRead, BufReader, Read}, net::TcpListener, process::{Child, Command, Stdio}, sync::{mpsc, Mutex}, thread, time::{Duration, Instant}};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const PORT: u16 = 45817;
struct Portal(Mutex<Child>);
impl Drop for Portal {
    fn drop(&mut self) {
        if let Ok(child) = self.0.get_mut() { let _ = child.kill(); let _ = child.wait(); }
    }
}

fn main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let address = format!("127.0.0.1:{PORT}");
            let listener = TcpListener::bind(&address).map_err(|_| format!("Local port {PORT} is already in use."))?;
            drop(listener);
            let mut random = [0u8; 32];
            File::open("/dev/urandom")?.read_exact(&mut random)?;
            let secret: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
            let resources = app.path().resource_dir()?.join("resources");
            let server = resources.join("portal").join("server.js");
            let guard = resources.join("portal").join("desktop-guard.cjs");
            let runtime = resources.join("runtime").join("node");
            let mut child = Command::new(runtime).arg("--require").arg(guard).arg(server).current_dir(resources.join("portal"))
                .env("HOSTNAME", "127.0.0.1").env("PORT", PORT.to_string())
                .env("NODE_ENV", "production").env("JACKYUN_DESKTOP", "1")
                .env("JACKYUN_DESKTOP_SECRET", &secret)
                .env("NEXT_PUBLIC_SUPABASE_URL", "https://offline.invalid")
                .env("NEXT_PUBLIC_SUPABASE_ANON_KEY", "desktop-preview")
                .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
            let stdout = child.stdout.take().ok_or("Cannot read portal startup status")?;
            let (sender, receiver) = mpsc::channel();
            thread::spawn(move || {
                for line in BufReader::new(stdout).lines() {
                    match line { Ok(line) if line == "JACKYUN_DESKTOP_READY" => { let _ = sender.send(()); }, Ok(_) => (), Err(_) => break }
                }
            });
            let deadline = Instant::now() + Duration::from_secs(20);
            loop {
                if receiver.try_recv().is_ok() { break; }
                if let Some(status) = child.try_wait()? { return Err(format!("Portal exited during startup: {status}").into()); }
                if Instant::now() >= deadline { let _ = child.kill(); let _ = child.wait(); return Err("Portal startup timed out".into()); }
                thread::sleep(Duration::from_millis(100));
            }
            app.manage(Portal(Mutex::new(child)));
            let url = format!("http://{address}/__desktop_bootstrap?token={secret}");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("JackYun Desktop").inner_size(1280.0, 850.0)
                .on_navigation(|url| url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(PORT))
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!()).expect("Failed to start JackYun Desktop");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(portal) = handle.try_state::<Portal>() {
                if let Ok(mut child) = portal.0.lock() { let _ = child.kill(); let _ = child.wait(); }
            }
        }
    });
}
