import { ChevronDown, ChevronRight, ChevronsUpDown, Ellipsis, HardDrive, House, Inbox, PanelLeftClose, Plus, Search, Settings2, Trash2 } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { PageIcon } from './icons'
import { visible, type Page, type Workspace } from './model'
import { Button } from './components/ui/button'

type Props = {
  state: Workspace
  active: string
  alarmCount: number
  onNavigate: (id: string) => void
  onSection: (name: string) => void
  onExpand: (id: string) => void
  onCreate: (parent?: string, section?: string) => void
  onMenu: (id: string, event: MouseEvent, anchored?: boolean) => void
  onWorkspace: (event: MouseEvent) => void
  onDrop: (id: string, parent: string | null, section: string) => void
  onToggle: () => void
}

export function Sidebar({ state, active, alarmCount, onNavigate, onSection, onExpand, onCreate, onMenu, onWorkspace, onDrop, onToggle }: Props) {
  const [over, setOver] = useState('')
  const available = state.pages.filter(page => visible(page, state.pages))
  function row(page: Page, depth = 0, shortcut = false) {
    const children = available.filter(child => child.parent === page.id)
    const open = state.expanded.includes(page.id)
    const selected = active === page.id && !shortcut
    const color = ['terminal', 'graduation', 'books', 'tasks'].includes(page.icon) ? 'tree-accent' : ''
    return <div key={page.id}>
      <div className={`tree-row ${selected ? 'tree-current' : ''} ${over === page.id ? 'tree-drop' : ''}`} style={{ paddingLeft: 7 + depth * 15 }}
        onContextMenu={event => onMenu(page.id, event)}
        onDragOver={event => { if (event.dataTransfer.types.includes('application/x-eduspace-page')) { event.preventDefault(); event.stopPropagation(); setOver(page.id) } }}
        onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver('') }}
        onDrop={event => {
          const source = event.dataTransfer.getData('application/x-eduspace-page')
          if (source) { event.preventDefault(); event.stopPropagation(); onDrop(source, page.id, page.section) }
          setOver('')
        }}>
        <div className={`tree-icon ${children.length && !shortcut ? 'tree-icon-expandable' : ''} ${color}`}>
          <span className="tree-icon-base"><PageIcon name={page.icon} size={16} /></span>
          {!!children.length && !shortcut && <button className={open ? 'tree-toggle tree-open' : 'tree-toggle'} title={open ? 'Collapse pages' : 'Expand pages'} aria-label={`${open ? 'Collapse' : 'Expand'} ${page.title}`} aria-expanded={open} onClick={() => onExpand(page.id)}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>}
        </div>
        <button draggable onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-eduspace-page', page.id) }} onDragEnd={() => setOver('')}
          aria-current={selected ? 'page' : undefined} className="tree-name" onClick={() => onNavigate(page.id)}>{page.title || 'Untitled'}</button>
        <div className="tree-actions"><button title="Page actions" aria-label={`Actions for ${page.title}`} onClick={event => onMenu(page.id, event, true)}><Ellipsis size={15} /></button><button title="Add nested page" aria-label={`Add page inside ${page.title}`} onClick={() => onCreate(page.id, page.section)}><Plus size={15} /></button></div>
      </div>
      {open && !shortcut && !!children.length && <div className="tree-children" style={{ '--tree-indent': `${depth * 15 + 16}px` } as React.CSSProperties}>{children.map(child => row(child, depth + 1))}</div>}
    </div>
  }
  return <aside className="sidebar" aria-label="Workspace navigation">
    <div className="workspace-head">
      <button className="workspace-picker" onClick={onWorkspace} aria-label="Workspace menu">
        <img className="app-logo" src="/redspace.png" alt="" />
        <span className="workspace-name"><strong>RedSpace</strong><small>Personal workspace</small></span>
        <ChevronsUpDown className="workspace-chevron" size={14} />
      </button>
      <Button size="icon" className="sidebar-collapse" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={onToggle}><PanelLeftClose size={16} /></Button>
    </div>
    <div className="quick-nav">
      <button onClick={() => onNavigate('search')}><Search /><span>Search</span><kbd>Ctrl P</kbd></button>
      <button className={active === 'home' ? 'quick-active' : ''} onClick={() => onNavigate('home')}><House /><span>Home</span></button>
      <button className={active === 'inbox' ? 'quick-active' : ''} onClick={() => onNavigate('inbox')}><Inbox /><span>Inbox</span>{alarmCount > 0 && <small className="inbox-alarm-count" aria-label={`${alarmCount} alarms due`}>{alarmCount}</small>}</button>
      <button className={active === 'settings' ? 'quick-active' : ''} onClick={() => onNavigate('settings')}><Settings2 /><span>Settings</span></button>
    </div>
    <div className="tree-scroll">
      {['Favorites', ...state.sections].map(section => {
        const favorites = section === 'Favorites'
        const children = available.filter(page => favorites ? page.favorite : page.section === section && !page.parent)
        const collapsed = state.collapsed.includes(section)
        return <section key={section} className="tree-section" onDragOver={event => {
          if (!favorites && event.dataTransfer.types.includes('application/x-eduspace-page')) event.preventDefault()
        }} onDrop={event => {
          const id = event.dataTransfer.getData('application/x-eduspace-page')
          if (id && !favorites) onDrop(id, null, section)
        }}>
          <div className="section-head">
            <button aria-expanded={!collapsed} onClick={() => onSection(section)}>{collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}{section}</button>
            {!favorites && <button title={`New page in ${section}`} aria-label={`New page in ${section}`} onClick={() => onCreate(undefined, section)}><Plus size={15} /></button>}
          </div>
          {!collapsed && (children.length ? children.map(page => row(page, 0, favorites)) : <span className="tree-empty">{favorites ? 'Star a page to add it here' : 'No pages yet'}</span>)}
        </section>
      })}
    </div>
    <div className="sidebar-bottom">
      <button className={`trash-link ${active === 'trash' ? 'quick-active' : ''}`} onClick={() => onNavigate('trash')}><Trash2 size={16} /> Trash</button>
      <Button variant="primary" className="new-page" onClick={() => onCreate()}><Plus size={17} /><span>New page</span><kbd>Ctrl N</kbd></Button>
      <div className="local-note"><HardDrive size={12} /> Local workspace</div>
    </div>
  </aside>
}
