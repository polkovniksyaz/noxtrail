// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Shell, type UpdateState, type UpdatePreferences, type UpdateChannel } from "../api";
import { useI18n } from "../i18n";
import { DownloadProgress } from "./DownloadProgress";
import { useAsk } from "./Ask";
import { Select } from "./Select";
import { Icon } from "./Icon";

const changed = "noxtrail-update-center";
const activeStages = ["checking", "downloading", "verifying", "preparing", "installing"];
const channels: Record<UpdateChannel, string> = { stable: "Stable", beta: "Public Beta", dev: "Developer Beta" };

/** Only the workspace instance runs automation. Settings share native state. */
export function UpdateCenter({ shell, settings = false }: { shell: Shell; settings?: boolean }) {
  const { resolved, say } = useI18n(); const ru = resolved === "ru";
  const text = (r: string, e: string) => ru ? r : e;
  const explain = (value: unknown) => {
    const code = typeof value === "object" && value !== null && "code" in value ? value.code : null;
    if (code === "update_files_busy" || value === "A Noxtrail file is still in use. Close other Noxtrail copies and MCP clients, then retry. The installer has not been started.") {
      return text("Windows ещё удерживает файл Noxtrail. Закройте другие копии приложения и MCP-клиенты, затем повторите попытку. Установщик не запускался.", "Windows is still holding a Noxtrail file. Close other app copies and MCP clients, then retry. The installer has not been started.");
    }
    if (code === "update_files_unavailable" || value === "A Noxtrail file cannot be replaced. Check the installation folder permissions and retry. The installer has not been started.") {
      return text("Файл Noxtrail недоступен для замены. Проверьте права на папку установки и повторите попытку. Установщик не запускался.", "A Noxtrail file cannot be replaced. Check the installation folder permissions and retry. The installer has not been started.");
    }
    return say(value);
  };
  const { ask, dialog } = useAsk();
  const [state, setState] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(false), [versions, setVersions] = useState<string[] | null>(null), [rollback, setRollback] = useState("");
  const working = useRef(false), shown = useRef(""), mounted = useRef(true);
  const modal = useRef<HTMLElement>(null);
  const publish = (next: UpdateState) => { if (mounted.current) setState(next); window.dispatchEvent(new CustomEvent(changed, { detail: next })); };
  const action = async (name: string, version?: string, confirmed = false) => {
    setBusy(true); setError(null); working.current = true;
    try { publish(await api.updateAction(name, version, confirmed)); }
    catch (e) { setError(typeof e === "object" && e !== null && "code" in e && e.code === "profiles_open" ? null : explain(e)); try { publish(await api.updateCenter()); } catch { /* Installer may have closed the shell. */ } }
    finally { if (mounted.current) setBusy(false); working.current = false; }
  };
  const preferences = async (patch: Partial<UpdatePreferences>, consent = false) => {
    if (!state) return; setBusy(true); setError(null);
    try { publish(await api.updatePreferences({ ...state.prefs, ...patch }, consent)); }
    catch (e) { setError(say(e)); } finally { setBusy(false); }
  };
  useEffect(() => {
    mounted.current = true; if (!shell.native) return; let active = true;
    const poll = async () => {
      try { let next = await api.updateCenter();
        if (!settings && !next.migrated && !working.current) {
          let legacy: string | undefined; try { legacy = localStorage.getItem("noxtrail.autoUpdates") ?? undefined; } catch { /* Native storage is authoritative. */ }
          next = await api.updatePreferences(next.prefs, false, legacy);
        } if (active) setState(next);
      } catch { /* Retry temporary IPC failures. */ }
    };
    const onChanged = (event: Event) => { if (active) setState((event as CustomEvent<UpdateState>).detail); };
    window.addEventListener(changed, onChanged); void poll();
    const timer = window.setInterval(() => void poll(), 900);
    const tick = async () => { if (working.current) return; working.current = true;
      try { const next = await api.updateTick(); if (active) publish(next); } catch { /* Poll displays the persisted error. */ } finally { working.current = false; }
    };
    const first = !settings ? window.setTimeout(() => void tick(), 5000) : undefined;
    const periodic = !settings ? window.setInterval(() => void tick(), 30_000) : undefined;
    return () => { active = false; mounted.current = false; clearInterval(timer); clearTimeout(first); clearInterval(periodic); window.removeEventListener(changed, onChanged); };
  }, [shell.native, settings]);
  useEffect(() => {
    if (!state?.notify) shown.current = "";
    if (settings || !state?.notify || !state.release || activeStages.includes(state.stage)) return; let active = true;
    const key = `${state.release.channel}:${state.release.version}:${state.release.critical}`;
    const tryShow = async () => {
      if (!document.hasFocus() || document.visibilityState !== "visible" || shown.current === key || document.querySelector('[role="dialog"]')) return;
      try { if (await api.updateCanNotify() && active && document.hasFocus()) { shown.current = key; setNotice(true); } } catch { /* Never grab focus. */ }
    };
    void tryShow(); window.addEventListener("focus", tryShow); const timer = setInterval(() => void tryShow(), 5000);
    return () => { active = false; clearInterval(timer); window.removeEventListener("focus", tryShow); };
  }, [settings, state?.notify, state?.release?.version, state?.release?.critical, state?.stage]);
  useEffect(() => { if (!notice) return; const previous = document.activeElement as HTMLElement | null; modal.current?.querySelector<HTMLButtonElement>("button")?.focus(); return () => previous?.focus(); }, [notice]);

  if (!shell.native) return settings ? <p className="hint">{text("Центр обновлений доступен в приложении Noxtrail.", "The update center is available in the Noxtrail desktop app.")}</p> : null;
  if (!state) return settings ? <div className="settingsGroup updateCenter"><h3>{text("Обновление ПО", "Software Update")}</h3><p className="hint">{text("Подключение к центру обновлений…", "Connecting to the update center…")}</p></div> : null;
  const release = state.release, inFlight = busy || activeStages.includes(state.stage);
  const previewBlocked = state.preview_installation_blocked === true;
  const statuses: Record<string, string> = {
    idle: text("Обновление ПО", "Software Update"), current: text("Установлена последняя версия. Вы шикарны!", "The latest version is installed. You're fabulous!"),
    preview: text("Тестовый режим — установка отключена", "Preview mode — installation disabled"),
    checking: text("Проверка обновлений…", "Checking for updates…"), available: text("Доступно обновление", "Update available"), downloading: text("Загрузка обновления", "Downloading update"),
    verifying: text("Проверка подписи", "Verifying signature"), ready: text("Готово к установке", "Ready to install"), waiting_profiles: text("Ожидание закрытия профилей", "Waiting for profiles to close"),
    preparing: text("Подготовка к установке…", "Preparing installation…"),
    installing: text("Установка обновления", "Installing update"), waiting_stable: text("Ожидание стабильного обновления", "Waiting for a stable update"), error: text("Ошибка обновления", "Update error"),
  };
  const date = (value: string | number | null) => value == null ? text("Ещё не проверяли", "Not checked yet") : new Date(typeof value === "number" ? value * 1000 : value).toLocaleString(ru ? "ru-RU" : "en-US");
  const details = release && <>
    <dl className="updateFacts">{[[text("Установлено", "Installed"), state.current], [text("Доступно", "Available"), release.version], [text("Канал", "Channel"), channels[release.channel]], [text("Дата выпуска", "Release date"), release.date ? date(release.date) : "—"], ...(release.size == null ? [] : [[text("Размер загрузки", "Download size"), `${(release.size / 1048576).toFixed(1)} ${text("МиБ", "MiB")}`]])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {release.critical && <p className="updateCritical">{text("Критическое обновление безопасности", "Critical security update")}</p>}
    <div className="updateNotes"><h4>{text("Что нового", "What's new")}</h4><p>{release.notes || text("Описание изменений не опубликовано.", "Release notes have not been published.")}</p></div>
    <p className="hint">{text("При установке Windows может запросить права администратора. Открытые профили не будут закрыты принудительно.", "Windows may request administrator permission during installation. Open profiles will never be force-closed.")}</p>
  </>;
  const chooseChannel = async (channel: UpdateChannel) => {
    if (channel === state.prefs.channel) return;
    if (channel !== "stable" && await ask({ title: text("Бета-обновления", "Beta updates"), detail: text("Предварительные версии Noxtrail могут содержать ошибки и незавершённые функции. Перед установкой рекомендуется создать резервную копию пользовательских данных", "Preview versions of Noxtrail may contain bugs and unfinished features. Back up your user data before installing."), confirmLabel: text("Включить бета-обновления", "Enable beta updates") }) === null) return;
    await preferences({ channel }, channel !== "stable");
  };
  const startRollback = async () => {
    if (!rollback) return;
    if (await ask({ title: text(`Откатиться на ${rollback}?`, `Roll back to ${rollback}?`), detail: text("Старые версии могут не поддерживать новые данные и исправления безопасности. Создайте резервную копию всех данных Noxtrail. Продолжая, вы подтверждаете, что резервная копия готова. Установщик будет проверен перед установкой.", "Older versions may not support newer data and security fixes. Back up all Noxtrail data. Continuing confirms your backup is ready. The installer will be verified before installation."), confirmLabel: text("Копия готова, выбрать версию", "Backup ready, select version"), danger: true }) === null) return;
    await action("rollback", rollback, true);
  };
  return <>
    {settings && <div className="settingsGroup updateCenter" data-update-stage={state.stage}><div className="updateCenterBody">
      <div className="updateHero"><span className="updateHeroIcon"><Icon name="refresh" /></span><div><h3>{text("Обновление ПО", "Software Update")}</h3><p className="hint">Noxtrail Update Center</p></div><span className="updateChannelBadge">{channels[state.prefs.channel]}</span></div>
      {previewBlocked && <p className="hint">{text("Это тестовая копия. Проверка и загрузка обновлений доступны; установка отключена, чтобы не менять основной Noxtrail.", "This is a preview copy. You can check for and download updates; installation is disabled to protect your main Noxtrail installation.")}</p>}
      <div className="updateStatus" role="status" aria-live="polite"><strong>{statuses[state.stage] ?? state.stage}</strong>{state.scheduled && <span>{text("Установится при выходе из Noxtrail", "Will install when you quit Noxtrail")}</span>}</div>
      <dl className="updateFacts"><div><dt>Noxtrail</dt><dd>{state.current}</dd></div><div><dt>Chromium</dt><dd>{shell.core_version ?? text("Не установлено / недоступно", "Not installed / unavailable")}</dd></div><div><dt>{text("Последняя проверка", "Last checked")}</dt><dd>{date(state.last_check)}</dd></div></dl>
      {state.stage === "waiting_stable" && <p className="hint">{text("Предварительная сборка сохранена. Мы предложим стабильную версию, когда она будет новее установленной.", "Your preview build is retained. A stable version will be offered when it is newer than the installed build.")}</p>}
      {release && <details className="updateRelease" open><summary>{release.rollback ? text("Выбрана версия для отката", "Rollback version selected") : text("Доступная версия", "Available version")} · {release.version}</summary>{details}</details>}
      {["downloading", "verifying"].includes(state.stage) && <DownloadProgress received={state.received} total={state.total} mbps={state.mbps} eta={state.eta_seconds} stage={state.stage} />}
      {(error || state.error) && <p className="error" role="alert">{error ?? explain(state.error)}</p>}
      {state.installation_paused && !previewBlocked && <p className="hint">{text("Автоустановка этой версии приостановлена. Для повтора нажмите «Обновить сейчас».", "Automatic installation of this version is paused. Choose Update now to retry.")}</p>}
      {state.download_paused && <p className="hint">{text("Загрузка приостановлена. Для повтора нажмите «Загрузить обновление».", "Download is paused. Choose Download update to retry.")}</p>}
      <div className="row updateCenterActions"><button disabled={inFlight} onClick={() => void action("check")}><Icon name="refresh" />{text("Проверить наличие обновлений", "Check for updates")}</button>
        {release && !state.scheduled && <><button className="primary" disabled={inFlight || previewBlocked} onClick={() => void action("install")}>{release.rollback ? text("Установить выбранную версию", "Install selected version") : text("Обновить сейчас", "Update now")}</button><button disabled={inFlight || previewBlocked} onClick={() => void action("exit")}>{text("Обновить при выходе", "Update on quit")}</button></>}
        {release && !state.ready && <button disabled={inFlight} onClick={() => void action("download")}>{text("Загрузить обновление", "Download update")}</button>}
        {(state.scheduled || state.install_requested) && <button onClick={() => void action("unschedule")}>{text("Отменить запланированную установку", "Cancel scheduled installation")}</button>}
        {state.stage === "downloading" && <button onClick={() => void api.updateAction("cancel").catch(e => setError(say(e)))}>{text("Отменить загрузку", "Cancel download")}</button>}
      </div>
      <div className="updateDivider" /><h4>{text("Автоматические обновления", "Automatic updates")}</h4>
      {([
        ["auto_check", text("Автоматическая проверка обновлений", "Automatically check for updates"), text("Проверять при открытии и каждые 6 часов.", "Check on launch and every 6 hours.")],
        ["background_download", text("Фоновая загрузка обновлений", "Download updates in the background"), text("Загружать подписанный установщик без запроса прав администратора.", "Download the signed installer without requesting administrator permission.")],
        ["auto_install", text("Автоматическая установка обновлений", "Automatically install updates"), text("Устанавливать только после закрытия профилей и завершения работы с ядром. Возможен запрос UAC.", "Install only after profiles close and core operations finish. UAC permission may be needed.")],
        ["notifications", text("Уведомления о новых версиях", "New version notifications"), text("Предлагать обновление, когда Noxtrail активен и профили закрыты.", "Offer updates when Noxtrail is focused and profiles are closed.")],
      ] as const).map(([key, title, description]) => <label className="updateToggle" key={key}><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={state.prefs[key]} disabled={inFlight || (previewBlocked && key === "auto_install")} onChange={event => void preferences({ [key]: event.target.checked })} /></label>)}
      <div className="updateDivider" /><div className="updateBeta"><div><h4>{text("Бета-обновления", "Beta updates")}</h4><p className="hint">{text("Добровольно, без регистрации. Можно выйти в любой момент.", "Optional, no registration. Leave at any time.")}</p></div><Select value={state.prefs.channel} disabled={inFlight} onChange={event => void chooseChannel(event.target.value as UpdateChannel)} aria-label={text("Канал обновлений", "Update channel")}><option value="stable">{text("Выключено — Stable", "Off — Stable")}</option><option value="beta">Public Beta</option><option value="dev">Developer Beta</option></Select></div>
      <details className="updateHistory"><summary>{text("История установленных обновлений", "Installed update history")}</summary><ul>{[...state.history].reverse().map((entry, n) => <li key={`${entry.version}-${n}`}><strong>{entry.version}</strong><span>{channels[entry.channel]}</span><time>{date(entry.installed_at)}</time></li>)}</ul><p className="hint">{text("Первая запись отмечает обнаруженную сборку при первом запуске центра обновлений.", "The first entry records the build detected on the first update center launch.")}</p></details>
      <details className="updateHistory"><summary>{text("Вернуться к предыдущей версии", "Return to an earlier version")}</summary><p className="hint">{text("Только ручной откат на подписанные релизы Noxtrail. Новая версия данных может быть несовместима со старой сборкой.", "Manual rollback to signed Noxtrail releases only. Newer data may be incompatible with older builds.")}</p><div className="row updateCenterActions"><button disabled={inFlight} onClick={() => { setBusy(true); api.updateReleaseHistory().then(setVersions).catch(e => setError(say(e))).finally(() => setBusy(false)); }}>{text("Загрузить список версий", "Load earlier versions")}</button>{versions && <><Select value={rollback} onChange={event => setRollback(event.target.value)} aria-label={text("Предыдущая версия", "Earlier version")}><option value="">{text("Выберите версию…", "Select a version…")}</option>{versions.map(v => <option key={v} value={v}>{v}</option>)}</Select><button disabled={!rollback || inFlight} onClick={() => void startRollback()}>{text("Выбрать для отката", "Select for rollback")}</button>{versions.length === 0 && <span className="hint">{text("Подходящих подписанных версий пока нет.", "No eligible signed versions yet.")}</span>}</>}</div></details>
      <p className="hint updateTrust">{text("HTTPS · Подпись Noxtrail · Защита от автоматического понижения версии", "HTTPS · Noxtrail signature · Automatic downgrade protection")}</p>
    </div></div>}
    {!settings && !notice && (["downloading", "verifying", "waiting_profiles", "installing"].includes(state.stage) || state.scheduled || error) && <aside className="updateFloating" role="status" aria-live="polite"><strong>Noxtrail · {statuses[state.stage] ?? state.stage}</strong>{["downloading", "verifying"].includes(state.stage) && <DownloadProgress received={state.received} total={state.total} mbps={state.mbps} eta={state.eta_seconds} stage={state.stage} />}{state.scheduled && <p className="hint">{text("Установка запланирована при выходе", "Scheduled to install on quit")}</p>}{error && <><p className="error">{error}</p><button onClick={() => setError(null)}>{text("Закрыть", "Dismiss")}</button></>}</aside>}
    {!settings && notice && release && createPortal(<div className="scrim updateScrim" onMouseDown={event => { if (event.target === event.currentTarget) { setNotice(false); void action("later"); } }}><section ref={modal} className="updateModal" role="dialog" aria-modal="true" aria-labelledby="update-offer-title" onKeyDown={event => {
      if (event.key === "Escape") { setNotice(false); void action("later"); }
      if (event.key === "Tab") { const buttons = Array.from(modal.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []); const first = buttons[0], last = buttons[buttons.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
    }}><div className="updateHero"><span className="updateMonogram">N</span><div><h2 id="update-offer-title">{text("Обновление Noxtrail", "Noxtrail update")}</h2><p className="hint">{text("Доступна новая версия", "A new version is available")}</p></div></div>{details}<div className="updateOfferActions"><button className="primary" disabled={previewBlocked} onClick={() => { setNotice(false); void action("install"); }}>{text("Обновить сейчас", "Update now")}</button><button disabled={previewBlocked} onClick={() => { setNotice(false); void action("exit"); }}>{text("Обновить при выходе", "Update on quit")}</button><button onClick={() => { setNotice(false); void action("later"); }}>{text("Напомнить позже", "Remind me later")}</button><button className="updateQuiet" onClick={() => { setNotice(false); void action("skip"); }}>{text("Не напоминать об этой версии", "Skip this version")}</button></div></section></div>, document.body)}
    {dialog}
  </>;
}
