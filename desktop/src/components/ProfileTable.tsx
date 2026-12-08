// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flag } from "../flag";
import { useI18n } from "../i18n";
import { Icon, IconButton } from "./Icon";
import { ProfileLaunchButton } from "./ProfileLaunchButton";
import type { Me, Profile, Project } from "../api";
import { loadFolderLayout, saveFolderLayout, profileFolders, moveFolder, type FolderEntry, type FolderLayout, type ProfileFolder } from "../profileFolders";
import { platformOf } from "../platform";
import { assess } from "../consistency";
import { isSuggested, statusHue } from "../status";
import { sortRows, useSort } from "../sort";
import { useWhenStyle, when } from "../when";
import { SortTh } from "./SortTh";
import { proxyActionKey, proxyExit, type ProxyAction } from "../proxyAction";
import { profileColumns, profileLayoutLabels, type ProfileColumn, type ProfileLayout } from "../profileLayout";
import { ProfileRowMenu, type ProfileRowAction, type RowMenuPosition } from "./ProfileRowMenu";
import { useFolderDrag } from "../useFolderDrag";

const SORT_KEYS = ["name", "project", "proxy", "status", "lastOpened"] as const;
type SortKey = (typeof SORT_KEYS)[number];
const COLUMN_MIN_WIDTH: Record<ProfileColumn, number> = { lastOpened: 100, status: 100, tags: 70, notes: 90, proxy: 150, project: 80 };

/** Every row's controls follow the permissions the SERVER resolved. Hiding a
 *  button is presentation, not protection — the server refuses regardless — but
 *  showing a control that will always fail is its own kind of lie.
 *
 *  In local mode there are no permissions to resolve, and the state that
 *  matters is different: not "who holds this" but "is it open right now". */
/** Is this profile open on THIS machine, right now?
 *
 *  Two different questions behind one answer, and which one applies depends on
 *  where the profile lives. A local profile is open when its browser process is
 *  running here, which the agent reports. A team profile is open when the
 *  server's lock is held by this user ON THIS MACHINE — matching on the user
 *  alone was wrong, because the same person signed in on a laptop and a desktop
 *  would see the laptop's live lock labelled "open here", with a Close button
 *  that worked and released a lock whose browser was still running elsewhere.
 *
 *  Exported because the window outside this table needs the same answer — a
 *  notice about a launch has to stop being shown when that launch has ended —
 *  and two spellings of "is it open" would drift the first time one changed. */
export function isOpenHere(
  p: Profile,
  where: { local: boolean; userId?: string; machine: string },
): boolean {
  // By where the profile lives, as the comment says, and not by the shell's
  // mode: connected to a server, a profile of this machine's was asked about
  // its (absent) lock, so one that was running showed Free and Open
  // (14.10.2026).
  if (where.local || p.origin === "local") return p.running;
  return (
    p.lock !== null &&
    p.lock.user_id === where.userId &&
    p.lock.machine_name === where.machine
  );
}

/** 5.4 MB, 820 KB: one decimal under ten, none above. */
function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function ProfileTable({
  profiles: given,
  me,
  thisMachine,
  local,
  busy,
  launching,
  onLaunch,
  onStop,
  onEdit,
  onEditProxy,
  onCheckProxy,
  onRotateProxy,
  proxyActions,
  onDelete,
  onExtensions,
  onShare,
  onNetwork,
  onClone,
  personas,
  sharing,
  selected,
  onToggle,
  onToggleAll,
  showProject,
  layout,
  folders,
  folderScope = "local",
  folderFiltering = false,
  onNewProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onSendProject,
  onShareProject,
}: {
  profiles: Profile[];
  me: Me | null;
  thisMachine: string;
  local: boolean;
  busy: boolean;
  /** Profiles whose launch is in flight: only their own buttons wait. */
  launching?: Set<string>;
  onLaunch: (p: Profile, force?: boolean) => void;
  onStop: (p: Profile) => void;
  /** Local mode only: with a server, editing belongs where the permissions
   *  live, and that screen does not exist yet. */
  onEdit?: (p: Profile) => void;
  /** Opens the profile editor on its saved-proxy tab. */
  onEditProxy?: (p: Profile) => void;
  /** Checks the proxy assigned to a visible profile. */
  onCheckProxy?: (p: Profile) => void;
  onRotateProxy?: (p: Profile) => void;
  proxyActions?: Map<string, ProxyAction>;
  onDelete?: (p: Profile) => void;
  /** Extensions and disk usage — the two things beside the browser data. */
  onExtensions?: (p: Profile) => void;
  /** Give someone access to this one profile. On the row, in words, because
   *  as an unlabelled icon that appeared only once a row was ticked nobody
   *  found it -- the owner asked where it was (08.10.2026). Absent when there
   *  is no server to share through. */
  onShare?: (p: Profile) => void;
  /** What network this profile is on, step by step. Opens from the proxy cell. */
  onNetwork?: (p: Profile) => void;
  /** Copies of this one — the same dialog the selection bar opens (5.24). */
  onClone?: (p: Profile) => void;
  /** The catalogue's persona ids, so a row on a persona that no longer exists
   *  says so before Open is pressed. Null while unknown. */
  personas?: Set<string> | null;
  /** Profile id → how many profiles come out of the same exit (consistency.ts). */
  sharing?: Map<string, number>;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  /** Shown when the list spans projects — inside one, the column would repeat
   *  the same value on every row. */
  showProject: boolean;
  layout?: ProfileLayout;
  folders?: Project[];
  folderScope?: string;
  folderFiltering?: boolean;
  onNewProject?: (origin: "local" | "team") => void;
  onRenameProject?: (project: Project) => void;
  onDuplicateProject?: (project: Project) => void;
  onDeleteProject?: (project: Project) => void;
  onSendProject?: (project: Project) => void;
  onShareProject?: (project: Project) => void;
}) {
  const { t, resolved } = useI18n();
  const [whenStyle] = useWhenStyle();
  const [rowMenu, setRowMenu] = useState<{ id: string; position: RowMenuPosition } | null>(null);
  const copy = profileLayoutLabels(resolved);
  const compact = layout !== undefined;
  const grouped = folders !== undefined;
  const [folderLayout, setFolderLayout] = useState(() => loadFolderLayout(folderScope));
  const [folderNotice, setFolderNotice] = useState("");
  const [folderError, setFolderError] = useState("");
  const [folderMenu, setFolderMenu] = useState<{ key: string | null; position: RowMenuPosition } | null>(null);
  useEffect(() => { setFolderLayout(loadFolderLayout(folderScope)); setFolderNotice(""); setFolderError(""); }, [folderScope]);
  const saveFolders = (next: FolderLayout) => {
    setFolderLayout(next); setFolderError("");
    try { saveFolderLayout(folderScope, next); }
    catch { setFolderError(resolved === "ru" ? "Не удалось сохранить расположение папок." : "Could not save folder layout."); }
  };
  const hasColumn = (column: ProfileColumn) =>
    (column !== "project" || showProject) && (layout ? !layout.hidden.includes(column) : !["id", "tags", "notes"].includes(column));
  // Marked whenever there IS a server and the row is not on it.
  //
  // The first rule was "only when the list holds both kinds", and it was wrong
  // the moment somebody signed up: a brand new organisation has no profiles, so
  // the list was entirely local, nothing was marked, and the one row on screen
  // gave no hint that it was invisible to the team. The question the badge
  // answers is "is this on the server", and that question exists as soon as
  // there is a server.
  const hasServer = !local;

  // Sorted here, before windowing, so the window is a slice of the sorted
  // list. Selection is by id, so a re-sort keeps what was ticked.
  const sort = useSort<SortKey>("noxtrail.sort.profiles", SORT_KEYS);
  const profiles = sortRows(given, sort, (p, key) => {
    switch (key) {
      case "name":
        return p.name;
      case "project":
        return [p.project_name, p.name];
      case "proxy": {
        // Exit country first, then the saved label that identifies it.
        const action = p.proxy && (p.origin === "local" || p.origin === "team")
          ? proxyActions?.get(proxyActionKey(p.origin, p.proxy.id))
          : undefined;
        const exit = proxyExit(action, { country: p.proxy?.country, ip: p.proxy?.last_ip });
        return [exit?.country, p.proxy?.name || p.proxy?.display, p.name];
      }
      case "status": {
        // The account's stage first: that is what a farm sorts by. Then
        // open here, in use elsewhere, idle.
        const open = isOpenHere(p, { local, userId: me?.user_id, machine: thisMachine });
        return [(p.status ?? "").trim().toLowerCase(), open ? 0 : p.lock ? 1 : 2, p.name];
      }
      case "lastOpened":
        return p.last_opened_at ? Date.parse(p.last_opened_at) : null;
    }
  });

  const groups = grouped ? profileFolders(profiles, folders, folderLayout, resolved === "ru" ? "Без папки" : "Unassigned") : [];
  const entries: FolderEntry[] = grouped ? groups.flatMap(folder => {
    if (folderFiltering && folder.profiles.length === 0) return [];
    if (!folderFiltering && folderLayout.hidden.includes(folder.key)) return [];
    const header: FolderEntry = { kind: "folder", folder };
    if (!folderFiltering && folderLayout.collapsed.includes(folder.key)) return [header];
    return [header, ...folder.profiles.map(profile => ({ kind: "profile" as const, profile })),
      ...(folder.profiles.length ? [] : [{ kind: "empty" as const, key: folder.key }])];
  }) : profiles.map(profile => ({ kind: "profile", profile }));
  const displayedProfiles = entries.flatMap(entry => entry.kind === "profile" ? [entry.profile] : []);
  const hiddenFolders = groups.filter(folder => folderLayout.hidden.includes(folder.key));
  const deselectFolder = (folder: ProfileFolder) => folder.profiles.forEach(profile => { if (selected.has(profile.id)) onToggle(profile.id); });
  const reorder = (key: string, target: string, after: boolean) => {
    const order = moveFolder(groups.map(folder => folder.key), key, target, after);
    saveFolders({ ...folderLayout, order });
    const name = groups.find(folder => folder.key === key)?.name ?? "";
    setFolderNotice(resolved === "ru" ? `Порядок папок сохранён. ${name}` : `Folder order saved. ${name}`);
  };

  // Windowing (docs/16 5.8). Measured before it was written: a full render
  // of 2 000 rows cost ~120 ms and 4 MB of DOM, and the list re-renders on
  // every 5-second poll. Below WINDOW_FROM rows nothing changes — a short
  // list is rendered whole, so it cannot jitter. Above it, only the rows in
  // view plus a buffer are rendered, with two spacer rows holding the scroll
  // height. Row height is an estimate corrected from what is on screen;
  // rows differ by a tags line or a stage pill, so the estimate is an
  // average, and the buffer absorbs the difference.
  const tableRef = useRef<HTMLTableElement>(null);
  const folderDrag = useFolderDrag(tableRef, folderLayout.order, reorder);
  const dropMarker = folderDrag.marker;
  const [rowHeight, setRowHeight] = useState(compact ? 36 : 58);
  const [range, setRange] = useState({ start: 0, end: WINDOW_FROM });
  const windowed = entries.length > WINDOW_FROM;
  useEffect(() => {
    if (!windowed) return;
    const scroller = tableRef.current?.closest<HTMLElement>(".tableWrap");
    if (!scroller) return;
    const update = () => {
      const top = scroller.scrollTop;
      const view = scroller.clientHeight || 600;
      const start = Math.min(Math.max(0, entries.length - 1), Math.max(0, Math.floor(top / rowHeight) - BUFFER));
      const end = Math.min(entries.length, Math.ceil((top + view) / rowHeight) + BUFFER);
      setRange((r) => (r.start === start && r.end === end ? r : { start, end }));
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [windowed, rowHeight, entries.length]);
  useLayoutEffect(() => {
    if (!windowed) return;
    // Correct the estimate from the rows actually on screen.
    const rows = tableRef.current?.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row]");
    if (!rows || rows.length === 0) return;
    let sum = 0;
    rows.forEach((r) => (sum += r.getBoundingClientRect().height));
    const avg = sum / rows.length;
    if (avg > 20 && Math.abs(avg - rowHeight) > 2) setRowHeight(avg);
  });

  const start = windowed ? Math.min(range.start, Math.max(0, entries.length - 1)) : 0;
  const end = windowed ? Math.min(entries.length, Math.max(start + 1, range.end)) : entries.length;
  const visible = entries.slice(start, end);
  const columns = 4 + profileColumns.filter(hasColumn).length;
  const currentMenuProfile = rowMenu && profiles.find((profile) => profile.id === rowMenu.id);
  const actionsFor = (p: Profile): ProfileRowAction[] => {
    const open = isOpenHere(p, { local, userId: me?.user_id, machine: thisMachine });
    const starting = launching?.has(p.id) ?? false;
    const canEdit = p.permissions.includes("edit_profile");
    const canManage = p.permissions.includes("manage_access");
    const actions: ProfileRowAction[] = [];
    if (open) actions.push({ icon: "stop", label: t("row.close"), disabled: busy, run: () => onStop(p) });
    else if (p.lock && canManage) actions.push({ icon: "play", label: t("row.takeOver"), disabled: busy || starting, danger: true, run: () => onLaunch(p, true) });
    else if (!p.lock && p.permissions.includes("launch")) {
      actions.push({ icon: "play", label: t(starting ? "row.opening" : "row.open"), disabled: busy || starting || assess(p, personas ?? null).level === "block", run: () => onLaunch(p) });
    }
    if (onEdit && canEdit) actions.push({ icon: "info", label: copy.details, disabled: busy, run: () => onEdit(p) });
    if (onClone && canEdit) actions.push({ icon: "copy", label: t("bp.clone"), disabled: busy, run: () => onClone(p) });
    if (onNetwork && p.proxy) actions.push({ icon: "globe", label: t("net.current"), disabled: busy, run: () => onNetwork(p) });
    if (onExtensions && canEdit) actions.push({ icon: "puzzle", label: t("ext.extensions"), disabled: busy, run: () => onExtensions(p) });
    if (onShare && (p.origin === "local" || canManage)) actions.push({ icon: "lock", label: t("row.shareShort"), disabled: busy, run: () => onShare(p) });
    if (onDelete && p.permissions.includes("delete_profile")) actions.push({ icon: "trash", label: t("row.delete"), disabled: busy || open, danger: true, run: () => onDelete(p) });
    return actions;
  };

  const menuFolder = folderMenu?.key ? groups.find(folder => folder.key === folderMenu.key) : undefined;
  const menuProject = menuFolder && folders?.find(project => `${project.origin}:${project.id}` === menuFolder.key);
  const folderActions: ProfileRowAction[] = [];
  if (menuFolder) {
    const collapsed = folderLayout.collapsed.includes(menuFolder.key);
    folderActions.push({ icon: "folder", label: resolved === "ru" ? (collapsed ? "Развернуть" : "Свернуть") : (collapsed ? "Expand" : "Collapse"), disabled: folderFiltering, run: () => {
      if (!collapsed) deselectFolder(menuFolder);
      saveFolders({ ...folderLayout, collapsed: collapsed ? folderLayout.collapsed.filter(key => key !== menuFolder.key) : [...folderLayout.collapsed, menuFolder.key] });
    } });
    const canManage = menuProject && (menuProject.origin === "local" || me?.role === "owner" || me?.role === "admin");
    if (menuProject && canManage) {
      if (onRenameProject) folderActions.push({ icon: "pencil", label: resolved === "ru" ? "Переименовать" : "Rename", disabled: busy, run: () => onRenameProject(menuProject) });
      if (onDuplicateProject) folderActions.push({ icon: "copy", label: resolved === "ru" ? "Дублировать" : "Duplicate", disabled: busy, run: () => onDuplicateProject(menuProject) });
      if (!local && menuProject.origin === "local" && onSendProject) folderActions.push({ icon: "upload", label: t("proj.sendAll"), disabled: busy, run: () => onSendProject(menuProject) });
      if (!local && menuProject.origin === "team" && onShareProject) folderActions.push({ icon: "share", label: t("proj.shareAll"), disabled: busy, run: () => onShareProject(menuProject) });
    }
    const index = groups.findIndex(folder => folder.key === menuFolder.key);
    for (const [offset, label] of [[-1, resolved === "ru" ? "Переместить выше" : "Move up"], [1, resolved === "ru" ? "Переместить ниже" : "Move down"]] as const) {
      const target = groups[index + offset];
      folderActions.push({ icon: "grip", label, disabled: !target, run: () => { if (target) folderDrag.reorder(menuFolder.key, target.key, offset > 0); } });
    }
    folderActions.push({ icon: "eyeOff", label: resolved === "ru" ? "Скрыть папку" : "Hide folder", disabled: folderFiltering, run: () => { deselectFolder(menuFolder); saveFolders({ ...folderLayout, hidden: [...folderLayout.hidden, menuFolder.key] }); } });
    if (menuProject && canManage && onDeleteProject) folderActions.push({ icon: "trash", label: resolved === "ru" ? "Удалить папку" : "Delete folder", danger: true, disabled: busy, run: () => onDeleteProject(menuProject) });
  } else if (onNewProject) {
    folderActions.push({ icon: "plus", label: resolved === "ru" ? "Создать папку" : "Create folder", disabled: busy, run: () => onNewProject("local") });
    if (!local && (me?.role === "owner" || me?.role === "admin")) folderActions.push({ icon: "plus", label: resolved === "ru" ? "Создать командную папку" : "Create team folder", disabled: busy, run: () => onNewProject("team") });
  }

  return (
    <div className="profileFolderWorkspace" onContextMenu={event => {
      event.preventDefault();
      if (!grouped || folderDrag.preview) return;
      const target = event.target as HTMLElement;
      if (target.closest('[role="menu"], details, thead, tr[data-row]')) return;
      const row = target.closest<HTMLElement>("[data-folder-key], [data-folder-empty-key]");
      setRowMenu(null);
      setFolderMenu({ key: row?.dataset.folderKey ?? row?.dataset.folderEmptyKey ?? null, position: { x: event.clientX, y: event.clientY } });
    }}>
    {entries.length === 0 && hiddenFolders.length === 0 && <div className="profileEmpty"><Icon name="browser" size={24} /><p>{t("row.emptyProject")}</p></div>}
    {grouped && hiddenFolders.length > 0 && <details className="hiddenProfileFolders">
      <summary><Icon name="eyeOff" size={14} />{resolved === "ru" ? "Скрытые папки" : "Hidden folders"}<span>{hiddenFolders.length}</span></summary>
      <div>{hiddenFolders.map(folder => <button key={folder.key} type="button" onClick={() => saveFolders({ ...folderLayout, hidden: folderLayout.hidden.filter(key => key !== folder.key) })}
        aria-label={`${resolved === "ru" ? "Показать папку" : "Show folder"} ${folder.name}`}><Icon name="folder" />{folder.name}<span>{folder.profiles.length}</span></button>)}</div>
    </details>}
    {folderError && <p role="alert" className="error">{folderError}</p>}
    <span className="folderLiveStatus" role="status" aria-live="polite">{folderNotice}</span>
    <table className={`grid profileGrid${grouped ? " folderProfileGrid" : ""}${layout ? ` workspaceGrid ${layout.density}` : ""}`} ref={tableRef} hidden={entries.length === 0 && hiddenFolders.length === 0}
      style={layout ? { minWidth: 260 + profileColumns.filter(hasColumn).reduce((sum, column) => sum + COLUMN_MIN_WIDTH[column], 0) } : undefined}
      onPointerMove={folderDrag.move} onPointerUp={folderDrag.end} onPointerCancel={folderDrag.cancel}>

      <thead>
        <tr>
          <th className="checkCol">
            <input
              type="checkbox"
              aria-label="select all"
              checked={displayedProfiles.length > 0 && displayedProfiles.every(profile => selected.has(profile.id))}
              disabled={displayedProfiles.length === 0}
              // Neither on nor off: some rows are picked. Without this the box
              // reads as "nothing selected" while a bulk action is armed.
              ref={(el) => {
                if (el) el.indeterminate = selected.size > 0 && selected.size < profiles.length;
              }}
              onChange={grouped ? () => {
                const all = displayedProfiles.every(profile => selected.has(profile.id));
                displayedProfiles.forEach(profile => { if (all || !selected.has(profile.id)) onToggle(profile.id); });
              } : onToggleAll}
            />
          </th>
          <th className="launchCol" aria-label={t("row.open")} />
          <SortTh k="name" className="profileName" sort={sort}>{t("col.name")}</SortTh>
          {hasColumn("lastOpened") && <SortTh k="lastOpened" className="profileDate" sort={sort} first="desc">{t("col.lastOpened")}</SortTh>}
          {hasColumn("status") && <SortTh k="status" className="profileStatus" sort={sort}>{t("col.status")}</SortTh>}
          {hasColumn("tags") && <th className="profileTags">{t("pd.tags")}</th>}
          {hasColumn("notes") && <th className="profileNotes">{t("pd.notes")}</th>}
          {hasColumn("proxy") && <SortTh k="proxy" className="profileProxy" sort={sort}>{t("col.proxy")}</SortTh>}
          {hasColumn("project") && <SortTh k="project" className="profileProject" sort={sort}>{t("col.project")}</SortTh>}
          <th className="profileActions" />
        </tr>
      </thead>
      <tbody>
        {windowed && start > 0 && (
          <tr aria-hidden="true" style={{ height: start * rowHeight }}>
            <td colSpan={columns} style={{ padding: 0, border: 0 }} />
          </tr>
        )}
        {visible.map((entry) => {
          if (entry.kind === "folder") {
            const folder = entry.folder;
            const collapsed = !folderFiltering && folderLayout.collapsed.includes(folder.key);
            const marker = dropMarker?.target === folder.key && dropMarker.key !== folder.key;
            return <tr key={`folder:${folder.key}`} className={`profileFolderRow${dropMarker?.key === folder.key ? " draggingFolder" : ""}${marker ? (dropMarker.after ? " folderDropAfter" : " folderDropBefore") : ""}`} data-folder-key={folder.key} data-folder-motion-key={`folder:${folder.key}`}>
              <td colSpan={columns}>
                <div className="profileFolderBar">
                  <button className="folderDragHandle" type="button" aria-label={`${resolved === "ru" ? "Переместить папку" : "Move folder"} ${folder.name}`}
                    title={resolved === "ru" ? "Перетащите выше или ниже. С клавиатуры — Alt + стрелки." : "Drag up or down. Keyboard: Alt + arrow keys."}
                    onPointerDown={event => {
                      folderDrag.begin(event, folder);
                    }}
                    onKeyDown={event => {
                      if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                      event.preventDefault();
                      const index = groups.findIndex(item => item.key === folder.key);
                      const other = groups[index + (event.key === "ArrowUp" ? -1 : 1)];
                      if (other) folderDrag.reorder(folder.key, other.key, event.key === "ArrowDown");
                    }}><Icon name="grip" size={16} /></button>
                  <button type="button" className="profileFolderToggle" aria-expanded={!collapsed}
                    aria-label={`${folder.name}, ${folder.profiles.length}`}
                    onClick={() => {
                      if (folderFiltering) return;
                      if (!collapsed) deselectFolder(folder);
                      saveFolders({ ...folderLayout, collapsed: collapsed ? folderLayout.collapsed.filter(key => key !== folder.key) : [...folderLayout.collapsed, folder.key] });
                    }}>
                    <span className={`folderChevron${collapsed ? "" : " expanded"}`}><Icon name="chevron" size={13} /></span>
                    <Icon name="folder" size={17} /><strong>{folder.name}</strong><span className="profileFolderCount">{folder.profiles.length}</span>
                  </button>
                  <button type="button" className="folderHideButton" disabled={folderFiltering}
                    aria-label={`${resolved === "ru" ? "Скрыть папку" : "Hide folder"} ${folder.name}`}
                    title={resolved === "ru" ? "Скрыть папку из списка" : "Hide folder from list"}
                    onClick={() => { deselectFolder(folder); saveFolders({ ...folderLayout, hidden: [...folderLayout.hidden, folder.key] }); }}><Icon name="eyeOff" size={15} /></button>
                </div>
              </td>
            </tr>;
          }
          if (entry.kind === "empty") return <tr className="profileFolderEmpty" data-folder-empty-key={entry.key} data-folder-motion-key={`empty:${entry.key}`} key={`empty:${entry.key}`}><td colSpan={columns}>{resolved === "ru" ? "В папке пока нет профилей" : "No profiles in this folder yet"}</td></tr>;
          const p = entry.profile;
          const canLaunch = p.permissions.includes("launch");
          const canForce = p.permissions.includes("manage_access");
          const canReveal = p.permissions.includes("reveal_secrets");
          const canDelete = p.permissions.includes("delete_profile");
          const canEdit = p.permissions.includes("edit_profile");
          const proxyAction = p.proxy && (p.origin === "local" || p.origin === "team")
            ? proxyActions?.get(proxyActionKey(p.origin, p.proxy.id))
            : undefined;
          const check = proxyAction?.action === "check" ? proxyAction : undefined;
          const rotation = proxyAction?.action === "rotate" ? proxyAction : undefined;
          const canCheckProxy = (p.origin === "local" || p.origin === "team")
            && (p.origin === "local" || me?.role === "owner" || me?.role === "admin");
          const canRotateProxy = p.origin === "local" && !!p.proxy?.has_rotation && canEdit;
          const checkLabel = check?.status === "pending" ? t("px.checking") : t("px.check");
          const checkTitle = check?.status === "ok"
            ? t("px.checkOk", { ms: check.ms ?? 0 })
            : check?.status === "error"
              ? check.error ?? t("px.checkBad")
              : checkLabel;
          const rotationLabel = rotation?.status === "pending" ? t("px.rotating") : t("px.rotateNow");
          const rotationTitle = rotation?.status === "error"
              ? rotation.error ?? t("px.rotateFailed")
              : rotationLabel;
          const exit = proxyExit(proxyAction, { country: p.proxy?.country, ip: p.proxy?.last_ip });
          const locked = p.lock !== null;
          const open = isOpenHere(p, { local, userId: me?.user_id, machine: thisMachine });
          const starting = launching?.has(p.id) ?? false;
          // What the row says about itself (docs/12 B). A red verdict disables
          // Open with the reason: the contradiction is the ban, not the
          // fingerprint, and a warning that scrolls past is not a guard.
          const shared = sharing?.get(p.id) ?? 0;
          const verdict = assess(p, personas ?? null);
          const verdictText = verdict.notes.map((n) => t(n.key, n.vars)).join(" · ");

          return (
            <tr
              key={p.id}
              data-row
              data-folder-motion-key={`profile:${p.id}`}
              data-starting={starting || undefined}
              data-open={open || undefined}
              onContextMenu={event => {
                event.preventDefault();
                event.stopPropagation();
                setFolderMenu(null);
                setRowMenu({ id: p.id, position: { x: event.clientX, y: event.clientY } });
              }}
              className={selected.has(p.id) ? "picked" : undefined}
            >
              <td className="checkCol">
                <input
                  type="checkbox"
                  aria-label={p.name}
                  checked={selected.has(p.id)}
                  onChange={() => onToggle(p.id)}
                />
              </td>
              <td className="launchCol">
                {(starting || (!locked && canLaunch) || open) && (
                  <ProfileLaunchButton starting={starting} open={open}
                    disabled={busy || (!open && verdict.level === "block")}
                    label={starting ? t("row.opening") : open ? t("row.close") : t("row.open")}
                    title={starting ? t("row.opening") : open ? t("row.close") : verdict.level === "block" ? `${t("row.fixFirst")}: ${verdictText}` : t("row.open")}
                    onLaunch={() => onLaunch(p)} onStop={() => onStop(p)} />
                )}
              </td>
              <td>
                <div className="name" title={p.name}>
                  {/* Where the profile opens, as a two-letter badge in the
                      platform's colour, so a list of forty scans by platform.
                      Derived from the start URLs, never fetched: see
                      platform.ts for why a favicon request would be a leak. */}
                  {(() => {
                    const pl = platformOf(p.start_urls);
                    return pl ? (
                      <span
                        className="platform"
                        title={pl.name}
                        style={{ background: `hsl(${pl.hue} 45% 30%)`, color: `hsl(${pl.hue} 80% 88%)` }}
                      >
                        {pl.mark}
                      </span>
                    ) : null;
                  })()}
                  {p.name}
                  {starting && <span className="profileStartingLabel" role="status">{t("row.opening")}</span>}
                  {/* Only the local ones are marked, and only when the list is
                      mixed. Connected to a server, every row without this badge
                      is the team's; on a machine with no server every row would
                      carry it, which is noise rather than information. */}
                  {/* Marks rather than words. A row is read at a glance and a
                      list of them is read as a column, so two glyphs in a fixed
                      place carry more than two labels of different lengths
                      pushing the name around. Both keep their sentence on
                      hover. */}
                  {hasServer && p.origin === "local" && (
                    <span className="mark" title={t("col.onlyHereWhy")}>
                      <Icon name="laptop" size={13} />
                    </span>
                  )}
                  {p.shared_with > 0 && (
                    <span
                      className="mark"
                      title={t("col.sharedWith", { n: String(p.shared_with) })}
                    >
                      <Icon name="people" size={13} />
                      <span className="markN">{p.shared_with}</span>
                    </span>
                  )}
                  {/* The consistency verdict, only when there is one to give.
                      A tick on every consistent row would be a column of
                      ticks; silence is the tick. */}
                  {verdict.level !== "ok" && (
                    <span className={`mark verdict ${verdict.level}`} title={verdictText}>
                      <Icon name="alert" size={13} />
                    </span>
                  )}
                </div>
                {!compact && p.tags.length > 0 && (
                  <div className="tags">{p.tags.map((t) => <span key={t}>{t}</span>)}</div>
                )}
              </td>
              {hasColumn("lastOpened") && (
                <td className="profileDate muted small">
                  {/* docs/12: the metric that matters to someone running accounts
                      is which profiles have gone stale. A profile untouched for
                      two months behaves differently from a live one. */}
                  {p.last_opened_at
                    ? (() => {
                        const w = when(p.last_opened_at, whenStyle, resolved);
                        return <span title={w.title}>{w.text}</span>;
                      })()
                    : t("row.never")}
                  {/* What it weighs where the team keeps it, and on hover what
                      that is. "How big will a profile be, and what goes to the
                      server -- cookies, history?" was a tester's question
                      (08.10.2026); the answer belongs where the profile is. */}
                  {p.origin === "team" && p.bundle_bytes != null && (
                    <div title={t("row.onServerWhat")}>
                      {t("row.onServer", { size: formatSize(p.bundle_bytes) })}
                    </div>
                  )}
                </td>
              )}
              {hasColumn("status") && (
                <td>
                  {/* A state, not an instruction.
                      This cell rendered `row.open` — the label on the button two
                      columns to the right — so a profile that was open said
                      "Open" in the column headed Status, next to a Close button.
                      Read as an offer to do something, which is what an
                      imperative is, and it was reported as exactly that: "if it
                      means it is open somewhere, then it is not Open". */}
                  {open && <span className="state mineLock" title={t("row.openHere")}>{resolved === "ru" ? "Запущен" : t("row.openHere")}</span>}
                  {!open && locked && (
                    <span className="state lock">
                      {t("row.inUse", { who: p.lock!.user_email, machine: p.lock!.machine_name })}
                    </span>
                  )}
                  {!open && !locked && <span className="state free" title={t("row.idle")}>{t("row.idle")}</span>}
                  {/* The account's own stage beside the lock's state (5.5).
                      Known stages are translated and coloured; anything else is
                      shown as typed. */}
                  {p.status && (() => {
                    const hue = statusHue(p.status);
                    return (
                      <div
                        className="stage"
                        style={hue === null ? undefined : { background: `hsl(${hue} 45% 22%)`, color: `hsl(${hue} 70% 80%)` }}
                      >
                        {isSuggested(p.status) ? t(`status.${p.status.trim().toLowerCase()}` as never) : p.status}
                      </div>
                    );
                  })()}
                </td>
              )}
              {hasColumn("tags") && (
                <td className="profileTags" title={p.tags.join(", ")}>
                  {p.tags.length ? <div className="tags">{p.tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : <span className="dim">—</span>}
                </td>
              )}
              {hasColumn("notes") && (
                <td className="profileNotes" title={p.notes}>
                  <span className="ellipsis">{p.notes || "—"}</span>
                </td>
              )}
              {hasColumn("proxy") && (
                <td
                  className={p.proxy && onNetwork ? "proxyColumn clickable" : "proxyColumn"}
                  title={p.proxy && onNetwork ? t("net.current") : undefined}
                  onClick={() => p.proxy && onNetwork?.(p)}
                >
                  {p.proxy ? (
                    <div className="proxyCell">
                      <div className="proxyLabelRow">
                        {onCheckProxy && canCheckProxy && (
                          <span className={`proxyCheck proxyCheck-${check?.status ?? "idle"}`} onClick={(e) => e.stopPropagation()}>
                            <IconButton
                              icon="probe"
                              label={checkLabel}
                              title={checkTitle}
                              disabled={busy || proxyAction?.status === "pending"}
                              onClick={() => onCheckProxy(p)}
                            />
                          </span>
                        )}
                        {onRotateProxy && canRotateProxy && (
                          <span className={`proxyRotate proxyRotate-${rotation?.status ?? "idle"}`} onClick={(e) => e.stopPropagation()}>
                            <IconButton
                              icon="refresh"
                              label={rotationLabel}
                              title={rotationTitle}
                              disabled={busy || proxyAction?.status === "pending"}
                              onClick={() => onRotateProxy(p)}
                            />
                          </span>
                        )}
                        <div className="proxyLabel" title={[p.proxy.name || p.proxy.display, exit?.country, exit?.ip, shared >= 2 ? t("row.sharedExit", { n: shared }) : null].filter(Boolean).join(" · ")}>
                          {compact && exit?.country && <span className="flag">{flag(exit.country)}</span>}
                          {p.proxy.name || p.proxy.display}
                        </div>
                        {onEditProxy && canEdit && (
                          <span className="proxyEdit" onClick={(e) => e.stopPropagation()}>
                            <IconButton icon="pencil" label={t("px.edit")} disabled={busy} onClick={() => onEditProxy(p)} />
                          </span>
                        )}
                      </div>
                      {/* Until the proxy has been checked the line says so: a
                          label alone reads as a broken value rather than a fact
                          not yet known. */}
                      {!exit?.country && !exit?.ip && canReveal && shared < 2 && !check && !rotation && (
                        <div className="muted small">{t("row.proxyUnchecked")}</div>
                      )}
                      {(exit?.country || exit?.ip || !canReveal || shared >= 2) && (
                        <div className="muted small proxyExit">
                          {exit?.country && <><span className="flag">{flag(exit.country)}</span> {exit.country}</>}
                          {exit?.country && exit?.ip && " · "}
                          {exit?.ip && <span className="mono">{exit.ip}</span>}
                          {!canReveal && <>{(exit?.country || exit?.ip) && " · "}{t("row.masked")}</>}
                          {shared >= 2 && <span>{(exit?.country || exit?.ip || !canReveal) && " · "}{t("row.sharedExit", { n: shared })}</span>}
                        </div>
                      )}
                      {check?.status === "pending" && check.afterRotation && <div className="muted small">{t("px.checking")}</div>}
                      {check?.status === "error" && (
                        <div className="warn small" title={check.error}>
                          {t(check.errorCode === "noIp" ? "px.checkNoIp" : "px.checkBad")}
                        </div>
                      )}
                      {rotation?.status === "error" && (
                        <div className="warn small" title={rotation.error}>{rotation.error ?? t("px.rotateFailed")}</div>
                      )}
                    </div>
                  ) : (
                    // Not cosmetic: the agent refuses to launch without one,
                    // unless this profile has been given permission — and then
                    // the row says so, because a profile that goes out from this
                    // machine is the one thing in the list somebody must not
                    // discover by accident.
                    <span className="warn" title={p.allow_no_proxy ? t("row.noProxyAllowed") : t("row.noProxy")}>
                      {p.allow_no_proxy ? t("row.noProxyAllowed") : t("row.noProxy")}
                    </span>
                  )}
                </td>
              )}
              {hasColumn("project") && (
                <td className="muted nowrap">
                  {p.project_name ?? <span className="dim">{t("col.noProject")}</span>}
                </td>
              )}
              <td className="actions">
              {compact ? (
                <div className="workspaceRowControls">
                  <IconButton icon="info" label={copy.details} disabled={!onEdit || !canEdit || busy} onClick={() => onEdit?.(p)} />
                  <button
                    type="button"
                    className="icon workspaceRowMore"
                    aria-label={copy.more}
                    aria-haspopup="menu"
                    title={copy.more}
                    onClick={(event) => {
                      const anchor = event.currentTarget.getBoundingClientRect();
                      setFolderMenu(null);
                      setRowMenu({ id: p.id, position: { x: anchor.right - 250, y: anchor.bottom + 4 } });
                    }}
                  >
                    <Icon name="more" />
                  </button>
                </div>
              ) : (
                <div className="rowActions">
                {!open && locked && canForce && (
                  <button className="danger" disabled={busy || starting} onClick={() => onLaunch(p, true)}>
                    {t("row.takeOver")}
                  </button>
                )}
                {!open && locked && !canForce && (
                  <span className="muted small">{t("row.askThem")}</span>
                )}
                {onShare && (p.origin === "local" || p.permissions.includes("manage_access")) && (
                  <IconButton
                    icon="lock"
                    label={t("row.shareShort")}
                    title={t("row.shareHint")}
                    disabled={busy}
                    onClick={() => onShare(p)}
                  />
                )}
                {onExtensions && canEdit && (
                  <IconButton icon="puzzle" label={t("ext.extensions")} disabled={busy} onClick={() => onExtensions(p)} />
                )}
                {onEdit && canEdit && (
                  <IconButton icon="pencil" label={t("row.edit")} disabled={busy} onClick={() => onEdit(p)} />
                )}
                {onClone && canEdit && (
                  <IconButton icon="copy" label={t("bp.clone")} disabled={busy} onClick={() => onClone(p)} />
                )}
                {onDelete && canDelete && (
                  <IconButton
                    icon="trash"
                    danger
                    label={t("row.delete")}
                    title={open ? t("row.closeFirst") : t("row.delete")}
                    disabled={busy || open}
                    onClick={() => onDelete(p)}
                  />
                )}
                </div>
              )}
              </td>
            </tr>
          );
        })}
        {windowed && end < entries.length && (
          <tr aria-hidden="true" style={{ height: (entries.length - end) * rowHeight }}>
            <td colSpan={columns} style={{ padding: 0, border: 0 }} />
          </tr>
        )}
      </tbody>
    </table>
    {rowMenu && currentMenuProfile && (
      <ProfileRowMenu name={currentMenuProfile.name} position={rowMenu.position} actions={actionsFor(currentMenuProfile)} onClose={() => setRowMenu(null)} />
    )}
    {folderMenu && <ProfileRowMenu name={menuFolder?.name ?? (resolved === "ru" ? "Папки профилей" : "Profile folders")} position={folderMenu.position} actions={folderActions} onClose={() => setFolderMenu(null)} />}
    {folderDrag.preview && <div className="folderDragPreview" aria-hidden="true" style={{ left: folderDrag.preview.left, top: folderDrag.preview.top, width: folderDrag.preview.width }}>
      <Icon name="grip" size={16} /><Icon name="folder" size={17} /><strong>{folderDrag.preview.name}</strong><span className="profileFolderCount">{folderDrag.preview.count}</span>
    </div>}
    </div>
  );
}

/** Lists longer than this are windowed; shorter ones are rendered whole. */
const WINDOW_FROM = 150;
/** Rows rendered beyond each edge of the viewport, so a wheel tick never
 *  reaches a blank row before the next range is set. */
const BUFFER = 12;
