import { uid, visible, type Database, type Entry, type TaskAlarm, type Workspace } from './model'

export type { TaskAlarm } from './model'
export type TaskAlarmItem = TaskAlarm & { taskId: string; title: string }

export const snoozeMinutes = 10
export const taskComplete = (entry: Entry) => entry.values.status === 'Done'

export function alarmsForTasks(alarms: Workspace['taskAlarms'], database: Database) {
  if (!alarms) return undefined
  return Object.fromEntries(database.rows.flatMap(entry =>
    !taskComplete(entry) && Object.hasOwn(alarms, entry.id) ? [[entry.id, alarms[entry.id]]] : [],
  ))
}

export function activeTaskAlarms(workspace: Workspace): TaskAlarmItem[] {
  const database = workspace.databases['all-tasks']
  const page = workspace.pages.find(item => item.id === 'all-tasks')
  const alarms = workspace.taskAlarms
  if (!database || !page || !visible(page, workspace.pages) || !alarms) return []
  return database.rows.flatMap(row => {
    const alarm = Object.hasOwn(alarms, row.id) ? alarms[row.id] : undefined
    return !taskComplete(row) && alarm && Number.isSafeInteger(alarm.at) && alarm.at > 0
      ? [{ ...alarm, taskId: row.id, title: row.values.name?.trim() || 'Untitled task' }] : []
  }).sort((a, b) => a.at - b.at)
}

export function updateTaskAlarm(
  workspace: Workspace, taskId: string, at: number | null, expectedId?: string,
): Workspace {
  const task = workspace.databases['all-tasks']?.rows.find(row => row.id === taskId)
  if (!task || taskComplete(task) || (at !== null && (!Number.isSafeInteger(at) || at <= 0))) return workspace
  const alarms = { ...workspace.taskAlarms }
  if (expectedId && (!Object.hasOwn(alarms, taskId) || alarms[taskId].id !== expectedId)) return workspace
  if (at === null) {
    if (!Object.hasOwn(alarms, taskId)) return workspace
    delete alarms[taskId]
    return { ...workspace, taskAlarms: alarms }
  }
  return { ...workspace, taskAlarms: { ...alarms, [taskId]: { id: uid(), at } } }
}

// The picker edits local wall time. Persist the resulting instant so a time-zone change does not move an alarm.
export function alarmInput(at: number) {
  const date = new Date(at)
  const local = new Date(at - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export function parseAlarmInput(value: string, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const at = new Date(value).getTime()
  return Number.isFinite(at) && at > now && alarmInput(at) === value ? at : null
}

export function describeAlarm(at: number) {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function defaultAlarmInput(date?: string, now = Date.now()) {
  const morning = date ? parseAlarmInput(`${date}T09:00`, now) : null
  const nextQuarter = (Math.floor(now / 900_000) + 1) * 900_000
  return alarmInput(morning ?? nextQuarter)
}
