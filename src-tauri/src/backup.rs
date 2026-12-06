use crate::backup_schedule;
use crate::store::{attachment_location, clock, load_from, migrate, schema_version, Result, Store};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{backup::Backup, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{BufReader, BufWriter, Write},
    path::Path,
    time::Duration,
};
use tempfile::NamedTempFile;

#[derive(Serialize, Deserialize)]
struct Archive {
    format: u8,
    database: String,
    attachments: Vec<ArchiveFile>,
}

#[derive(Serialize, Deserialize)]
struct ArchiveFile {
    id: String,
    path: String,
    data: String,
}

fn attachment_rows(connection: &Connection) -> Result<Vec<(String, String, u64)>> {
    let mut statement =
        connection.prepare("SELECT id,relative_path,bytes FROM attachments ORDER BY id")?;
    let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

impl Store {
    pub fn backup(&self, destination: &Path) -> Result<()> {
        let folder = destination
            .parent()
            .ok_or("The backup needs a destination folder.")?;
        let snapshot = NamedTempFile::new_in(self.root.join("backups"))?;
        let mut snapshot_connection = Connection::open(snapshot.path())?;
        {
            let connection = self.lock()?;
            Backup::new(&connection, &mut snapshot_connection)?.run_to_completion(
                128,
                Duration::from_millis(20),
                None,
            )?;
        }
        let files = attachment_rows(&snapshot_connection)?;
        drop(snapshot_connection);
        let attachments = files
            .into_iter()
            .map(|(id, path, size)| {
                let raw = fs::read(attachment_location(&self.root, &path, &id)?)?;
                if raw.len() as u64 != size {
                    return Err("An attachment changed on disk.".into());
                }
                Ok(ArchiveFile {
                    id,
                    path,
                    data: STANDARD.encode(raw),
                })
            })
            .collect::<Result<_>>()?;
        let archive = Archive {
            format: 1,
            database: STANDARD.encode(fs::read(snapshot.path())?),
            attachments,
        };
        let mut output = NamedTempFile::new_in(folder)?;
        {
            let mut writer = BufWriter::new(output.as_file_mut());
            serde_json::to_writer(&mut writer, &archive)?;
            writer.flush()?;
        }
        output.as_file().sync_all()?;
        output.persist(destination)?;
        Ok(())
    }

    pub fn restore(&self, source: &Path) -> Result<Value> {
        let input = File::open(source)?;
        if input.metadata()?.len() > 1_000_000_000 {
            return Err("The backup exceeds RedSpace's 1 GB restore limit.".into());
        }
        let archive: Archive = serde_json::from_reader(BufReader::new(input))?;
        if archive.format != 1 {
            return Err("This is an unsupported RedSpace backup.".into());
        }
        let mut snapshot = NamedTempFile::new_in(self.root.join("backups"))?;
        snapshot.write_all(&STANDARD.decode(&archive.database)?)?;
        snapshot.flush()?;
        let mut source_connection = Connection::open(snapshot.path())?;
        source_connection.execute_batch("PRAGMA trusted_schema=OFF;")?;
        let integrity: String =
            source_connection.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
        if integrity != "ok" || schema_version(&source_connection)? == 0 {
            return Err("The backup database is damaged or uses an unsupported version.".into());
        }
        migrate(&mut source_connection)?;
        let workspace =
            load_from(&source_connection)?.ok_or("The backup does not contain a workspace.")?;
        let files = attachment_rows(&source_connection)?;
        if files.len() != archive.attachments.len() {
            return Err("The backup is missing attachment data.".into());
        }
        let safety_backup = self
            .root
            .join("backups")
            .join(format!("before-restore-{}.edubak", clock()));
        self.backup(&safety_backup)?;
        for ((id, path, size), file) in files.into_iter().zip(archive.attachments.into_iter()) {
            if file.id != id || file.path != path {
                return Err("The attachment index in the backup does not match.".into());
            }
            let destination = attachment_location(&self.root, &path, &id)?;
            let data = STANDARD.decode(&file.data)?;
            if data.len() as u64 != size {
                return Err("An attachment in the backup is incomplete.".into());
            }
            if destination.exists() {
                if fs::read(&destination)? != data {
                    return Err("An attachment conflicts with a file in this workspace.".into());
                }
            } else {
                let folder = destination.parent().ok_or("Missing attachment directory")?;
                fs::create_dir_all(folder)?;
                let mut output = NamedTempFile::new_in(folder)?;
                output.write_all(&data)?;
                output.as_file().sync_all()?;
                output.persist_noclobber(destination)?;
            }
        }
        let mut connection = self.lock()?;
        Backup::new(&source_connection, &mut connection)?.run_to_completion(
            128,
            Duration::from_millis(20),
            None,
        )?;
        Ok(workspace)
    }

    pub fn automatic_backup(&self) -> Result<()> {
        let saved: Option<Option<i64>> = self
            .lock()?
            .query_row(
                "SELECT CASE WHEN json_type(settings_json, '$.automaticBackupDays') = 'integer'
                         THEN json_extract(settings_json, '$.automaticBackupDays') END
             FROM workspace_settings WHERE id=1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        let Some(interval) = saved else {
            return Ok(());
        };
        backup_schedule::run(
            &self.root.join("backups"),
            clock(),
            backup_schedule::interval_days(interval),
            |destination| self.backup(destination),
        )
    }
}
