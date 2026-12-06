//! Jane - powłoka Tauri: okno-hologram, tray, autostart, skróty globalne
//! i nadzór nad rdzeniem (Python: uszy, głos, pamięć, mózg).

use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::path::{Path, PathBuf};

use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Serialize)]
struct CoreInfo {
    port: u16,
    token: String,
    ready: bool,
    root: String,
}

/// Gdzie leży kod rdzenia, gdzie dane i jaki Python.
#[derive(Clone)]
struct Layout {
    code: PathBuf,   // katalog z jane_core
    home: PathBuf,   // JANE_ROOT: data/, models/
    venv: PathBuf,   // katalog venv
}

struct CoreState {
    layout: Mutex<Option<Layout>>,
    info: Mutex<CoreInfo>,
    child: Mutex<Option<Child>>,
    quitting: AtomicBool,
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(47823)
}

fn token() -> String {
    use rand::Rng;
    let mut r = rand::thread_rng();
    (0..32).map(|_| format!("{:x}", r.gen_range(0..16))).collect()
}

/// Szuka katalogu projektu (tam gdzie jest core/jane_core).
fn find_root() -> PathBuf {
    if let Ok(r) = std::env::var("JANE_ROOT") {
        return PathBuf::from(r);
    }
    let mut starts: Vec<PathBuf> = vec![];
    if let Ok(exe) = std::env::current_exe() {
        starts.push(exe);
    }
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    for s in starts {
        let mut cur: Option<&Path> = Some(s.as_path());
        while let Some(p) = cur {
            if p.join("core").join("jane_core").is_dir() {
                return p.to_path_buf();
            }
            cur = p.parent();
        }
    }
    std::env::current_dir().unwrap_or_default()
}

fn resolve_layout(app: &AppHandle) -> Layout {
    // 1) tryb deweloperski / uruchomienie z folderu projektu
    let root = find_root();
    if root.join("core").join("jane_core").is_dir() {
        return Layout { code: root.join("core"), home: root.clone(), venv: root.join("core").join(".venv") };
    }
    // 2) wersja zainstalowana: kod w zasobach, dane w %LOCALAPPDATA%\Jane
    let res = app.path().resource_dir().unwrap_or_default();
    let code = [res.join("_up_").join("core"), res.join("core")]
        .into_iter()
        .find(|p| p.join("jane_core").is_dir())
        .unwrap_or_else(|| res.join("core"));
    let home = app.path().app_local_data_dir().unwrap_or_else(|_| res.clone());
    let _ = std::fs::create_dir_all(&home);
    Layout { code, venv: home.join("venv"), home }
}

fn run_quiet(cmd: &mut Command) -> bool {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
}

/// Pierwsze uruchomienie: tworzy venv i instaluje zależności rdzenia.
fn ensure_venv(app: &AppHandle, l: &Layout) -> Result<PathBuf, String> {
    let py = l.venv.join("Scripts").join("python.exe");
    let marker = l.venv.join(".jane-ready");
    let req_path = l.code.join("requirements.txt");
    let req_now = std::fs::read_to_string(&req_path).unwrap_or_default();
    let installed = std::fs::read_to_string(&marker).unwrap_or_default();
    if py.exists() && (installed == req_now || l.venv.ends_with(".venv")) {
        return Ok(py);
    }
    if py.exists() {
        let _ = app.emit("core-setup", "Aktualizuję rdzeń Jane…");
    } else {
        let _ = app.emit("core-setup", "Tworzę środowisko Pythona (pierwsze uruchomienie)…");
    }
    if !py.exists() {
        let venv = l.venv.to_string_lossy().to_string();
        let ok = run_quiet(Command::new("py").args(["-3.12", "-m", "venv", &venv]))
            || run_quiet(Command::new("py").args(["-3", "-m", "venv", &venv]))
            || run_quiet(Command::new("python").args(["-m", "venv", &venv]));
        if !ok || !py.exists() {
            return Err("Nie znalazłam Pythona 3.10+ (zainstaluj z python.org i zaznacz 'Add to PATH').".into());
        }
    }
    let _ = app.emit("core-setup", "Instaluję zależności rdzenia (kilka minut)…");
    let req = req_path.to_string_lossy().to_string();
    if !run_quiet(Command::new(&py).args(["-m", "pip", "install", "--upgrade", "pip"]))
        || !run_quiet(Command::new(&py).args(["-m", "pip", "install", "-r", &req]))
    {
        return Err("Instalacja zależności nie powiodła się (sprawdź internet).".into());
    }
    let _ = std::fs::write(&marker, &req_now);
    let _ = app.emit("core-setup", "Pobieram modele głosu (pierwsze uruchomienie)…");
    Ok(py)
}

fn spawn_core(app: &AppHandle) {
    let state = app.state::<Arc<CoreState>>();
    let layout = {
        let mut g = state.layout.lock().unwrap();
        if g.is_none() {
            *g = Some(resolve_layout(app));
        }
        g.clone().unwrap()
    };
    let py = match ensure_venv(app, &layout) {
        Ok(p) => p,
        Err(e) => {
            let _ = app.emit("core-log", e);
            return;
        }
    };
    let (port, tok) = {
        let mut info = state.info.lock().unwrap();
        info.port = free_port();
        info.ready = false;
        info.root = layout.home.display().to_string();
        (info.port, info.token.clone())
    };
    let mut cmd = Command::new(&py);
    cmd.args([
        "-u",
        "-m",
        "jane_core",
        "--port",
        &port.to_string(),
        "--token",
        &tok,
        "--parent",
        &std::process::id().to_string(),
    ])
    .current_dir(&layout.code)
    .env("JANE_ROOT", &layout.home)
    .env("PYTHONIOENCODING", "utf-8")
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.spawn() {
        Ok(mut child) => {
            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            *state.child.lock().unwrap() = Some(child);
            let app2 = app.clone();
            if let Some(out) = stdout {
                thread::spawn(move || {
                    for line in BufReader::new(out).lines().map_while(Result::ok) {
                        if line.starts_with("JANE_READY") {
                            let st = app2.state::<Arc<CoreState>>();
                            let info = {
                                let mut i = st.info.lock().unwrap();
                                i.ready = true;
                                i.clone()
                            };
                            let _ = app2.emit("core-ready", info);
                        }
                    }
                });
            }
            if let Some(err) = stderr {
                let app3 = app.clone();
                thread::spawn(move || {
                    for line in BufReader::new(err).lines().map_while(Result::ok) {
                        if line.contains("Error") || line.contains("Traceback") {
                            let _ = app3.emit("core-log", line);
                        }
                    }
                });
            }
            // nadzorca: restart po awarii
            let app4 = app.clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_millis(1500));
                let st = app4.state::<Arc<CoreState>>();
                if st.quitting.load(Ordering::SeqCst) {
                    return;
                }
                let exited = {
                    let mut guard = st.child.lock().unwrap();
                    match guard.as_mut() {
                        Some(c) => matches!(c.try_wait(), Ok(Some(_))),
                        None => return,
                    }
                };
                if exited {
                    let _ = app4.emit("core-down", ());
                    thread::sleep(Duration::from_secs(2));
                    if !st.quitting.load(Ordering::SeqCst) {
                        spawn_core(&app4);
                    }
                    return;
                }
            });
        }
        Err(e) => {
            let _ = app.emit("core-log", format!("Nie mogę uruchomić rdzenia ({}): {}", py.display(), e));
        }
    }
}

fn kill_core(app: &AppHandle) {
    let st = app.state::<Arc<CoreState>>();
    let child = st.child.lock().unwrap().take();
    if let Some(mut c) = child {
        let _ = c.kill();
    }
}

#[tauri::command]
fn core_info(state: tauri::State<Arc<CoreState>>) -> CoreInfo {
    state.info.lock().unwrap().clone()
}

#[tauri::command]
fn restart_core(app: AppHandle) {
    kill_core(&app);
    // nadzorca sam podniesie rdzeń; gdyby nie żył - startujemy
    let a = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(600));
        let st = a.state::<Arc<CoreState>>();
        if st.child.lock().unwrap().is_none() {
            spawn_core(&a);
        }
    });
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.state::<Arc<CoreState>>().quitting.store(true, Ordering::SeqCst);
    kill_core(&app);
    app.exit(0);
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let minimized = w.is_minimized().unwrap_or(false);
        if w.is_visible().unwrap_or(false) && !minimized {
            let _ = w.hide();
        } else {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = Arc::new(CoreState {
        layout: Mutex::new(None),
        info: Mutex::new(CoreInfo { port: 0, token: token(), ready: false, root: String::new() }),
        child: Mutex::new(None),
        quitting: AtomicBool::new(false),
    });

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(state)
        .invoke_handler(tauri::generate_handler![core_info, restart_core, quit_app])
        .setup(|app| {
            let handle = app.handle().clone();
            thread::spawn(move || spawn_core(&handle));

            let show = MenuItem::with_id(app, "toggle", "Pokaż / schowaj Jane", true, None::<&str>)?;
            let mute = MenuItem::with_id(app, "mute", "Wycisz / włącz mikrofon", true, None::<&str>)?;
            let chat = MenuItem::with_id(app, "chat", "Otwórz czat", true, None::<&str>)?;
            let restart = MenuItem::with_id(app, "restart", "Restart rdzenia", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Zamknij Jane", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&show, &mute, &chat, &sep, &restart, &quit])?;

            TrayIconBuilder::with_id("jane-tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Jane")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, ev| match ev.id().as_ref() {
                    "toggle" => toggle_main(app),
                    "mute" => {
                        let _ = app.emit("tray", "mute");
                    }
                    "chat" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                        let _ = app.emit("tray", "chat");
                    }
                    "restart" => restart_core(app.clone()),
                    "quit" => quit_app(app.clone()),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        toggle_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev {
                // decyzję (schować czy zamknąć) podejmuje UI wg ustawień
                api.prevent_close();
                let _ = w.emit("close-requested", ());
            }
        })
        .build(tauri::generate_context!())
        .expect("Jane nie wstała");

    app.run(|handle, ev| {
        if let RunEvent::Exit = ev {
            handle.state::<Arc<CoreState>>().quitting.store(true, Ordering::SeqCst);
            kill_core(handle);
        }
    });
}
