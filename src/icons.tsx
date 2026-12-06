import {
  Atom, BookOpen, BookOpenText, CalendarDays, CalendarCheck, Code2, FileText, Folder, GraduationCap, LibraryBig,
  Link2, ListTodo, NotebookPen, Pi, SquareTerminal, type LucideIcon,
} from 'lucide-react'

const pageIcons: Record<string, LucideIcon> = {
  atom: Atom, books: LibraryBig, calendar: CalendarDays, today: CalendarCheck, code: Code2, file: FileText, folder: Folder,
  graduation: GraduationCap, journal: NotebookPen, link: Link2, math: Pi, note: NotebookPen, tasks: ListTodo, terminal: SquareTerminal, book: BookOpenText, subject: BookOpen,
}
export const iconChoices = Object.keys(pageIcons)
export function PageIcon({ name, size = 17 }: { name: string; size?: number }) {
  const Icon = pageIcons[name]
  if (!Icon && name && !/^[a-z]+$/i.test(name)) return <span className="emoji-icon" style={{ fontSize: size }}>{name}</span>
  const Shape = Icon ?? FileText
  return <Shape size={size} strokeWidth={1.7} aria-hidden="true" />
}
