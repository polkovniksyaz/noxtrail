// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api, type DomainList, type KeptPersona, type LocalApiStatus, type Shell } from "../api";
import { RecoveryKey } from "./RecoveryKey";
import { SecondFactor } from "./SecondFactor";
import { languageNames, languages, useI18n } from "../i18n";
import { themes, useAppearance, palettes, interfaceScales, type Palette } from "../theme";
import { Icon } from "./Icon";
import { useWhenStyle, when, whenStyles } from "../when";
import { Select } from "./Select";
import { workspaceSectionLabels } from "../profileLayout";
import { DefaultBrowserSettings } from "./BrowserLinks";
import { AppPasswordSettings } from "./AppLock";
import { UpdateCenter } from "./UpdateCenter";
import { StartupSettings } from "./StartupSettings";

const TABS = ["general", "system", "startup", "team", "data", "about"] as const;
type Tab = (typeof TABS)[number];

/** Settings are a continuous page with section navigation. */
export function Settings({
  shell,
  hasProject,
  onExport,
  onImport,
  onImportDonut,
  onChanged,
  onEnrol,
  onSignup,
  onClose,
  initialTab,
  account = false,
}: {
  shell: Shell;
  hasProject: boolean;
  onExport: () => void;
  onImport: () => void;
  onImportDonut?: () => void;
  onChanged: (s: Shell) => void;
  /** Someone handed an invitation has no account to sign in with yet, and the
   *  code already carries the server address — so this is a way past the
   *  connect field, not through it. */
  onEnrol: () => void;
  onSignup: () => void;
  onClose: () => void;
  initialTab?: Tab;
  account?: boolean;
}) {
  const [appearance, setAppearance] = useAppearance();
  const { theme } = appearance;
  const allPalettes = [...palettes, ...appearance.customPalettes];
  const { t, language, resolved, setLanguage } = useI18n();
  const [whenStyle, setWhenStyle] = useWhenStyle();
  const [settingsTab, setTab] = useState<Tab>(initialTab ?? "general");
  const [accountTab, setAccountTab] = useState<"account" | "server">("account");
  const sections = useRef<Partial<Record<Tab, HTMLElement | null>>>({});
  const page = useRef<HTMLElement>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const scrollTo = (category: Tab) => {
    setTab(category);
    sections.current[category]?.scrollIntoView({ behavior: document.documentElement.dataset.motion === "off" ? "auto" : "smooth", block: "start" });
  };
  useEffect(() => {
    if (!account && initialTab) sections.current[initialTab]?.scrollIntoView({ block: "start" });
  }, [account, initialTab]);
  useEffect(() => {
    if (account) return;
    const container = page.current?.closest<HTMLElement>(".main");
    if (!container) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const nav = navigation.current;
        if (!nav) return;
        const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
        page.current?.style.setProperty("--settings-offset", `${nav.offsetHeight + 20}px`);
        const boundary = nav.getBoundingClientRect().bottom + 30 * scale;
        let current: Tab = "general";
        for (const tab of TABS) {
          if ((sections.current[tab]?.getBoundingClientRect().top ?? Infinity) <= boundary) current = tab;
        }
        if (container.scrollTop + container.clientHeight >= container.scrollHeight - 3) current = "about";
        setTab(current);
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(container);
    if (navigation.current) observer.observe(navigation.current);
    if (page.current) observer.observe(page.current);
    container.addEventListener("scroll", update, { passive: true });
    update();
    return () => { observer.disconnect(); container.removeEventListener("scroll", update); cancelAnimationFrame(frame); };
  }, [account]);
  const [query, setQuery] = useState("");
  const ru = resolved === "ru";
  const headings = {
    general: ru ? "Внешний вид" : "Appearance",
    system: ru ? "Система" : "System",
    startup: ru ? "Запуск" : "Startup",
    team: t("set.tab.team"),
    data: t("set.tab.data"),
    about: t("set.tab.about"),
  };
  const index = {
    general: [t("set.language"), t("set.appearance"), t("col.lastOpened"), ru ? "тема" : "theme"],
    system: [ru ? "браузер по умолчанию ссылки локальный api пароль вход защита" : "default browser links local api password lock security"],
    startup: [ru ? "автозапуск вход windows свёрнутый свернутый панель задач" : "autostart login windows minimized taskbar"],
    team: [t("set.teamServer")],
    data: [t("nav.import"), t("nav.export"), t("set.thisMachine")],
    about: ["Noxtrail AGPL", ru ? "версия авторы" : "version credits"],
  };
  const search = (value: string) => TABS.filter(category =>
    [headings[category], ...index[category]].join(" ").toLocaleLowerCase().includes(value.trim().toLocaleLowerCase()));
  const shownTabs = search(query);
  const section = workspaceSectionLabels(resolved);
  const [url, setUrl] = useState(shell.last_server ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="workspaceSettings" ref={page}>
        {account ? <div className="tabs workspaceTabsBar" role="tablist">
          <button type="button" role="tab" aria-selected={accountTab === "account"} onClick={() => setAccountTab("account")}>{section.account}</button>
          <button type="button" role="tab" aria-selected={accountTab === "server"} onClick={() => setAccountTab("server")}>{section.ownServer}</button>
        </div> : <div className="preferencesNav" ref={navigation}>
          <div className="preferencesSearch"><Icon name="search" />
          <input type="search" value={query} aria-label={ru ? "Поиск настроек" : "Search settings"}
            placeholder={ru ? "Поиск настроек…" : "Search settings…"} onChange={event => {
              const next = event.target.value;
              setQuery(next);
              const matching = search(next);
              if (matching.length) scrollTo(matching[0]);
            }} /></div>
          <nav className="tabs workspaceTabsBar" aria-label={ru ? "Разделы настроек" : "Settings sections"}>
            {shownTabs.map((x) => (
              <button key={x} type="button" aria-current={settingsTab === x ? "location" : undefined} onClick={() => scrollTo(x)}>{headings[x]}</button>
            ))}
          </nav>
        </div>}

        {!account && shownTabs.length === 0 && <p className="preferencesEmpty" role="status">{section.noMatches}</p>}
        <div className="workspaceCards settings">
          {account && accountTab === "server" && (
            <div className="settingsGroup"><h2>{section.ownServer}</h2><SelfHosting /></div>
          )}
          {!account && (
            <section className="preferencesSection" id="settings-general" ref={node => { sections.current.general = node; }}>
              <h2 className="preferencesHeading"><span><Icon name="sliders" /></span>{headings.general}</h2>
              <div className="settingsGroup preferencesGroup">
                <div className="preferencesRow">
                  <h3>{ru ? "Тема" : "Theme"}</h3>
                  <p>{ru ? "Выберите тему или используйте настройки системы." : "Choose a theme or follow your system settings."}</p>
                  <div className="themeCards">
                  {themes.map((th) => (
                    <button
                      key={th}
                      type="button"
                      aria-pressed={theme === th}
                      onClick={() => setAppearance({ theme: th })}
                    >
                      <ThemePreview mode={th} palette={th === "custom" ? allPalettes.find(p => p.id === appearance.palette) : undefined} />
                      <span className="themeLabel"><Icon name={th === "system" ? "laptop" : th === "custom" ? "sliders" : "spark"} size={13} />
                      {th === "system"
                        ? t("set.themeSystem")
                        : th === "dark"
                          ? t("set.themeDark")
                          : th === "custom" ? (ru ? "Пользовательская" : "Custom") : t("set.themeLight")}</span>
                    </button>
                  ))}
                  </div>
                  {theme === "custom" && <div className="paletteGallery" role="group" aria-label={ru ? "Готовые темы" : "Theme presets"}>
                    {allPalettes.map(palette => <button key={palette.id} type="button" aria-pressed={appearance.palette === palette.id}
                      onClick={() => setAppearance({ palette: palette.id })}>
                      <ThemePreview mode="custom" palette={palette} />
                      <span>{palette.name}</span>
                    </button>)}
                  </div>}
                  {theme === "custom" && <ThemeEditor />}
                </div>
                <div className="preferencesRow">
                  <h3>{ru ? "Размер интерфейса" : "Interface size"}</h3>
                  <div className="scaleChoices" role="group" aria-label={ru ? "Размер интерфейса" : "Interface size"}>
                    {interfaceScales.map(scale => <button key={scale} type="button" aria-pressed={appearance.scale === scale}
                      onClick={() => setAppearance({ scale })}>{scale} %</button>)}
                  </div>
                </div>
                <div className="preferencesRow">
                  <div className="motionSetting"><div><h3>{ru ? "Анимации интерфейса" : "Interface animations"}</h3>
                    <p>{ru ? "Отклик кнопок, появление панелей, плавная прокрутка и вращение индикатора запуска." : "Button feedback, panel transitions, smooth scrolling and the launch spinner."}</p></div>
                    <label className="settingsSwitch"><input type="checkbox" aria-label={ru ? "Анимации интерфейса" : "Interface animations"} checked={appearance.animations} onChange={e => setAppearance({ animations: e.target.checked })} /><span /></label>
                  </div>
                </div>
                <div className="preferencesRow">
                <h3>{t("set.language")}</h3>
                <p>{ru ? "Выберите язык интерфейса приложения." : "Choose the application language."}</p>
                <div className="languageCards" role="group" aria-label={t("set.language")}>
                  {languages.map((l) => (
                    <button key={l} type="button" aria-pressed={language === l} onClick={() => setLanguage(l)}>
                      <span>{l === "system" ? t("set.langSystem") : languageNames[l].name}</span>
                      <small>{l === "system" ? (ru ? "Как в системе" : "Follow system") : new Intl.DisplayNames(["en"], { type: "language" }).of(l)}</small>
                    </button>
                  ))}
                </div>
                </div>
                <div className="preferencesRow">
                <h3>{t("col.lastOpened")}</h3>
                <p>{t("set.whenHint")}</p>
                {/* Each button is an example of itself, so the labels need no
                    words of their own in fifteen languages. */}
                <div className="segmented">
                  {whenStyles.map((w) => (
                    <button key={w} aria-pressed={whenStyle === w} onClick={() => setWhenStyle(w)}>
                      {when(new Date(Date.now() - 4 * 3_600_000).toISOString(), w, resolved).text}
                    </button>
                  ))}
                </div>
                </div>
              </div>
            </section>
          )}

          {!account && <section className="preferencesSection" id="settings-system" ref={node => { sections.current.system = node; }}>
            <h2 className="preferencesHeading"><span><Icon name="laptop" /></span>{headings.system}</h2>
            <DefaultBrowserSettings />
            <AppPasswordSettings />
            <LocalApi />
          </section>}

          {!account && <section className="preferencesSection" id="settings-startup" ref={node => { sections.current.startup = node; }}>
            <h2 className="preferencesHeading"><span><Icon name="play" /></span>{headings.startup}</h2>
            <StartupSettings />
          </section>}

          {(!account || accountTab === "account") && (
            <section className="preferencesSection" id="settings-team" ref={node => { sections.current.team = node; }}>
            {!account && <h2 className="preferencesHeading"><span><Icon name="people" /></span>{headings.team}</h2>}
            <div className="settingsGroup">
              <h2>{t("set.teamServer")}</h2>
              {shell.mode === "local" ? (
                <>
                  <p>{t("set.notConnected")}</p>
                  <p className="hint">{t("set.notConnectedHint")}</p>
                  {/* The address goes in here rather than behind a first-run
                      wall. Connecting is a decision made once a team exists,
                      which is usually long after the app was installed. */}
                  <div className="row" style={{ maxWidth: 420 }}>
                    <input
                      value={url}
                      placeholder={t("set.serverPlaceholder")}
                      spellCheck={false}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                    <button
                      className="primary"
                      disabled={busy || !url.trim()}
                      onClick={async () => {
                        setBusy(true);
                        setError(null);
                        try {
                          onChanged(await api.setServer(url));
                          onClose();
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {busy
                        ? t("srv.checking")
                        : shell.last_server && shell.last_email
                          ? t("set.signInAgain")
                          : t("set.connect")}
                    </button>
                  </div>
                  {shell.last_server && shell.last_email && (
                    <p className="hint">{t("srv.comeBack", { email: shell.last_email })}</p>
                  )}
                  {error && <p className="error">{error}</p>}
                  {/* Three ways in, and none of them should require leaving.
                      Signing up used to live only on the login screen, which is
                      the screen you see after you have already left local mode —
                      so making an account meant signing out of a session you did
                      not have, to reach a form that would have put you back
                      where you started. It is a settings decision, so it is in
                      settings.

                      Nothing else has to change for it to work: `signup` already
                      saves the server address and stores the session token, so
                      the account is created AND signed into in one step. */}
                  <div className="subActions">
                    <span className="lead">{t("set.orElse")}</span>
                    <button type="button" className="linky" onClick={onSignup}>
                      {t("signup.start")}
                    </button>
                    <button type="button" className="linky" onClick={onEnrol}>
                      {t("enrol.have")}
                    </button>
                  </div>
                  {!account && <SelfHosting />}
                </>
              ) : (
                <>
                  <p className="mono">{shell.server_url}</p>
                  <label className="row" style={{ gap: 8, margin: "var(--s-3) 0" }}>
                    <input
                      type="checkbox"
                      style={{ width: 14, height: 14, accentColor: "var(--accent)" }}
                      checked={shell.remember_org_key}
                      onChange={async (e) => onChanged(await api.setRememberOrgKey(e.target.checked))}
                    />
                    <span>{t("set.rememberKey")}</span>
                  </label>
                  <p className="hint">{t("set.rememberKeyHint")}</p>
                  {/* Two different exits, and only the second one was here.
                      Signing out ends the session and leaves the server
                      configured, so the next screen is the password form with
                      the address already in it -- which is what somebody means
                      by "let me back to where I type my account". It lived in
                      Users and nowhere else, which is a strange place to look
                      for it and was reported as missing.

                      Disconnecting is the bigger hammer: it forgets the server
                      as well, and the label says so. */}
                  <button
                    onClick={async () => {
                      await api.logout();
                      onChanged(await api.shell());
                      onClose();
                    }}
                  >
                    {t("set.signOut")}
                  </button>
                  <p className="hint">{t("set.signOutHint")}</p>
                  <button
                    className="ghost"
                    style={{ marginTop: "var(--s-3)" }}
                    onClick={async () => {
                      onChanged(await api.disconnectServer());
                      onClose();
                    }}
                  >
                    {t("set.disconnect")}
                  </button>
                </>
              )}
            </div>
          {(!account || accountTab === "account") && shell.mode !== "local" && shell.signed_in && (
            <>
              <SecondFactor />
              <div className="settingsGroup">
                <RecoveryKey email={shell.last_email ?? ""} />
              </div>
            </>
          )}
          </section>)}

          {!account && (
            <section className="preferencesSection" id="settings-data" ref={node => { sections.current.data = node; }}>
              <h2 className="preferencesHeading"><span><Icon name="folder" /></span>{headings.data}</h2>
              {shell.mode === "local" && (
                <div className="settingsGroup">
                  <h2>{t("set.transfer")}</h2>
                  <p>{t("set.transferHint")}</p>
                  <div className="row">
                    {onImportDonut && <button onClick={() => {onClose();onImportDonut();}}>{resolved === "ru" ? "Импорт из Donut Browser…" : "Import from Donut Browser…"}</button>}
                    <button
                      disabled={!hasProject}
                      onClick={() => {
                        onClose();
                        onExport();
                      }}
                    >
                      {t("nav.export")}
                    </button>
                    <button
                      onClick={() => {
                        onClose();
                        onImport();
                      }}
                    >
                      {t("nav.import")}
                    </button>
                  </div>
                </div>
              )}

              <DomainLists />

              <CaptureMachine team={shell.mode !== "local" && shell.signed_in} />

              <div className="settingsGroup">
                <h2>{t("set.thisMachine")}</h2>
                <dl className="kv">
                  <dt>{t("set.machineName")}</dt>
                  <dd>{shell.machine_name}</dd>
                  <dt>{t("set.agent")}</dt>
                  <dd>{shell.agent_ready ? t("set.agentRunning") : t("set.agentStopped")}</dd>
                </dl>
                <p className="hint">{t("set.machineHint")}</p>
              </div>
            </section>
          )}

          {!account && <section className="preferencesSection" id="settings-about" ref={node => { sections.current.about = node; }}>
            <h2 className="preferencesHeading"><span><Icon name="info" /></span>{headings.about}</h2>
            <About shell={shell} />
            <UpdateCenter shell={shell} settings />
          </section>}
        </div>

    </section>
  );
}

function ThemePreview({ mode, palette }: { mode: string; palette?: Palette }) {
  const style = palette ? {
    "--sample-bg": palette.bg, "--sample-surface": palette.surface,
    "--sample-text": palette.text, "--sample-accent": palette.accent,
  } as CSSProperties : undefined;
  return <span className="themeSample" data-palette={mode} style={style} aria-hidden="true">
    <span className="sampleRail"><b>N</b><i /><i /><i /></span>
    <span className="sampleContent"><span className="sampleToolbar"><i /><b /></span>
      {[0, 1, 2].map(i => <span className="sampleRow" key={i}><b /><i /><em /></span>)}
    </span>
    {mode === "system" && <span className="sampleSystemHalf"><ThemePreview mode="dark" /></span>}
  </span>;
}

function ThemeEditor() {
  const [appearance, update] = useAppearance();
  const { resolved } = useI18n(); const ru = resolved === "ru";
  const selected = [...palettes, ...appearance.customPalettes].find(p => p.id === appearance.palette) ?? palettes[0];
  const local = selected.id.startsWith("local-");
  const [draft, setDraft] = useState<Palette | null>(null);
  const [note, setNote] = useState(""); const [error, setError] = useState("");
  useEffect(() => { setDraft(null); setError(""); }, [appearance.palette]);
  const colors = ["bg", "surface", "text", "accent"] as const;
  const labels = ru ? { bg: "Фон", surface: "Карточки", text: "Текст", accent: "Акцент" } : { bg: "Background", surface: "Cards", text: "Text", accent: "Accent" };
  const valid = draft && draft.name.trim() && colors.every(key => /^#[a-f0-9]{6}$/i.test(draft[key]));
  return <div className="themeEditor">
    <div className="settingsActions">
      <button type="button" onClick={() => { setNote(""); setError(""); setDraft({ ...selected, id: local ? selected.id : "", name: local ? selected.name : `${selected.name} Custom`.slice(0, 60) }); }}><Icon name="sliders" />{ru ? "Изменить цвета" : "Edit colors"}</button>
      <button type="button" onClick={() => { setNote(""); setError(""); setDraft({ ...selected, id: "", name: ru ? "Моя тема" : "My theme" }); }}><Icon name="plus" />{ru ? "Создать тему" : "Create theme"}</button>
      {local && <button className="ghost" type="button" onClick={() => {
        try { update({ palette: "mono", customPalettes: appearance.customPalettes.filter(p => p.id !== selected.id) }); setDraft(null); }
        catch { setError(ru ? "Не удалось удалить тему." : "Could not delete theme."); }
      }}><Icon name="trash" />{ru ? "Удалить тему" : "Delete theme"}</button>}
    </div>
    {draft && <form className="themeEditorForm" onSubmit={event => {
      event.preventDefault(); if (!valid) return;
      const p = { ...draft, id: draft.id || `local-${crypto.randomUUID()}`, name: draft.name.trim(), light: parseInt(draft.bg.slice(1, 3), 16) * .2126 + parseInt(draft.bg.slice(3, 5), 16) * .7152 + parseInt(draft.bg.slice(5, 7), 16) * .0722 > 150 };
      try {
        update({ theme: "custom", palette: p.id, customPalettes: [...appearance.customPalettes.filter(item => item.id !== p.id), p] });
        setDraft(null); setNote(ru ? "Тема сохранена на этом компьютере." : "Theme saved on this computer.");
      } catch { setError(ru ? "Не удалось сохранить тему. Проверьте свободное место." : "Could not save theme. Check available storage."); }
    }}>
      <div className="themeEditorControls">
        <label className="themeName">{ru ? "Название темы" : "Theme name"}<input value={draft.name} required maxLength={60} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <div className="themeColorFields">{colors.map(key => <label key={key}>
          <span>{labels[key]}</span><span className="themeColorControl"><input type="color" aria-label={labels[key]} value={/^#[a-f0-9]{6}$/i.test(draft[key]) ? draft[key] : "#000000"} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
          <input aria-label={`${labels[key]} HEX`} value={draft[key]} maxLength={7} pattern="#[a-fA-F0-9]{6}" onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></span>
        </label>)}</div>
        <div className="settingsActions"><button className="primary" type="submit" disabled={!valid}>{ru ? "Сохранить тему" : "Save theme"}</button><button type="button" onClick={() => setDraft(null)}>{ru ? "Отмена" : "Cancel"}</button></div>
      </div>
      <div className="themeEditorPreview"><ThemePreview mode="custom" palette={draft} /><span>{ru ? "Предпросмотр" : "Preview"}</span></div>
    </form>}
    {note && <p className="hint" role="status">{note}</p>}{error && <p className="error" role="alert">{error}</p>}
  </div>;
}

/// The local automation API, on or off.
///
/// Off until somebody turns it on: a port on 127.0.0.1 is a way into every
/// open profile for any program running as this user, and a browser that
/// opens other people's pages all day sits on the same machine (http.rs says
/// what keeps pages out). Turning it on takes effect at once, without
/// restarting anything, and is remembered by the agent.
export function LocalApi() {
  const { t, say } = useI18n();
  const [st, setSt] = useState<LocalApiStatus | null>(null);
  const [port, setPort] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = (s: LocalApiStatus) => {
    setSt(s);
    setPort(String(s.from_env ?? s.port ?? s.saved_port ?? s.default_port));
  };
  useEffect(() => {
    api.localApiStatus().then(show, (e) => setError(say(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      show(await api.localApiSet(enabled, enabled ? Number(port) || null : null));
    } catch (e) {
      setError(say(e));
      api.localApiStatus().then(show, () => {});
    } finally {
      setBusy(false);
    }
  };

  const portChanged = st?.enabled && Number(port) !== st.port;
  return (
    <div className="settingsGroup">
      <div className="toolbar workspaceToolbar">
        <h2>{t("lapi.title")}</h2>
        <div className="spacer" />
        <button disabled={busy} onClick={() => void api.localApiStatus().then((status) => { setError(null); show(status); }, (e) => setError(say(e)))}>
          {t("bar.refresh")}
        </button>
      </div>
      <p>{t("lapi.hint")}</p>
      {st?.from_env ? (
        <p className="hint">{t("lapi.fromEnv", { port: st.from_env })}</p>
      ) : (
        <div className="row" style={{ maxWidth: 420, alignItems: "center" }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center", whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={!!st?.enabled} disabled={busy || !st}
              onChange={(e) => void apply(e.target.checked)} />
            {t("lapi.on")}
          </label>
          <input style={{ width: 92 }} value={port} inputMode="numeric" disabled={busy || !st}
            aria-label={t("lapi.port")}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
          {portChanged && (
            <button disabled={busy || !port} onClick={() => void apply(true)}>{t("lapi.apply")}</button>
          )}
        </div>
      )}
      {st?.enabled && st.port && <p className="hint">{t("lapi.listening", { port: st.port })}</p>}
      {st && (
        <p className="hint">
          {t("lapi.token")} <code style={{ userSelect: "all" }}>{st.token_path}</code>
        </p>
      )}
      {(error || st?.error) && <p className="error">{error ?? st?.error}</p>}
      <p className="hint">{t("lapi.risk")}</p>
    </div>
  );
}

/// What to run to have a server of your own.
///
/// In the application rather than in a document, because the person who needs
/// it has an application and not a repository — "see docs/13-self-hosting.md"
/// was an instruction they could not follow.
function SelfHosting() {
  const { t, say } = useI18n();
  const [open, setOpen] = useState(false);
  const [dir, setDir] = useState("~/noxtrail-server");
  const [saved, setSaved] = useState<{ path: string; files: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Step 2 used to say "from a clone of the repository", which somebody holding
  // an application does not have. The 410 KB the server is built from travels
  // inside this app, so the step is now "save them, then run this".
  const saveKit = async () => {
    setBusy(true);
    setErr(null);
    try {
      setSaved(await api.saveServerKit(dir));
    } catch (e) {
      setErr(say(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="guide">
      <button type="button" className="linky" onClick={() => setOpen(!open)}>
        <span aria-hidden="true" className="disclosure">{open ? "\u25be" : "\u25b8"}</span>{" "}
        {t("host.show")}
      </button>
      {open && (
        <div style={{ maxWidth: 620 }}>
          <p className="hint">{t("host.intro")}</p>
          <ol className="hint" style={{ paddingLeft: "1.2em", lineHeight: 1.7 }}>
            <li>{t("host.step1")}</li>
            <li>
              <p style={{ margin: 0 }}>{t("host.saveKitHint")}</p>
              <div className="row" style={{ maxWidth: 460, margin: "var(--s-2) 0" }}>
                <input
                  value={dir}
                  placeholder={t("host.saveKitPath")}
                  spellCheck={false}
                  onChange={(e) => setDir(e.target.value)}
                />
                <button type="button" disabled={busy || !dir.trim()} onClick={saveKit}>
                  {t("host.saveKit")}
                </button>
              </div>
              {err && <p className="error">{err}</p>}
              {saved && (
                <p style={{ margin: 0 }}>
                  {t("host.saveKitDone", { files: String(saved.files), path: saved.path })}
                </p>
              )}
              {t("host.step2")}
              <pre className="mono snippet">bash ./deploy/push.sh root@ADDRESS ADDRESS-with-dashes.sslip.io</pre>
            </li>
            <li>
              {t("host.step3")}
              <pre className="mono snippet">noxtrail-server invite --email you@example.com --org "My team"</pre>
            </li>
            <li>{t("host.step4")}</li>
          </ol>
          <p className="hint">{t("host.note")}</p>
        </div>
      )}
    </div>
  );
}

function About({ shell }: { shell: Shell }) {
  const { t } = useI18n();
  return (
    <>
      <div className="settingsGroup">
        <h2>Noxtrail</h2>
        <p>{t("about.what")}</p>
        <dl className="kv">
          <dt>{t("about.version")}</dt>
          <dd className="mono">{shell.version}</dd>
          {shell.log_file && (
            <>
              <dt>{t("about.log")}</dt>
              <dd className="mono">{shell.log_file}</dd>
            </>
          )}
        </dl>
        {shell.log_file && <p className="hint">{t("about.logWhy")}</p>}

      </div>

      <div className="settingsGroup">
        <h2>{t("about.licence")}</h2>
        <p>{t("about.licenceBody")}</p>
        <p className="hint">{t("about.licenceWhy")}</p>
        {/* DB-IP Lite is CC BY 4.0: the attribution is a condition of using it
            (agent/src/geodb.rs). */}
        <p className="hint">
          {t("about.geoData")}{" "}
          <a
            href="https://db-ip.com"
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.preventDefault();
              void api.openUrl("https://db-ip.com");
            }}
          >
            IP Geolocation by DB-IP
          </a>{" "}
          (CC BY 4.0)
        </p>
      </div>

      <div className="settingsGroup">
        <h2>{t("about.author")}</h2>
        <dl className="kv">
          <dt>{t("about.forkBy")}</dt>
          <dd><CreditLink href="https://github.com/polkovniksyaz">polkovniksyaz</CreditLink></dd>
          <dt>{t("about.source")}</dt>
          <dd><CreditLink href="https://github.com/furyteamtop/fury-antidetect-browser">Fury Browser</CreditLink></dd>
          <dt>{t("about.madeBy")}</dt>
          <dd><CreditLink href="https://github.com/furyteamtop">Богдан Шаповалов · Bogdan Shapovalov</CreditLink></dd>
        </dl>
      </div>
    </>
  );
}

function CreditLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" onClick={(event) => {
      event.preventDefault();
      void api.openUrl(href);
    }}>
      {children}
    </a>
  );
}

/** The relay's domain lists: pasted text, saved under a name, chosen per
 *  profile in its editor.
 *
 *  This screen is the whole of the feature's interface, and it is dated
 *  12.09.2026 while blocklist.rs is dated 07.08.2026: the relay refused hosts
 *  for five weeks with no way for anyone to tell it which. The audit in
 *  docs/12 found the same shape three times in one day — extensions, disk
 *  usage, this — and the lesson recorded there applies: a feature the operator
 *  cannot reach is a feature the product does not have. */
function DomainLists() {
  const { t, say } = useI18n();
  const [lists, setLists] = useState<DomainList[]>([]);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [isNew, setIsNew] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    try {
      setLists(await api.blocklists());
    } catch (e) {
      setError(say(e));
    }
  };
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = async (n: string) => {
    setNote(null);
    setError(null);
    if (n === "") {
      setIsNew(true);
      setName("");
      setText("");
      return;
    }
    setIsNew(false);
    setName(n);
    try {
      setText((await api.readBlocklist(n)).text);
    } catch (e) {
      setError(say(e));
    }
  };

  return (
    <div className="settingsGroup">
      <h2>{t("set.domainLists")}</h2>
      <p className="hint">{t("set.domainListsHint")}</p>
      <div className="field">
        <label htmlFor="dl-pick">{t("set.listName")}</label>
        <div>
          <Select id="dl-pick" value={isNew ? "" : name} onChange={(e) => void pick(e.target.value)}>
            <option value="">{t("set.listNew")}</option>
            {lists.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name} — {l.local ? t("pd.listLocal", { n: l.domains }) : l.allow_only ? t("pd.listAllowOnly", { n: l.domains }) : t("pd.listBlocks", { n: l.domains })}
              </option>
            ))}
          </Select>
          {isNew && (
            <>
              <input
                style={{ marginTop: "var(--s-2)" }}
                value={name}
                placeholder="ads"
                onChange={(e) => setName(e.target.value)}
              />
              <p className="hint">{t("set.listNameHint")}</p>
            </>
          )}
        </div>
      </div>
      <div className="field">
        <label htmlFor="dl-text">{t("set.listText")}</label>
        <div>
          <textarea
            id="dl-text"
            rows={8}
            value={text}
            spellCheck={false}
            style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 12 }}
            placeholder={"@allow-only\nfacebook.com\n||fbcdn.net^"}
            onChange={(e) => setText(e.target.value)}
          />
          <div style={{ display: "flex", gap: "var(--s-2)", marginTop: "var(--s-2)" }}>
            <button
              className="primary"
              disabled={busy || !name.trim() || !text.trim()}
              onClick={async () => {
                setBusy(true);
                setError(null);
                setNote(null);
                try {
                  const saved = await api.saveBlocklist(name.trim(), text);
                  setNote(
                    t("set.listSaved", {
                      n: saved.domains,
                      mode: saved.local ? t("set.listModeLocal") : saved.allow_only ? t("set.listModeAllow") : "",
                    }),
                  );
                  setIsNew(false);
                  await reload();
                } catch (e) {
                  setError(say(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("set.listSave")}
            </button>
            {!isNew && (
              <button
                className="ghost danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await api.deleteBlocklist(name);
                    await pick("");
                    await reload();
                  } catch (e) {
                    setError(say(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t("set.listDelete")}
              </button>
            )}
          </div>
          {note && <p>{note}</p>}
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    </div>
  );
}

/** This machine as a persona, for the catalogue.
 *
 *  The catalogue has 27 machines and two are measured; the rest are derived
 *  from those two. The machines that would widen the crowd belong to the
 *  people who installed the .dmg. This button runs the same capture the
 *  maintainers run — the installed Chrome at the detect-suite probe, in a
 *  throwaway profile — converts it, and shows the whole result before offering
 *  to write a file. It sends nothing: getting the file into the repository is
 *  a pull request, because README says "no telemetry" and means it.
 *
 *  The warning on screen is not boilerplate. A persona IS this machine's
 *  fingerprint — publishing it publishes how this computer looks to any site.
 *  For the laptop that runs live accounts that is a bad idea, and the screen
 *  says so before the button does anything. */
function CaptureMachine({ team }: { team: boolean }) {
  const { t, say } = useI18n();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ persona: Record<string, unknown> & { id: string }; problems: string[]; browser: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [usedHere, setUsedHere] = useState<string | null>(null);
  const [shared, setShared] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Machines already kept here, each addable to the team. "Add to the team"
  // was only on the result of a fresh capture, and a tester whose machine was
  // already in use looked for it and found it nowhere (13.10.2026).
  const [kept, setKept] = useState<KeptPersona[]>([]);
  const [keptShared, setKeptShared] = useState<Record<string, string>>({});
  // Its own error line, under the list: the group's is under the capture
  // button, a screen away from the row that failed.
  const [keptError, setKeptError] = useState<string | null>(null);
  const reloadKept = async () => {
    try {
      setKept(await api.keptPersonas());
    } catch {
      setKept([]);
    }
  };
  useEffect(() => {
    void reloadKept();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team]);

  return (
    <div className="settingsGroup">
      <h2>{t("cap.title")}</h2>
      <p className="hint">{t("cap.why")}</p>
      <div className="verdict bad" style={{ marginBottom: "var(--s-3)" }}>{t("cap.warning")}</div>
      <p className="hint">{t("cap.what")}</p>
      <div className="row">
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            setSaved(null);
            setResult(null);
            try {
              setResult(await api.capturePersona());
            } catch (e) {
              setError(say(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? t("cap.running") : t("cap.run")}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {result && (
        <div style={{ marginTop: "var(--s-3)" }}>
          <p>
            <strong>{result.persona.id}</strong>
            <span className="muted small"> · {result.browser}</span>
          </p>
          {result.problems.length === 0 ? (
            <div className="verdict good">{t("cap.consistent")}</div>
          ) : (
            <div className="verdict bad">
              <div>{t("cap.problems")}</div>
              {result.problems.map((x) => <div key={x}>{x}</div>)}
            </div>
          )}
          <textarea
            readOnly
            rows={12}
            spellCheck={false}
            value={JSON.stringify(result.persona, null, 2)}
            style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 11, marginTop: "var(--s-2)" }}
          />
          <p className="hint">{t("cap.inFile")}</p>
          {/* "Use on this computer" first and primary: it is what someone who
              asked for a snapshot of their machine wants, and it makes the
              machine appear in the list. Saving to Downloads only writes a
              file for the catalogue, and as the primary button it was the one
              pressed, after which the machine "did not appear anywhere"
              (tester, 13.10.2026). */}
          <div className="row" style={{ marginTop: "var(--s-2)" }}>
            <button
              className="primary"
              disabled={busy || result.problems.length > 0}
              onClick={async () => {
                try {
                  setUsedHere(await api.usePersonaHere(result.persona));
                  void reloadKept();
                } catch (e) {
                  setError(say(e));
                }
              }}
            >
              {t("cap.useHere")}
            </button>
            {team && (
              <button
                disabled={busy || result.problems.length > 0}
                onClick={async () => {
                  try {
                    setShared(await api.sharePersonaWithTeam(result.persona));
                    void reloadKept();
                  } catch (e) {
                    setError(say(e));
                  }
                }}
              >
                {t("cap.shareTeam")}
              </button>
            )}
            <button
              disabled={busy}
              onClick={async () => {
                try {
                  setSaved(await api.savePersonaFile(result.persona));
                } catch (e) {
                  setError(say(e));
                }
              }}
            >
              {t("cap.save")}
            </button>
          </div>
          {result.problems.length > 0 && <p className="hint">{t("cap.useHereRefused")}</p>}
          {usedHere && <p className="hint">{t(team ? "cap.usedHereTeam" : "cap.usedHere", { id: usedHere })}</p>}
          {shared && <p className="hint">{t("cap.shared", { id: shared })}</p>}
          {saved && <p className="hint">{t("cap.saved", { path: saved })}</p>}
        </div>
      )}
      {kept.length > 0 && (
        <div style={{ marginTop: "var(--s-4)" }}>
          <h3>{t("cap.keptTitle")}</h3>
          <p className="hint">{team ? t("cap.keptHintTeam") : t("cap.keptHint")}</p>
          {kept.map((k) => (
            <div key={k.id} style={{ marginTop: "var(--s-2)" }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>
                  <strong>{k.id}</strong>
                  <span className="muted small"> · {describeMachine(k.persona)}</span>
                </span>
                {team &&
                  (k.in_team ? (
                    <span className="muted small" style={{ whiteSpace: "nowrap" }}>{t("cap.inTeam")}</span>
                  ) : (
                    <button
                      style={{ flexShrink: 0 }}
                      onClick={async () => {
                        setKeptError(null);
                        try {
                          const id = await api.sharePersonaWithTeam(k.persona);
                          setKeptShared((m) => ({ ...m, [k.id]: id }));
                          void reloadKept();
                        } catch (e) {
                          setKeptError(say(e));
                        }
                      }}
                    >
                      {t("cap.shareTeam")}
                    </button>
                  ))}
              </div>
              {keptShared[k.id] && <p className="hint">{t("cap.shared", { id: keptShared[k.id] })}</p>}
            </div>
          ))}
          {keptError && <p className="error">{keptError}</p>}
        </div>
      )}
    </div>
  );
}

/** "macOS 15 · Apple M2 · 1512×982", from a persona file's own fields. */
function describeMachine(p: Record<string, unknown>): string {
  const o = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const os = o(p.os);
  const gpu = o(p.gpu);
  const screen = o(p.screen);
  return [
    [os.name, os.name === "Windows" ? windowsRelease(String(os.version ?? "")) : os.version].filter(Boolean).join(" "),
    gpu.webgl_renderer,
    screen.width && screen.height ? `${screen.width}×${screen.height}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A capture kept before 0.3.10 stores Client Hints' platformVersion as the
 *  version, and on Windows that is not the release: Windows 10 1809 says
 *  7.0.0. Same table as shared-rs persona.rs `windows_release`. */
function windowsRelease(v: string): string {
  if (!v.includes(".")) return v;
  const [major, minor] = v.split(".").map((x) => parseInt(x, 10));
  if (major === 0) return ({ 1: "7", 2: "8", 3: "8.1" } as Record<number, string>)[minor] ?? v;
  if (major >= 1 && major <= 10) return "10";
  if (major >= 13) return "11";
  return v;
}
