// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, isDesktop, type DefaultBrowserState, type IncomingBrowserLink, type Profile } from "../api";
import { useI18n } from "../i18n";

function labels(language: string) {
  if (language === "ru") return {
    settings: "Браузер по умолчанию",
    hint: "Выбирай профиль Noxtrail при открытии ссылок из других приложений.",
    configure: "Сделать браузером по умолчанию",
    active: "Noxtrail уже установлен как браузер по умолчанию.",
    title: "Открыть ссылку в профиле",
    profile: "Выбери профиль",
    loading: "Загружаю профили…",
    empty: "Нет профилей, в которых можно открыть ссылку.",
    retry: "Повторить загрузку профилей",
    running: "Запущен",
    stopped: "Закрыт",
    open: "Открыть ссылку",
    start: "Запустить и открыть",
    opening: "Открываю…",
    local: "Локальный",
    team: "Командный",
  };
  if (language === "zh" || language === "zh-TW") return {
    settings: "默认浏览器",
    hint: "打开其他应用中的链接时，可以选择一个 Noxtrail 环境。",
    configure: "设为默认浏览器",
    active: "Noxtrail 已设为默认浏览器。",
    title: "在环境中打开链接",
    profile: "选择环境",
    loading: "正在加载环境…",
    empty: "没有可打开此链接的环境。",
    retry: "重新加载环境",
    running: "运行中",
    stopped: "已关闭",
    open: "打开链接",
    start: "启动并打开链接",
    opening: "正在打开…",
    local: "本地",
    team: "团队",
  };
  return {
    settings: "Default browser",
    hint: "Choose a Noxtrail profile when you open a link from another app.",
    configure: "Set as default browser",
    active: "Noxtrail is already the default browser.",
    title: "Open link in a profile",
    profile: "Choose a profile",
    loading: "Loading profiles…",
    empty: "No profiles are available to open this link.",
    retry: "Reload profiles",
    running: "Running",
    stopped: "Closed",
    open: "Open link",
    start: "Launch and open",
    opening: "Opening…",
    local: "Local",
    team: "Team",
  };
}

export function DefaultBrowserSettings() {
  const { resolved, say } = useI18n();
  const copy = labels(resolved);
  const [state, setState] = useState<DefaultBrowserState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    const refresh = () => void api.defaultBrowserState().then(value => {
      if (active) setState(value);
    }).catch(() => {});
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, []);

  if (!state?.supported) return null;
  return (
    <div className="settingsGroup defaultBrowserSetting">
      <div>
        <h2>{copy.settings}</h2>
        <p role="status">{state.is_default ? copy.active : copy.hint}</p>
      </div>
      {!state.is_default && <button type="button" disabled={busy} onClick={async () => {
        setBusy(true);
        setError(null);
        try {
          setState(await api.configureDefaultBrowser());
        } catch (problem) {
          setError(say(problem));
        } finally {
          setBusy(false);
        }
      }}>{copy.configure}</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

export function BrowserLinks() {
  const [link, setLink] = useState<IncomingBrowserLink | null>(null);
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let revision = 0;
    let unlisten: (() => void) | undefined;
    const sync = () => {
      const request = ++revision;
      void api.pendingBrowserLink().then(value => {
        if (active && request === revision) setLink(value);
      }).catch(() => {});
    };
    refresh.current = sync;
    sync();
    void listen("browser-links-changed", sync).then(stop => {
      if (active) {
        unlisten = stop;
        sync();
      } else {
        stop();
      }
    }).catch(() => {});
    window.addEventListener("focus", sync);
    return () => {
      active = false;
      unlisten?.();
      window.removeEventListener("focus", sync);
    };
  }, []);

  return link && <LinkPicker key={link.id} link={link} advance={() => refresh.current()} />;
}

function LinkPicker({ link, advance }: { link: IncomingBrowserLink; advance: () => void }) {
  const { resolved, t, say } = useI18n();
  const copy = labels(resolved);
  const dialog = useRef<HTMLDialogElement>(null);
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  useEffect(() => {
    let active = true;
    void api.browserLinkProfiles().then(rows => {
      if (!active) return;
      const sorted = rows.slice().sort((first, second) => Number(second.running) - Number(first.running));
      setProfiles(sorted);
      const running = sorted.find(profile => profile.running);
      if (running) setSelection(`${running.origin}:${running.id}`);
    }).catch(problem => {
      if (active) setLoadError(say(problem));
    });
    return () => { active = false; };
  }, [loadAttempt]);

  const choice = profiles?.find(profile => `${profile.origin}:${profile.id}` === selection);
  const dismiss = async () => {
    if (busy) return;
    try {
      await api.dismissBrowserLink(link.id);
      advance();
    } catch (problem) {
      setError(say(problem));
    }
  };

  return (
    <dialog
      className="modal browserLinkDialog"
      aria-labelledby="browser-link-title"
      ref={dialog}
      onCancel={event => { event.preventDefault(); void dismiss(); }}
    >
      <form onSubmit={async event => {
        event.preventDefault();
        if (!choice || busy) return;
        setBusy(true);
        setError(null);
        try {
          await api.openBrowserLink(link.id, choice.id, choice.origin);
          advance();
        } catch (problem) {
          setError(say(problem));
          setBusy(false);
        }
      }}>
        <div className="modalHead"><h2 id="browser-link-title">{copy.title}</h2></div>
        <div className="modalBody browserLinkBody">
          <p className="browserLinkAddress" title={link.url}>{link.url}</p>
          {profiles?.length ? (
            <fieldset className="browserLinkProfiles" disabled={busy}>
              <legend>{copy.profile}</legend>
              <div className="browserLinkList">
                {profiles.map(profile => (
                  <label className="browserLinkProfile" key={`${profile.origin}:${profile.id}`}>
                    <input type="radio" name="browser-link-profile" value={`${profile.origin}:${profile.id}`}
                      checked={selection === `${profile.origin}:${profile.id}`}
                      onChange={event => setSelection(event.target.value)} />
                    <span className="browserLinkProfileName">
                      <strong>{profile.name}</strong>
                      <small>{profile.project_name || (profile.origin === "local" ? copy.local : copy.team)}</small>
                    </span>
                    <span className={profile.running ? "browserLinkRunning" : "browserLinkClosed"}>
                      {profile.running ? copy.running : copy.stopped}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : !loadError && <p role="status">{profiles ? copy.empty : copy.loading}</p>}
          {loadError && <div>
            <p className="error" role="alert">{loadError}</p>
            <button type="button" onClick={() => {
              setLoadError(null);
              setLoadAttempt(attempt => attempt + 1);
            }}>{copy.retry}</button>
          </div>}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <div className="modalFoot">
          <button type="button" disabled={busy} onClick={() => void dismiss()}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={!choice || busy}>
            {busy ? copy.opening : choice && !choice.running ? copy.start : copy.open}
          </button>
        </div>
      </form>
    </dialog>
  );
}
