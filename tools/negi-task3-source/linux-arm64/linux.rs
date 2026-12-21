use super::{Args, MAX_POLICY_BYTES, MAX_SIGNED_STARTUP_BYTES, NativeTask3Policy, VerifiedTask3Startup, invalid};
use rustix::fs::{Mode, OFlags, openat};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read};
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

pub(super) struct Roots {
    checkout: File,
    runtime: File,
    envelopes: File,
}

fn canonical(path: &Path) -> io::Result<()> {
    let text = path.to_str().ok_or_else(invalid)?;
    if !text.starts_with('/') || text.len() >= 4096 || text.chars().any(char::is_control)
        || text[1..].split('/').any(|p| matches!(p, "" | "." | "..")) {
        return Err(invalid());
    }
    Ok(())
}

// Pin every lookup to the preceding directory, including intermediate components.
fn directory(path: &Path) -> io::Result<File> {
    canonical(path)?;
    let mut dir = File::open("/")?;
    for part in path.iter().skip(1) {
        dir = openat(&dir, part, OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC
            | OFlags::RDONLY, Mode::empty())?.into();
    }
    let meta = dir.metadata()?;
    if meta.uid() != rustix::process::geteuid().as_raw() || meta.mode() & 0o077 != 0 {
        return Err(invalid());
    }
    Ok(dir)
}

fn identity(file: &File) -> io::Result<(u64, u64)> {
    let meta = file.metadata()?;
    Ok((meta.dev(), meta.ino()))
}

impl Roots {
    pub(super) fn open(args: &Args) -> io::Result<Self> {
        let runtime = &args.runtime_home;
        let checkout = &args.checkout;
        // No credentials or inherited tool configuration at this stage.
        if std::env::vars_os().count() != 3
            || std::env::var_os("HOME").as_deref() != Some(runtime.as_os_str())
            || std::env::var_os("TMPDIR").as_deref() != Some(runtime.as_os_str())
            || std::env::var("PATH").as_deref() != Ok("/usr/bin:/bin") {
            return Err(invalid());
        }
        canonical(&args.policy_path)?;
        canonical(&args.launch_grant_path)?;
        let parent = args.policy_path.parent().ok_or_else(invalid)?;
        if args.launch_grant_path.parent() != Some(parent) || args.policy_path == args.launch_grant_path {
            return Err(invalid());
        }
        let paths = [checkout.as_path(), runtime.as_path(), parent];
        for (i, path) in paths.iter().enumerate() {
            if paths[..i].iter().any(|other| path.starts_with(other) || other.starts_with(path)) {
                return Err(invalid());
            }
        }
        let roots = Self {
            checkout: directory(checkout)?,
            runtime: directory(runtime)?,
            envelopes: directory(parent)?,
        };
        let a = identity(&roots.checkout)?;
        let b = identity(&roots.runtime)?;
        let c = identity(&roots.envelopes)?;
        if a == b || b == c || a == c || std::fs::read_dir(
            format!("/proc/self/fd/{}", roots.runtime.as_raw_fd()))?.next().is_some() {
            return Err(invalid());
        }
        Ok(roots)
    }

    fn read(&self, path: &Path, digest: &str, limit: usize) -> io::Result<Vec<u8>> {
        let file: File = openat(&self.envelopes, path.file_name().ok_or_else(invalid)?,
            OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK,
            Mode::empty())?.into();
        let meta = file.metadata()?;
        if !meta.is_file() || meta.nlink() != 1 || meta.len() == 0 || meta.len() > limit as u64
            || meta.uid() != rustix::process::geteuid().as_raw() || meta.mode() & 0o077 != 0 {
            return Err(invalid());
        }
        let mut bytes = Vec::new();
        file.take(limit as u64 + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != meta.len() || format!("{:x}", Sha256::digest(&bytes)) != digest {
            return Err(invalid());
        }
        Ok(bytes)
    }

    pub(super) fn envelopes(&self, args: &Args) -> io::Result<(Vec<u8>, Vec<u8>)> {
        Ok((self.read(&args.policy_path, &args.policy_sha256, MAX_POLICY_BYTES)?,
            self.read(&args.launch_grant_path, &args.launch_grant_sha256, MAX_SIGNED_STARTUP_BYTES)?))
    }

    pub(super) fn require_isolation(self, args: &Args, policy: &NativeTask3Policy,
        _startup: VerifiedTask3Startup) -> anyhow::Result<()> {
        if args.checkout.to_str() != Some(policy.cwd())
            || identity(&directory(&args.checkout)?)? != identity(&self.checkout)?
            || identity(&directory(&args.runtime_home)?)? != identity(&self.runtime)? {
            return Err(invalid().into());
        }
        if !rustix::thread::no_new_privs()? {
            anyhow::bail!("Task3 Linux requires no_new_privs");
        }
        // no_new_privs alone cannot confine tools or prove ownership of a shared claim.
        anyhow::bail!("Task3 Linux sandbox proof unavailable")
    }
}
