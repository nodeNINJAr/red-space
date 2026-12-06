import { Bell, BellOff } from 'lucide-react'
import { useState } from 'react'
import { Button } from './components/ui/button'
import { alarmInput, defaultAlarmInput, describeAlarm, parseAlarmInput, type TaskAlarm } from './task-alarms'

export function TaskAlarmEditor({ alarm, date, completed, onSet }: {
  alarm?: TaskAlarm
  date?: string
  completed: boolean
  onSet: (at: number | null) => void
}) {
  const [draft, setDraft] = useState<string>()
  const [error, setError] = useState('')
  const value = draft ?? (alarm ? alarmInput(alarm.at) : defaultAlarmInput(date))
  function apply() {
    const at = parseAlarmInput(value)
    if (at === null) {
      setError('Choose a valid local date and time in the future.')
      return
    }
    onSet(at)
    setDraft(undefined)
    setError('')
  }
  return <fieldset className="task-alarm-editor" disabled={completed}>
    <legend><Bell size={15} /> Task alarm</legend>
    {completed ? <p className="quiet-text">Completed tasks have no active alarm.</p> : <>
      {alarm && <p className="task-alarm-saved">Set for {describeAlarm(alarm.at)}</p>}
      <div className="task-alarm-fields">
        <input type="datetime-local" aria-label="Alarm date and time" aria-invalid={!!error}
          aria-describedby={error ? 'task-alarm-error' : undefined} value={value}
          onChange={event => { setDraft(event.target.value); setError('') }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); apply() } }} />
        <Button variant="outline" onClick={apply}>{alarm ? 'Reschedule' : 'Set alarm'}</Button>
        {alarm && <Button size="icon" title="Remove alarm" aria-label="Remove alarm" onClick={() => {
          onSet(null)
          setDraft(undefined)
          setError('')
        }}><BellOff size={16} /></Button>}
      </div>
      {error && <p id="task-alarm-error" className="danger task-alarm-error" role="alert">{error}</p>}
    </>}
  </fieldset>
}
