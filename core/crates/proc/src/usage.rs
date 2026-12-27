//! What a process holds now: its resident memory and the CPU time it has used, on macOS from its task info and on Linux
//! from its stat record.

/// Resident memory in bytes and the CPU time used since the process started, in milliseconds.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub bytes: u64,
    pub cpu_ms: u64,
}

/// `pid`'s memory and CPU time: `None` when it is gone or not this user's to read, and on platforms without a reader.
pub fn usage(pid: i32) -> Option<Usage> {
    #[cfg(target_os = "macos")]
    return macos(pid);
    #[cfg(target_os = "linux")]
    return linux(pid);
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = pid;
        None
    }
}

/// The task's info, which the kernel gives for this user's processes. Its times are in mach units, turned into
/// milliseconds by the machine's timebase.
#[cfg(target_os = "macos")]
#[allow(deprecated)]
fn macos(pid: i32) -> Option<Usage> {
    let size = std::mem::size_of::<libc::proc_taskinfo>() as libc::c_int;
    // SAFETY: proc_taskinfo is plain data; zeroed is a valid value for every field
    let mut info: libc::proc_taskinfo = unsafe { std::mem::zeroed() };
    // SAFETY: the output points to exactly one proc_taskinfo and its passed size is correct.
    let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTASKINFO, 0, (&mut info as *mut libc::proc_taskinfo).cast(), size) };
    if n != size {
        return None;
    }
    let mut base = libc::mach_timebase_info { numer: 0, denom: 0 };
    // SAFETY: the out-pointer has room for one timebase.
    unsafe { libc::mach_timebase_info(&mut base) };
    let ticks = u128::from(info.pti_total_user) + u128::from(info.pti_total_system);
    let nanos = ticks * u128::from(base.numer) / u128::from(base.denom.max(1));
    Some(Usage { bytes: info.pti_resident_size, cpu_ms: (nanos / 1_000_000) as u64 })
}

#[cfg(target_os = "linux")]
fn linux(pid: i32) -> Option<Usage> {
    // SAFETY: sysconf takes any name and reads a constant
    let (rate, page) = unsafe { (libc::sysconf(libc::_SC_CLK_TCK), libc::sysconf(libc::_SC_PAGESIZE)) };
    let stat = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
    of_stat(&String::from_utf8_lossy(&stat), u64::try_from(rate).ok()?, u64::try_from(page).ok()?)
}

/// After the command's last `)`: utime and stime are the 12th and 13th words, rss (in pages) the 22nd.
#[cfg(any(target_os = "linux", test))]
fn of_stat(stat: &str, ticks_per_second: u64, page: u64) -> Option<Usage> {
    let fields: Vec<&str> = stat[stat.rfind(')')? + 1..].split_whitespace().collect();
    let number = |at: usize| fields.get(at)?.parse::<u64>().ok();
    let ticks = number(11)? + number(12)?;
    Some(Usage { bytes: number(21)? * page, cpu_ms: ticks * 1000 / ticks_per_second.max(1) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_and_cpu_time_are_counted_from_the_stat_record() {
        let stat = "7 (a) b) S 1 7 7 0 -1 0 0 0 0 0 150 50 0 0 20 0 1 0 9 1000 3 0";
        assert_eq!(of_stat(stat, 100, 4096), Some(Usage { bytes: 3 * 4096, cpu_ms: 2000 }));
        assert_eq!(of_stat("7 (a) S 1", 100, 4096), None);
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn this_process_holds_memory() {
        assert!(usage(std::process::id() as i32).is_some_and(|held| held.bytes > 0));
    }
}
