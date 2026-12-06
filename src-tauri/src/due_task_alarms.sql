WITH RECURSIVE ancestors(id, parent_id, removed) AS (
  SELECT id, parent_id, removed FROM pages WHERE id = 'all-tasks'
  UNION
  SELECT p.id, p.parent_id, p.removed
  FROM pages AS p JOIN ancestors AS a ON p.id = a.parent_id
)
SELECT entries.id,
       json_extract(alarms.value, '$.id') AS alarm_id,
       COALESCE(NULLIF(TRIM(json_extract(entries.values_json, '$.name')), ''), 'Untitled task') AS title
FROM workspace_settings AS settings
CROSS JOIN json_each(settings.settings_json, '$.taskAlarms') AS alarms
JOIN database_entries AS entries ON entries.database_id = 'all-tasks' AND entries.id = alarms.key
LEFT JOIN task_alarm_deliveries AS deliveries ON deliveries.task_id = entries.id
WHERE settings.id = 1
  AND EXISTS (SELECT 1 FROM ancestors)
  AND NOT EXISTS (SELECT 1 FROM ancestors WHERE removed <> '')
  AND COALESCE(json_extract(entries.values_json, '$.status'), '') <> 'Done'
  AND CASE WHEN alarms.type = 'object' THEN
    json_type(alarms.value, '$.at') = 'integer'
    AND json_extract(alarms.value, '$.at') BETWEEN 1 AND ?1
    AND json_type(alarms.value, '$.id') = 'text'
    AND json_extract(alarms.value, '$.id') IS NOT deliveries.alarm_id
  ELSE FALSE END
ORDER BY json_extract(alarms.value, '$.at'), entries.position
LIMIT 12
