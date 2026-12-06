use crate::store::{clock, Result, Store};
use rusqlite::params;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

impl Store {
    fn claim_due_task_alarms(&self, now: i64) -> Result<Vec<String>> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction()?;
        let due = {
            let mut statement = transaction.prepare_cached(include_str!("due_task_alarms.sql"))?;
            let rows = statement.query_map([now], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for (task_id, alarm_id, _) in &due {
            transaction.execute(
                "INSERT INTO task_alarm_deliveries(task_id, alarm_id) VALUES(?1, ?2)
                 ON CONFLICT(task_id) DO UPDATE SET alarm_id=excluded.alarm_id",
                params![task_id, alarm_id],
            )?;
        }
        transaction.commit()?;
        Ok(due.into_iter().map(|(_, _, title)| title).collect())
    }
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        match app.state::<Store>().claim_due_task_alarms(clock()) {
            Ok(titles) => {
                for title in titles {
                    let body: String = title.chars().take(160).collect();
                    let notice = app.notification().builder().title("RedSpace task alarm");
                    #[cfg(target_os = "linux")]
                    let notice = notice.sound("message-new-instant");
                    #[cfg(target_os = "linux")]
                    let body = body
                        .replace('&', "&amp;")
                        .replace('<', "&lt;")
                        .replace('>', "&gt;");
                    if let Err(error) = notice.body(body).show() {
                        eprintln!("RedSpace task notification: {error}");
                    }
                }
            }
            Err(error) => eprintln!("RedSpace task alarm check: {error}"),
        }
        std::thread::sleep(Duration::from_secs(2));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_claim_is_persisted_and_snoozing_creates_a_new_delivery() -> Result<()> {
        let folder = tempfile::tempdir()?;
        let root = folder.path().to_path_buf();
        let store = Store::open(root.clone())?;
        store.lock()?.execute_batch(
            r#"
            INSERT INTO workspace_settings VALUES
                (1,'{"taskAlarms":{"task":{"id":"initial","at":100},"complete":{"id":"complete","at":50}}}');
            INSERT INTO pages VALUES
                ('all-tasks',NULL,'Tasks','All Tasks','database','',0,0,'{}','{}');
            INSERT INTO database_definitions VALUES ('all-tasks','[]');
            INSERT INTO database_entries VALUES
                ('all-tasks','task',0,'{"name":"Study","status":"To do"}'),
                ('all-tasks','complete',1,'{"name":"Finished","status":"Done"}');
            "#,
        )?;
        assert!(store.claim_due_task_alarms(99)?.is_empty());
        assert_eq!(store.claim_due_task_alarms(100)?, vec!["Study"]);
        drop(store);

        let reopened = Store::open(root)?;
        assert!(reopened.claim_due_task_alarms(100)?.is_empty());
        reopened.lock()?.execute(
            r#"UPDATE workspace_settings SET settings_json =
                json_set(settings_json,'$.taskAlarms.task',json('{"id":"snoozed","at":700}'))"#,
            [],
        )?;
        assert!(reopened.claim_due_task_alarms(699)?.is_empty());
        assert_eq!(reopened.claim_due_task_alarms(700)?, vec!["Study"]);
        Ok(())
    }
}
