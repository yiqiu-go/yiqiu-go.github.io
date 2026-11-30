// A snapshot before starting the commentary server. Missing readings stay unknown.
#[derive(serde::Serialize)]
pub(crate) struct SystemMemory {
    pub(crate) platform: &'static str,
    pub(crate) available_mib: Option<u64>,
    pub(crate) pressure: Option<u32>,
}

#[cfg(target_os = "macos")]
fn output(program: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(program).args(args).env("LC_ALL", "C").output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(target_os = "macos")]
fn available_mib(stats: &str) -> Option<u64> {
    let page_size: u64 = stats.lines().next()?.split("page size of ").nth(1)?.split_whitespace().next()?.parse().ok()?;
    let pages = |label: &str| -> Option<u64> {
        stats.lines().find_map(|line| line.strip_prefix(label))?.trim().trim_end_matches('.').parse().ok()
    };
    // Inactive pages can be reclaimed. This is an estimate, interpreted alongside memory pressure.
    pages("Pages free:")?.checked_add(pages("Pages inactive:")?)?.checked_mul(page_size).map(|b| b >> 20)
}

#[cfg(target_os = "macos")]
pub(crate) fn snapshot() -> SystemMemory {
    let pressure = output("/usr/sbin/sysctl", &["-n", "kern.memorystatus_vm_pressure_level"])
        .and_then(|s| s.trim().parse().ok());
    let available_mib = output("/usr/bin/vm_stat", &[]).and_then(|s| available_mib(&s));
    SystemMemory { platform: "macos", available_mib, pressure }
}

#[cfg(windows)]
pub(crate) fn snapshot() -> SystemMemory {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    // SAFETY: MEMORYSTATUSEX is a plain Win32 output structure initialized with its required size.
    let mut mem: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
    mem.dwLength = std::mem::size_of_val(&mem) as u32;
    let available_mib = (unsafe { GlobalMemoryStatusEx(&mut mem) } != 0).then_some(mem.ullAvailPhys >> 20);
    SystemMemory { platform: "windows", available_mib, pressure: None }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn snapshot() -> SystemMemory {
    SystemMemory { platform: "unknown", available_mib: None, pressure: None }
}
