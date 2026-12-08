// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { useEffect, useRef, useState } from "react";
import { api, type Shell } from "../api";
import { useI18n } from "../i18n";
import { DownloadProgress } from "./DownloadProgress";

const preferenceKey = "noxtrail.autoUpdates";
const preferenceEvent = "noxtrail-update-preference";
function automatic() { try { return localStorage.getItem(preferenceKey) !== "off" } catch { return true } }

/** Mounted after unlocking. Background checks never authenticate with a bundled token. */
export function UpdateCenter({ shell, settings = false }: { shell: Shell; settings?: boolean }) {
  const { resolved, say } = useI18n();
  const ru = resolved === "ru";
  const [auto, setAuto] = useState(automatic);
  const [check, setCheck] = useState<Awaited<ReturnType<typeof api.checkUpdate>> | null>(null);
  const [progress, setProgress] = useState<Awaited<ReturnType<typeof api.updateProgress>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitingForProfiles, setWaitingForProfiles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checking = useRef(false);
  const install = async (automatically = false) => {
    setBusy(true); setError(null);
    try { await api.installUpdate(); setWaitingForProfiles(false); }
    catch (e) {
      if (automatically && typeof e === "object" && e !== null && "code" in e && e.code === "profiles_open") {
        setWaitingForProfiles(true);
      } else { setWaitingForProfiles(false); setError(say(e)); }
    } finally { setBusy(false); }
  };
  const refresh = async (installAutomatically = false) => {
    if (checking.current) return;
    checking.current = true; setBusy(true); setError(null);
    try {
      const result = await api.checkUpdate(); setCheck(result);
      if (installAutomatically && result.status === "available" && automatic()) await install(true);
    } catch (e) { setError(say(e)); } finally { checking.current = false; setBusy(false); }
  };
  useEffect(() => {
    const changed = () => setAuto(automatic());
    window.addEventListener(preferenceEvent, changed);
    return () => window.removeEventListener(preferenceEvent, changed);
  }, []);
  useEffect(() => {
    if (!shell.native) return;
    let active = true;
    const poll = async () => {
      try { const result = await api.updateProgress(); if (active) setProgress(result); } catch { /* The shell may be restarting. */ }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 700);
    return () => { active = false; window.clearInterval(timer); };
  }, [shell.native]);
  useEffect(() => {
    if (!shell.native || settings || !auto) return;
    const timeout = window.setTimeout(() => void refresh(true), 5000);
    const interval = window.setInterval(() => void refresh(true), 6 * 60 * 60 * 1000);
    return () => { clearTimeout(timeout); clearInterval(interval); };
  }, [shell.native, settings, auto]);
  useEffect(() => {
    if (!auto) { setWaitingForProfiles(false); return; }
    if (!waitingForProfiles || settings) return;
    const timer = window.setInterval(() => {
      if (!checking.current) {
        checking.current = true;
        void install(true).finally(() => { checking.current = false; });
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [auto, waitingForProfiles, settings]);
  const inFlight = progress && !["idle", "failed"].includes(progress.stage);
  const visible = settings || inFlight || check?.status === "available" || waitingForProfiles || error;
  if (!visible) return null;
  const status = !check ? (ru ? "Обновления Noxtrail" : "Noxtrail updates")
    : check.status === "available" ? `${ru ? "Доступна версия" : "Version available"} ${check.latest}`
    : check.status === "current" ? (ru ? "Установлена последняя версия. Вы шикарны!" : "The latest version is installed. You're fabulous!")
    : check.status === "unpublished" ? (ru ? "Релизы ещё не опубликованы или репозиторий приватный" : "Releases are not published or the repository is private")
    : (ru ? "Не удалось проверить обновления. Проверьте подключение." : "Could not check for updates. Check your connection.");
  return <div className={settings ? "settingsGroup updateCenter" : "notice updateCenter"} role="status">
    <div className="updateCenterBody">
      <div className="updateCenterIntro"><h3>{status}</h3>
        {settings && <p className="hint">{ru ? "Только подписанные сборки Noxtrail из нашего GitHub. Установка ждёт закрытия профилей." : "Only signed Noxtrail builds from our GitHub. Close profiles before installation."}</p>}
      </div>
      {settings && <label className="updateCenterPreference"><input type="checkbox" checked={auto} onChange={event => {
          localStorage.setItem(preferenceKey, event.target.checked ? "on" : "off");
          setAuto(event.target.checked); window.dispatchEvent(new Event(preferenceEvent));
        }} /><span>{ru ? "Автоматически проверять и устанавливать обновления" : "Automatically check and install updates"}</span></label>}
      {inFlight && <DownloadProgress received={progress.received} total={progress.total} mbps={progress.mbps} eta={progress.eta_seconds} stage={progress.stage} />}
      {waitingForProfiles && <p className="hint">{ru ? "Обновление установится автоматически после закрытия профилей и завершения установки ядра. Проверяю каждые 30 секунд." : "The update will install automatically after profiles close and core installation finishes. Retrying every 30 seconds."}</p>}
      {error && <p className="error">{error}</p>}
      {!inFlight && <div className="row updateCenterActions"><button disabled={busy || !shell.native} onClick={() => void refresh()}>{busy ? (ru ? "Проверка…" : "Checking…") : (ru ? "Проверить обновления" : "Check for updates")}</button>
        {check?.status === "available" && <button className="primary" disabled={busy} onClick={() => void install()}>{ru ? "Обновить и перезапустить" : "Update and restart"}</button>}</div>}
    </div>
  </div>;
}
