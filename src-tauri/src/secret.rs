// Secrets at rest (the Telegram session and API credentials), locked to the current Windows
// user with DPAPI. Locked files start with MAGIC; a file without it is plaintext from an older
// version and is returned as is.

use std::io;
use std::path::Path;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

const MAGIC: &[u8] = b"TASKSDP1";

/// Lock `data` for the current Windows user and write it atomically to `path`.
pub fn write(path: impl AsRef<Path>, data: &[u8]) -> io::Result<()> {
    crate::fsutil::write_atomic(path, &[MAGIC, &crypt(true, data)?].concat())
}

/// Read `path` and unlock it.
pub fn read(path: impl AsRef<Path>) -> io::Result<Vec<u8>> {
    let data = std::fs::read(path)?;
    match data.strip_prefix(MAGIC) {
        Some(locked) => crypt(false, locked),
        None => Ok(data),
    }
}

fn crypt(protect: bool, data: &[u8]) -> io::Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: plain DPAPI calls. Both blobs point at live memory for the duration of the call,
    // the prompt UI is forbidden, and the output buffer is released with LocalFree.
    let ok = unsafe {
        if protect {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut out = Vec::new();
    if output.cbData > 0 {
        out.extend_from_slice(unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) });
    }
    unsafe { LocalFree(output.pbData.cast()) };
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_plaintext_passthrough() {
        let dir = std::env::temp_dir().join(format!("tasks-secret-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s.enc");
        write(&path, b"hello").unwrap();
        assert_eq!(read(&path).unwrap(), b"hello");
        assert!(std::fs::read(&path).unwrap().starts_with(MAGIC));
        std::fs::write(&path, b"legacy").unwrap();
        assert_eq!(read(&path).unwrap(), b"legacy");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
