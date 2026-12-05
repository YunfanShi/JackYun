use std::{net::{TcpListener, TcpStream}, process::{Child, Command, Stdio}, sync::Mutex, thread, time::Duration};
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
            // A fixed origin preserves WebView storage. Never attach to an unknown existing service.
            let address = format!("127.0.0.1:{PORT}");
            let listener = TcpListener::bind(&address).map_err(|_| format!("Local port {PORT} is already in use; refusing to open an unknown service."))?;
            drop(listener);
            let resources = app.path().resource_dir()?.join("resources");
            let server = resources.join("portal").join("server.js");
            let runtime = resources.join("runtime").join("node");
            let mut child = Command::new(runtime).arg(server).current_dir(resources.join("portal"))
                .env("HOSTNAME", "127.0.0.1").env("PORT", PORT.to_string())
                .env("NODE_ENV", "production").env("JACKYUN_DESKTOP", "1")
                .env("NEXT_PUBLIC_SUPABASE_URL", "https://offline.invalid")
                .env("NEXT_PUBLIC_SUPABASE_ANON_KEY", "desktop-preview")
                .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
            let mut ready = false;
            for _ in 0..200 {
                if let Some(status) = child.try_wait()? { return Err(format!("Portal exited during startup: {status}").into()); }
                if TcpStream::connect(&address).is_ok() { ready = true; break; }
                thread::sleep(Duration::from_millis(100));
            }
            if !ready { let _ = child.kill(); let _ = child.wait(); return Err("Portal startup timed out".into()); }
            app.manage(Portal(Mutex::new(child)));
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(format!("http://{address}/dashboard").parse()?))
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
