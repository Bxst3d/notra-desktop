// File helpers shared by the stores.

use std::fs;
use std::io;
use std::path::Path;

/// Write through a temp file + rename: a kill mid-write never leaves a truncated file behind.
pub fn write_atomic(path: impl AsRef<Path>, data: &[u8]) -> io::Result<()> {
    let path = path.as_ref();
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, data)?;
    fs::rename(&tmp, path)
}
