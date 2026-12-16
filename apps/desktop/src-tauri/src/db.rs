//! Native SQLite storage. One connection behind a mutex, so BEGIN/COMMIT sent
//! as separate calls from the webview always land on the same connection.

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde_json::{Map, Number, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

const AUTO_BACKUPS_KEPT: usize = 7;

pub struct Db(pub Mutex<Connection>);

fn to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(*b as i64),
        Value::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => SqlValue::Text(s.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

fn from_sql(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Array(b.iter().map(|x| Value::from(*x)).collect()),
    }
}

fn run_query(conn: &Connection, sql: &str, params: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt
        .query(params_from_iter(params.iter().map(to_sql)))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut obj = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            obj.insert(name.clone(), from_sql(row.get_ref(i).map_err(|e| e.to_string())?));
        }
        out.push(obj);
    }
    Ok(out)
}

pub fn open(app: &AppHandle) -> Result<Connection, String> {
    let dir = data_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(dir.join("hecate.db")).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn local_stamp(conn: &Connection, format: &str) -> Result<String, String> {
    conn.query_row("SELECT strftime(?1, 'now', 'localtime')", [format], |r| r.get(0))
        .map_err(|e| e.to_string())
}

fn backup_to(conn: &Connection, dest: &Path) -> Result<(), String> {
    if dest.exists() {
        fs::remove_file(dest).map_err(|e| e.to_string())?;
    }
    conn.execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// One backup per calendar day in `<app data>/backups`, keeping the newest seven.
pub fn auto_backup(app: &AppHandle, conn: &Connection) -> Result<(), String> {
    let has_data: i64 = conn
        .query_row("SELECT count(*) FROM sqlite_master WHERE name = 'node'", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if has_data == 0 {
        return Ok(());
    }
    let dir = data_dir(app)?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let today = dir.join(format!("hecate-{}.db", local_stamp(conn, "%Y-%m-%d")?));
    if !today.exists() {
        backup_to(conn, &today)?;
    }
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("hecate-") && n.ends_with(".db"))
                .unwrap_or(false)
        })
        .collect();
    files.sort();
    let excess = files.len().saturating_sub(AUTO_BACKUPS_KEPT);
    for old in files.into_iter().take(excess) {
        let _ = fs::remove_file(old);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn db_execute(db: State<'_, Db>, sql: String, params: Vec<Value>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    if params.is_empty() {
        conn.execute_batch(&sql).map_err(|e| e.to_string())
    } else {
        run_query(&conn, &sql, &params).map(|_| ())
    }
}

#[tauri::command(async)]
pub fn db_query(db: State<'_, Db>, sql: String, params: Vec<Value>) -> Result<Vec<Map<String, Value>>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    run_query(&conn, &sql, &params)
}

/// Asks for a folder and writes a consistent copy of the database there.
/// Returns the written path, or `None` if the user cancelled.
#[tauri::command(async)]
pub fn db_backup(app: AppHandle, db: State<'_, Db>) -> Result<Option<String>, String> {
    let Some(folder) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let folder = folder.into_path().map_err(|e| e.to_string())?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let dest = folder.join(format!("hecate-backup-{}.db", local_stamp(&conn, "%Y-%m-%d-%H%M%S")?));
    backup_to(&conn, &dest)?;
    Ok(Some(dest.to_string_lossy().into_owned()))
}
