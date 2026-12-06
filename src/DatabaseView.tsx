import { ArrowDownUp, Bell, CalendarDays, ChevronLeft, ChevronRight, Ellipsis, GalleryHorizontal, Kanban, ListFilter, Plus, Table2, Trash2 } from 'lucide-react'
import { Fragment, useState } from 'react'
import { dateKey, uid, type Database, type DatabaseViewPreference, type Entry, type Property } from './model'
import { Button } from './components/ui/button'
import { TaskAlarmEditor } from './TaskAlarmEditor'
import { describeAlarm, taskComplete, type TaskAlarm } from './task-alarms'

const statuses = ['To do', 'In progress', 'Done']
const modes = [{ name: 'Table', Icon: Table2 }, { name: 'Board', Icon: Kanban }, { name: 'Calendar', Icon: CalendarDays }, { name: 'Gallery', Icon: GalleryHorizontal }] as const
type Props = {
  database: Database
  onChange: (value: Database) => void
  filterDate?: 'today' | 'upcoming'
  ask: (message: string, current?: string, placeholder?: string) => Promise<string | null>
  view: DatabaseViewPreference
  onViewChange: (patch: Partial<DatabaseViewPreference>) => void
  alarmControls?: { alarms: Record<string, TaskAlarm>; onSet: (taskId: string, at: number | null) => void }
  openEntryRequest?: { id: string }
}

export function DatabaseView({ database, onChange, filterDate, ask, view, onViewChange, alarmControls, openEntryRequest }: Props) {
  const mode = view.mode ?? 'Table'
  const filter = view.filter ?? ''
  const filterField = view.filterField ?? database.columns[0]?.id ?? 'name'
  const sort = view.sort
  const [filterOn, setFilterOn] = useState(!!filter)
  const [sortOn, setSortOn] = useState(false)
  const [property, setProperty] = useState<string>()
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1) })
  const [selection, setSelection] = useState<{ request: Props['openEntryRequest']; id?: string }>()
  const selected = selection?.request === openEntryRequest && selection ? selection.id : openEntryRequest?.id
  const setSelected = (id?: string) => setSelection({ request: openEntryRequest, id })
  const alarmFor = (row: Entry) => alarmControls && Object.hasOwn(alarmControls.alarms, row.id) ? alarmControls.alarms[row.id] : undefined
  const today = dateKey()
  const statusId = database.columns.find(column => column.type === 'status')?.id
  const dateId = database.columns.find(column => column.type === 'date')?.id
  const nameId = database.columns[0]?.id ?? 'name'
  const get = (row: Entry, id?: string) => id ? row.values[id] ?? '' : ''
  const rows = database.rows.filter(row => (!filterDate || (dateId && (filterDate === 'today' ? get(row, dateId) === today : get(row, dateId) > today))) && get(row, filterField).toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
  if (sort) rows.sort((a, b) => get(a, sort.id).localeCompare(get(b, sort.id), undefined, { numeric: true }) * (sort.desc ? -1 : 1))
  const visibleEntry = database.rows.find(row => row.id === selected)
  const [widths, setWidths] = useState<Record<string, number>>({})
  function updateField(id: string, field: string, value: string) {
    onChange({ ...database, rows: database.rows.map(row => row.id === id ? { ...row, values: { ...row.values, [field]: value } } : row) })
  }
  function updateColumn(id: string, patch: Partial<Property>) {
    onChange({ ...database, columns: database.columns.map(column => column.id === id ? { ...column, ...patch } : column) })
  }
  function removeRow(id: string) {
    onChange({ ...database, rows: database.rows.filter(row => row.id !== id) })
    setSelected(undefined)
  }
  function addRow(status = 'To do', date = filterDate === 'today' ? today : filterDate === 'upcoming' ? dateKey(new Date(Date.now() + 86400000)) : '') {
    const row = { id: uid(), values: { [nameId]: 'New entry', ...(statusId && { [statusId]: status }), ...(dateId && { [dateId]: date }) } }
    onChange({ ...database, rows: [...database.rows, row] })
    setSelected(row.id)
  }
  async function addColumn() {
    const name = await ask('Add property', '', 'Property name')
    if (!name?.trim()) return
    const column: Property = { id: uid(), name: name.trim(), type: 'text', width: 150 }
    onChange({ ...database, columns: [...database.columns, column] })
    setProperty(column.id)
  }
  function input(row: Entry, column: Property, inline = false) {
    const value = get(row, column.id)
    const label = inline ? `${get(row, nameId) || 'Entry'} ${column.name}` : column.name
    return column.type === 'status' ? <select aria-label={label} className={`status-cell status-${statuses.indexOf(value)}`} value={value} onChange={event => updateField(row.id, column.id, event.target.value)}>
      {value && !statuses.includes(value) && <option value={value}>{value}</option>}<option value="">—</option>{statuses.map(status => <option key={status}>{status}</option>)}
    </select> : <input type={column.type === 'date' ? 'date' : 'text'} aria-label={label} value={value} placeholder={column.id === nameId ? 'Untitled' : '—'} onChange={event => updateField(row.id, column.id, event.target.value)} />
  }
  const monthStart = (month.getDay() + 6) % 7
  const days = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i - monthStart + 1))
  const tile = (row: Entry) => <button className="database-card" key={row.id} onClick={() => setSelected(row.id)}>
    {mode === 'Gallery' && <span aria-hidden="true" className={`gallery-tile status-${statuses.indexOf(get(row, statusId))}`}><GalleryHorizontal size={21} /></span>}
    <strong>{get(row, nameId) || 'Untitled'}{alarmFor(row) && <Bell className="task-card-bell" size={13} aria-label="Alarm set" />}</strong>{get(row, 'subject') && <small>{get(row, 'subject')}</small>}
    <span>{get(row, 'priority')}{get(row, dateId) ? ` · ${get(row, dateId)}` : ''}</span>
  </button>
  return <div className="database-view">
    <div className="database-toolbar">
      <div className="view-tabs">{modes.map(({ name, Icon }) => <button key={name} className={mode === name ? 'view-active' : ''} onClick={() => { onViewChange({ mode: name }); setProperty(undefined) }}><Icon size={16} />{name}</button>)}</div>
      <div className="database-actions">
        <Button size="icon" className={filterOn ? 'control-selected' : ''} aria-label="Filter entries" title="Filter" onClick={() => setFilterOn(!filterOn)}><ListFilter size={17} /></Button>
        <Button size="icon" className={sortOn ? 'control-selected' : ''} aria-label="Sort entries" title="Sort" onClick={() => setSortOn(!sortOn)}><ArrowDownUp size={16} /></Button>
        <Button variant="primary" onClick={() => addRow()}><Plus size={15} /> New</Button>
      </div>
    </div>
    {filterOn && <div className="database-options"><select aria-label="Filter property" value={filterField} onChange={event => onViewChange({ filterField: event.target.value })}>{database.columns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</select><input aria-label="Filter contains" placeholder="Contains…" value={filter} onChange={event => onViewChange({ filter: event.target.value })} /><Button onClick={() => onViewChange({ filter: '' })}>Clear</Button></div>}
    {sortOn && <div className="database-options"><select aria-label="Sort property" value={sort?.id ?? ''} onChange={event => onViewChange({ sort: event.target.value ? { id: event.target.value, desc: false } : undefined })}><option value="">Manual order</option>{database.columns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</select>{sort && <Button onClick={() => onViewChange({ sort: { ...sort, desc: !sort.desc } })}>{sort.desc ? 'Descending' : 'Ascending'}</Button>}</div>}
    {mode === 'Table' && <>
      {property && (() => {
        const column = database.columns.find(item => item.id === property)
        if (!column) return null
        return <div className="database-options"><input aria-label="Property name" value={column.name} onChange={event => updateColumn(property, { name: event.target.value })} />
          <select aria-label="Property type" value={column.type} disabled={column.id === nameId} onChange={event => updateColumn(property, { type: event.target.value as Property['type'] })}><option value="text">Text</option><option value="status">Status</option><option value="date">Date</option></select>
          {column.id !== nameId && <Button className="danger" onClick={() => { onChange({ columns: database.columns.filter(item => item.id !== property), rows: database.rows.map(row => { const values = { ...row.values }; delete values[property]; return { ...row, values } }) }); onViewChange({ ...(filterField === property ? { filter: '', filterField: nameId } : {}), ...(sort?.id === property ? { sort: undefined } : {}) }); setProperty(undefined) }}><Trash2 size={15} /> Remove</Button>}
          <Button onClick={() => setProperty(undefined)}>Done</Button>
        </div>
      })()}
      <div className="table-scroll"><table className="data-table">
        <colgroup>{database.columns.map((column, index) => <Fragment key={column.id}>
          <col style={{ width: widths[column.id] ?? column.width }} />{index === 0 && alarmControls && <col style={{ width: 58 }} />}
        </Fragment>)}<col style={{ width: 49 }} /></colgroup>
        <thead><tr>{database.columns.map((column, index) => <Fragment key={column.id}><th><button onClick={() => setProperty(property === column.id ? undefined : column.id)}>{column.name}</button><div className="resize-grip" onPointerDown={event => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          const start = event.clientX
          const width = column.width
          const element = event.currentTarget
          let next = width
          element.onpointermove = move => { next = Math.max(88, width + move.clientX - start); setWidths({ [column.id]: next }) }
          const end = () => { element.onpointermove = null; element.onpointerup = null; element.onpointercancel = null; setWidths({}); if (next !== width) updateColumn(column.id, { width: next }) }
          element.onpointerup = end
          element.onpointercancel = end
        }} /></th>{index === 0 && alarmControls && <th className="task-alarm-column">Alarm</th>}</Fragment>)}<th><button title="Add property" aria-label="Add property" onClick={() => void addColumn()}><Plus size={16} /></button></th></tr></thead>
        <tbody>{rows.map(row => {
          const alarm = alarmFor(row)
          const name = get(row, nameId) || 'Untitled task'
          return <tr key={row.id}>{database.columns.map((column, index) => <Fragment key={column.id}>
            <td>{input(row, column, true)}</td>
            {index === 0 && alarmControls && <td><button className={`row-action task-alarm-button ${alarm ? 'task-alarm-active' : ''}`}
              disabled={taskComplete(row)} title={alarm ? describeAlarm(alarm.at) : 'Set an alarm'}
              aria-label={alarm ? `Edit alarm for ${name}` : `Set an alarm for ${name}`} onClick={() => setSelected(row.id)}><Bell size={15} /></button></td>}
          </Fragment>)}
          <td><button className="row-action" title="Entry options" aria-label="Entry options" onClick={() => setSelected(row.id)}><Ellipsis size={16} /></button></td></tr>
        })}</tbody>
      </table></div>
      <Button className="add-row" onClick={() => addRow()}><Plus size={16} /> New entry</Button>
    </>}
    {mode === 'Board' && <div className="board-view">{[...statuses, ...(rows.some(row => !statuses.includes(get(row, statusId))) ? ['No status'] : [])].map(status => {
      const items = rows.filter(row => status === 'No status' ? !statuses.includes(get(row, statusId)) : get(row, statusId) === status)
      return <section key={status} onDragOver={event => event.preventDefault()} onDrop={event => { const id = event.dataTransfer.getData('application/x-eduspace-row'); if (id && statusId) updateField(id, statusId, status === 'No status' ? '' : status) }}>
        <h3><span className={`status-cell status-${statuses.indexOf(status)}`}>{status}</span><small>{items.length}</small></h3>
        {items.map(row => <div key={row.id} draggable onDragStart={event => { event.dataTransfer.setData('application/x-eduspace-row', row.id) }}>{tile(row)}</div>)}
        <Button onClick={() => addRow(status === 'No status' ? '' : status)}><Plus size={15} /> New entry</Button>
      </section>
    })}</div>}
    {mode === 'Calendar' && <div className="calendar-view">
      <div className="calendar-title"><strong>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong><div><Button size="icon" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={17} /></Button><Button size="icon" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={17} /></Button></div></div>
      <div className="calendar-grid">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <div className="calendar-day-name" key={day}>{day}</div>)}
        {days.map(day => { const key = dateKey(day); return <div className={`calendar-cell ${day.getMonth() !== month.getMonth() ? 'different-month' : ''}`} key={key}><button className={key === today ? 'calendar-today' : ''} title={`Add entry for ${key}`} onClick={() => addRow('To do', key)}>{day.getDate()}</button>{rows.filter(row => get(row, dateId) === key).map(row => <button className="calendar-entry" key={row.id} onClick={() => setSelected(row.id)}>{get(row, nameId)}</button>)}</div> })}
      </div>
    </div>}
    {mode === 'Gallery' && <div className="gallery-view">{rows.map(tile)}<button className="database-card gallery-new" onClick={() => addRow()}><Plus size={18} /> New entry</button></div>}
    {visibleEntry && <div className="modal-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(undefined) }}><div className="modal-panel" role="dialog" aria-modal="true" aria-label="Edit entry" onKeyDown={event => { if (event.key === 'Escape') setSelected(undefined) }}>
      <h2>Edit entry</h2><div className="entry-fields">{database.columns.map(column => <label key={column.id}><span>{column.name}</span>{input(visibleEntry, column)}</label>)}</div>
      {alarmControls && <TaskAlarmEditor key={visibleEntry.id} alarm={alarmFor(visibleEntry)} date={get(visibleEntry, dateId)} completed={taskComplete(visibleEntry)} onSet={at => alarmControls.onSet(visibleEntry.id, at)} />}
      <div className="modal-actions"><Button className="danger" onClick={() => removeRow(visibleEntry.id)}><Trash2 size={15} /> Delete entry</Button><Button variant="primary" onClick={() => setSelected(undefined)}>Done</Button></div>
    </div></div>}
  </div>
}
