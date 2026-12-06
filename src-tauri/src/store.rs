use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    error::Error,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
const MIGRATIONS: [&str; 2] = [
    include_str!("../migrations/001_workspace.sql"),
    include_str!("../migrations/002_task_alarms.sql"),
];

pub fn schema_version(connection: &Connection) -> Result<usize> {
    let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if !(0..=MIGRATIONS.len() as i64).contains(&version) {
        return Err("This workspace was created in a newer version of RedSpace.".into());
    }
    Ok(version as usize)
}

pub fn migrate(connection: &mut Connection) -> Result<()> {
    let version = schema_version(connection)?;
    if version == MIGRATIONS.len() {
        return Ok(());
    }
    let transaction = connection.transaction()?;
    for migration in &MIGRATIONS[version..] {
        transaction.execute_batch(migration)?;
    }
    transaction.pragma_update(None, "user_version", MIGRATIONS.len() as i64)?;
    transaction.commit()?;
    Ok(())
}
pub struct Store {
    pub root: PathBuf,
    connection: Mutex<Connection>,
}

pub fn clock() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

impl Store {
    pub fn open(root: PathBuf) -> Result<Self> {
        fs::create_dir_all(root.join("database"))?;
        fs::create_dir_all(root.join("backups"))?;
        let mut connection = Connection::open(root.join("database/eduspace.db"))?;
        connection.busy_timeout(Duration::from_secs(4))?;
        connection.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;",
        )?;
        migrate(&mut connection)?;
        Ok(Self {
            root,
            connection: Mutex::new(connection),
        })
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Connection>> {
        self.connection
            .lock()
            .map_err(|_| "The workspace database lock is unavailable.".into())
    }

    pub fn load(&self) -> Result<Option<Value>> {
        let connection = self.lock()?;
        load_from(&connection)
    }

    pub fn save(&self, workspace: &Value, index: &HashMap<String, String>) -> Result<()> {
        let mut settings = workspace
            .as_object()
            .ok_or("Invalid workspace settings")?
            .clone();
        let pages = settings.remove("pages").ok_or("Missing workspace pages")?;
        let pages = pages.as_array().ok_or("Invalid workspace pages")?;
        let databases = settings
            .remove("databases")
            .ok_or("Missing workspace databases")?;
        let databases = databases.as_object().ok_or("Invalid workspace databases")?;
        validate_settings(&settings, pages)?;
        let mut connection = self.lock()?;
        let transaction = connection.transaction()?;

        let ids: HashSet<&str> = pages
            .iter()
            .map(|page| required(page, "id"))
            .collect::<Result<_>>()?;
        if ids.len() != pages.len() {
            return Err("Duplicate page identifiers.".into());
        }
        let existing = {
            let mut statement = transaction.prepare("SELECT id FROM pages")?;
            let items = statement.query_map([], |row| row.get::<_, String>(0))?;
            items.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for (position, page) in pages.iter().enumerate() {
            save_page(&transaction, page, position as i64, index)?;
        }
        for id in existing.iter().filter(|id| !ids.contains(id.as_str())) {
            transaction.execute("DELETE FROM page_search WHERE id=?1", [id])?;
            transaction.execute("DELETE FROM pages WHERE id=?1", [id])?;
        }
        sync_databases(&transaction, databases)?;
        transaction.execute(
            "INSERT INTO workspace_settings VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET settings_json=excluded.settings_json",
            [serde_json::to_string(&settings)?],
        )?;
        transaction.execute(
            "DELETE FROM task_alarm_deliveries WHERE task_id NOT IN (
                 SELECT alarms.key FROM workspace_settings AS settings
                 CROSS JOIN json_each(settings.settings_json, '$.taskAlarms') AS alarms
                 WHERE settings.id=1
             )",
            [],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn search(&self, query: &str) -> Result<Vec<String>> {
        let terms: Vec<String> = query
            .split(|character: char| !character.is_alphanumeric())
            .filter(|part| !part.is_empty())
            .take(20)
            .map(|part| format!("\"{part}\"*"))
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let connection = self.lock()?;
        let mut statement = connection.prepare(
            "SELECT id FROM page_search WHERE page_search MATCH ?1 AND id IN (
               SELECT id FROM pages WHERE removed=''
             ) ORDER BY bm25(page_search,0.0,9.0,3.0,1.0) LIMIT 150",
        )?;
        let rows = statement.query_map([terms.join(" AND ")], |row| row.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn history(&self, id: &str) -> Result<Vec<Value>> {
        let connection = self.lock()?;
        let mut statement = connection.prepare(
            "SELECT id, changed, page_json FROM page_history WHERE page_id=?1 ORDER BY changed DESC, id DESC LIMIT 25",
        )?;
        let records = statement.query_map([id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut result = Vec::new();
        for row in records {
            let (key, changed, data) = row?;
            result.push(json!({ "id": key, "changed": changed, "page": serde_json::from_str::<Value>(&data)? }));
        }
        Ok(result)
    }
}

pub fn load_from(connection: &Connection) -> Result<Option<Value>> {
    let settings: Option<String> = connection
        .query_row(
            "SELECT settings_json FROM workspace_settings WHERE id=1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    let Some(settings) = settings else {
        return Ok(None);
    };
    let mut workspace: Map<String, Value> = serde_json::from_str(&settings)?;
    let mut statement =
        connection.prepare("SELECT metadata_json,content_json FROM pages ORDER BY position")?;
    let records = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut pages = Vec::new();
    for row in records {
        let (metadata, content) = row?;
        pages.push(decode_page(&metadata, &content)?);
    }
    validate_settings(&workspace, &pages)?;
    workspace.insert("pages".into(), Value::Array(pages));
    let mut statement =
        connection.prepare("SELECT page_id,columns_json FROM database_definitions")?;
    let definitions = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut entries = connection.prepare(
        "SELECT id,values_json FROM database_entries WHERE database_id=?1 ORDER BY position",
    )?;
    let mut databases = Map::new();
    for item in definitions {
        let (id, columns) = item?;
        let records = entries.query_map([&id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut rows = Vec::new();
        for row in records {
            let (id, data) = row?;
            rows.push(json!({ "id": id, "values": serde_json::from_str::<Value>(&data)? }));
        }
        databases.insert(
            id,
            json!({ "columns": serde_json::from_str::<Value>(&columns)?, "rows": rows }),
        );
    }
    workspace.insert("databases".into(), Value::Object(databases));
    Ok(Some(Value::Object(workspace)))
}

fn validate_settings(settings: &Map<String, Value>, pages: &[Value]) -> Result<()> {
    for key in ["sections", "expanded", "collapsed"] {
        let array = settings
            .get(key)
            .and_then(Value::as_array)
            .ok_or("Invalid workspace preferences.")?;
        if !array.iter().all(Value::is_string) {
            return Err("Invalid workspace preferences.".into());
        }
    }
    if !matches!(
        settings.get("theme").and_then(Value::as_str),
        Some("light" | "dark")
    ) || settings.get("sidebar").and_then(Value::as_bool).is_none()
    {
        return Err("Invalid workspace appearance settings.".into());
    }
    let active = settings
        .get("current")
        .and_then(Value::as_str)
        .ok_or("Missing current page.")?;
    if !matches!(active, "home" | "inbox" | "trash" | "settings")
        && !pages.iter().any(|page| page["id"] == active)
    {
        return Err("The current page is missing.".into());
    }
    let ancestors: HashMap<&str, Option<&str>> = pages
        .iter()
        .map(|page| Ok((required(page, "id")?, page["parent"].as_str())))
        .collect::<Result<_>>()?;
    for &id in ancestors.keys() {
        let mut seen = HashSet::new();
        let mut parent = Some(id);
        while let Some(candidate) = parent {
            if !seen.insert(candidate) {
                return Err("A page hierarchy contains a cycle.".into());
            }
            parent = *ancestors
                .get(candidate)
                .ok_or("A parent page is missing.")?;
        }
    }
    Ok(())
}

fn required<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Missing or invalid field: {key}").into())
}

fn decode_page(metadata: &str, content: &str) -> Result<Value> {
    let mut page: Map<String, Value> = serde_json::from_str(metadata)?;
    page.insert("content".into(), serde_json::from_str(content)?);
    Ok(Value::Object(page))
}

fn save_page(
    transaction: &Transaction<'_>,
    page: &Value,
    position: i64,
    index: &HashMap<String, String>,
) -> Result<()> {
    let mut metadata = page.as_object().ok_or("Invalid page")?.clone();
    let content = metadata.remove("content").ok_or("Missing page content")?;
    if content["type"] != "doc" || !content["content"].is_array() {
        return Err("Invalid page document.".into());
    }
    let id = required(page, "id")?;
    let title = required(page, "title")?;
    let subject = required(page, "subject")?;
    let tags = required(page, "tags")?;
    let removed = required(page, "removed")?;
    let kind = required(page, "kind")?;
    let section = required(page, "section")?;
    let updated = page["updated"].as_i64().ok_or("Invalid page timestamp")?;
    let previous: Option<(String, String, i64, String)> = transaction
        .query_row(
            "SELECT metadata_json,content_json,position,title FROM pages WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let metadata = serde_json::to_string(&metadata)?;
    let content = serde_json::to_string(&content)?;
    if let Some((ref old_meta, ref old_content, old_position, ref old_title)) = previous {
        if old_meta == &metadata && old_content == &content && old_position == position {
            return Ok(());
        }
        if old_content != &content || old_title != title {
            let now = clock();
            let last: Option<i64> = transaction.query_row(
                "SELECT MAX(changed) FROM page_history WHERE page_id=?1",
                [id],
                |row| row.get(0),
            )?;
            if last.is_none_or(|when| now.saturating_sub(when) >= 60_000) {
                transaction.execute(
                    "INSERT INTO page_history (page_id,changed,page_json) VALUES (?1,?2,?3)",
                    params![
                        id,
                        now,
                        serde_json::to_string(&decode_page(old_meta, old_content)?)?
                    ],
                )?;
                transaction.execute("DELETE FROM page_history WHERE page_id=?1 AND id NOT IN (SELECT id FROM page_history WHERE page_id=?1 ORDER BY changed DESC,id DESC LIMIT 25)", [id])?;
            }
        }
    }
    transaction.execute(
        "INSERT INTO pages VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
         ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, section=excluded.section, title=excluded.title,
         kind=excluded.kind, removed=excluded.removed, position=excluded.position, updated=excluded.updated,
         metadata_json=excluded.metadata_json, content_json=excluded.content_json",
        params![id,page["parent"].as_str(),section,title,kind,removed,position,updated,metadata,content],
    )?;
    transaction.execute("DELETE FROM page_search WHERE id=?1", [id])?;
    transaction.execute(
        "INSERT INTO page_search(id,title,properties,content) VALUES(?1,?2,?3,?4)",
        params![
            id,
            title,
            format!("{subject} {tags}"),
            index.get(id).map(String::as_str).unwrap_or_default()
        ],
    )?;
    Ok(())
}

fn sync_databases(transaction: &Transaction<'_>, databases: &Map<String, Value>) -> Result<()> {
    let mut definitions = transaction.prepare("SELECT page_id FROM database_definitions")?;
    let current = definitions
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for id in current
        .iter()
        .filter(|id| !databases.contains_key(id.as_str()))
    {
        transaction.execute("DELETE FROM database_definitions WHERE page_id=?1", [id])?;
    }
    for (id, database) in databases {
        let columns = database["columns"]
            .as_array()
            .ok_or("Invalid database columns")?;
        let entries = database["rows"].as_array().ok_or("Invalid database rows")?;
        let incoming: HashSet<&str> = entries
            .iter()
            .map(|entry| required(entry, "id"))
            .collect::<Result<_>>()?;
        if incoming.len() != entries.len() {
            return Err("Duplicate entry identifiers.".into());
        }
        transaction.execute(
            "INSERT INTO database_definitions VALUES(?1,?2) ON CONFLICT(page_id) DO UPDATE SET columns_json=excluded.columns_json
             WHERE columns_json<>excluded.columns_json",
            params![id,serde_json::to_string(columns)?],
        )?;
        let mut statement =
            transaction.prepare("SELECT id FROM database_entries WHERE database_id=?1")?;
        let existing = statement
            .query_map([id], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for key in existing {
            if !incoming.contains(key.as_str()) {
                transaction.execute(
                    "DELETE FROM database_entries WHERE database_id=?1 AND id=?2",
                    params![id, key],
                )?;
            }
        }
        for (position, entry) in entries.iter().enumerate() {
            let key = required(entry, "id")?;
            let values = entry["values"].as_object().ok_or("Invalid entry values")?;
            transaction.execute(
                "INSERT INTO database_entries VALUES(?1,?2,?3,?4) ON CONFLICT(database_id,id)
                 DO UPDATE SET position=excluded.position,values_json=excluded.values_json
                 WHERE position<>excluded.position OR values_json<>excluded.values_json",
                params![id, key, position as i64, serde_json::to_string(values)?],
            )?;
        }
    }
    Ok(())
}

pub fn attachment_location(root: &Path, relative: &str, id: &str) -> Result<PathBuf> {
    if uuid::Uuid::parse_str(id).is_err() {
        return Err("Invalid attachment identifier.".into());
    }
    let parts: Vec<_> = relative.split('/').collect();
    if parts.len() != 3
        || parts[0] != "attachments"
        || !matches!(parts[1], "images" | "documents" | "pdfs")
        || parts[2].split('.').next() != Some(id)
        || !parts[2].chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '.'
        })
    {
        return Err("Invalid attachment path.".into());
    }
    Ok(root.join(relative))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> Value {
        json!({
            "theme": "light", "collapsed": [], "expanded": ["programming"], "sidebar": true,
            "current": "study", "sections": ["Private", "Tasks"],
            "pages": [
                {
                    "id": "study", "parent": "programming", "section": "Private", "kind": "note",
                    "title": "Study notes", "icon": "file", "cover": "", "favorite": false,
                    "removed": "", "status": "", "subject": "Systems", "tags": "Revision", "updated": 1000,
                    "content": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Round robin scheduling"}]}]}
                },
                {
                    "id": "programming", "parent": null, "section": "Private", "kind": "folder",
                    "title": "Programming", "icon": "folder", "cover": "", "favorite": false,
                    "removed": "", "status": "", "subject": "", "tags": "", "updated": 1000,
                    "content": {"type": "doc", "content": [{"type": "paragraph"}]}
                },
                {
                    "id": "tasks", "parent": null, "section": "Tasks", "kind": "database",
                    "title": "Tasks", "icon": "tasks", "cover": "", "favorite": false,
                    "removed": "", "status": "", "subject": "", "tags": "", "updated": 1000,
                    "content": {"type": "doc", "content": [{"type": "paragraph"}]}
                }
            ],
            "databases": {
                "tasks": { "columns": [{ "id": "name", "name": "Name", "width": 200, "type": "text" }],
                    "rows": [{ "id": "task1", "values": { "name": "Review" } }]
                }
            }
        })
    }

    #[test]
    fn workspace_reopens_with_index_revisions_and_database_rows() -> Result<()> {
        let folder = tempfile::tempdir()?;
        let root = folder.path().to_path_buf();
        let store = Store::open(root.clone())?;
        let mut workspace = example();
        let index = HashMap::from([("study".into(), "Round robin scheduling".into())]);
        store.save(&workspace, &index)?;
        workspace["theme"] = json!("dark");
        workspace["pages"][0]["title"] = json!("Scheduling notes");
        store.save(&workspace, &index)?;
        assert_eq!(store.search("round schedul")?, vec!["study"]);
        assert_eq!(store.history("study")?[0]["page"]["title"], "Study notes");
        drop(store);
        assert_eq!(Store::open(root)?.load()?, Some(workspace));
        Ok(())
    }

    #[test]
    fn restore_recovers_attachment_and_workspace() -> Result<()> {
        let folder = tempfile::tempdir()?;
        let source = Store::open(folder.path().join("source"))?;
        let restored = Store::open(folder.path().join("destination"))?;
        let mut workspace = example();
        let id = uuid::Uuid::new_v4().to_string();
        let relative = format!("attachments/images/{id}.png");
        let file = attachment_location(&source.root, &relative, &id)?;
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(file, [1_u8, 2, 3])?;
        source.lock()?.execute(
            "INSERT INTO attachments VALUES(?1,'diagram.png',?2,3)",
            params![id, relative],
        )?;
        workspace["pages"][0]["cover"] = json!(format!("attachment:{id}"));
        let index = HashMap::from([("study".into(), "Round robin scheduling".into())]);
        source.save(&workspace, &index)?;
        let backup = folder.path().join("test.edubak");
        source.backup(&backup)?;
        assert_eq!(restored.restore(&backup)?, workspace);
        assert_eq!(restored.load()?, Some(workspace));
        assert_eq!(
            fs::read(attachment_location(&restored.root, &relative, &id)?)?,
            [1, 2, 3]
        );
        assert_eq!(restored.search("scheduling")?, vec!["study"]);
        Ok(())
    }

    #[test]
    fn invalid_hierarchy_does_not_replace_saved_workspace() -> Result<()> {
        let folder = tempfile::tempdir()?;
        let store = Store::open(folder.path().to_path_buf())?;
        let workspace = example();
        store.save(&workspace, &HashMap::new())?;
        let mut invalid = workspace.clone();
        invalid["pages"][1]["parent"] = json!("study");
        assert!(store.save(&invalid, &HashMap::new()).is_err());
        assert_eq!(store.load()?, Some(workspace));
        Ok(())
    }
}
