//! Handling of secret files: k (the invoice preimage) and private keys.
//! Review 1, finding 7: k is never written under the offers directory, secret files are
//! never overwritten, and k is read from a file or stdin rather than the command line.

use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};

use anyhow::{bail, ensure, Context, Result};

/// Creates `path` with `data`, failing if it already exists. Owner-only on Unix.
pub fn write_new_secret(path: &Path, data: &[u8]) -> Result<()> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path).with_context(|| format!("creating secret file {} (it must not exist yet)", path.display()))?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}

/// Absolute form of `p` without creating anything: the nearest existing ancestor is resolved
/// (symlinks included) and the missing rest is appended after removing `.` and `..`.
fn resolve(p: &Path) -> Result<PathBuf> {
    use std::path::Component;
    let abs = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir()?.join(p) };
    let mut norm = PathBuf::new();
    for c in abs.components() {
        match c {
            Component::ParentDir => {
                norm.pop();
            }
            Component::CurDir => {}
            other => norm.push(other),
        }
    }
    let mut existing = norm.as_path();
    let mut rest = Vec::new();
    while !existing.exists() {
        rest.push(existing.file_name().context("path has no existing ancestor")?.to_owned());
        existing = existing.parent().context("path has no existing ancestor")?;
    }
    let mut out = existing.canonicalize().with_context(|| format!("resolving {}", existing.display()))?;
    out.extend(rest.iter().rev());
    Ok(out)
}

/// The secrets directory must be outside the offers directory, so publishing or syncing
/// offers never carries a k along. Creates both directories once that holds.
pub fn check_secret_dir(offers: &Path, secrets: &Path) -> Result<PathBuf> {
    let o = resolve(offers)?;
    let s = resolve(secrets)?;
    ensure!(
        !s.starts_with(&o) && !o.starts_with(&s),
        "--secret-out {} must not be inside --out {} (or contain it): k must never sit next to published offers",
        s.display(),
        o.display()
    );
    std::fs::create_dir_all(&o).with_context(|| format!("creating {}", o.display()))?;
    std::fs::create_dir_all(&s).with_context(|| format!("creating {}", s.display()))?;
    Ok(s)
}

/// Reads 32 bytes of hex from a file, or from stdin when `arg` is "-".
pub fn read_hex32(arg: &str, what: &str) -> Result<[u8; 32]> {
    let text = if arg == "-" {
        let mut s = String::new();
        std::io::stdin().read_to_string(&mut s).context("reading stdin")?;
        s
    } else {
        let p = Path::new(arg);
        if !p.is_file() {
            // Never echo the argument: it may be the secret itself.
            bail!("{what}: the argument is not a file (pass a file holding the hex, or - to read it from stdin)");
        }
        std::fs::read_to_string(p).with_context(|| format!("reading {}", p.display()))?
    };
    pdverify::decode_hex_array(text.trim().trim_start_matches("0x"), what).map_err(anyhow::Error::msg)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("proofdesk-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn secret_dir_inside_offers_is_refused() {
        let d = tmp("inside");
        assert!(check_secret_dir(&d.join("offers"), &d.join("offers")).is_err());
        assert!(check_secret_dir(&d.join("offers"), &d.join("offers/keys")).is_err());
        assert!(check_secret_dir(&d.join("offers/x/.."), &d.join("offers/k")).is_err());
        assert!(check_secret_dir(&d.join("offers"), &d).is_err());
        assert!(!d.join("offers").exists(), "a refused layout creates nothing");
        #[cfg(unix)]
        {
            // A symlink that points into the offers directory is caught too.
            std::fs::create_dir_all(d.join("offers")).unwrap();
            std::os::unix::fs::symlink(d.join("offers"), d.join("link")).unwrap();
            assert!(check_secret_dir(&d.join("offers"), &d.join("link/keys")).is_err());
        }
        assert!(check_secret_dir(&d.join("offers"), &d.join("secrets")).is_ok());
        assert!(d.join("secrets").is_dir());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn secret_files_are_never_overwritten() {
        let d = tmp("overwrite");
        let p = d.join("k.hex");
        write_new_secret(&p, b"aa").unwrap();
        assert!(write_new_secret(&p, b"bb").is_err());
        assert_eq!(std::fs::read(&p).unwrap(), b"aa");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn k_comes_from_a_file_not_the_command_line() {
        let d = tmp("readk");
        let hex = "11".repeat(32);
        let err = read_hex32(&hex, "k").unwrap_err().to_string();
        assert!(!err.contains(&hex), "the error must not echo the secret: {err}");
        let p = d.join("k.hex");
        std::fs::write(&p, format!("{hex}\n")).unwrap();
        assert_eq!(read_hex32(p.to_str().unwrap(), "k").unwrap(), [0x11; 32]);
        std::fs::write(&p, "abcd").unwrap();
        assert!(read_hex32(p.to_str().unwrap(), "k").is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
