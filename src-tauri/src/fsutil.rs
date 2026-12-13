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

#[cfg(test)]
mod tests {
    use super::*;

    // своя папка на каждый тест: тесты идут параллельно и иначе сносят друг другу файлы
    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("notra-fsutil-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_and_replaces_the_file() {
        let dir = scratch("replace");
        let path = dir.join("notes.json");
        write_atomic(&path, b"first").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"first");
        write_atomic(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn leaves_no_temp_file_behind() {
        let dir = scratch("tmp");
        let path = dir.join("notes.json");
        write_atomic(&path, b"x").unwrap();
        assert!(!path.with_extension("tmp").exists());
        let names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["notes.json".to_string()]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_directory_is_an_error_not_a_panic() {
        let dir = scratch("missing");
        let path = dir.join("no-such-dir").join("notes.json");
        assert!(write_atomic(&path, b"x").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
