import { Extension, Node, type JSONContent } from '@tiptap/core'
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { ExternalLink, File, Link2, Video } from 'lucide-react'
import { useEffect, useState } from 'react'
import { p, textOf, uid } from './model'
import { Equation } from './Equation'
import { assetSource, openAttachment, openExternal, resolveAsset } from './storage'

export const blockTypes = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'toggle', 'blockquote', 'callout', 'image', 'video', 'attachment', 'bookmark', 'codeBlock', 'table', 'horizontalRule', 'equation', 'columns']

export const BlockIds = Extension.create({
  name: 'blockIds',
  addGlobalAttributes() {
    return [{
      types: blockTypes,
      attributes: { blockId: { default: null, parseHTML: element => element.dataset.blockId ?? null, renderHTML: attrs => attrs.blockId ? { 'data-block-id': attrs.blockId } : {} } },
    }]
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(transactions, _previous, state) {
        if (!transactions.some(transaction => transaction.docChanged)) return null
        const transaction = state.tr
        const seen = new Set<string>()
        state.doc.forEach((node, position) => {
          const id = node.attrs.blockId as string | null
          if (!blockTypes.includes(node.type.name)) return
          if (!id || seen.has(id)) transaction.setNodeMarkup(position, undefined, { ...node.attrs, blockId: uid() })
          else seen.add(id)
        })
        return transaction.docChanged ? transaction : null
      },
    })]
  },
})

export const TaskList = Node.create({
  name: 'taskList', group: 'block list', content: 'taskItem+', parseHTML: () => [{ tag: 'ul[data-tasks]' }],
  renderHTML: ({ HTMLAttributes }) => ['ul', { ...HTMLAttributes, 'data-tasks': '' }, 0],
})

export const TaskItem = Node.create({
  name: 'taskItem', content: 'paragraph block*', defining: true,
  addAttributes: () => ({ checked: { default: false, parseHTML: element => element.dataset.checked === 'true' } }),
  parseHTML: () => [{ tag: 'li[data-checked]', contentElement: 'div' }],
  renderHTML: ({ node }) => ['li', { 'data-checked': String(node.attrs.checked) }, ['input', { type: 'checkbox', ...(node.attrs.checked ? { checked: 'checked' } : {}) }], ['div', 0]],
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('li')
      const control = document.createElement('input')
      control.type = 'checkbox'
      control.contentEditable = 'false'
      control.setAttribute('aria-label', 'Complete to-do')
      const contentDOM = document.createElement('div')
      dom.append(control, contentDOM)
      const apply = (checked: boolean) => {
        dom.dataset.checked = String(checked)
        control.checked = checked
      }
      apply(node.attrs.checked)
      control.addEventListener('change', () => {
        const position = getPos()
        if (typeof position === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { checked: control.checked }))
      })
      return {
        dom, contentDOM,
        stopEvent: event => event.target === control,
        ignoreMutation: event => event.target === control || event.target === dom,
        update: next => {
          if (next.type.name !== 'taskItem') return false
          apply(next.attrs.checked)
          return true
        },
      }
    }
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem('taskItem'),
      Tab: () => this.editor.commands.sinkListItem('taskItem'),
      'Shift-Tab': () => this.editor.commands.liftListItem('taskItem'),
    }
  },
})

const TodoShortcut = Extension.create({
  name: 'todoShortcut',
  addProseMirrorPlugins() {
    return [new Plugin({ props: { handleTextInput: (view, from, to, value) => {
      const { $from } = view.state.selection
      if (from !== to || $from.depth !== 1 || $from.parent.type.name !== 'paragraph' || $from.parentOffset !== $from.parent.content.size) return false
      const phrase = $from.parent.textContent + value
      if (!/^\s*\[( |x)?\] $/.test(phrase)) return false
      const { taskList, taskItem, paragraph } = view.state.schema.nodes
      const transaction = view.state.tr.replaceWith($from.before(1), $from.after(1), taskList.create({ blockId: uid() }, taskItem.create({ checked: phrase.includes('x') }, paragraph.create())))
      const position = $from.before(1) + 3
      transaction.setSelection(TextSelection.near(transaction.doc.resolve(position)))
      view.dispatch(transaction.scrollIntoView())
      return true
    } } })]
  },
})

const container = (name: string, tag: string, attribute: string, content = 'block+') => Node.create({
  name, group: name === 'column' || name.startsWith('table') && name !== 'table' ? '' : 'block', content, defining: true,
  parseHTML: () => [{ tag: `${tag}[${attribute}]`, ...(name === 'table' ? { contentElement: 'tbody' } : {}) }],
  renderHTML: ({ HTMLAttributes }) => {
    const attrs = { ...HTMLAttributes, [attribute]: '' }
    if (name === 'table') return ['table', attrs, ['tbody', 0]]
    if (name === 'callout') return ['aside', attrs, ['span', { contenteditable: 'false', class: 'callout-symbol', 'aria-hidden': 'true' }, '✦'], ['div', 0]]
    return [tag, attrs, 0]
  },
})

const Toggle = Node.create({
  name: 'toggle', group: 'block', content: 'block+', defining: true,
  addAttributes: () => ({
    label: { default: 'Toggle content', parseHTML: element => element.querySelector('summary')?.textContent || 'Toggle content', rendered: false },
    expanded: { default: true, parseHTML: element => element.hasAttribute('open'), rendered: false },
  }),
  parseHTML: () => [{ tag: 'details[data-toggle]', contentElement: '.toggle-content' }],
  renderHTML: ({ node, HTMLAttributes }) => ['details', { ...HTMLAttributes, 'data-toggle': '', ...(node.attrs.expanded ? { open: 'open' } : {}) },
    ['summary', { contenteditable: 'false' }, node.attrs.label], ['div', { class: 'toggle-content' }, 0]],
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('details')
      dom.dataset.toggle = ''
      const summary = document.createElement('summary')
      summary.contentEditable = 'false'
      const contentDOM = document.createElement('div')
      contentDOM.className = 'toggle-content'
      dom.append(summary, contentDOM)
      const update = (next: typeof node) => {
        if (next.type !== node.type) return false
        dom.dataset.blockId = next.attrs.blockId || ''
        dom.open = next.attrs.expanded
        summary.textContent = next.attrs.label
        return true
      }
      update(node)
      summary.addEventListener('click', event => {
        event.preventDefault()
        const position = getPos()
        if (typeof position !== 'number') return
        const active = editor.state.doc.nodeAt(position)
        if (!active) return
        const transaction = editor.state.tr.setNodeMarkup(position, undefined, { ...active.attrs, expanded: !active.attrs.expanded })
        if (active.attrs.expanded && transaction.selection.from > position && transaction.selection.from < position + active.nodeSize) {
          transaction.setSelection(NodeSelection.create(transaction.doc, position))
        }
        editor.view.dispatch(transaction)
      })
      return { dom, contentDOM, update, stopEvent: event => event.target === summary, ignoreMutation: event => event.type !== 'selection' && !contentDOM.contains(event.target) }
    }
  },
})

function MediaNode({ node, selected }: NodeViewProps) {
  const { source, label, blockId } = node.attrs as { source: string; label: string; blockId: string }
  const type = node.type.name
  const [resolved, setResolved] = useState(assetSource(source))
  useEffect(() => {
    let live = true
    setResolved(assetSource(source))
    void resolveAsset(source).then(value => { if (live) setResolved(value) }).catch(() => { if (live) setResolved('') })
    return () => { live = false }
  }, [source])
  const icon = type === 'video' ? <Video /> : type === 'bookmark' ? <Link2 /> : <File />
  const [showVideo, setShowVideo] = useState(false)
  function videoFrame() {
    try {
      const url = new URL(resolved)
      const id = url.hostname === 'youtu.be' ? url.pathname.slice(1) : ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) ? url.searchParams.get('v') : null
      return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : ''
    } catch { return '' }
  }
  const frame = type === 'video' ? videoFrame() : ''
  return <NodeViewWrapper data-block-id={blockId} className={`media-block ${selected ? 'node-selected' : ''}`} contentEditable={false}>
    {type === 'equation' ? <Equation source={source} /> : type === 'image' && resolved ? <img src={resolved} alt={label || 'Page image'} />
      : showVideo && frame ? <iframe src={frame} allowFullScreen title={label || 'Video embed'} referrerPolicy="strict-origin-when-cross-origin" />
        : frame ? <button className="media-link" onClick={() => setShowVideo(true)}>{icon}<span>{label || 'Play video'}</span><ExternalLink size={15} /></button>
          : resolved ? <a className="media-link" href={resolved} target="_blank" rel="noreferrer" download={type === 'attachment' ? label : undefined} onClick={event => {
              if (source.startsWith('attachment:')) {
                event.preventDefault()
                void openAttachment(source)?.catch(() => { window.dispatchEvent(new CustomEvent('eduspace-notice', { detail: 'Could not open attachment' })) })
              } else if (type === 'video' || type === 'bookmark') {
                event.preventDefault()
                void openExternal(resolved).catch(() => { window.dispatchEvent(new CustomEvent('eduspace-notice', { detail: 'Could not open link' })) })
              }
            }}>{icon}<span>{label || source}</span><ExternalLink size={15} /></a>
            : <span>{label || 'Attachment unavailable'}</span>}
  </NodeViewWrapper>
}
const media = (name: string) => Node.create({
  name, group: 'block', atom: true, selectable: true,
  addAttributes: () => ({ source: { default: '' }, label: { default: '' } }),
  parseHTML: () => [{ tag: `div[data-media="${name}"]`, getAttrs: element => ({ source: (element as HTMLElement).dataset.source ?? '', label: (element as HTMLElement).dataset.label ?? '' }) }],
  renderHTML: ({ node }) => ['div', { 'data-block-id': node.attrs.blockId, 'data-media': name, 'data-source': node.attrs.source, 'data-label': node.attrs.label }, node.attrs.label || node.attrs.source],
  addNodeView: () => ReactNodeViewRenderer(MediaNode, { attrs: ({ node }) => ({ 'data-block-id': node.attrs.blockId ?? '' }) }),
})

export const customNodes = [
  BlockIds, TaskList, TaskItem, TodoShortcut,
  container('callout', 'aside', 'data-callout'), Toggle,
  container('columns', 'div', 'data-columns', 'column{2,}'), container('column', 'div', 'data-column'),
  container('table', 'table', 'data-table', 'tableRow+'), container('tableRow', 'tr', 'data-row', 'tableCell+'),
  container('tableCell', 'td', 'data-cell', 'block+'),
  ...['image', 'video', 'attachment', 'bookmark', 'equation'].map(media),
]

export function makeBlock(type: string, original: JSONContent = p(), level?: number): JSONContent {
  const id = original.attrs?.blockId ?? uid()
  const attrs = { blockId: id }
  const paragraphs: JSONContent[] = []
  function collect(node: JSONContent) {
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') {
      paragraphs.push({ type: 'paragraph', content: node.content })
    } else if (node.content?.length) {
      node.content.forEach(collect)
    } else {
      const label = node.attrs?.label || node.attrs?.source
      if (typeof label === 'string' && label) paragraphs.push({ type: 'paragraph', content: [{ type: 'text', text: label }] })
    }
  }
  collect(original)
  if (!paragraphs.length) paragraphs.push({ type: 'paragraph' })
  const inline = paragraphs.flatMap((block, index) => [
    ...(index ? [{ type: 'hardBreak' }] : []), ...(block.content ?? []),
  ])
  if (type === 'codeBlock') {
    const source = paragraphs.map(block => textOf(block)).join('\n')
    return { type, attrs, content: source ? [{ type: 'text', text: source }] : [] }
  }
  if (type === 'paragraph' || type === 'heading') return { type, attrs: { ...attrs, ...(level ? { level } : {}) }, content: inline }
  if (type === 'bulletList' || type === 'orderedList' || type === 'taskList') {
    return { type, attrs, content: paragraphs.map(paragraph => ({ type: type === 'taskList' ? 'taskItem' : 'listItem', content: [paragraph] })) }
  }
  if (type === 'table') return { type, attrs, content: Array.from({ length: 3 }, (_, row) => ({ type: 'tableRow', content: Array.from({ length: 3 }, (_, column) => ({ type: 'tableCell', content: row === 0 && column === 0 ? paragraphs : [p()] })) })) }
  if (type === 'columns') return { type, attrs, content: [{ type: 'column', content: paragraphs }, { type: 'column', content: [p()] }] }
  if (['toggle', 'blockquote', 'callout'].includes(type)) return { type, attrs, content: paragraphs }
  return { type, attrs }
}
