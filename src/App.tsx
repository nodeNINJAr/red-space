import type { JSONContent } from '@tiptap/core'
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, Clock3,
  Copy, Ellipsis, FilePlus, FileText, FolderPlus, HardDrive, History, House, ImagePlus, Inbox, Info, Link2, ListTodo, Moon,
  PanelLeftOpen, PanelRight, Pencil, Plus, Search, Settings2, Smile, Star, Sun, Tags, Trash2, X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type MouseEvent, type ReactNode } from 'react'
import { BlockEditor } from './BlockEditor'
import { DatabaseView } from './DatabaseView'
import { Sidebar } from './Sidebar'
import { TaskAlarmBanner, TaskAlarmInbox } from './TaskAlarmAlerts'
import { activeTaskAlarms, alarmsForTasks, snoozeMinutes, updateTaskAlarm, type TaskAlarmItem } from './task-alarms'
import { importMarkdown } from './markdown'
import { Button } from './components/ui/button'
import { iconChoices, PageIcon } from './icons'
import {
  backupIntervals, dateKey, doc, heading, journalDocument, linksTo, newPage, p, pageLink, parsePageLink, starterDatabase, subtree, uid, visible,
  type Database, type Page, type PageKind, type Revision, type Workspace,
} from './model'
import {
  assetSource, copyText, download, exportMarkdown, finishClose, getHistory, importAttachment, isDesktop, listenDesktop, loadWorkspace, pickAttachment, resolveAsset, restoreBackup, saveBackup, saveWorkspace, searchPages,
} from './storage'

type Popup = { kind: 'page' | 'workspace' | 'icon' | 'cover' | 'panels'; x: number; y: number; id?: string }
type Modal =
  | { kind: 'input'; title: string; value: string; placeholder?: string; resolve: (value: string | null) => void }
  | { kind: 'pick'; title: string; resolve: (page: Page | null) => void; exclude: Set<string>; root?: Page }
  | { kind: 'search' | 'commands'; title: string }
type Panel = 'Page information' | 'Backlinks' | 'Related pages' | 'Page history'
const panelOptions: { label: Panel; Icon: typeof Info }[] = [{ label: 'Page information', Icon: Info }, { label: 'Backlinks', Icon: Link2 }, { label: 'Related pages', Icon: BookOpen }, { label: 'Page history', Icon: History }]
const systemNames: Record<string, string> = { home: 'Home', settings: 'Settings', trash: 'Trash', inbox: 'Inbox' }
const blankDatabase = starterDatabase()

function Cover({ value }: { value: string }) {
  const [source, setSource] = useState(assetSource(value))
  useEffect(() => {
    let active = true
    setSource(assetSource(value))
    void resolveAsset(value).then(url => { if (active) setSource(url) }).catch(() => { if (active) setSource('') })
    return () => { active = false }
  }, [value])
  return source ? <img src={source} alt={value === 'terrain' ? 'Topographic study cover' : 'Page cover'} /> : null
}

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const state = useRef<Workspace>()
  const [failure, setFailure] = useState('')
  const [saveStatus, setSaveStatus] = useState('Saved locally')
  const pending = useRef<number>()
  const pipeline = useRef<Promise<void>>(Promise.resolve())
  const [panel, setPanel] = useState<Panel>()
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [popup, setPopup] = useState<Popup>()
  const [modal, setModal] = useState<Modal>()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<string[]>()
  const [choice, setChoice] = useState(0)
  const [toast, setToast] = useState('')
  const [requestedTask, setRequestedTask] = useState<{ id: string }>()
  const [, setAlarmTick] = useState(0)
  const toastTimer = useRef<number>()
  const [blockTarget, setBlockTarget] = useState<string>()
  const [resetKey, setResetKey] = useState(0)
  const [collapsedProperties, setCollapsedProperties] = useState(false)
  const pageTitle = useRef<HTMLTextAreaElement>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const importInput = useRef<HTMLInputElement>(null)
  const restoreInput = useRef<HTMLInputElement>(null)
  const [restoring, setRestoring] = useState(false)
  const restoreBusy = useRef(false)
  const visit = useRef<{ stack: string[]; position: number }>({ stack: [], position: 0 })
  const scroller = useRef<HTMLDivElement>(null)
  const nativeAction = useRef<(action: string) => void>(() => {})

  function notify(message: string) {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3300)
  }
  function initialize() {
    setFailure('')
    void loadWorkspace().then(value => {
      state.current = value
      visit.current = { stack: [value.current], position: 0 }
      setWorkspace(value)
    }).catch(error => setFailure(String(error)))
  }
  useEffect(initialize, [])
  useEffect(() => {
    const listener = listenDesktop(action => nativeAction.current(action))
    const notice = (event: Event) => notify(String((event as CustomEvent).detail))
    window.addEventListener('eduspace-notice', notice)
    return () => { void listener?.then(dispose => dispose()); window.removeEventListener('eduspace-notice', notice) }
  }, [])
  useEffect(() => { if (workspace) document.documentElement.dataset.theme = workspace.theme }, [workspace?.theme])
  const alarms = workspace ? activeTaskAlarms(workspace) : []
  const nextAlarmAt = alarms.find(alarm => alarm.at > Date.now())?.at
  useEffect(() => {
    if (nextAlarmAt === undefined) return
    const refresh = () => setAlarmTick(value => value + 1)
    let timer: number
    const schedule = () => {
      const remaining = nextAlarmAt - Date.now()
      timer = window.setTimeout(() => {
        refresh()
        if (Date.now() < nextAlarmAt) schedule()
      }, Math.min(30_000, Math.max(0, remaining)))
    }
    schedule()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [nextAlarmAt])
  useEffect(() => { scroller.current?.scrollTo(0, 0); setCollapsedProperties(false) }, [workspace?.current])
  const activeTitle = workspace?.pages.find(page => page.id === workspace.current)?.title
  useEffect(() => {
    const element = pageTitle.current
    if (!element || CSS.supports('field-sizing', 'content')) return
    function resize() {
      if (!element) return
      element.style.height = 'auto'
      element.style.height = `${element.scrollHeight}px`
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [activeTitle, workspace?.sidebar])
  useEffect(() => {
    if (panel !== 'Page history' || !workspace?.current) return
    let live = true
    setRevisions([])
    void getHistory(workspace.current).then(items => { if (live) setRevisions(items) }).catch(error => notify(String(error)))
    return () => { live = false }
  }, [panel, workspace?.current, saveStatus])
  useEffect(() => {
    setChoice(0)
    setResults(undefined)
    if (modal?.kind !== 'search' || !query.trim() || !state.current) return
    const source = state.current
    let live = true
    const timer = setTimeout(() => { void searchPages(query, source).then(ids => { if (live) setResults(ids) }).catch(error => notify(String(error))) }, 90)
    return () => { live = false; clearTimeout(timer) }
  }, [query, modal?.kind])

  function flush(): Promise<void> {
    clearTimeout(pending.current)
    const current = state.current
    if (!current) return Promise.resolve()
    const saving = pipeline.current.catch(() => {}).then(() => saveWorkspace(current))
    pipeline.current = saving
    void saving.then(() => { if (current === state.current) setSaveStatus('Saved locally') }).catch(error => {
      setSaveStatus('Could not save')
      notify(String(error))
    })
    return saving
  }
  function update(change: (current: Workspace) => Workspace) {
    if (!state.current || restoreBusy.current) return
    const next = change(state.current)
    if (next === state.current) return
    state.current = next
    setWorkspace(next)
    setSaveStatus('Saving…')
    clearTimeout(pending.current)
    if (isDesktop) pending.current = window.setTimeout(() => { void flush().catch(() => {}) }, 320)
    else void flush().catch(() => {})
  }
  function edit(id: string, patch: Partial<Page>) {
    update(current => ({ ...current, pages: current.pages.map(page => page.id === id ? { ...page, ...patch, updated: Date.now() } : page) }))
  }
  function navigate(id: string, block?: string, record = true) {
    const current = state.current
    if (!current) return
    if (id === 'search') {
      void flush().catch(() => {})
      openModal({ kind: 'search', title: 'Search workspace' })
      return
    }
    const page = current.pages.find(item => item.id === id)
    if (!systemNames[id] && (!page || !visible(page, current.pages))) { notify('This page is unavailable'); return }
    if (record && id !== current.current) {
      const stack = [...visit.current.stack.slice(0, visit.current.position + 1), id]
      visit.current = { stack, position: stack.length - 1 }
    }
    setBlockTarget(block)
    setRequestedTask(undefined)
    setPopup(undefined)
    update(value => {
      const expanded = new Set(value.expanded)
      let ancestor = page?.parent
      const visited = new Set<string>()
      while (ancestor && !visited.has(ancestor)) {
        expanded.add(ancestor)
        visited.add(ancestor)
        ancestor = value.pages.find(item => item.id === ancestor)?.parent
      }
      return { ...value, current: id, expanded: [...expanded], sidebar: innerWidth <= 570 ? false : value.sidebar }
    })
  }
  function goHistory(step: number) {
    const history = visit.current
    const index = history.position + step
    if (index < 0 || index >= history.stack.length) return
    history.position = index
    navigate(history.stack[index], undefined, false)
  }
  function openModal(value: Modal) {
    setPopup(undefined)
    setQuery('')
    setChoice(0)
    setModal(value)
  }
  function ask(title: string, value = '', placeholder?: string) {
    return new Promise<string | null>(resolve => openModal({ kind: 'input', title, value, placeholder, resolve }))
  }
  function pick(title: string, exclude = new Set<string>(), root?: Page) {
    return new Promise<Page | null>(resolve => openModal({ kind: 'pick', title, exclude, root, resolve }))
  }
  function closeModal(value?: string | Page) {
    const current = modal
    setModal(undefined)
    if (current?.kind === 'input') current.resolve(typeof value === 'string' ? value : null)
    if (current?.kind === 'pick') current.resolve(typeof value === 'object' ? value : null)
  }
  function create(parent?: string, section?: string, kind: PageKind = 'note', fields?: Partial<Page>, focus = true) {
    const page = newPage({ parent: parent ?? null, section: section ?? 'Private', kind, icon: kind === 'folder' ? 'folder' : kind === 'database' ? 'tasks' : kind === 'journal' ? 'journal' : 'file', ...fields })
    update(current => ({ ...current, pages: [...current.pages, page], expanded: parent ? [...new Set([...current.expanded, parent])] : current.expanded,
      collapsed: current.collapsed.filter(item => item !== page.section),
      databases: kind === 'database' ? { ...current.databases, [page.id]: starterDatabase() } : current.databases,
    }))
    navigate(page.id)
    if (focus) requestAnimationFrame(() => { pageTitle.current?.focus(); pageTitle.current?.select() })
    return page
  }
  function move(id: string, parent: string | null, section: string) {
    const current = state.current
    if (!current) return
    const moving = subtree(current.pages, id)
    if (parent && moving.has(parent)) { notify('A page cannot contain itself or its ancestors'); return }
    update(value => ({
      ...value, pages: value.pages.map(page => moving.has(page.id) ? { ...page, section, ...(page.id === id ? { parent, updated: Date.now() } : {}) } : page),
      expanded: parent ? [...new Set([...value.expanded, parent])] : value.expanded, collapsed: value.collapsed.filter(item => item !== section),
    }))
    notify('Page moved')
  }
  function duplicate(page: Page) {
    const current = state.current
    if (!current) return
    const members = subtree(current.pages, page.id)
    const ids = new Map([...members].map(id => [id, uid()]))
    const copyLinks = (node: JSONContent): JSONContent => ({
      ...node,
      ...(node.content ? { content: node.content.map(copyLinks) } : {}),
      ...(node.marks ? { marks: node.marks.map(mark => {
        const target = mark.type === 'link' ? parsePageLink(String(mark.attrs?.href ?? '')) : null
        const duplicateId = target && ids.get(target.id)
        return duplicateId ? { ...mark, attrs: { ...mark.attrs, href: pageLink(duplicateId, target.block) } } : mark
      }) } : {}),
    })
    update(value => ({ ...value, pages: [...value.pages, ...value.pages.filter(item => members.has(item.id)).map(item => ({
      ...item, id: ids.get(item.id)!, parent: item.parent ? ids.get(item.parent) ?? item.parent : null, title: item.id === page.id ? `${item.title} copy` : item.title,
      favorite: false, updated: Date.now(), content: copyLinks(item.content),
    }))], databases: { ...value.databases, ...Object.fromEntries(Object.entries(value.databases).filter(([id]) => members.has(id)).map(([id, database]) => [ids.get(id), database])) } }))
    navigate(ids.get(page.id)!)
    notify('Page duplicated')
  }
  function remove(page: Page, reason: Page['removed']) {
    edit(page.id, { removed: reason })
    if (reason && state.current && subtree(state.current.pages, page.id).has(state.current.current)) {
      const parent = state.current.pages.find(item => item.id === page.parent)
      navigate(parent && visible(parent, state.current.pages) ? parent.id : 'home')
    }
    notify(reason === 'archive' ? 'Page archived' : reason === 'trash' ? 'Page moved to Trash' : 'Page restored')
  }
  function popupAt(kind: Popup['kind'], event: MouseEvent, id?: string, anchor = true) {
    event.preventDefault()
    const box = event.currentTarget.getBoundingClientRect()
    setPopup(popup?.kind === kind && popup.id === id ? undefined : {
      kind, id, x: Math.max(8, Math.min(anchor ? box.left : event.clientX, innerWidth - 230)), y: Math.max(8, Math.min(anchor ? box.bottom + 4 : event.clientY, innerHeight - 365)),
    })
  }
  function action(name: string) {
    if (restoreBusy.current) return
    const current = state.current
    const active = current?.pages.find(item => item.id === current.current)
    if (name === 'new-page') create()
    if (name === 'new-folder') create(undefined, undefined, 'folder')
    if (name === 'search') navigate('search')
    if (name === 'commands') openModal({ kind: 'commands', title: 'Workspace commands' })
    if (name === 'save') void flush().catch(() => {})
    if (name === 'close') void flush().then(finishClose).catch(() => {})
    if (name === 'toggle-sidebar') update(value => ({ ...value, sidebar: !value.sidebar }))
    if (name === 'settings') navigate('settings')
    if (name === 'export' && active) exportPage(active)
    if (name === 'backup') void backup()
  }
  nativeAction.current = action
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const name = key === 'n' ? event.shiftKey ? 'new-folder' : 'new-page' : key === 'p' ? event.shiftKey ? 'commands' : 'search' : key === 's' ? 'save' : key === '\\' ? 'toggle-sidebar' : ''
      if (name) { event.preventDefault(); if (!event.repeat) nativeAction.current(name) }
    }
    const hide = () => { if (document.visibilityState === 'hidden') void nativeAction.current('save') }
    window.addEventListener('keydown', handle)
    document.addEventListener('visibilitychange', hide)
    return () => { window.removeEventListener('keydown', handle); document.removeEventListener('visibilitychange', hide) }
  }, [])
  useEffect(() => {
    if (!popup) return
    const close = (event: PointerEvent) => { if (!(event.target as Element).closest('.popup, .workspace-picker')) setPopup(undefined) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPopup(undefined) }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', escape) }
  }, [popup])

  function exportPage(page: Page) {
    void exportMarkdown(page).then(saved => { if (saved) notify('Page exported') }).catch(error => notify(String(error)))
  }
  async function backup() {
    try {
      await flush()
      if (isDesktop) { if (await saveBackup()) notify('Backup saved') }
      else if (state.current) { download(`RedSpace-${dateKey()}.json`, JSON.stringify(state.current, null, 2), 'application/json'); notify('Backup downloaded') }
    } catch (error) { notify(String(error)) }
  }
  function applyRestore(value: Workspace) {
    state.current = value
    visit.current = { stack: [value.current], position: 0 }
    setWorkspace(value)
    setResetKey(key => key + 1)
    setRequestedTask(undefined)
    setSaveStatus('Saved locally')
    setPanel(undefined)
    notify('Workspace restored')
  }
  async function restore() {
    if (!isDesktop) { restoreInput.current?.click(); return }
    if (restoreBusy.current) return
    restoreBusy.current = true
    setRestoring(true)
    try { await flush(); const data = await restoreBackup(); if (data) applyRestore(data) }
    catch (error) { notify(String(error)) }
    finally { restoreBusy.current = false; setRestoring(false) }
  }

  if (!workspace) return <div className="loading-screen"><img className="app-logo" src="/redspace.png" alt="" /><strong>RedSpace</strong>{failure ? <><small>{failure}</small><Button onClick={initialize}>Try again</Button></> : <small>Opening workspace…</small>}</div>
  const active = workspace.pages.find(page => page.id === workspace.current)
  const openPage = active && visible(active, workspace.pages) ? active : undefined
  const contextPage = workspace.pages.find(page => page.id === popup?.id)
  const available = workspace.pages.filter(page => visible(page, workspace.pages))
  const trail: Page[] = []
  let ancestor = openPage?.parent
  while (ancestor) {
    const parent = available.find(item => item.id === ancestor)
    if (!parent || trail.some(item => item.id === parent.id)) break
    trail.unshift(parent)
    ancestor = parent.parent
  }
  const children = available.filter(page => page.parent === openPage?.id)
  const showProperties = !!openPage && (openPage.properties ?? (openPage.kind === 'subject' || !!(openPage.status || openPage.subject || openPage.tags)))
  const dbKey = openPage?.id === 'today' || openPage?.id === 'upcoming' ? 'all-tasks' : openPage?.id ?? ''
  const taskRows = workspace.databases['all-tasks']?.rows ?? []
  const now = Date.now()
  const dueAlarms = alarms.filter(alarm => alarm.at <= now)
  const dueTasks = taskRows.filter(row => row.values.date && row.values.date <= dateKey() && row.values.status !== 'Done')
  function setAlarm(taskId: string, at: number | null, expectedId?: string) {
    const previous = state.current
    update(current => updateTaskAlarm(current, taskId, at, expectedId))
    if (previous !== state.current && isDesktop) void flush().catch(() => {})
  }
  function openTask(id: string) {
    const current = state.current
    const taskPage = current?.pages.find(page => page.id === 'all-tasks')
    if (!current || !taskPage || !visible(taskPage, current.pages)) return
    if (modal) closeModal()
    navigate('all-tasks')
    setRequestedTask({ id })
  }
  const alarmActions = {
    onOpen: openTask,
    onSnooze: (alarm: TaskAlarmItem) => setAlarm(alarm.taskId, Date.now() + snoozeMinutes * 60_000, alarm.id),
    onDismiss: (alarm: TaskAlarmItem) => setAlarm(alarm.taskId, null, alarm.id),
  }
  const commandItems = [
    { label: 'New page', Icon: FilePlus, run: () => create() },
    { label: 'New folder', Icon: FolderPlus, run: () => create(undefined, undefined, 'folder') },
    { label: 'New database', Icon: ListTodo, run: () => create(undefined, undefined, 'database') },
    { label: 'Search workspace', Icon: Search, run: () => navigate('search') },
    { label: 'Toggle sidebar', Icon: PanelLeftOpen, run: () => action('toggle-sidebar') },
    { label: 'Switch theme', Icon: Moon, run: () => update(value => ({ ...value, theme: value.theme === 'light' ? 'dark' : 'light' })) },
    { label: 'Save now', Icon: Check, run: () => action('save') },
    { label: 'Create backup', Icon: HardDrive, run: () => void backup() },
  ].filter(command => command.label.toLowerCase().includes(query.toLowerCase()))
  const searchResults = (modal?.kind === 'pick'
    ? [...(modal.root ? [modal.root] : []), ...available.filter(page => !modal.exclude.has(page.id))].filter(page => page.title.toLowerCase().includes(query.toLowerCase().trim()))
    : query.trim() ? (results ?? []).flatMap(id => available.find(page => page.id === id) ?? []) : [...available].sort((a, b) => b.updated - a.updated)).slice(0, 65)

  function popupButton(Icon: typeof Info, label: string, run: () => void, danger = false) {
    return <button className={danger ? 'danger' : ''} onClick={() => { setPopup(undefined); run() }}><Icon size={16} />{label}</button>
  }
  function choose(index: number) {
    const target = modal?.kind === 'search' ? parsePageLink(query.trim()) : null
    if (target) {
      closeModal()
      navigate(target.id, target.block)
      return
    }
    if (modal?.kind === 'commands') { const command = commandItems[index]; if (command) { closeModal(); command.run() } }
    else if (searchResults[index]) {
      const page = searchResults[index]
      closeModal(page)
      if (modal?.kind === 'search') navigate(page.id)
    }
  }
  async function importPage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const parsed = importMarkdown(await file.text())
      create(openPage?.kind === 'folder' ? openPage.id : undefined, openPage?.section, 'note', { title: parsed.title || file.name.replace(/\.[^.]+$/, ''), content: parsed.content })
    } catch (error) { notify(String(error)) }
  }
  function coverActions() {
    if (!openPage) return null
    return <button className="cover-control" onClick={event => popupAt('cover', event, openPage.id)}><ImagePlus size={15} /> {openPage.cover ? 'Change cover' : 'Add cover'}</button>
  }
  function journal() {
    const now = new Date()
    const id = `journal-${dateKey(now)}`
    const existing = workspace?.pages.find(item => item.id === id)
    if (existing && state.current && visible(existing, state.current.pages)) { navigate(id); return }
    if (existing) { remove(existing, ''); navigate(id); return }
    create('study-journal', 'Learning', 'journal', { id, title: now.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }), content: journalDocument() }, false)
  }
  const pageList = (items: Page[], fallback: string) => items.length ? <div className="document-list">{items.map(item => <button key={item.id} onClick={() => navigate(item.id)}><span className="document-list-icon"><PageIcon name={item.icon} /></span><span>{item.title || 'Untitled'}</span><ChevronRight size={15} /></button>)}</div> : <p className="quiet-text">{fallback}</p>

  return <div className={`application ${workspace.sidebar ? '' : 'sidebar-hidden'}`}>
    {workspace.sidebar && <Sidebar state={workspace} active={workspace.current} alarmCount={dueAlarms.length} onNavigate={navigate}
      onSection={section => update(value => ({ ...value, collapsed: value.collapsed.includes(section) ? value.collapsed.filter(item => item !== section) : [...value.collapsed, section] }))}
      onExpand={id => update(value => ({ ...value, expanded: value.expanded.includes(id) ? value.expanded.filter(item => item !== id) : [...value.expanded, id] }))}
      onCreate={create} onMenu={(id, event, anchored) => popupAt('page', event, id, anchored ?? false)} onWorkspace={event => popupAt('workspace', event)} onDrop={move} onToggle={() => action('toggle-sidebar')} />}
    <div className="workspace-main">
      <header className="topbar">
        <div className="topbar-left">
          {!workspace.sidebar && <Button size="icon" title="Show sidebar" aria-label="Show sidebar" onClick={() => action('toggle-sidebar')}><PanelLeftOpen size={18} /></Button>}
          <div className="nav-arrows"><Button size="icon" aria-label="Go back" title="Go back" disabled={visit.current.position === 0} onClick={() => goHistory(-1)}><ArrowLeft size={16} /></Button><Button size="icon" aria-label="Go forward" title="Go forward" disabled={visit.current.position >= visit.current.stack.length - 1} onClick={() => goHistory(1)}><ArrowRight size={16} /></Button></div>
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <button title="Home" aria-label="Home" onClick={() => navigate('home')}><House size={15} /></button>
            {trail.map(item => <span key={item.id}><ChevronRight size={13} /><button onClick={() => navigate(item.id)}>{item.title || 'Untitled'}</button></span>)}
            {openPage ? <span><ChevronRight size={13} /><strong>{openPage.title || 'Untitled'}</strong></span> : workspace.current !== 'home' && <span><ChevronRight size={13} /><strong>{systemNames[workspace.current]}</strong></span>}
          </nav>
        </div>
        <div className="topbar-actions">
          <span className="save-indicator" role="status">{saveStatus === 'Saved locally' && <Check size={15} />}{saveStatus}</span>
          {openPage && <>
            <div className="topbar-divider" />
            <Button size="icon" className={openPage.favorite ? 'favorite-active' : ''} title={openPage.favorite ? 'Remove from favorites' : 'Add to favorites'} aria-label="Favorite page" aria-pressed={openPage.favorite} onClick={() => edit(openPage.id, { favorite: !openPage.favorite })}><Star size={18} /></Button>
            <Button size="icon" className={panel ? 'control-selected' : ''} title="Page panels" aria-label="Page panels" onClick={event => popupAt('panels', event, openPage.id)}><PanelRight size={17} /></Button>
            <Button size="icon" title="More page options" aria-label="More page options" onClick={event => popupAt('page', event, openPage.id)}><Ellipsis size={19} /></Button>
          </>}
        </div>
      </header>
      <div className="workspace-body">
        <main className="workspace-scroll" ref={scroller}>
          {openPage ? <>
            {openPage.cover && <div className="document-cover"><Cover value={openPage.cover} />{coverActions()}</div>}
            <article className={`document ${openPage.cover ? 'has-cover' : ''} ${openPage.kind === 'database' ? 'wide-document' : ''}`} key={openPage.id}>
              <div className="document-head">
                <div className="document-icon-row"><button className="document-icon" title="Change page icon" aria-label="Change page icon" onClick={event => popupAt('icon', event, openPage.id)}><PageIcon name={openPage.icon} size={35} /></button>{!openPage.cover && coverActions()}</div>
                <textarea ref={pageTitle} className="document-title" rows={1} aria-label="Page title" value={openPage.title} placeholder="Untitled" onChange={event => edit(openPage.id, { title: event.target.value.replace(/\n/g, '') })} onKeyDown={event => {
                  if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); scroller.current?.querySelector<HTMLElement>('.writing')?.focus() }
                }} />
                {showProperties && <div className="properties">
                  <button className="properties-toggle" aria-expanded={!collapsedProperties} onClick={() => setCollapsedProperties(!collapsedProperties)}>{collapsedProperties ? <ChevronRight size={13} /> : <ChevronDown size={13} />} Properties</button>
                  {!collapsedProperties && <div className="property-fields">
                    <label><span><Clock3 size={15} /> Status</span><select aria-label="Status" className={openPage.status ? 'status-badge' : ''} value={openPage.status} onChange={event => edit(openPage.id, { status: event.target.value })}><option value="">Empty</option>{['Not started', 'Learning', 'Reviewing', 'Complete'].map(status => <option key={status}>{status}</option>)}{openPage.status && !['Not started', 'Learning', 'Reviewing', 'Complete'].includes(openPage.status) && <option>{openPage.status}</option>}</select></label>
                    <label><span><BookOpen size={15} /> Subject</span><input aria-label="Subject" placeholder="Empty" value={openPage.subject} onChange={event => edit(openPage.id, { subject: event.target.value })} /></label>
                    <label><span><Tags size={15} /> Tags</span><div className="tag-input"><div aria-hidden="true" className="tag-chips">{openPage.tags.split(',').map(tag => tag.trim()).filter(Boolean).map((tag, index) => <span key={index}>{tag}</span>)}</div><input aria-label="Tags" placeholder="Empty" value={openPage.tags} onChange={event => edit(openPage.id, { tags: event.target.value })} /></div></label>
                  </div>}
                </div>}
              </div>
              {openPage.kind === 'database' ? <DatabaseView key={openPage.id} database={workspace.databases[dbKey] ?? blankDatabase} filterDate={openPage.id === 'today' || openPage.id === 'upcoming' ? openPage.id : undefined} ask={ask}
                view={workspace.databaseViews?.[openPage.id] ?? {}}
                openEntryRequest={dbKey === 'all-tasks' ? requestedTask : undefined}
                alarmControls={dbKey === 'all-tasks' ? { alarms: workspace.taskAlarms ?? {}, onSet: setAlarm } : undefined}
                onViewChange={patch => update(current => ({ ...current, databaseViews: { ...current.databaseViews, [openPage.id]: { ...current.databaseViews?.[openPage.id], ...patch } } }))}
                onChange={(value: Database) => update(current => ({
                  ...current, databases: { ...current.databases, [dbKey]: value },
                  taskAlarms: dbKey === 'all-tasks' ? alarmsForTasks(current.taskAlarms, value) : current.taskAlarms,
                  pages: current.pages.map(page => page.id === dbKey ? { ...page, updated: Date.now() } : page),
                }))} />
                : <>
                  {openPage.id === 'study-journal' && <div className="page-tools"><Button variant="primary" onClick={journal}><Plus size={16} /> Today’s journal</Button></div>}
                  {openPage.id === 'subjects' && <div className="page-tools"><Button variant="outline" onClick={() => create(openPage.id, openPage.section, 'subject', { icon: 'graduation', title: 'New subject', content: doc(heading('Notes'), p(), heading('Topics'), p(), heading('Resources'), p(), heading('Tasks'), p()) })}><Plus size={16} /> Add subject</Button><Button onClick={() => navigate('operating-systems')}><BookOpen size={16} /> Operating Systems</Button></div>}
                  {!!children.length && <div className="child-pages">{pageList(children, '')}</div>}
                  <BlockEditor page={openPage} resourceTools={openPage.kind === 'resources'} resetKey={resetKey} blockTarget={blockTarget} ask={ask} notify={notify} onNavigate={navigate} onPickPage={() => pick('Link to a page')}
                    onChange={content => edit(openPage.id, { content })}
                    onPickMoveDestination={() => pick('Move block to a page', new Set([openPage.id, ...workspace.pages.filter(page => page.kind === 'database').map(page => page.id)]))}
                    onMove={(destination, block, sourceDocument) => {
                      const current = state.current
                      const target = current?.pages.find(page => page.id === destination)
                      if (!current || !target || current.current !== openPage.id || restoreBusy.current || !visible(target, current.pages)) return false
                      const contents = target.content.content ?? []
                      const id = block.attrs?.blockId
                      const moved = { ...block, attrs: { ...block.attrs, blockId: !id || contents.some(node => node.attrs?.blockId === id) ? uid() : id } }
                      const updated = Date.now()
                      update(value => ({
                        ...value, pages: value.pages.map(item => item.id === openPage.id ? { ...item, updated, content: sourceDocument }
                          : item.id === destination ? { ...item, updated, content: doc(...contents, moved) } : item),
                      }))
                      notify('Block moved')
                      return true
                    }} />
                  {openPage.kind === 'subject' && <details className="subject-details">
                    <summary>Study details</summary>
                    <div className="subject-detail-row"><strong>Topics</strong><Button onClick={() => create(openPage.id, openPage.section)}><Plus size={15} /> Add topic</Button></div>
                    {pageList(children, 'No topic pages yet.')}
                    <div className="subject-detail-row"><strong>Resources</strong><Button onClick={() => navigate('resources')}><Link2 size={15} /> Open library</Button></div>
                    <div className="subject-detail-row"><strong>Study tasks</strong><Button onClick={() => {
                      const database = state.current?.databases['all-tasks'] ?? starterDatabase()
                      update(current => ({ ...current, databases: { ...current.databases, 'all-tasks': { ...database, rows: [...database.rows, { id: uid(), values: { name: `Study ${openPage.title}`, status: 'To do', subject: openPage.title } }] } } }))
                      navigate('all-tasks')
                    }}><Plus size={15} /> Add task</Button></div>
                    {taskRows.filter(row => row.values.subject === openPage.title).length > 0 && <div className="document-list">
                      {taskRows.filter(row => row.values.subject === openPage.title).map(row => <button key={row.id} onClick={() => navigate('all-tasks')}><ListTodo size={16} /><span>{row.values.name}</span><small>{row.values.status}</small></button>)}
                    </div>}
                  </details>}
                </>}
            </article>
          </> : <article className="document system-document">
            <span className="document-icon static-icon">{workspace.current === 'home' ? <House size={34} /> : workspace.current === 'trash' ? <Trash2 size={34} /> : workspace.current === 'inbox' ? <Inbox size={34} /> : <Settings2 size={34} />}</span>
            <h1>{systemNames[workspace.current] ?? 'Home'}</h1>
            {workspace.current === 'home' && <>
              <p className="system-intro">Pick up where you left off in your study workspace.</p>
              <div className="page-tools"><Button variant="primary" onClick={() => create()}><Plus size={16} /> New page</Button><Button variant="outline" onClick={journal}><CalendarDays size={16} /> Today’s journal</Button></div>
              <h2>Recently edited</h2>{pageList([...available].sort((a, b) => b.updated - a.updated).slice(0, 7), 'Your pages will appear here.')}
              <h2>Favorites</h2>{pageList(available.filter(page => page.favorite), 'Star a page to find it here.')}
            </>}
            {workspace.current === 'inbox' && <>
              <TaskAlarmInbox alarms={alarms} now={now} {...alarmActions} />
              <h2>Due or overdue tasks</h2>
              {dueTasks.length ? <div className="document-list">{dueTasks.map(row => <button key={row.id} onClick={() => openTask(row.id)}>
                <ListTodo size={17} /><span>{row.values.name}</span><small>{row.values.date}</small>
              </button>)}</div> : <p className="quiet-text">You’re all caught up.</p>}
            </>}
            {workspace.current === 'trash' && ['trash', 'archive'].map(reason => <section key={reason}><h2>{reason === 'trash' ? 'Deleted pages' : 'Archived pages'}</h2>
              {workspace.pages.some(page => page.removed === reason) ? <div className="trash-list">{workspace.pages.filter(page => page.removed === reason).map(page => <div key={page.id}><PageIcon name={page.icon} /><span>{page.title}</span><Button variant="outline" onClick={() => remove(page, '')}>Restore</Button></div>)}</div> : <p className="quiet-text">{reason === 'trash' ? 'Trash is empty.' : 'No archived pages.'}</p>}
            </section>)}
            {workspace.current === 'settings' && <>
              <h2>Appearance</h2><div className="setting-row"><div><strong>Theme</strong><small>Set the appearance of your workspace.</small></div><div className="theme-options">{(['light', 'dark'] as const).map(theme => <Button key={theme} variant="outline" className={workspace.theme === theme ? 'control-selected' : ''} aria-pressed={workspace.theme === theme} onClick={() => update(value => ({ ...value, theme }))}>{theme === 'light' ? <Sun size={16} /> : <Moon size={16} />}{theme === 'light' ? 'Light' : 'Dark'}</Button>)}</div></div>
              <h2>Sidebar sections</h2>
              {workspace.sections.map((section, index) => <div className="setting-row" key={section}><strong>{section}</strong><div className="setting-actions"><Button size="icon" title="Move section up" aria-label={`Move ${section} up`} disabled={index === 0} onClick={() => update(value => { const sections = [...value.sections]; [sections[index - 1], sections[index]] = [sections[index], sections[index - 1]]; return { ...value, sections } })}><ChevronRight size={16} style={{ transform: 'rotate(-90deg)' }} /></Button><Button variant="outline" onClick={() => void ask('Rename section', section).then(name => {
                if (!name?.trim() || workspace.sections.includes(name.trim()) || name.trim() === 'Favorites') return
                update(value => ({ ...value, sections: value.sections.map(item => item === section ? name.trim() : item), collapsed: value.collapsed.map(item => item === section ? name.trim() : item), pages: value.pages.map(item => item.section === section ? { ...item, section: name.trim() } : item) }))
              })}>Rename</Button></div></div>)}
              <Button onClick={() => void ask('Add sidebar section', '', 'Section name').then(name => {
                if (!name?.trim() || workspace.sections.includes(name.trim()) || name.trim() === 'Favorites') return
                update(value => ({ ...value, sections: [...value.sections, name.trim()] }))
              })}><Plus size={16} /> Add section</Button>
              <h2>Local data</h2>
              <div className="setting-row">
                <div>
                  <label htmlFor="backup-interval"><strong>Automatic backups</strong></label>
                  <small id="backup-interval-help">{isDesktop ? 'Saves a local backup while RedSpace is open. Missed backups run on reopening.' : 'Automatic backups run in the desktop app.'}</small>
                </div>
                <select id="backup-interval" className="setting-select" aria-describedby="backup-interval-help"
                  value={backupIntervals.find(option => option.days === workspace.automaticBackupDays)?.days ?? 1}
                  onChange={event => {
                    const option = backupIntervals.find(item => String(item.days) === event.target.value)
                    if (!option) return
                    update(value => ({ ...value, automaticBackupDays: option.days }))
                    if (isDesktop) void flush().catch(() => {})
                  }}>
                  {backupIntervals.map(option => <option key={option.days} value={option.days}>{option.label}</option>)}
                </select>
              </div>
              <div className="setting-row"><div><strong>Workspace backup</strong><small>{isDesktop ? 'Includes pages, databases, and attachments.' : 'Download the current workspace as JSON.'}</small></div><Button variant="outline" onClick={() => void backup()}><ArrowDownToLine size={16} /> Back up</Button></div>
              <div className="setting-row"><div><strong>Restore workspace</strong><small>Replace the workspace with a saved backup.</small></div><Button variant="outline" onClick={() => void restore()}>Choose backup</Button></div>
              <div className="setting-row"><div><strong>Import a document</strong><small>Open a Markdown or plain-text file as a page.</small></div><Button variant="outline" onClick={() => importInput.current?.click()}>Import file</Button></div>
              <h2>Keyboard shortcuts</h2><div className="shortcut-list">{[['New page', 'Ctrl N'], ['New folder', 'Ctrl Shift N'], ['Quick search', 'Ctrl P'], ['Command menu', 'Ctrl Shift P'], ['Save immediately', 'Ctrl S'], ['Bold', 'Ctrl B'], ['Italic', 'Ctrl I'], ['Insert link', 'Ctrl K'], ['Link to a page', 'Ctrl Shift K']].map(([label, key]) => <div key={key}><span>{label}</span><kbd>{key}</kbd></div>)}</div>
            </>}
          </article>}
        </main>
        {panel && openPage && <aside className="context-panel" aria-label={panel}>
          <div className="context-top"><strong>{panel}</strong><Button size="icon" title="Close panel" aria-label="Close panel" onClick={() => setPanel(undefined)}><X size={17} /></Button></div>
          {panel === 'Page information' && <><dl><dt>Last edited</dt><dd>{new Date(openPage.updated).toLocaleString()}</dd><dt>Type</dt><dd>{openPage.kind}</dd><dt>Location</dt><dd>{[openPage.section, ...trail.map(item => item.title)].join(' / ')}</dd></dl><Button variant="outline" onClick={() => void copyText(pageLink(openPage.id)).then(() => notify('Page link copied')).catch(() => notify('Clipboard unavailable'))}><Link2 size={15} /> Copy page link</Button></>}
          {panel === 'Backlinks' && pageList(available.filter(page => page.id !== openPage.id && linksTo(page.content, openPage.id)), 'No pages link here yet.')}
          {panel === 'Related pages' && pageList(available.filter(page => page.id !== openPage.id && (page.parent === openPage.id || (page.parent && page.parent === openPage.parent) || (openPage.subject && page.subject === openPage.subject) || linksTo(openPage.content, page.id))), 'No related pages yet.')}
          {panel === 'Page history' && (revisions.length ? <div className="revisions">{revisions.map(revision => <div key={revision.id}><span>{new Date(revision.changed).toLocaleString()}</span><Button variant="outline" onClick={() => {
            const { title, content, status, tags, subject } = revision.page
            edit(openPage.id, { title, content, status, tags, subject })
            setResetKey(key => key + 1)
            notify('Revision restored')
          }}>Restore</Button></div>)}</div> : <p className="quiet-text">Earlier versions appear after you edit this page.</p>)}
        </aside>}
      </div>
    </div>
    {popup && <div className="popup" style={{ left: popup.x, top: popup.y }}>
      {popup.kind === 'workspace' && <>
        <div className="menu-caption">RedSpace workspace</div>
        {popupButton(Settings2, 'Settings', () => navigate('settings'))}
        {popupButton(FolderPlus, 'New folder', () => create(undefined, undefined, 'folder'))}
        {popupButton(ListTodo, 'New database', () => create(undefined, undefined, 'database'))}
        {popupButton(FilePlus, 'Import document', () => importInput.current?.click())}
        {popupButton(CircleHelp, 'Workspace commands', () => action('commands'))}
      </>}
      {popup.kind === 'page' && contextPage && <>
        <div className="menu-caption">{contextPage.title || 'Untitled'}</div>
        {popupButton(Pencil, 'Rename', () => void ask('Rename page', contextPage.title).then(value => { if (value?.trim()) edit(contextPage.id, { title: value.trim() }) }))}
        {popupButton(Copy, 'Duplicate', () => duplicate(contextPage))}
        {popupButton(Star, contextPage.favorite ? 'Remove from favorites' : 'Add to favorites', () => edit(contextPage.id, { favorite: !contextPage.favorite }))}
        {popupButton(FolderPlus, 'Move to…', () => void pick('Move to a page', subtree(workspace.pages, contextPage.id), { ...contextPage, id: 'workspace-root', title: 'Move to top level', icon: 'folder' }).then(target => { if (target) move(contextPage.id, target.id === 'workspace-root' ? null : target.id, target.section) }))}
        {popupButton(Plus, 'New nested page', () => create(contextPage.id, contextPage.section))}
        {popupButton(Info, (contextPage.properties ?? (contextPage.kind === 'subject' || !!(contextPage.status || contextPage.subject || contextPage.tags))) ? 'Hide properties' : 'Show properties', () => {
          const shown = contextPage.properties ?? (contextPage.kind === 'subject' || !!(contextPage.status || contextPage.subject || contextPage.tags))
          edit(contextPage.id, { properties: !shown })
        })}
        {popupButton(ArrowDownToLine, 'Export Markdown', () => exportPage(contextPage))}
        <hr />
        {popupButton(Archive, 'Archive', () => remove(contextPage, 'archive'))}
        {popupButton(Trash2, 'Delete', () => remove(contextPage, 'trash'), true)}
      </>}
      {popup.kind === 'panels' && panelOptions.map(({ label, Icon }) => <div key={label}>{popupButton(Icon, label, () => setPanel(panel === label ? undefined : label))}</div>)}
      {popup.kind === 'icon' && contextPage && <><div className="menu-caption">Page icon</div><div className="icon-grid">{iconChoices.map(name => <button key={name} aria-label={name} onClick={() => { edit(contextPage.id, { icon: name }); setPopup(undefined) }}><PageIcon name={name} size={20} /></button>)}</div>
        {popupButton(Smile, 'Use an emoji…', () => void ask('Page emoji', '', '📚').then(icon => { if (icon?.trim()) edit(contextPage.id, { icon: [...icon.trim()].slice(0, 8).join('') }) }))}
      </>}
      {popup.kind === 'cover' && contextPage && <>
        {popupButton(ImagePlus, 'Import cover image', () => {
          if (isDesktop) void pickAttachment(true)?.then(asset => { if (asset) edit(contextPage.id, { cover: asset.source }) }).catch(error => notify(String(error)))
          else coverInput.current?.click()
        })}
        {popupButton(ImagePlus, 'Use topographic cover', () => edit(contextPage.id, { cover: 'terrain' }))}
        {contextPage.cover && popupButton(Trash2, 'Remove cover', () => edit(contextPage.id, { cover: '' }))}
      </>}
    </div>}
    {modal && <div className="modal-overlay" onMouseDown={event => { if (event.target === event.currentTarget) closeModal() }}>
      {modal.kind === 'input' ? <form className="modal-panel" role="dialog" aria-modal="true" aria-label={modal.title} onSubmit={event => { event.preventDefault(); closeModal(modal.value) }} onKeyDown={event => { if (event.key === 'Escape') closeModal() }}>
        <h2>{modal.title}</h2><input autoFocus aria-label={modal.title} placeholder={modal.placeholder} value={modal.value} onChange={event => setModal({ ...modal, value: event.target.value })} onFocus={event => event.currentTarget.select()} /><div className="modal-actions"><Button onClick={() => closeModal()}>Cancel</Button><Button variant="primary" type="submit">Save</Button></div>
      </form> : <div className="modal-panel search-panel" role="dialog" aria-modal="true" aria-label={modal.title} onKeyDown={event => {
        const count = modal.kind === 'commands' ? commandItems.length : searchResults.length
        if (event.key === 'Escape') closeModal()
        if (event.key === 'Enter') { event.preventDefault(); choose(choice) }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setChoice(value => {
          const next = count ? (value + (event.key === 'ArrowUp' ? -1 : 1) + count) % count : 0
          requestAnimationFrame(() => document.querySelector('.search-results .search-selected')?.scrollIntoView({ block: 'nearest' }))
          return next
        }) }
      }}>
        <div className="search-input"><Search size={21} /><input autoFocus aria-label={modal.title} placeholder={modal.title + '…'} value={query} onChange={event => setQuery(event.target.value)} /><Button onClick={() => closeModal()}><kbd>Esc</kbd></Button></div>
        <div className="search-results">
          <div className="menu-caption">{modal.kind === 'search' ? query.trim() ? 'Search results' : 'Recent pages' : modal.title}</div>
          {modal.kind === 'commands' ? commandItems.map(({ label, Icon }, index) => <button key={label} className={index === choice ? 'search-selected' : ''} onMouseEnter={() => setChoice(index)} onClick={() => choose(index)}><Icon size={17} />{label}</button>) :
            searchResults.map((page, index) => <button key={page.id} className={index === choice ? 'search-selected' : ''} onMouseEnter={() => setChoice(index)} onClick={() => choose(index)}><PageIcon name={page.icon} /><span>{page.title || 'Untitled'}</span><small>{available.find(item => item.id === page.parent)?.title ?? page.section}</small></button>)}
          {((modal.kind === 'commands' && !commandItems.length) || (modal.kind !== 'commands' && !searchResults.length)) && <div className="quiet-text search-empty">{modal.kind === 'search' && query.trim() && results === undefined ? 'Searching…' : 'No matches found.'}</div>}
        </div>
        <div className="search-footer"><span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> Open</span></div>
      </div>}
    </div>}
    {restoring && <div className="modal-overlay"><div className="modal-panel" role="status">Restoring workspace…</div></div>}
    {dueAlarms.length > 0 && <TaskAlarmBanner alarm={dueAlarms[0]} count={dueAlarms.length} {...alarmActions} />}
    {toast && <div className="toast" role="status">{toast}</div>}
    <input ref={coverInput} type="file" accept="image/*" hidden onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file && openPage) void importAttachment(file).then(cover => edit(openPage.id, { cover })).catch(error => notify(String(error)))
    }} />
    <input ref={importInput} type="file" accept=".md,.markdown,.txt,text/plain" hidden onChange={event => void importPage(event)} />
    <input ref={restoreInput} type="file" accept=".json,application/json" hidden onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void file.text().then(async raw => {
        const data = JSON.parse(raw) as Workspace
        if (!Array.isArray(data.pages) || !Array.isArray(data.sections) || !Array.isArray(data.expanded) || !Array.isArray(data.collapsed) || !data.databases || data.pages.some(page => !page.id || !page.content || typeof page.title !== 'string')) throw new Error('Choose a RedSpace workspace backup.')
        await flush()
        await saveWorkspace(data)
        applyRestore(data)
      }).catch(error => notify(String(error)))
    }} />
  </div>
}
