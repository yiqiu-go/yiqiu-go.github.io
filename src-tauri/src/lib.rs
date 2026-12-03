// 弈秋 EchoGo desktop shell: keeps one bundled KataGo running, relays its output to the UI, writes files,
// runs the bundled llama.cpp server for the commentary model (the UI talks to it over local HTTP), and
// downloads that model once (beside the app or where the user chose), resumably, with the curl that ships
// with Windows, and checks the file before using it.
// KataGo speaks a line protocol over a channel: "o:<stdout>", "e:<stderr>", "x:" when stdout closes.
mod memory;

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use tauri::{ipc::Channel, Manager, RunEvent, State};

#[derive(Default)]
struct Engine(Mutex<Option<(Child, ChildStdin)>>);

/// The commentary model's server, and the last lines it wrote (to tell why it failed: graphics memory or not).
#[derive(Default)]
struct Llm {
    child: Mutex<Option<Child>>,
    log: std::sync::Arc<Mutex<std::collections::VecDeque<String>>>,
}

#[derive(Default)]
struct Download(Mutex<Transfer>);

/// The model download: curl while it transfers, then a check of the whole file before it takes the model's name.
#[derive(Default)]
struct Transfer {
    curl: Option<Child>,
    /// The size and SHA-256 the finished file must have (given to download_start).
    want: Option<(u64, String)>,
    /// The check of a finished transfer, off the main thread (hashing ~3 GB takes seconds).
    check: Option<std::thread::JoinHandle<Result<(), String>>>,
}

/// Make a child process end with the app, however the app ends: closed, crashed, or killed from Task Manager
/// or by an installer. Exit cleanup alone misses the last two, and llama-server, which never reads its stdin,
/// would live on holding the GPU and its own files (so an update could not replace them). Children go in a
/// job that kills what is in it once its last handle closes; only the app holds one, so that is at its exit.
#[cfg(windows)]
fn tie_to_app(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    static JOB: OnceLock<usize> = OnceLock::new(); // the handle, as a number: raw pointers are not Sync
    // SAFETY: plain Win32 calls on a handle created here and never closed (the OS closes it at exit).
    let job = *JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return 0;
        }
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let size = std::mem::size_of_val(&limits) as u32;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size);
        job as usize
    });
    if job != 0 {
        // SAFETY: both handles are live: the job is never closed, and `child` has not been waited on yet.
        unsafe { AssignProcessToJobObject(job as _, child.as_raw_handle() as _) };
    }
}

#[cfg(not(windows))]
fn tie_to_app(_: &Child) {}

fn stop_download(dl: &Download) {
    if let Some(mut child) = dl.0.lock().unwrap().curl.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn kill_llm(llm: &Llm) {
    if let Some(mut child) = llm.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn kill(engine: &Engine) {
    if let Some((mut child, stdin)) = engine.0.lock().unwrap().take() {
        drop(stdin);
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Forward a pipe line by line. Lossy decoding: a non-UTF-8 line must not stop the pump,
/// or KataGo would block on a full pipe.
fn pump<R: Read + Send + 'static>(pipe: R, prefix: &'static str, ch: Channel<String>, last: bool) {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf);
                    let _ = ch.send(format!("{prefix}{}", line.trim_end_matches(['\r', '\n'])));
                }
            }
        }
        if last {
            let _ = ch.send("x:".to_string());
        }
    });
}

/// Start (or restart) the resident KataGo. Queries are then sent one line at a time with
/// `engine_send`; KataGo answers each with JSON lines tagged by the query id.
#[tauri::command]
fn engine_start(app: tauri::AppHandle, engine: State<'_, Engine>, on_event: Channel<String>) -> Result<(), String> {
    kill(&engine);
    let dir = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("katago");

    // Relative paths only, run from the katago folder: keeps non-ASCII user paths out of KataGo.
    let mut cmd = Command::new(dir.join(format!("katago{}", std::env::consts::EXE_SUFFIX)));
    cmd.current_dir(&dir)
        .args(["analysis", "-config"])
        .arg(if cfg!(target_os = "macos") { dir.join("analysis.cfg") } else { "analysis.cfg".into() })
        .arg("-model")
        .arg(if cfg!(target_os = "macos") { dir.join("model.bin.gz") } else { "model.bin.gz".into() })
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(target_os = "macos")]
    {
        // The signed app bundle may be read-only. Keep KataGo logs and caches in app data.
        let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("katago");
        std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        cmd.current_dir(data);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 KataGo（{}）：{e}", dir.display()))?;
    tie_to_app(&child);

    let stdin = child.stdin.take().ok_or("KataGo stdin unavailable")?;
    let stdout = child.stdout.take().ok_or("KataGo stdout unavailable")?;
    let stderr = child.stderr.take().ok_or("KataGo stderr unavailable")?;
    pump(stderr, "e:", on_event.clone(), false);
    pump(stdout, "o:", on_event, true);
    *engine.0.lock().unwrap() = Some((child, stdin));
    Ok(())
}

#[tauri::command]
fn engine_send(engine: State<'_, Engine>, line: String) -> Result<(), String> {
    let mut guard = engine.0.lock().unwrap();
    let (_, stdin) = guard.as_mut().ok_or("KataGo 没有在运行")?;
    writeln!(stdin, "{}", line.trim())
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("发送给 KataGo 失败：{e}"))
}

#[tauri::command]
fn engine_stop(engine: State<'_, Engine>) {
    kill(&engine);
}

/// Start (or restart) llama-server on a free local port with the commentary model; returns the port.
/// The UI polls /health, then streams chat completions from it.
#[tauri::command]
fn llm_start(app: tauri::AppHandle, llm: State<'_, Llm>, model: String) -> Result<u16, String> {
    kill_llm(&llm);
    let exe = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("llama")
        .join(format!("llama-server{}", std::env::consts::EXE_SUFFIX));
    let model = Path::new(&model);
    let dir = model.parent().ok_or("模型路径无效")?.to_path_buf();
    let file = model.file_name().ok_or("模型路径无效")?.to_os_string();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    let port_arg = port.to_string();
    // Run from the model's folder with a bare file name: keeps non-ASCII user paths out of llama.cpp.
    let mut cmd = Command::new(&exe);
    cmd.current_dir(&dir)
        .arg("-m")
        .arg(&file)
        .args(["--host", "127.0.0.1", "--port", port_arg.as_str()])
        .args(["-c", "4096", "-np", "1", "-ngl", "99", "--jinja", "--no-webui"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动讲解模型（{}）：{e}", exe.display()))?;
    tie_to_app(&child);
    // Keep its last lines (read on, or a full pipe would stall it): they say why it stopped, if it does.
    llm.log.lock().unwrap().clear();
    if let Some(err) = child.stderr.take() {
        let log = llm.log.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(err);
            let mut line = Vec::new();
            while matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) {
                let mut log = log.lock().unwrap();
                if log.len() == 400 {
                    log.pop_front();
                }
                log.push_back(String::from_utf8_lossy(&line).trim_end().to_string());
                line.clear();
            }
        });
    }
    *llm.child.lock().unwrap() = Some(child);
    Ok(port)
}

#[tauri::command]
fn llm_stop(llm: State<'_, Llm>) {
    kill_llm(&llm);
}

/// Whether the commentary model's server is still running: it exits at once on a bad file or too little memory.
#[tauri::command]
fn llm_alive(llm: State<'_, Llm>) -> bool {
    match llm.child.lock().unwrap().as_mut() {
        Some(child) => matches!(child.try_wait(), Ok(None)),
        None => false,
    }
}

/// Why the model's server failed, from its last lines: "vram" when it ran out of graphics memory, else "".
#[tauri::command]
fn llm_problem(llm: State<'_, Llm>) -> String {
    const SIGNS: [&str; 6] = ["out of device memory", "outofdevicememory", "out of memory", "failed to allocate", "unable to allocate", "allocation of size"];
    let log = llm.log.lock().unwrap();
    let vram = log.iter().any(|l| {
        let l = l.to_ascii_lowercase();
        SIGNS.iter().any(|k| l.contains(k))
    });
    if vram { "vram".into() } else { String::new() }
}

#[derive(serde::Serialize)]
struct GpuMemory {
    name: String,
    total_mib: u64,
    /// None when Windows' counters cannot be read.
    free_mib: Option<u64>,
}

/// The graphics card llama.cpp will run the model on, and how much of its memory is free now (checked before
/// loading the model). The card and its size come from llama-server itself; the memory in use from Windows'
/// GPU counters, since on Windows the free figure Vulkan gives a new process leaves out other programs' use.
#[tauri::command]
async fn gpu_memory(app: tauri::AppHandle) -> Result<Option<GpuMemory>, String> {
    let exe = app.path().resource_dir().map_err(|e| e.to_string())?.join("llama").join(format!("llama-server{}", std::env::consts::EXE_SUFFIX));
    let mut cmd = Command::new(&exe);
    cmd.arg("--list-devices").stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|e| format!("无法查看显卡：{e}"))?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    let mut devices = text.lines().filter_map(parse_device).filter(|(_, total)| *total > 0);
    let Some((name, total_mib)) = devices.next() else {
        return Ok(None);
    };
    // The usage counter has no matching llama.cpp device ID. Never mix adapters.
    if devices.next().is_some() { return Ok(None); }
    let free_mib = gpu_used_mib().map(|used| total_mib.saturating_sub(used));
    Ok(Some(GpuMemory { name, total_mib, free_mib }))
}

#[derive(serde::Serialize)]
struct ModelResources {
    system: memory::SystemMemory,
    gpu: Option<GpuMemory>,
    file_mib: Option<u64>,
}

#[tauri::command]
async fn model_resources(_app: tauri::AppHandle, model: String) -> ModelResources {
    #[cfg(windows)]
    let gpu = gpu_memory(_app).await.ok().flatten();
    #[cfg(not(windows))]
    let gpu = None;
    ModelResources {
        system: memory::snapshot(),
        gpu,
        file_mib: std::fs::metadata(model).ok().map(|m| m.len().div_ceil(1 << 20)),
    }
}

/// "  Vulkan0: NVIDIA GeForce RTX 3070 Laptop GPU (8033 MiB, 7265 MiB free)" -> (name, total MiB).
fn parse_device(line: &str) -> Option<(String, u64)> {
    let (_, rest) = line.trim().split_once(": ")?;
    let open = rest.rfind(" (")?;
    let inside = rest[open + 2..].strip_suffix(')')?;
    if !inside.ends_with(" MiB free") {
        return None;
    }
    let total = inside.split(" MiB").next()?.trim().parse().ok()?;
    Some((rest[..open].to_string(), total))
}

/// Dedicated graphics memory in use, all programs together, on the busiest adapter (Task Manager's 「专用 GPU
/// 内存」; the English counter name works on any Windows language).
#[cfg(windows)]
fn gpu_used_mib() -> Option<u64> {
    use windows_sys::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
        PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_LARGE,
    };
    let path: Vec<u16> = "\\GPU Adapter Memory(*)\\Dedicated Usage".encode_utf16().chain(Some(0)).collect();
    // SAFETY: a query opened and closed here; the item buffer is u64-aligned and as large as PDH asked for.
    unsafe {
        let mut query = std::ptr::null_mut();
        if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 {
            return None;
        }
        let mut counter = std::ptr::null_mut();
        let mut used = None;
        if PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) == 0 && PdhCollectQueryData(query) == 0 {
            let (mut size, mut count) = (0u32, 0u32);
            PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, &mut size, &mut count, std::ptr::null_mut());
            let mut buf = vec![0u64; (size as usize).div_ceil(8) + 1];
            let items = buf.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            if size > 0 && PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, &mut size, &mut count, items) == 0 {
                used = (0..count as usize).map(|i| (*items.add(i)).FmtValue.Anonymous.largeValue).max();
            }
        }
        PdhCloseQuery(query);
        used.map(|b| (b.max(0) as u64) >> 20)
    }
}

#[cfg(not(windows))]
fn gpu_used_mib() -> Option<u64> {
    None
}

#[derive(serde::Serialize)]
struct ModelsDir {
    dir: String,
    /// In the app's own folder (rather than the fallback under app data).
    beside: bool,
}

/// Whether files can be created in `dir`: not beside an app installed under Program Files.
fn writable(dir: &Path) -> bool {
    let probe = dir.join(".echogo-probe");
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

/// Where the commentary model is downloaded: a `models` folder beside the app, so it sits on the disk the
/// app was installed to and is removed with it (windows/hooks.nsh). Where that folder cannot be written,
/// and on macOS, whose app is a sealed bundle: <app local data>/models. Created when a download starts.
#[tauri::command]
fn models_dir(app: tauri::AppHandle) -> Result<ModelsDir, String> {
    if cfg!(windows) {
        let exe_dir = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf));
        if let Some(dir) = exe_dir.filter(|d| writable(d)) {
            return Ok(ModelsDir { dir: dir.join("models").to_string_lossy().into_owned(), beside: true });
        }
    }
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("models");
    Ok(ModelsDir { dir: dir.to_string_lossy().into_owned(), beside: false })
}

/// Free bytes for this user on the disk that holds `dir` (None if unknown).
#[cfg(windows)]
fn free_space(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0u64;
    // SAFETY: a NUL-terminated path and one out-parameter; the other two may be null.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(free)
}

#[cfg(not(windows))]
fn free_space(_: &Path) -> Option<u64> {
    None
}

/// The proxy Windows is set to use (Settings > Network > Proxy, which is where most proxy tools put it), for
/// curl, which itself reads only environment variables: "host:port", or per scheme "http=…;https=…;socks=…".
/// None when the system proxy is off.
#[cfg(windows)]
fn system_proxy() -> Option<String> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let key = wide("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    let mut on = 0u32;
    let mut size = 4u32;
    let mut buf = [0u16; 1024];
    let mut len = std::mem::size_of_val(&buf) as u32;
    // SAFETY: two reads of documented values into buffers whose sizes are passed alongside.
    unsafe {
        let enabled = RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), wide("ProxyEnable").as_ptr(), RRF_RT_REG_DWORD,
            std::ptr::null_mut(), (&mut on as *mut u32).cast(), &mut size);
        if enabled != 0 || on == 0 {
            return None;
        }
        let read = RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), wide("ProxyServer").as_ptr(), RRF_RT_REG_SZ,
            std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len);
        if read != 0 {
            return None;
        }
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    proxy_for_curl(&String::from_utf16_lossy(&buf[..end]))
}

#[cfg(not(windows))]
fn system_proxy() -> Option<String> {
    None
}

fn proxy_for_curl(server: &str) -> Option<String> {
    let server = server.trim();
    if server.is_empty() {
        return None;
    }
    if !server.contains('=') {
        return Some(if server.contains("://") { server.to_string() } else { format!("http://{server}") });
    }
    let by: std::collections::HashMap<String, String> = server
        .split(';')
        .filter_map(|p| p.split_once('=').map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string())))
        .collect();
    match (by.get("https").or(by.get("http")), by.get("socks")) {
        (Some(v), _) => Some(format!("http://{v}")),
        (None, Some(v)) => Some(format!("socks5h://{v}")),
        _ => None,
    }
}

/// Download (or resume) `url` into `dest`: curl writes to `dest.part`, picking up where an earlier transfer
/// stopped, through the system proxy if one is on. `bytes` and `sha256` describe the whole file: a disk
/// without room for the rest is refused up front, and a finished transfer becomes `dest` only once
/// `download_status` has found it to be exactly that file.
#[tauri::command]
fn download_start(dl: State<'_, Download>, url: String, dest: String, bytes: u64, sha256: String) -> Result<(), String> {
    stop_download(&dl);
    let part = format!("{dest}.part");
    let dir = Path::new(&dest).parent().ok_or("下载路径无效")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("无法创建模型文件夹（{}）：{e}", dir.display()))?;
    let need = bytes.saturating_sub(std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0));
    if let Some(free) = free_space(dir) {
        if free < need + (256 << 20) {
            let disk = dir.components().next().map(|c| c.as_os_str().to_string_lossy().into_owned()).unwrap_or_default();
            return Err(format!(
                "{disk} 盘空间不够：模型还要 {:.1} GB，只剩 {:.1} GB。可以点「更改位置」换一个盘再下载。",
                need as f64 / 1e9,
                free as f64 / 1e9
            ));
        }
    }
    let mut cmd = Command::new(if cfg!(target_os = "macos") { "/usr/bin/curl" } else { "curl.exe" });
    cmd.args(["-L", "--fail", "--silent", "--retry", "5", "--retry-delay", "2", "--connect-timeout", "20", "-C", "-"]);
    if let Some(proxy) = system_proxy() {
        cmd.arg("--proxy").arg(proxy);
    }
    cmd.arg("-o").arg(&part).arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let child = cmd.spawn().map_err(|e| format!("无法开始下载：{e}"))?;
    tie_to_app(&child);
    let mut t = dl.0.lock().unwrap();
    t.curl = Some(child);
    t.want = Some((bytes, sha256.to_ascii_lowercase()));
    Ok(())
}

/// A finished transfer becomes the model only if it is the published file: the right size, then the right
/// SHA-256. One that is not is deleted, since resuming it would only build on the damage.
fn check_and_keep(part: &str, dest: &str, want: Option<(u64, String)>) -> Result<(), String> {
    if let Some((bytes, sha)) = want {
        let size = std::fs::metadata(part).map(|m| m.len()).map_err(|e| format!("下载完成，但读不到文件：{e}"))?;
        if size != bytes {
            let _ = std::fs::remove_file(part);
            return Err(format!("下载的文件大小不对（{size} 字节，应为 {bytes}），已删除，请重新下载"));
        }
        if !sha.is_empty() && sha256_file(part).map_err(|e| format!("校验时读文件出错：{e}"))? != sha {
            let _ = std::fs::remove_file(part);
            return Err("下载的文件没有通过校验（SHA-256 不符），已删除，请重新下载".into());
        }
    }
    std::fs::rename(part, dest).map_err(|e| format!("下载完成，但无法保存模型：{e}"))
}

fn sha256_file(path: &str) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    let mut file = std::fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 8 << 20];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

#[derive(serde::Serialize)]
struct DownloadStatus {
    running: bool,
    /// The transfer finished and the file is being checked.
    checking: bool,
    bytes: u64,
    done: bool,
    error: String,
}

#[tauri::command]
fn download_status(dl: State<'_, Download>, dest: String) -> DownloadStatus {
    let part = format!("{dest}.part");
    let (mut running, mut checking) = (false, false);
    let mut error = String::new();
    let mut t = dl.0.lock().unwrap();
    if t.check.as_ref().is_some_and(|h| !h.is_finished()) {
        checking = true;
    } else if let Some(h) = t.check.take() {
        if let Err(e) = h.join().unwrap_or_else(|_| Err("校验出错".into())) {
            error = e;
        }
    }
    let mut finished: Option<Result<std::process::ExitStatus, String>> = None;
    if let Some(child) = t.curl.as_mut() {
        match child.try_wait() {
            Ok(None) => running = true,
            Ok(Some(status)) => finished = Some(Ok(status)),
            Err(e) => finished = Some(Err(e.to_string())),
        }
    }
    if let Some(outcome) = finished {
        t.curl = None;
        match outcome {
            Ok(status) if status.success() => {
                let (want, part, dest) = (t.want.clone(), part.clone(), dest.clone());
                t.check = Some(std::thread::spawn(move || check_and_keep(&part, &dest, want)));
                checking = true;
            }
            Ok(status) => error = format!("下载中断（curl 退出码 {}），可以点「继续」接着下", status.code().unwrap_or(-1)),
            Err(e) => error = e,
        }
    }
    drop(t);
    let done = Path::new(&dest).exists();
    let bytes = std::fs::metadata(if done { &dest } else { &part }).map(|m| m.len()).unwrap_or(0);
    DownloadStatus { running, checking, bytes, done, error }
}

#[tauri::command]
fn download_stop(dl: State<'_, Download>) {
    stop_download(&dl);
}

#[tauri::command]
fn download_cancel(dl: State<'_, Download>, dest: String) {
    stop_download(&dl);
    let _ = std::fs::remove_file(format!("{dest}.part"));
}

#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("保存失败：{e}"))
}

/// Open the official release page in the user's browser.
#[tauri::command]
fn open_app_releases() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let url = "https://github.com/yiqiu-go/yiqiu-go.github.io/releases";
    #[cfg(not(target_os = "macos"))]
    let url = "https://github.com/yiqiu-go/yiqiu-go.github.io/releases/latest";
    open_in_browser(url).then_some(()).ok_or_else(|| "打不开发布页".into())
}

#[tauri::command]
fn open_baidu_model_share(url: String) -> Result<(), String> {
    let url = tauri::Url::parse(&url).map_err(|_| "百度网盘链接无效")?;
    if url.origin().ascii_serialization() != "https://pan.baidu.com"
        || !url.username().is_empty() || url.password().is_some()
    {
        return Err("百度网盘链接无效".into());
    }
    open_in_browser(url.as_str()).then_some(()).ok_or_else(|| "打不开百度网盘".into())
}

fn open_in_browser(url: &str) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let url: Vec<u16> = url
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        // SAFETY: url is a live, null-terminated UTF-16 string. The other parameters are optional.
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(), std::ptr::null(), url.as_ptr(),
                std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL,
            )
        } as isize;
        return result > 32;
    }
    #[cfg(target_os = "macos")]
    return Command::new("/usr/bin/open").arg(url).status().is_ok_and(|s| s.success());
    #[cfg(not(any(windows, target_os = "macos")))]
    return false;
}

/// The bytes of the game record picked in the open dialog (the page decodes UTF-8 or GBK itself).
#[tauri::command]
fn read_file(path: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| format!("打不开文件：{e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Engine::default())
        .manage(Llm::default())
        .manage(Download::default())
        .invoke_handler(tauri::generate_handler![
            engine_start,
            engine_send,
            engine_stop,
            llm_start,
            llm_stop,
            llm_alive,
            llm_problem,
            gpu_memory,
            model_resources,
            models_dir,
            download_start,
            download_status,
            download_stop,
            download_cancel,
            open_app_releases,
            open_baidu_model_share,
            write_text,
            read_file
        ])
        .build(tauri::generate_context!())
        .expect("error while building EchoGo")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                kill(&app.state::<Engine>());
                kill_llm(&app.state::<Llm>());
                stop_download(&app.state::<Download>());
            }
        });
}
