# RedSpace

**Author** [Mehedi Hasan Ridoy (@nodeNINJAr)](https://github.com/nodeNINJAr)

## Product overview

RedSpace brings study notes, coursework, reference files, and tasks into one desktop workspace for Windows and Linux. It pairs a nested page sidebar and a block editor with a study journal and a task database you can view as a table, board, calendar, or gallery.

Use it to collect lecture notes and PDFs by subject, plan revision sessions, and set task alarms for deadlines. RedSpace stores your workspace locally in SQLite and saves imported files on your device. You can write, search, and back up your workspace offline without an account.

[Install RedSpace](#install-redspace) · [Use the workspace](#use-the-workspace) · [Set task alarms](#task-alarms) · [Manage backups](#backups-and-restore) · [Run from source](#run-from-source) · [Build installers](#build-installers) · [Publish a direct release](#publish-a-direct-release) · [Publish to Ubuntu App Center](#publish-to-ubuntu-app-center)

## Install RedSpace

Download the installer for your platform from [GitHub Releases](https://github.com/nodeNINJAr/red-space-desk-application/releases). For an unpublished test build, run **Actions → Build desktop installers → Run workflow** and download the artifact for your platform.

| Platform | Install |
| --- | --- |
| Windows | Open `RedSpace-setup.exe` and follow the installer. |
| Debian 12 or Ubuntu 24.04 and newer | From the folder containing `RedSpace.deb`, run `sudo apt install ./RedSpace.deb`. Then open **RedSpace** from your app menu. |
| Other compatible Linux desktops | Make the AppImage executable with `chmod +x RedSpace.AppImage`, then run `./RedSpace.AppImage`. |

The installers run RedSpace directly on your desktop. Docker and the build tools are needed only to build from source.

## Use the workspace

A new workspace opens in dark mode on a sample **Operating Systems** note. Switch themes under **Settings → Appearance**.

| What you want to do | Where to start |
| --- | --- |
| Organize notes and course material | Create a page or folder. Drag a page onto another sidebar page to nest it. Star a page to find it under **Favorites**. |
| Write or format a page | Type `/` in the editor to insert a heading, checklist, code block, table, image, or other block. Hover beside a block to move it or open its actions. |
| Keep a study journal | Open **Study Journal → Today’s journal** to create or reopen the entry for today. |
| Save references | Open **Resources** to import a file or save a link. |
| Track work | Open **All Tasks** and switch between Table, Board, Calendar, and Gallery. **Today** and **Upcoming** show date-based views of the same tasks. |
| Find or connect notes | Use **Ctrl+P** to search pages and content, **Ctrl+Shift+K** to link to a page, or the page panels menu to see backlinks. |

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New page |
| `Ctrl+Shift+N` | New folder |
| `Ctrl+P` | Search the workspace |
| `Ctrl+Shift+P` | Open workspace commands |
| `Ctrl+S` | Save immediately |
| `Ctrl+B` / `Ctrl+I` | Bold / italic |
| `Ctrl+K` | Insert a web link |
| `Ctrl+Shift+K` | Link to a RedSpace page |
| `/` | Insert a block |

## Task alarms

1. Open **All Tasks**, **Today**, or **Upcoming**.
2. Select the **bell** beside a task and choose a local date and time.
3. Select **Set alarm**. Open the bell again to reschedule or remove it.

Due alarms appear in **Inbox**. From there you can open the task, snooze the alarm for 10 minutes, or dismiss it. Completing or deleting the task clears its alarm.

RedSpace checks alarms while the desktop app is running, including when minimized. The operating system controls notification display and sound. Alarms that fall due after you quit appear when RedSpace next opens.

## Backups and restore

Open **Settings → Local data** to choose how your workspace is backed up.

| Setting or action | What it does |
| --- | --- |
| **Automatic backups** | Choose **Daily** (the default), **Every 3 days**, or **Every 7 days**. RedSpace counts from the last successful automatic backup and catches up after reopening if a backup is overdue. |
| **Back up** | Save a portable `.edubak` file containing the SQLite workspace and imported attachments. |
| **Choose backup** | Restore a `.edubak` file. RedSpace checks the file and creates a recovery snapshot before replacing the current workspace. |

RedSpace keeps the latest seven automatic snapshots. To move the complete workspace to another installation, create a `.edubak` file and restore it there.

For individual documents, use **Settings → Local data → Import file** to import Markdown or plain text. Use **Export Markdown** in a page’s options to save a text copy.

## Workspace storage

The desktop app stores its files in the Tauri per-user data directory for `app.eduspace.desktop`. The application identifier and backup format carry over from EduSpace.

| Path | Contents |
| --- | --- |
| `database/eduspace.db` | Pages, blocks, database rows, preferences, alarms, revisions, and the full-text search index |
| `attachments/` | Imported images, PDFs, and other files |
| `backups/` | Automatic snapshots and recovery snapshots created before a restore |

Editing, search, task alarms, and desktop backups work offline. Opening external websites or playing an embedded online video requires a connection.

## Run from source

Use **Node.js 24** and a current stable Rust toolchain. Install Microsoft C++ Build Tools and WebView2 for Windows development, or the GTK and WebKitGTK development packages for your Linux distribution. [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)

Run these commands from the repository root.

```sh
npm ci
cargo install tauri-cli --version "^2" --locked
npm run desktop -- dev
```

For frontend-only development, run `npm run dev`. That preview uses browser storage and in-app alarms. The desktop app uses SQLite, local attachments, native notifications, and scheduled backups.

### Run the checks

```sh
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

## Build installers

### Linux with Docker

With Docker and Buildx available, run this command from the repository root. It builds and tests RedSpace in a Debian 12 container, then exports `RedSpace.deb` and `RedSpace.AppImage` to `installers/`. [Docker local exporter documentation](https://docs.docker.com/build/exporters/local-tar/)

```sh
docker buildx build --output type=local,dest=./installers .
```

On Debian or Ubuntu, install the resulting package.

```sh
sudo apt install ./installers/RedSpace.deb
```

### Native builds

Build on the operating system you are targeting.

| Platform | Command | Installer output |
| --- | --- | --- |
| Windows | `npm run desktop -- build --bundles nsis` | NSIS setup executable with the offline WebView2 installer |
| Linux | `npm run desktop -- build --bundles deb,appimage` | Debian package and AppImage |

Native builds write installers to `src-tauri/target/release/bundle/`.

## Publish a direct release

Push a version tag that matches the version in `src-tauri/tauri.conf.json`. The desktop workflow builds both platforms and publishes `RedSpace.deb`, `RedSpace.AppImage`, `RedSpace-setup.exe`, and `SHA256SUMS` to GitHub Releases after the builds pass. A manual workflow run produces test artifacts. [Desktop build workflow](.github/workflows/desktop.yml)

For example, to release version 0.1.0 from the commit you want to distribute:

```sh
git tag -a v0.1.0 -m "RedSpace 0.1.0"
git push origin v0.1.0
```

## Publish to Ubuntu App Center

The amd64 Snap recipe uses the Debian installer at `installers/RedSpace.deb`. Build it with Docker or extract it from the **RedSpace-linux** GitHub Actions artifact. Run the following build from the repository root with Snapcraft installed. [Set up Snapcraft](https://ubuntu.com/docs/snapcraft/latest/how-to/set-up-snapcraft/)

```sh
snapcraft pack --output installers/
```

Wait for Snapcraft to report `Packed redspace_0.1.0_amd64.snap`, then check that the file exists in `installers/`. If the build stops during LXD setup with `instance is marked as not setup`, run `snapcraft clean` to recreate this project's build environment, then retry the pack command. [Snapcraft clean reference](https://ubuntu.com/docs/snapcraft/latest/reference/commands/clean/)

If a clean build still fails before reaching the RedSpace packaging step, run **Actions → Build RedSpace Snap → Run workflow** on GitHub. Download and extract **RedSpace-snap-amd64** into `installers/`. [Snap build workflow](.github/workflows/snap.yml)

For version 0.1.0, test the resulting package on an Ubuntu desktop with snapd. `--dangerous` allows snapd to install this unsigned local build while retaining its strict sandbox.

```sh
sudo snap install --dangerous ./installers/redspace_0.1.0_amd64.snap
snap run redspace
```

Check that the app opens, saves edits across restarts, imports a file, and restores a backup. To transfer an existing Debian installation’s workspace, create a `.edubak` file there and restore it in the Snap from a visible folder in your home directory.

Sign in to Snapcraft using your publisher account. Register `redspace` if it is available, then upload a revision to the edge channel. [Snap Store publishing guide](https://ubuntu.com/docs/snapcraft/latest/how-to/publishing/publish-a-snap/)

```sh
snapcraft login
snapcraft register redspace
test -s ./installers/redspace_0.1.0_amd64.snap &&
  snapcraft upload --release=edge ./installers/redspace_0.1.0_amd64.snap
```

When the store has reviewed the revision and you’ve tested the edge install, promote that revision to stable with `snapcraft release redspace REVISION stable`. Once it’s public on stable, users can install it from Ubuntu App Center or run `sudo snap install redspace`.

## Project structure

| Path | Role |
| --- | --- |
| `src/` | React and TypeScript interface, workspace navigation, and TipTap editor |
| `src-tauri/` | Tauri desktop runtime, Rust commands, SQLite migrations, and local file handling |
| `tests/` | Frontend and workspace behavior tests |

For design decisions and the storage model, see [DESIGN.md](DESIGN.md).
