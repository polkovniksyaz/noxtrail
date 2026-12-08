// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CatalogueEntry, type ExtensionEverywhere, type ExtensionPackage, type ExtensionRule, type Profile } from "../api";
import { useI18n } from "../i18n";
import { Icon, IconButton } from "./Icon";
import { PackageButtons, packageError, readExtensionFile, skipReason } from "./ExtensionPackage";
import { WorkspaceEmpty } from "./WorkspaceEmpty";

type Source = { mode: "package"; pkg: ExtensionPackage; name: string } | { mode: "store"; id: string; name: string } | { mode: "installed"; id: string; name: string; from: string } | { mode: "copy"; id: string; name: string; from: string };
type Scope = "selected" | "all" | "future";
function storeId(value: string): string | null {
  if (/^[a-p]{32}$/.test(value.trim())) return value.trim();
  try { const url = new URL(value.trim()); return url.protocol === "https:" && ["chromewebstore.google.com", "chrome.google.com"].includes(url.hostname) ? url.pathname.split("/").find(part => /^[a-p]{32}$/.test(part)) ?? null : null; } catch { return null; }
}

export function ExtensionsView({ profiles }: { profiles: Profile[] }) {
  const { t, say, resolved } = useI18n(); const ru = resolved === "ru";
  const [rows, setRows] = useState<ExtensionEverywhere[] | null>(null);
  const [rules, setRules] = useState<ExtensionRule[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  const [scope, setScope] = useState<Scope>("selected");
  const [targets, setTargets] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState(""); const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false); const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null); const [note, setNote] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { if (source) dialog.current?.querySelector<HTMLInputElement>('input:enabled')?.focus(); }, [source?.mode]);
  const eligible = profiles.filter(profile => profile.origin === "local" || profile.permissions.includes("edit_profile"));
  const profileKey = profiles.map(profile => `${profile.origin}:${profile.id}:${profile.name}`).join("|");
  const load = useCallback(async () => {
    try { const [extensions, assignments] = await Promise.all([api.allExtensionsWith(profiles.filter(profile => profile.origin === "team").map(({ id, name }) => ({ id, name }))), api.extensionRules()]); setRows(extensions); setRules(assignments); }
    catch (problem) { setError(say(problem)); }
  }, [profileKey]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.extensionCatalogue().then(setCatalogue, problem => setError(say(problem))); }, []);
  const nameOf = (id: string) => profiles.find(profile => profile.id === id)?.name ?? id;
  const available = eligible.filter(profile => source?.mode !== "copy" || profile.id !== source.from);
  const chosen = scope === "future" ? available.filter(profile => profile.origin === "local") : scope === "all" ? available : available.filter(profile => targets.has(profile.id));
  const pastedId = storeId(link);
  const choose = (next: Source) => { setSource(next); setQuery(""); setError(null); setNote(null); if (next.mode === "copy" && scope === "future") setScope("selected"); };
  const options: { value: Scope; title: string; detail: string }[] = [
    { value: "selected", title: ru ? "Выбранные сессии" : "Selected sessions", detail: ru ? "Отметить нужные профили" : "Choose profiles below" },
    { value: "all", title: ru ? "Все существующие" : "All current sessions", detail: ru ? "Установить в доступные сессии" : "Install into available sessions" },
    { value: "future", title: ru ? "Все, включая новые" : "All, including future sessions", detail: ru ? "Автоматически на этом компьютере" : "Automatically on this computer" },
  ];
  const install = async () => {
    if (!source || busy || (scope !== "future" && !chosen.length)) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const installed: string[] = []; const deferred: string[] = []; const skipped: { id: string; reason: string }[] = [];
      if (source.mode === "copy") {
        const result = await api.copyExtensionWithState(source.from, source.id, chosen.map(profile => profile.id)); installed.push(...result.installed); skipped.push(...result.skipped);
      } else {
        const local = chosen.filter(profile => profile.origin === "local").map(profile => profile.id);
        const team = chosen.filter(profile => profile.origin === "team").map(profile => profile.id);
        if (local.length || scope === "future") {
          const result = await api.assignExtension(local, scope === "future", source.mode === "store" ? { storeId: source.id, name: source.name } : source.mode === "installed" ? { fromProfileId: source.from, extensionId: source.id } : source.pkg);
          installed.push(...result.installed); deferred.push(...result.deferred); skipped.push(...result.skipped);
        }
        if (team.length) {
          const result = source.mode === "store" ? await api.installExtensionFromStoreTeam(team, source.id) : source.mode === "installed" ? await api.copyExtensionWithState(source.from, source.id, team, false) : await api.installExtensionMany(team, source.pkg);
          installed.push(...result.installed); skipped.push(...result.skipped);
        }
      }
      await load();
      setNote([`${ru ? "Установлено в сессии" : "Installed in sessions"}: ${installed.length}.`, deferred.length ? `${ru ? "При следующем запуске" : "On next launch"}: ${deferred.length}.` : "", scope === "future" ? (ru ? "Автоустановка включена для всех локальных сессий, включая будущие." : "Automatic installation enabled for all local sessions, including future ones.") : ""].filter(Boolean).join(" "));
      if (skipped.length) setError(skipped.map(item => `${nameOf(item.id)}: ${skipReason(t, item.reason)}`).join("; "));
      setSource(null);
    } catch (problem) { setError(packageError(t, say, problem)); } finally { setBusy(false); }
  };
  const disableRule = async (id: string) => {
    setBusy(true); setError(null);
    try { await api.removeExtensionRule(id); await load(); setNote(ru ? "Правило отключено. Уже установленные расширения сохранены." : "Rule disabled. Installed extensions are kept."); }
    catch (problem) { setError(say(problem)); } finally { setBusy(false); }
  };
  const pending = rules.filter(rule => !rows?.some(extension => extension.id === rule.id));
  const automatic = rules.filter(rule => rule.all_profiles);
  return <section className="extensionsWorkspace">
    <div className="toolbar workspaceToolbar"><span className="workspaceSectionBadge"><Icon name="puzzle" />{ru ? "Установлено" : "Installed"}<span>{rows?.length ?? "—"}</span></span>{automatic.length > 0 && <span className="extensionAutoSummary"><Icon name="spark" size={13} />{ru ? "Автоустановка" : "Automatic"}: {automatic.length}</span>}<div className="spacer" /><IconButton icon="refresh" label={t("bar.refresh")} disabled={busy} onClick={() => { setError(null); void load(); }} /></div>
    {note && <div className="notice extensionNotice" role="status"><Icon name="puzzle" /><span>{note}</span><button className="ghost" onClick={() => setNote(null)}>{t("app.dismiss")}</button></div>}
    {error && <div className="notice warnBar" role="alert">{error}<button className="ghost" onClick={() => setError(null)}>{t("app.dismiss")}</button></div>}
    <div className={`extensionAddCard${dragging ? " draggingPackage" : ""}`} onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={async event => {
      event.preventDefault(); setDragging(false); if (busy) return;
      const file = event.dataTransfer.files[0];
      if (file) { try { choose({ mode: "package", pkg: await readExtensionFile(file), name: file.name }); } catch (problem) { setError(packageError(t, say, problem)); } }
      else { const text = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain"); if (text) setLink(text.trim()); }
    }}>
      <div className="extensionAddTitle"><span className="extensionTileIcon"><Icon name="puzzle" size={23} /></span><div><h2>{ru ? "Добавить расширение" : "Add an extension"}</h2><p>{ru ? "Вставьте ссылку из Chrome Web Store или загрузите своё расширение." : "Paste a Chrome Web Store link or upload your own extension."}</p></div></div>
      <form className="extensionLinkForm" onSubmit={event => { event.preventDefault(); if (pastedId) choose({ mode: "store", id: pastedId, name: catalogue.find(entry => entry.id === pastedId)?.name ?? pastedId }); }}><div className="extensionLinkInput"><Icon name="globe" /><input aria-label={ru ? "Ссылка или ID расширения" : "Extension link or ID"} value={link} disabled={busy} onChange={event => setLink(event.target.value)} placeholder="https://chromewebstore.google.com/detail/…" spellCheck={false} /></div><button className="primary workspaceAction" type="submit" disabled={busy || !pastedId}>{ru ? "Продолжить" : "Continue"}<Icon name="chevron" size={13} /></button></form>
      {link.trim() && !pastedId && <p className="extensionInputHint">{ru ? "Нужна ссылка Chrome Web Store или ID расширения из 32 букв a–p." : "Enter a Chrome Web Store link or a 32-letter extension ID (a–p)."}</p>}
      <div className="extensionUploadRow"><span><Icon name="upload" size={14} />{ru ? "Перетащите .crx / .zip сюда или выберите" : "Drop a .crx / .zip here or choose"}</span><PackageButtons disabled={busy} fileLabel={ru ? "Файл .crx / .zip" : ".crx / .zip file"} folderLabel={ru ? "Папку" : "Folder"} onPicked={(pkg, name) => choose({ mode: "package", pkg, name })} onError={problem => setError(packageError(t, say, problem))} /></div>
    </div>
    {automatic.length > 0 && <section className="extensionSection"><div className="extensionSectionTitle"><h2>{ru ? "Автоустановка" : "Automatic installation"}</h2><span>{ru ? "Для всех локальных сессий, в том числе новых" : "For all local sessions, including future ones"}</span></div><div className="extensionAutoList">{automatic.map(rule => <div className="extensionAutoRow" key={rule.id}><span className="extensionTileIcon"><Icon name="spark" /></span><div><strong>{rule.name}</strong><small>{ru ? "Применяется до открытия браузера" : "Applied before the browser opens"}</small></div><button className="ghost" disabled={busy} onClick={() => void disableRule(rule.id)}>{ru ? "Отключить" : "Disable"}</button></div>)}</div></section>}
    <section className="extensionSection"><div className="extensionSectionTitle"><h2>{ru ? "Установленные расширения" : "Installed extensions"}</h2><span>{ru ? "Управление расширениями в ваших сессиях" : "Manage extensions across your sessions"}</span></div>
      {rows === null ? <p className="empty">{t("ext.loading")}</p> : rows.length === 0 ? <WorkspaceEmpty icon="puzzle">{ru ? "Расширений пока нет. Добавьте первое по ссылке или из файла." : "No extensions yet. Add one by link or from a file."}</WorkspaceEmpty> : <div className="extensionInstalledList">{rows.map(extension => <article className="extensionInstalledRow" key={extension.id}>
        <div className="extensionInstalledName"><span className="extensionTileIcon"><Icon name="puzzle" size={20} /></span><div><strong title={extension.id}>{extension.name}</strong><span className="extensionVersion">{extension.version}</span><p>{ru ? "Сессий" : "Sessions"}: {extension.profiles.length}{rules.some(rule => rule.id === extension.id && rule.all_profiles) && <span className="extensionAutoTag"><Icon name="spark" size={11} />{ru ? "Все и новые" : "All & future"}</span>}</p></div></div>
        <div className="extensionCarriers tags">{extension.profiles.slice(0, 6).map(profile => <span key={profile.id}>{nameOf(profile.id)}</span>)}{extension.profiles.length > 6 && <span>+{extension.profiles.length - 6}</span>}</div>
        <div className="extensionRowActions"><button disabled={busy} onClick={() => { const from = extension.profiles[0]; if (from) choose({ mode: "installed", id: extension.id, name: extension.name, from: from.id }); }} title={ru ? "Установить расширение в другие сессии" : "Install extension into other sessions"}>{ru ? "Установить…" : "Install…"}</button><button className="ghost" disabled={busy || eligible.length < 2} onClick={() => { const from = extension.profiles.find(profile => !profiles.find(row => row.id === profile.id)?.running) ?? extension.profiles[0]; if (from) choose({ mode: "copy", id: extension.id, name: extension.name, from: from.id }); }}>{ru ? "Копировать с данными…" : "Copy with data…"}</button><IconButton icon="trash" label={ru ? `Удалить ${extension.name} везде` : `Remove ${extension.name} everywhere`} disabled={busy} onClick={async () => {
          setBusy(true); setError(null);
          try { await api.removeExtensionRule(extension.id); for (const profile of extension.profiles) await api.removeExtension(profile.id, extension.id); await load(); setNote(ru ? `${extension.name}: удалено из сессий, автоустановка отключена.` : `${extension.name}: removed from sessions and automatic installation disabled.`); }
          catch (problem) { setError(say(problem)); } finally { setBusy(false); }
        }} /></div>
      </article>)}</div>}
      {pending.length > 0 && <div className="extensionPendingList">{pending.map(rule => <div key={rule.id}><Icon name="loader" size={14} /><span><strong>{rule.name}</strong> — {ru ? "ожидает установки при запуске сессии" : "waiting for a session to launch"}</span><button className="ghost" disabled={busy} onClick={() => void disableRule(rule.id)}>{ru ? "Отменить" : "Cancel"}</button></div>)}</div>}
    </section>
    <section className="extensionSection"><div className="extensionSectionTitle"><h2>{ru ? "Каталог" : "Catalogue"}</h2><span>{ru ? "Быстрая установка из Chrome Web Store" : "Quick installation from Chrome Web Store"}</span></div><div className="extensionCatalogue">{catalogue.map(entry => <article key={entry.id}><div className="extensionCatalogueTop"><span className="extensionTileIcon"><Icon name="puzzle" size={19} /></span><h3>{entry.name}</h3></div><p>{ru ? entry.summary.ru : entry.summary.en}</p><div><small>{entry.licence}</small><button disabled={busy} onClick={() => choose({ mode: "store", id: entry.id, name: entry.name })}><Icon name="plus" size={13} />{ru ? "Установить" : "Install"}</button></div></article>)}</div></section>
    {source && <div className="scrim" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setSource(null); }}><div className="modal extensionInstallDialog" ref={dialog} role="dialog" aria-modal="true" aria-label={ru ? "Установка расширения" : "Install extension"} onKeyDown={event => {
      if (event.key === "Escape" && !busy) setSource(null);
      if (event.key === "Tab") {
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled'));
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
      }
    }}>
      <div className="modalHead"><span className="extensionTileIcon"><Icon name="puzzle" size={22} /></span><div><h2>{source.name}</h2><p>{source.mode === "copy" ? (ru ? "Скопировать расширение вместе с его данными" : "Copy the extension with its data") : (ru ? "Выберите, куда установить расширение" : "Choose where to install this extension")}</p></div></div>
      <div className="extensionInstallBody"><div className="extensionScopeChoices" role="radiogroup" aria-label={ru ? "Куда установить" : "Installation scope"}>{options.filter(option => source.mode !== "copy" || option.value !== "future").map(option => <label key={option.value} data-selected={scope === option.value}><input type="radio" name="extension-scope" value={option.value} checked={scope === option.value} disabled={busy} onChange={() => setScope(option.value)} /><strong>{option.title}</strong><span>{option.detail}</span></label>)}</div>
        {source.mode === "copy" && <label className="extensionCopySource">{ru ? "Скопировать из" : "Copy from"}<select disabled={busy} value={source.from} onChange={event => setSource({ ...source, from: event.target.value })}>{rows?.find(extension => extension.id === source.id)?.profiles.map(profile => <option value={profile.id} key={profile.id}>{nameOf(profile.id)}</option>)}</select></label>}
        {scope === "selected" && <div className="extensionTargetPicker"><div><input type="search" placeholder={ru ? "Найти сессию…" : "Find a session…"} aria-label={ru ? "Поиск сессий" : "Search sessions"} value={query} onChange={event => setQuery(event.target.value)} /><button className="ghost" disabled={busy} onClick={() => setTargets(new Set(available.map(profile => profile.id)))}>{ru ? "Выбрать все" : "Select all"}</button><button className="ghost" disabled={busy} onClick={() => setTargets(new Set())}>{ru ? "Сбросить" : "Clear"}</button></div><div className="extensionTargetList">{available.filter(profile => `${profile.name} ${profile.project_name ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(profile => <label key={profile.id}><input type="checkbox" disabled={busy} checked={targets.has(profile.id)} onChange={event => setTargets(current => { const next = new Set(current); event.target.checked ? next.add(profile.id) : next.delete(profile.id); return next; })} /><span><strong>{profile.name}</strong><small>{profile.project_name || (ru ? "Без папки" : "Unassigned")}{profile.origin === "team" ? (ru ? " · Командная" : " · Team") : ""}</small></span>{profile.running && <em>{ru ? "Запущена" : "Running"}</em>}</label>)}{available.length === 0 && <p>{ru ? "Нет доступных сессий. Автоустановку для будущих сессий можно включить заранее." : "No available sessions. You can enable installation for future sessions in advance."}</p>}</div></div>}
        {scope === "all" && <p className="extensionScopeHint">{ru ? `Будет установлено в ${chosen.length} сессий. Новые сессии это правило не затрагивает.` : `Install into ${chosen.length} sessions. Future sessions are not included.`}</p>}
        {scope === "future" && <p className="extensionScopeHint"><Icon name="spark" />{ru ? "Расширение будет автоматически добавляться во все локальные сессии на этом компьютере, включая созданные позже. Правило можно отключить в разделе «Автоустановка»." : "Automatically add this extension to all local sessions on this computer, including those created later. You can disable this under Automatic installation."}</p>}
        <p className="extensionRestartHint">{ru ? "Запущенные локальные сессии получат расширение при следующем запуске. Командные сессии должны быть закрыты." : "Running local sessions receive the extension on their next launch. Team sessions must be closed."}</p>
      </div><div className="modalFoot"><span className="muted small">{ru ? "Сессий" : "Sessions"}: {chosen.length}</span><div className="spacer" /><button className="ghost" disabled={busy} onClick={() => setSource(null)}>{t("ui.cancel")}</button><button className="primary workspaceAction" disabled={busy || (scope !== "future" && chosen.length === 0)} onClick={() => void install()}>{busy ? <><span className="launchSpinner"><Icon name="loader" size={16} /></span>{ru ? "Устанавливаю…" : "Installing…"}</> : <><Icon name={source.mode === "copy" ? "copy" : "plus"} />{scope === "future" ? (ru ? "Включить автоустановку" : "Enable automatic installation") : (ru ? "Установить" : "Install")}</>}</button></div>
    </div></div>}
  </section>;
}
