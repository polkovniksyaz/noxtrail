// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type ReactNode } from "react";
import { isDesktop } from "../api";
import { useI18n } from "../i18n";
import { useAppearance } from "../theme";
import { Icon } from "./Icon";
import mark from "../../src-tauri/icons/64x64.png";

interface LockStatus { enabled: boolean; locked: boolean }
const LOCK_EVENT = "noxtrail-app-locked";
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Mount the workspace and incoming-link picker only after native unlock. */
export function AppLockGate({ children }: { children: ReactNode }) {
  useAppearance();
  const { resolved } = useI18n();
  const ru = resolved === "ru";
  const [status, setStatus] = useState<LockStatus | null>(isDesktop ? null : { enabled: false, locked: false });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = () => invoke<LockStatus>("app_lock_status").then(setStatus).catch(e => setError(errorText(e)));
  useEffect(() => {
    if (!isDesktop) return;
    void refresh();
    const locked = () => { setStatus({ enabled: true, locked: true }); setPassword(""); setError(""); };
    window.addEventListener(LOCK_EVENT, locked);
    return () => window.removeEventListener(LOCK_EVENT, locked);
  }, []);
  if (status && !status.locked) return children;
  return <main className="appUnlockScreen">
    <form className="appUnlockCard" onSubmit={async event => {
      event.preventDefault(); if (busy || !status) return;
      setBusy(true); setError("");
      try { setStatus(await invoke<LockStatus>("app_unlock", { password })); setPassword(""); }
      catch (e) { setError(errorText(e)); setPassword(""); }
      finally { setBusy(false); }
    }}>
      <div className="unlockMonogram" aria-hidden="true"><img src={mark} alt="" /></div>
      <span className="unlockBrand">NOXTRAIL</span>
      <h1>{status ? (ru ? "С возвращением" : "Welcome back") : (ru ? "Открываю Noxtrail" : "Opening Noxtrail")}</h1>
      <p>{ru ? "Введите пароль, чтобы открыть рабочее пространство." : "Enter your password to open your workspace."}</p>
      {status && <><label htmlFor="app-entry-password">{ru ? "Пароль приложения" : "Application password"}</label>
        <input id="app-entry-password" type="password" autoComplete="current-password" autoFocus maxLength={1024}
          value={password} onChange={e => setPassword(e.target.value)} required disabled={busy} />
        <button type="submit" className="primary" disabled={busy || !password}><Icon name="lock" />{busy ? (ru ? "Проверяю…" : "Checking…") : (ru ? "Разблокировать" : "Unlock")}</button></>}
      {error && <p className="error" role="alert">{error}</p>}
      {!status && error && <button type="button" onClick={() => { setError(""); void refresh(); }}>{ru ? "Повторить" : "Retry"}</button>}
    </form>
  </main>;
}

export function AppPasswordSettings() {
  const { resolved } = useI18n(); const ru = resolved === "ru";
  const [status, setStatus] = useState<LockStatus | null>(null);
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  useEffect(() => { if (isDesktop) void invoke<LockStatus>("app_lock_status").then(setStatus).catch(e => setError(errorText(e))); }, []);
  if (!isDesktop) return null;
  const save = async (remove: boolean) => {
    setBusy(true); setError(""); setNotice("");
    try {
      setStatus(await invoke<LockStatus>("app_password_set", { current, next: remove ? null : next }));
      setCurrent(""); setNext(""); setRepeat("");
      setNotice(remove ? (ru ? "Пароль отключён." : "Password removed.") : (ru ? "Пароль сохранён. Он понадобится при следующем открытии Noxtrail." : "Password saved. You will need it the next time you open Noxtrail."));
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <div className="settingsGroup appPasswordSettings">
    <div className="settingTitle"><span className="settingIcon"><Icon name="lock" size={18} /></span><div>
      <h2>{ru ? "Пароль на вход" : "Application password"}</h2>
      <p>{status?.enabled ? (ru ? "Защита включена. Для смены и отключения нужен текущий пароль." : "Protection is on. Your current password is required to change or remove it.") : (ru ? "Запрашивать пароль при открытии Noxtrail на этом компьютере." : "Ask for a password when opening Noxtrail on this computer.")}</p>
    </div></div>
    {status && <form onSubmit={e => { e.preventDefault(); void save(false); }}>
      <div className="passwordFields">
        {status.enabled && <label>{ru ? "Текущий пароль" : "Current password"}<input type="password" autoComplete="current-password" maxLength={1024} value={current} onChange={e => setCurrent(e.target.value)} required disabled={busy} /></label>}
        <label>{ru ? "Новый пароль" : "New password"}<input type="password" autoComplete="new-password" minLength={8} maxLength={1024} value={next} onChange={e => setNext(e.target.value)} required disabled={busy} placeholder={ru ? "Не менее 8 символов" : "At least 8 characters"} /></label>
        <label>{ru ? "Повторите пароль" : "Confirm password"}<input type="password" autoComplete="new-password" maxLength={1024} value={repeat} onChange={e => setRepeat(e.target.value)} required disabled={busy} /></label>
      </div>
      {repeat && next !== repeat && <p className="error">{ru ? "Пароли не совпадают." : "Passwords do not match."}</p>}
      <div className="settingsActions">
        <button className="primary" type="submit" disabled={busy || next.length < 8 || next !== repeat || (status.enabled && !current)}>{busy ? (ru ? "Сохраняю…" : "Saving…") : status.enabled ? (ru ? "Изменить пароль" : "Change password") : (ru ? "Установить пароль" : "Set password")}</button>
        {status.enabled && <><button type="button" disabled={busy || !current} onClick={() => void save(true)}>{ru ? "Отключить пароль" : "Remove password"}</button>
          <button type="button" disabled={busy} onClick={async () => {
            setError(""); try { await invoke("app_lock_now"); window.dispatchEvent(new Event(LOCK_EVENT)); } catch (e) { setError(errorText(e)); }
          }}><Icon name="lock" />{ru ? "Заблокировать" : "Lock now"}</button></>}
      </div>
      <p className="hint">{ru ? "Защищает вход в интерфейс приложения. Данные браузерных профилей не шифруются этим паролем." : "Protects entry to the application. This password does not encrypt browser profile data."}</p>
    </form>}
    {notice && <p role="status">{notice}</p>}{error && <p className="error" role="alert">{error}</p>}
  </div>;
}
