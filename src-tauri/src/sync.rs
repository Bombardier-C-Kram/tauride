//! Synchronous operations behind the `ridesync://` scheme. The webview shim
//! calls these with synchronous XHR wherever RIDE's code expects Node's or
//! Electron's synchronous APIs (fs.*Sync, dialog *Sync, window getters).
//!
//! Request: `ridesync://localhost/<op>` with a JSON argument object as the
//! POST body or, for GETs, the `a` query parameter. Response: JSON, either
//! `{"ok": value}` or `{"err": {"code": "ENOENT", "message": "..."}}`, the
//! shape the shim turns back into a returned value or a Node-style error.

use serde_json::{json, Value};
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::time::UNIX_EPOCH;

pub type Result = std::result::Result<Value, Value>;

pub fn err(code: &str, message: impl Into<String>) -> Value {
    json!({ "code": code, "message": message.into() })
}

fn io_err(e: io::Error, path: &str) -> Value {
    let code = match e.kind() {
        io::ErrorKind::NotFound => "ENOENT",
        io::ErrorKind::PermissionDenied => "EACCES",
        io::ErrorKind::AlreadyExists => "EEXIST",
        io::ErrorKind::IsADirectory => "EISDIR",
        io::ErrorKind::NotADirectory => "ENOTDIR",
        io::ErrorKind::DirectoryNotEmpty => "ENOTEMPTY",
        _ => "EIO",
    };
    err(code, format!("{code}: {e}, '{path}'"))
}

fn str_arg<'a>(a: &'a Value, k: &str) -> std::result::Result<&'a str, Value> {
    a.get(k).and_then(Value::as_str).ok_or_else(|| err("EINVAL", format!("missing argument {k}")))
}

fn ms(t: io::Result<std::time::SystemTime>) -> f64 {
    t.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

pub fn fs_op(op: &str, a: &Value) -> Result {
    let path = str_arg(a, "path")?;
    let p = Path::new(path);
    match op {
        "readFile" => fs::read_to_string(p).map(Value::from).map_err(|e| io_err(e, path)),
        "writeFile" | "appendFile" => {
            let data = a.get("data").and_then(Value::as_str).unwrap_or("");
            let mut o = fs::OpenOptions::new();
            o.create(true).write(true).append(op == "appendFile").truncate(op == "writeFile");
            // Node's `mode` applies to newly created files (RIDE_EDITOR's
            // temp copies are rw-------).
            #[cfg(unix)]
            if let Some(mode) = a.get("mode").and_then(Value::as_u64) {
                std::os::unix::fs::OpenOptionsExt::mode(&mut o, mode as u32);
            }
            let mut f = o.open(p).map_err(|e| io_err(e, path))?;
            f.write_all(data.as_bytes()).map_err(|e| io_err(e, path))?;
            Ok(Value::Null)
        }
        "exists" => Ok(Value::from(p.exists())),
        "stat" => {
            let m = fs::metadata(p).map_err(|e| io_err(e, path))?;
            Ok(json!({
                "size": m.len(),
                "isFile": m.is_file(),
                "isDirectory": m.is_dir(),
                "mtimeMs": ms(m.modified()),
                "ctimeMs": ms(m.created()),
            }))
        }
        "readdir" => {
            let mut names: Vec<String> = fs::read_dir(p)
                .map_err(|e| io_err(e, path))?
                .filter_map(|e| e.ok().map(|e| e.file_name().to_string_lossy().into_owned()))
                .collect();
            names.sort();
            Ok(Value::from(names))
        }
        "mkdir" => {
            let mut b = fs::DirBuilder::new();
            b.recursive(a.get("recursive").and_then(Value::as_bool).unwrap_or(false));
            #[cfg(unix)]
            if let Some(mode) = a.get("mode").and_then(Value::as_u64) {
                std::os::unix::fs::DirBuilderExt::mode(&mut b, mode as u32);
            }
            b.create(p).map(|_| Value::Null).map_err(|e| io_err(e, path))
        }
        "unlink" => fs::remove_file(p).map(|_| Value::Null).map_err(|e| io_err(e, path)),
        "rmdir" => fs::remove_dir(p).map(|_| Value::Null).map_err(|e| io_err(e, path)),
        "rename" => {
            let to = str_arg(a, "to")?;
            fs::rename(p, to).map(|_| Value::Null).map_err(|e| io_err(e, path))
        }
        _ => Err(err("ENOSYS", format!("unknown fs op {op}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    fn code(e: &Value) -> &str {
        e["code"].as_str().unwrap()
    }

    #[test]
    fn err_has_the_node_error_shape() {
        assert_eq!(err("EINVAL", "bad"), json!({ "code": "EINVAL", "message": "bad" }));
    }

    #[test]
    fn a_request_without_a_path_is_invalid() {
        let e = fs_op("readFile", &json!({})).unwrap_err();
        assert_eq!(code(&e), "EINVAL");
        assert!(e["message"].as_str().unwrap().contains("path"));
        // A path that is not a string is as good as none.
        assert_eq!(code(&fs_op("exists", &json!({ "path": 3 })).unwrap_err()), "EINVAL");
    }

    #[test]
    fn an_unknown_operation_is_enosys() {
        let e = fs_op("chmod", &json!({ "path": "/" })).unwrap_err();
        assert_eq!(code(&e), "ENOSYS");
        assert!(e["message"].as_str().unwrap().contains("chmod"));
    }

    #[test]
    fn write_then_read_round_trips_unicode() {
        let d = TempDir::new("sync");
        let path = d.join("f.txt");
        assert_eq!(fs_op("writeFile", &json!({ "path": path, "data": "⍳5 ⍴ 'é'" })).unwrap(), Value::Null);
        assert_eq!(fs_op("readFile", &json!({ "path": path })).unwrap(), json!("⍳5 ⍴ 'é'"));
    }

    #[test]
    fn write_truncates_and_append_extends() {
        let d = TempDir::new("sync");
        let path = d.join("f.txt");
        fs_op("writeFile", &json!({ "path": path, "data": "long contents" })).unwrap();
        fs_op("writeFile", &json!({ "path": path, "data": "ab" })).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "ab");
        fs_op("appendFile", &json!({ "path": path, "data": "cd" })).unwrap();
        fs_op("appendFile", &json!({ "path": path, "data": "ef" })).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "abcdef");
        // appendFile creates a missing file; a missing `data` writes nothing.
        let fresh = d.join("new.txt");
        fs_op("appendFile", &json!({ "path": fresh })).unwrap();
        assert_eq!(fs::read_to_string(&fresh).unwrap(), "");
    }

    #[test]
    fn reading_a_missing_file_is_enoent_with_the_path() {
        let d = TempDir::new("sync");
        let path = d.join("missing");
        let e = fs_op("readFile", &json!({ "path": path })).unwrap_err();
        assert_eq!(code(&e), "ENOENT");
        let message = e["message"].as_str().unwrap();
        assert!(message.starts_with("ENOENT: "), "{message}");
        assert!(message.ends_with(&format!(", '{path}'")), "{message}");
        for op in ["stat", "readdir", "unlink", "rmdir"] {
            assert_eq!(code(&fs_op(op, &json!({ "path": path })).unwrap_err()), "ENOENT", "{op}");
        }
        assert_eq!(code(&fs_op("rename", &json!({ "path": path, "to": d.join("x") })).unwrap_err()), "ENOENT");
    }

    #[test]
    fn writing_below_a_missing_directory_is_enoent() {
        let d = TempDir::new("sync");
        let e = fs_op("writeFile", &json!({ "path": d.join("no/such/f"), "data": "" })).unwrap_err();
        assert_eq!(code(&e), "ENOENT");
    }

    #[test]
    fn io_errors_map_to_node_codes() {
        let kind = |k: io::ErrorKind| io_err(io::Error::from(k), "p");
        assert_eq!(code(&kind(io::ErrorKind::PermissionDenied)), "EACCES");
        assert_eq!(code(&kind(io::ErrorKind::AlreadyExists)), "EEXIST");
        assert_eq!(code(&kind(io::ErrorKind::IsADirectory)), "EISDIR");
        assert_eq!(code(&kind(io::ErrorKind::NotADirectory)), "ENOTDIR");
        assert_eq!(code(&kind(io::ErrorKind::DirectoryNotEmpty)), "ENOTEMPTY");
        assert_eq!(code(&kind(io::ErrorKind::Other)), "EIO");
    }

    #[test]
    fn exists_reports_files_directories_and_nothing() {
        let d = TempDir::new("sync");
        fs::write(d.path().join("f"), "").unwrap();
        assert_eq!(fs_op("exists", &json!({ "path": d.join("f") })).unwrap(), json!(true));
        assert_eq!(fs_op("exists", &json!({ "path": d.path().to_str().unwrap() })).unwrap(), json!(true));
        assert_eq!(fs_op("exists", &json!({ "path": d.join("nope") })).unwrap(), json!(false));
    }

    #[test]
    fn stat_describes_files_and_directories() {
        let d = TempDir::new("sync");
        fs::write(d.path().join("f"), "12345").unwrap();
        let f = fs_op("stat", &json!({ "path": d.join("f") })).unwrap();
        assert_eq!(f["size"], json!(5));
        assert_eq!(f["isFile"], json!(true));
        assert_eq!(f["isDirectory"], json!(false));
        let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64() * 1000.0;
        let mtime = f["mtimeMs"].as_f64().unwrap();
        assert!(mtime > now - 60_000.0 && mtime <= now + 1000.0, "mtime {mtime} vs now {now}");
        let dir = fs_op("stat", &json!({ "path": d.path().to_str().unwrap() })).unwrap();
        assert_eq!(dir["isFile"], json!(false));
        assert_eq!(dir["isDirectory"], json!(true));
    }

    #[test]
    fn ms_converts_times_and_defaults_to_zero() {
        let t = UNIX_EPOCH + std::time::Duration::from_millis(1500);
        assert_eq!(ms(Ok(t)), 1500.0);
        assert_eq!(ms(Err(io::Error::from(io::ErrorKind::Unsupported))), 0.0);
        // Before the epoch is not representable as a duration since it.
        assert_eq!(ms(Ok(UNIX_EPOCH - std::time::Duration::from_secs(1))), 0.0);
    }

    #[test]
    fn readdir_lists_names_sorted() {
        let d = TempDir::new("sync");
        for n in ["b", "a", "é", "C"] {
            fs::write(d.path().join(n), "").unwrap();
        }
        fs::create_dir(d.path().join("sub")).unwrap();
        assert_eq!(
            fs_op("readdir", &json!({ "path": d.path().to_str().unwrap() })).unwrap(),
            json!(["C", "a", "b", "sub", "é"])
        );
    }

    #[test]
    fn mkdir_is_recursive_only_on_request() {
        let d = TempDir::new("sync");
        let deep = d.join("a/b/c");
        assert_eq!(code(&fs_op("mkdir", &json!({ "path": deep })).unwrap_err()), "ENOENT");
        fs_op("mkdir", &json!({ "path": deep, "recursive": true })).unwrap();
        assert!(Path::new(&deep).is_dir());
        // Recursive creation of an existing directory succeeds; plain does not.
        fs_op("mkdir", &json!({ "path": deep, "recursive": true })).unwrap();
        assert_eq!(code(&fs_op("mkdir", &json!({ "path": deep })).unwrap_err()), "EEXIST");
    }

    #[test]
    fn rmdir_removes_only_empty_directories() {
        let d = TempDir::new("sync");
        let dir = d.join("dir");
        fs::create_dir(&dir).unwrap();
        fs::write(Path::new(&dir).join("f"), "").unwrap();
        // Windows reports a non-empty directory as ERROR_DIR_NOT_EMPTY, which
        // std maps to DirectoryNotEmpty as well.
        assert_eq!(code(&fs_op("rmdir", &json!({ "path": dir })).unwrap_err()), "ENOTEMPTY");
        fs::remove_file(Path::new(&dir).join("f")).unwrap();
        fs_op("rmdir", &json!({ "path": dir })).unwrap();
        assert!(!Path::new(&dir).exists());
    }

    #[test]
    fn unlink_removes_a_file() {
        let d = TempDir::new("sync");
        let path = d.join("f");
        fs::write(&path, "").unwrap();
        fs_op("unlink", &json!({ "path": path })).unwrap();
        assert!(!Path::new(&path).exists());
    }

    #[test]
    fn rename_moves_and_needs_a_target() {
        let d = TempDir::new("sync");
        let (from, to) = (d.join("from"), d.join("to"));
        fs::write(&from, "x").unwrap();
        let e = fs_op("rename", &json!({ "path": from })).unwrap_err();
        assert_eq!(code(&e), "EINVAL");
        assert!(e["message"].as_str().unwrap().contains("to"));
        fs_op("rename", &json!({ "path": from, "to": to })).unwrap();
        assert!(!Path::new(&from).exists());
        assert_eq!(fs::read_to_string(&to).unwrap(), "x");
    }

    #[cfg(unix)]
    mod unix {
        use super::*;
        use std::os::unix::fs::PermissionsExt;

        fn mode(path: &str) -> u32 {
            fs::metadata(path).unwrap().permissions().mode() & 0o777
        }

        #[test]
        fn write_applies_mode_to_a_new_file_only() {
            let d = TempDir::new("sync");
            let path = d.join("secret");
            fs_op("writeFile", &json!({ "path": path, "data": "x", "mode": 0o600 })).unwrap();
            assert_eq!(mode(&path), 0o600);
            // Node's mode is for creation; an existing file keeps its own.
            fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
            fs_op("writeFile", &json!({ "path": path, "data": "y", "mode": 0o600 })).unwrap();
            assert_eq!(mode(&path), 0o640);
            let appended = d.join("appended");
            fs_op("appendFile", &json!({ "path": appended, "data": "x", "mode": 0o600 })).unwrap();
            assert_eq!(mode(&appended), 0o600);
        }

        #[test]
        fn mkdir_applies_mode() {
            let d = TempDir::new("sync");
            let path = d.join("private");
            fs_op("mkdir", &json!({ "path": path, "mode": 0o700 })).unwrap();
            assert_eq!(mode(&path), 0o700);
        }

        #[test]
        fn permission_and_type_errors_use_node_codes() {
            let d = TempDir::new("sync");
            let file = d.join("f");
            fs::write(&file, "x").unwrap();
            assert_eq!(code(&fs_op("readdir", &json!({ "path": file })).unwrap_err()), "ENOTDIR");
            assert_eq!(code(&fs_op("readFile", &json!({ "path": d.path().to_str().unwrap() })).unwrap_err()), "EISDIR");
            assert_eq!(code(&fs_op("writeFile", &json!({ "path": d.path().to_str().unwrap(), "data": "" })).unwrap_err()), "EISDIR");
            // Root ignores file permissions.
            if unsafe { libc::geteuid() } != 0 {
                fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();
                assert_eq!(code(&fs_op("readFile", &json!({ "path": file })).unwrap_err()), "EACCES");
            }
        }
    }
}
