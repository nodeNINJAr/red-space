use std::{
    fs, io,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

const DAY_MS: i64 = 86_400_000;
const RETAIN_AUTOMATIC: usize = 7;

pub fn interval_days(value: Option<i64>) -> i64 {
    match value {
        Some(days @ (1 | 3 | 7)) => days,
        _ => 1,
    }
}

fn is_due(last: Option<i64>, now: i64, days: i64) -> bool {
    last.is_none_or(|saved| now.saturating_sub(saved) >= days * DAY_MS)
}

fn read_automatic_backups(folder: &Path) -> io::Result<Vec<(i64, PathBuf)>> {
    let mut backups = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(stem) = name.to_str().and_then(|name| name.strip_suffix(".edubak")) else {
            continue;
        };
        let stamp = if let Some(value) = stem.strip_prefix("automatic-") {
            value.parse::<i64>().ok().filter(|stamp| *stamp > 0)
        } else if let Some(day) = stem.strip_prefix("daily-") {
            day.parse::<i64>()
                .ok()
                .and_then(|day| day.checked_mul(DAY_MS))
                .filter(|stamp| *stamp > 0)
                .map(|midnight| {
                    entry
                        .metadata()
                        .ok()
                        .and_then(|metadata| metadata.modified().ok())
                        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
                        .and_then(|duration| i64::try_from(duration.as_millis()).ok())
                        .filter(|stamp| (midnight..midnight.saturating_add(DAY_MS)).contains(stamp))
                        .unwrap_or(midnight)
                })
        } else {
            None
        };
        if let Some(stamp) = stamp {
            backups.push((stamp, entry.path()));
        }
    }
    backups.sort_unstable_by(|a, b| b.cmp(a));
    Ok(backups)
}

pub fn run(
    folder: &Path,
    now: i64,
    days: i64,
    write_backup: impl FnOnce(&Path) -> Result<(), Box<dyn std::error::Error + Send + Sync>>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let backups = read_automatic_backups(folder)?;
    if !is_due(backups.first().map(|(stamp, _)| *stamp), now, days) {
        return Ok(());
    }

    write_backup(&folder.join(format!("automatic-{now}.edubak")))?;

    // Prune only once the new snapshot is safely on disk.
    for (_, path) in backups.into_iter().skip(RETAIN_AUTOMATIC - 1) {
        fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_immediately_and_counts_from_the_last_success_at_each_interval() {
        let last = 20_000 * DAY_MS;
        for days in [1, 3, 7] {
            assert!(is_due(None, last, days));
            assert!(!is_due(Some(last), last + days * DAY_MS - 1, days));
            assert!(is_due(Some(last), last + days * DAY_MS, days));
            assert!(is_due(Some(last), last + 30 * DAY_MS, days));
            assert_eq!(interval_days(Some(days)), days);
        }
        assert_eq!(interval_days(None), 1);
        assert_eq!(interval_days(Some(14)), 1);
    }

    #[test]
    fn uses_existing_daily_backups_and_prunes_only_after_a_successful_write() {
        let folder =
            std::env::temp_dir().join(format!("redspace-backup-schedule-{}", std::process::id()));
        fs::create_dir(&folder).unwrap();
        let result = std::panic::catch_unwind(|| {
            let days = 20_000;
            let last = days * DAY_MS;
            for day in days - 6..=days {
                fs::write(folder.join(format!("daily-{day}.edubak")), b"backup").unwrap();
            }
            let manual = folder.join("before-restore-1.edubak");
            fs::write(&manual, b"manual").unwrap();

            run(&folder, last + 3 * DAY_MS - 1, 3, |_| {
                panic!("ran before due")
            })
            .unwrap();
            assert!(run(&folder, last + 3 * DAY_MS, 3, |_| Err(
                "write failure".into()
            ))
            .is_err());
            assert_eq!(read_automatic_backups(&folder).unwrap().len(), 7);

            let now = last + 3 * DAY_MS;
            run(&folder, now, 3, |path| {
                fs::write(path, b"new backup")?;
                Ok(())
            })
            .unwrap();
            let backups = read_automatic_backups(&folder).unwrap();
            assert_eq!(backups.len(), 7);
            assert_eq!(backups[0].0, now);
            assert!(!folder.join(format!("daily-{}.edubak", days - 6)).exists());
            assert!(manual.exists());
            run(&folder, now + DAY_MS - 1, 1, |_| {
                panic!("last success was ignored")
            })
            .unwrap();
        });
        fs::remove_dir_all(&folder).unwrap();
        if let Err(error) = result {
            std::panic::resume_unwind(error);
        }
    }
}
