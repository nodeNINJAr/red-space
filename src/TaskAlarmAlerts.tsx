import { Bell, Clock3 } from 'lucide-react'
import { Button } from './components/ui/button'
import { describeAlarm, snoozeMinutes, type TaskAlarmItem } from './task-alarms'

type Actions = {
  onOpen: (id: string) => void
  onSnooze: (alarm: TaskAlarmItem) => void
  onDismiss: (alarm: TaskAlarmItem) => void
}

export function TaskAlarmBanner({ alarm, count, onOpen, onSnooze, onDismiss }: Actions & { alarm: TaskAlarmItem; count: number }) {
  return <section className="task-alarm-banner" aria-label="Task alarm">
    <span className="task-alarm-banner-icon"><Bell size={19} /></span>
    <div className="task-alarm-banner-content">
      <div role="alert"><small>{count > 1 ? `${count} task alarms due` : 'Task alarm due'}</small><strong>{alarm.title}</strong></div>
      <div className="task-alarm-actions">
        <Button variant="primary" onClick={() => onOpen(alarm.taskId)}>Open task</Button>
        <Button onClick={() => onSnooze(alarm)}>Snooze {snoozeMinutes} min</Button>
        <Button onClick={() => onDismiss(alarm)}>Dismiss</Button>
      </div>
    </div>
  </section>
}

export function TaskAlarmInbox({ alarms, now, onOpen, onSnooze, onDismiss }: Actions & { alarms: TaskAlarmItem[]; now: number }) {
  if (!alarms.length) return null
  return <section aria-labelledby="task-alarms-heading">
    <h2 id="task-alarms-heading">Task alarms</h2>
    {alarms.map(alarm => {
      const due = alarm.at <= now
      return <div className="task-alarm-inbox-row" key={alarm.taskId}>
        <button className="task-alarm-inbox-task" onClick={() => onOpen(alarm.taskId)}>
          {due ? <Bell size={16} /> : <Clock3 size={16} />}
          <span><strong>{alarm.title}</strong><small>{due ? 'Alarm due · ' : ''}{describeAlarm(alarm.at)}</small></span>
        </button>
        {due && <div className="task-alarm-actions">
          <Button onClick={() => onSnooze(alarm)}>Snooze {snoozeMinutes} min</Button>
          <Button onClick={() => onDismiss(alarm)}>Dismiss</Button>
        </div>}
      </div>
    })}
  </section>
}
