# RedSpace design and architecture

Notion’s public guides show three interaction patterns worth carrying into a personal study workspace. The tree puts navigation and rearrangement in the same place. A quiet page surface keeps formatting and block actions near the cursor. Slash commands expose the same insertion options to keyboard and pointer users.

RedSpace uses a charcoal navigation rail, crimson actions, and an engraved topographic study cover. Light mode pairs the rail with warm paper, while dark mode uses charcoal throughout. A 252 px navigation rail sits beside a scrolling document with a fixed breadcrumb bar. The document is capped at 850 px and supplemental information opens beside it on demand. Color tokens define both themes. Lucide icons and system typography work without network access.

React owns navigation and editing. TipTap stores ProseMirror JSON with stable IDs on top-level blocks. Shared UI primitives use the shadcn source-owned pattern and Tailwind. Tauri commands own filesystem access and SQLite transactions. The Vite preview uses browser-local storage so the UI can be exercised independently of native prerequisites.

The first migration defines hierarchical pages with document JSON, workspace settings, database definitions and entries, page history, file metadata, and an FTS5 index. Subjects, journals, and resources are specialized pages. Database properties and row values are JSON, so changing views uses the same rows. Page-to-page links use document marks. SQLite stores attachment paths relative to the workspace.

References
- https://www.notion.com/help/navigate-with-the-sidebar
- https://www.notion.com/help/keyboard-shortcuts
