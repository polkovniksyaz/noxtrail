// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { Icon, IconButton } from "./Icon";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type LocalProxy, type Profile } from "../api";
import { flag } from "../flag";
import { format, useI18n } from "../i18n";
import { useAsk } from "./Ask";
import { ProxyForm, addedByMe, proxyLock } from "./ProxyForm";
import { ProxyPaste } from "./ProxyPaste";
import { MihomoImport } from "./MihomoImport";
import { sortRows, useSort } from "../sort";
import { SortTh } from "./SortTh";
import { proxyExit, type ProxyAction } from "../proxyAction";
import { profileLayoutLabels, workspaceSectionLabels } from "../profileLayout";
import { WorkspaceEmpty } from "./WorkspaceEmpty";
import { ProfileRowMenu, type RowMenuPosition } from "./ProfileRowMenu";
import { proxyAddresses, proxyExport } from "../proxyBulk";

const SORT_KEYS = ["name", "address", "lastSeen", "usedBy"] as const;
type SortKey = (typeof SORT_KEYS)[number];

/** The proxies this machine knows about.
 *
 *  A section rather than a list buried in the profile editor, because an exit
 *  outlives the profile that first needed it: the same residential IP carries
 *  three accounts, and the place to see that is here — the "used by" column is
 *  the one number that matters, since several accounts behind one address is
 *  the oldest farm signal there is. */
export function Proxies({
  profiles,
  local,
  myEmail = null,
  canCheck,
  canRotate,
  onCheckProxy,
  onRotateProxy,
  proxyActionFor,
  onProxySaved,
  onProxiesDeleted,
}: {
  profiles: Profile[];
  local: boolean;
  myEmail?: string | null;
  canCheck: boolean;
  canRotate: boolean;
  onCheckProxy: (proxy: LocalProxy) => Promise<boolean>;
  onRotateProxy: (proxy: LocalProxy) => Promise<boolean>;
  proxyActionFor: (proxy: LocalProxy) => ProxyAction | undefined;
  onProxySaved: (id: string) => void;
  onProxiesDeleted: () => Promise<void> | void;
}) {
  const { t, say, resolved } = useI18n();
  const { ask, dialog } = useAsk();
  const [rows, setRows] = useState<LocalProxy[]>([]);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<LocalProxy | null | undefined>(undefined);
  const [pasting, setPasting] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ position: RowMenuPosition; targets: LocalProxy[] } | null>(null);
  const ru = resolved === "ru";
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    setSelected(previous => new Set([...previous].filter(id => rows.some(row => row.id === id))));
  }, [rows]);

  const checkAll = async (targets = rows) => {
    const list = targets.filter((proxy) => proxyActionFor(proxy)?.status !== "pending");
    if (!canCheck || checking || bulk || list.length === 0) return;
    setChecking({ done: 0, total: list.length });
    let done = 0;
    // Three at a time: the checker is a third party, and forty simultaneous
    // requests from one address is how a checker starts refusing.
    const queue = [...list];
    const worker = async () => {
      for (;;) {
        if (!mounted.current) return;
        const p = queue.shift();
        if (!p) return;
        try { await onCheckProxy(p); } catch (e) { setError(say(e)); }
        done++;
        setChecking({ done, total: list.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setChecking(null);
    await load();
  };

  /** Local proxies whose password the keychain will not open now. They read
   *  back blank, and nothing used to say so: a tester re-typed every one after
   *  an update (15.10.2026). */
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [stillLocked, setStillLocked] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await api.proxies());
      setError(null);
    } catch (e) {
      setError(say(e));
    }
    if (local) {
      void api.vaultStatus().then((v) => setUnreadable(v.unreadable), () => {});
    }
  }, [local]);

  useEffect(() => {
    void load();
  }, [load]);

  // Counted once, not once per row per render: forty proxies over two
  // thousand profiles is eighty thousand comparisons on every sort.
  const used = new Map<string, number>();
  for (const p of profiles) if (p.proxy) used.set(p.proxy.id, (used.get(p.proxy.id) ?? 0) + 1);
  const usedBy = (id: string) => used.get(id) ?? 0;

  const sort = useSort<SortKey>("noxtrail.sort.proxies", SORT_KEYS);
  const needle = query.trim().toLocaleLowerCase(resolved);
  const copy = workspaceSectionLabels(resolved);
  const filtered = needle ? rows.filter((row) => [row.name, row.kind, `${row.host}:${row.port}`, row.last_ip, row.last_country]
    .some((value) => value?.toLocaleLowerCase(resolved).includes(needle))) : rows;
  const shown = sortRows(filtered, sort, (p, key) => {
    switch (key) {
      case "name":
        return p.name;
      case "address":
        return [p.host, p.port];
      case "lastSeen": {
        // Where the exit is: country, then address. After "check all" the
        // result breaks ties within one exit, faster first, failed last.
        const action = proxyActionFor(p);
        const exit = proxyExit(action, { country: p.last_country, ip: p.last_ip });
        const check = action?.action === "check" ? action : undefined;
        return [exit?.country, exit?.ip, check?.status === "error" ? Number.MAX_SAFE_INTEGER : check?.ms ?? null];
      }
      case "usedBy":
        return usedBy(p.id);
    }
  });

  const picked = rows.filter(row => selected.has(row.id));
  const allShownSelected = shown.length > 0 && shown.every(row => selected.has(row.id));
  const locked = checking !== null || bulk !== null;
  const selectShown = () => setSelected(previous => {
    const next = new Set(previous);
    shown.forEach(row => allShownSelected ? next.delete(row.id) : next.add(row.id));
    return next;
  });
  const exportText = async (targets: LocalProxy[]) => {
    if (!local || targets.some(row => row.sealed)) throw new Error(ru ? "Секреты командных прокси недоступны для экспорта." : "Team proxy credentials are not available for export.");
    const vault = await api.vaultStatus();
    if (targets.some(row => vault.unreadable.includes(row.name))) {
      throw new Error(ru ? "Некоторые пароли недоступны в хранилище. Сначала разблокируйте их." : "Some credentials cannot be read from the vault. Unlock them first.");
    }
    return proxyExport(targets);
  };
  const copyProxies = async (targets: LocalProxy[], addresses = false) => {
    setError(null); setNote(null);
    try {
      const text = addresses ? proxyAddresses(targets) : await exportText(targets);
      await navigator.clipboard.writeText(text);
      setNote(ru ? `Скопировано: ${targets.length}. ${addresses ? "Только адреса." : "Настройки и доступы в JSON — можно вставить через импорт."}`
        : `Copied: ${targets.length}. ${addresses ? "Addresses only." : "Settings and credentials as JSON — paste into Import to restore."}`);
    } catch (e) { setError(say(e)); }
  };
  const saveExport = async (targets: LocalProxy[]) => {
    setError(null); setNote(null); setBulk({ done: 0, total: targets.length });
    try {
      const path = await api.saveProxyExport(await exportText(targets));
      setNote(`${ru ? "Экспорт с доступами сохранён" : "Export with credentials saved"}: ${path}`);
    } catch (e) { setError(say(e)); } finally { setBulk(null); }
  };
  const removeProxies = async (targets: LocalProxy[], all = false) => {
    if (locked || !targets.length) return;
    const list = targets.filter(row => proxyLock(row, myEmail, t) === null);
    if (!list.length) return;
    const ids = new Set(list.map(row => row.id));
    const affected = profiles.filter(profile => profile.proxy && ids.has(profile.proxy.id)).length;
    const skipped = targets.length - list.length;
    setBulk({ done: 0, total: list.length }); setError(null); setNote(null);
    try {
      const go = await ask({
        title: all ? (ru ? "Удалить все прокси?" : "Delete all proxies?") : (ru ? `Удалить прокси: ${list.length}?` : `Delete ${list.length} proxies?`),
        detail: (ru ? `Будет удалено: ${list.length}. ` : `Will be deleted: ${list.length}. `)
          + (all && needle ? (ru ? "Включая записи, скрытые поиском. " : "Including entries hidden by search. ") : "")
          + (affected ? (ru ? `В ${affected} профилях из текущего списка потребуется выбрать другой прокси. ` : `${affected} profiles in the current list will need another proxy. `) : "")
          + (skipped ? (ru ? `Без прав на удаление: ${skipped} — останутся в списке. ` : `${skipped} entries without delete permission will be kept. `) : "")
          + (ru ? "Сначала можно сохранить экспорт. Для возврата удалённых записей потребуется импорт." : "You can export first. Restoring deleted entries requires an import."),
        confirmLabel: ru ? `Удалить ${list.length}` : `Delete ${list.length}`, danger: true,
      });
      if (go === null) return;
      let done = 0;
      const failed: { id: string; message: string }[] = [];
      const deleted = new Set<string>();
      const queue = [...list];
      const worker = async () => {
        for (;;) {
          if (!mounted.current) return;
          const row = queue.shift(); if (!row) return;
          try { await api.deleteProxy(row.id, local ? "local" : "team"); deleted.add(row.id); onProxySaved(row.id); }
          catch (e) { failed.push({ id: row.id, message: say(e) }); }
          setBulk({ done: ++done, total: list.length });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (!mounted.current) return;
      await load();
      setSelected(previous => new Set([...previous].filter(id => !deleted.has(id))));
      if (deleted.size) await onProxiesDeleted();
      setNote(ru ? `Удалено: ${deleted.size} из ${list.length}.` : `Deleted ${deleted.size} of ${list.length}.`);
      if (failed.length) setError(`${ru ? "Не удалось удалить" : "Could not delete"}: ${failed.length}. ${failed[0].message}`);
    } catch (e) { setError(say(e)); } finally { setBulk(null); }
  };

  return (
    <>
      {dialog}
      {menu && <ProfileRowMenu name={ru ? `Прокси: ${menu.targets.length}` : `Proxies: ${menu.targets.length}`}
        position={menu.position} onClose={() => setMenu(null)} actions={[
          { icon: "copy", label: ru ? "Копировать адреса" : "Copy addresses", disabled: locked, run: () => void copyProxies(menu.targets, true) },
          { icon: "copy", label: ru ? "Копировать настройки и доступы (JSON)" : "Copy settings and credentials (JSON)", disabled: locked || !local, run: () => void copyProxies(menu.targets) },
          { icon: "share", label: ru ? "Экспортировать настройки и доступы (JSON)" : "Export settings and credentials (JSON)", disabled: locked || !local, run: () => void saveExport(menu.targets) },
          { icon: "probe", label: ru ? "Проверить" : "Check", disabled: locked || !canCheck, run: () => void checkAll(menu.targets) },
          { icon: "trash", label: ru ? "Удалить" : "Delete", disabled: locked || !menu.targets.some(row => proxyLock(row, myEmail, t) === null), danger: true, run: () => void removeProxies(menu.targets) },
        ]} />}
      <div className="toolbar workspaceToolbar">
        <div className="profileSearch sectionSearch">
          <Icon name="search" size={15} />
          <input type="search" aria-label={copy.searchRows} placeholder={copy.searchRows} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <span className="muted workspaceCount">{format(profileLayoutLabels(resolved).shown, { shown: shown.length, total: rows.length })}</span>
        <button disabled={locked || !(picked.length || shown.length)} aria-haspopup="menu" onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect(); setMenu({ position: { x: rect.left, y: rect.bottom + 5 }, targets: picked.length ? picked : shown });
        }}><Icon name="more" /> {ru ? "Действия" : "Actions"}{picked.length ? ` · ${picked.length}` : ""}</button>
        <button disabled={locked} onClick={() => setPasting(true)}>{t("pp.paste")}</button>
        <button disabled={locked} onClick={() => setSubscribing(true)}>{t("mh.importButton")}</button>
        {canCheck && rows.length > 0 && (
          <button className="ghost" disabled={locked} onClick={() => void checkAll()}>
            {checking ? t("px.checkingN", { done: checking.done, total: checking.total }) : t("px.checkAll", { n: rows.length })}
          </button>
        )}
        {!checking && rows.some((p) => proxyActionFor(p)?.action === "check") && (
          <span className="muted small">
            {t("px.checkSummary", {
              ok: rows.filter((p) => proxyActionFor(p)?.action === "check" && proxyActionFor(p)?.status === "ok").length,
              bad: rows.filter((p) => proxyActionFor(p)?.action === "check" && proxyActionFor(p)?.status === "error").length,
            })}
          </span>
        )}
        <div className="spacer" />
        <button className="proxyDeleteAll" disabled={locked || !rows.some(row => proxyLock(row, myEmail, t) === null)} onClick={() => void removeProxies(rows, true)}><Icon name="trash" /> {ru ? "Удалить все прокси" : "Delete all proxies"}</button>
        <IconButton icon="refresh" label={t("bar.refresh")} disabled={locked} onClick={() => void load()} />
        <button className="primary workspaceAction" disabled={locked} onClick={() => setEditing(null)}><Icon name="plus" /> {t("px.newOne")}</button>
      </div>

      {picked.length > 0 && <div className="proxyBulkBar" role="region" aria-label={ru ? "Выбранные прокси" : "Selected proxies"}>
        <strong>{ru ? "Выбрано" : "Selected"}: {picked.length}</strong>
        <button disabled={locked} onClick={() => setSelected(new Set(rows.map(row => row.id)))}>{ru ? `Выбрать все ${rows.length}` : `Select all ${rows.length}`}</button>
        <button disabled={locked} onClick={() => setSelected(new Set())}>{ru ? "Снять выделение" : "Clear selection"}</button>
        <div className="spacer" />
        <button disabled={locked || !local} onClick={() => void copyProxies(picked)}><Icon name="copy" /> {ru ? "Копировать JSON" : "Copy JSON"}</button>
        <button title={ru ? "Сохранить настройки и доступы в JSON" : "Save settings and credentials as JSON"} disabled={locked || !local} onClick={() => void saveExport(picked)}><Icon name="share" /> {ru ? "Экспорт" : "Export"}</button>
        {canCheck && <button disabled={locked} onClick={() => void checkAll(picked)}><Icon name="probe" /> {ru ? "Проверить" : "Check"}</button>}
        <button className="proxyDeleteAll" disabled={locked} onClick={() => void removeProxies(picked)}><Icon name="trash" /> {ru ? "Удалить выбранные" : "Delete selected"}</button>
      </div>}
      {bulk && <div className="notice" role="status">{ru ? "Обработка прокси" : "Processing proxies"}: {bulk.done} / {bulk.total}</div>}
      {note && <div className="notice proxyBulkNote" role="status">{note}</div>}

      {error && <div className="notice warnBar">{error}</div>}
      {unreadable.length > 0 && (
        <div className="notice warnBar">
          {t("px.vaultUnreadable", { n: unreadable.length, list: unreadable.join(", ") })}
          {stillLocked && <> {t("px.vaultStillLocked")}</>}{" "}
          <button
            className="linky"
            onClick={async () => {
              const v = await api.vaultStatus(true).catch(() => null);
              setStillLocked(v !== null && v.unreadable.length > 0);
              await load();
            }}
          >
            {t("px.vaultRetry")}
          </button>
        </div>
      )}


      <div className="tableWrap">
        {shown.length === 0 ? (
          <div className="pad">
            <WorkspaceEmpty icon="globe">{needle ? copy.noMatches : t("px.none")}</WorkspaceEmpty>
          </div>
        ) : (
          <table className="grid proxyGrid">
            <thead>
              <tr>
                <th className="proxySelect"><input type="checkbox" aria-label={ru ? "Выбрать все найденные прокси" : "Select all matching proxies"} checked={allShownSelected}
                  ref={node => { if (node) node.indeterminate = !allShownSelected && shown.some(row => selected.has(row.id)); }} disabled={locked} onChange={selectShown} /></th>
                <SortTh k="name" sort={sort}>{t("px.label")}</SortTh>
                <SortTh k="address" sort={sort}>{t("px.address")}</SortTh>
                <SortTh k="lastSeen" sort={sort}>{t("px.lastSeen")}</SortTh>
                <SortTh k="usedBy" sort={sort} first="desc">{t("px.usedBy")}</SortTh>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const action = proxyActionFor(p);
                const check = action?.action === "check" ? action : undefined;
                const rotation = action?.action === "rotate" ? action : undefined;
                const exit = proxyExit(action, { ip: p.last_ip, country: p.last_country });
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
                const rowLocked = proxyLock(p, myEmail, t);
                return (
                <tr key={p.id} data-selected={selected.has(p.id)} onContextMenu={event => { event.preventDefault(); if (!locked) setMenu({ position: { x: event.clientX, y: event.clientY }, targets: selected.has(p.id) ? picked : [p] }); }}>
                  <td className="proxySelect"><input type="checkbox" aria-label={`${ru ? "Выбрать" : "Select"} ${p.name}`} checked={selected.has(p.id)} disabled={locked}
                    onChange={() => setSelected(previous => { const next = new Set(previous); if (next.has(p.id)) next.delete(p.id); else next.add(p.id); return next; })} /></td>
                  <td>
                    <div className="name">{p.name}</div>
                    <div className="muted small">
                      {p.kind}
                      {p.added_by && <> · {addedByMe(p, myEmail) ? t("px.addedByYou") : t("px.addedBy", { who: p.added_by })}</>}
                    </div>
                  </td>
                  <td className="mono">
                    {p.host}:{p.port}
                    {p.username && <div className="muted small">{p.username}</div>}
                  </td>
                  <td className="muted small">
                    {exit?.ip ?? "—"}
                    {exit?.country && (
                      <>
                        {" · "}
                        <span className="flag">{flag(exit.country)}</span> {exit.country}
                      </>
                    )}
                    {check?.status === "pending" && check.afterRotation && <div>{t("px.checking")}</div>}
                    {check?.status === "ok" && <div className="ok">{t("px.checkOk", { ms: check.ms ?? 0 })}</div>}
                    {check?.checkerCountry && <div title={t("px.serverInWhy")}>{t("px.serverIn", { country: check.checkerCountry })}</div>}
                    {check?.checkerTimezone && <div title={t("px.checkerZoneWhy")}>{t("px.checkerZone", { tz: check.checkerTimezone })}</div>}
                    {check?.status === "error" && (
                      <div className="warn" title={check.error}>
                        {t(check.errorCode === "noIp" ? "px.checkNoIp" : "px.checkBad")}
                      </div>
                    )}
                    {rotation?.status === "error" && <div className="warn" title={rotation.error}>{rotation.error ?? t("px.rotateFailed")}</div>}
                  </td>
                  <td className="muted">
                    {usedBy(p.id) === 0 ? "—" : t("px.usedByN", { n: usedBy(p.id) })}
                  </td>
                  <td className="actions">
                    <div>
                      {/* The same two icons a profile row has, in the same
                          places: one table's pencil is every table's pencil. */}
                      {canCheck && (
                        <IconButton
                          icon="probe"
                          label={checkLabel}
                          title={checkTitle}
                          disabled={locked || action?.status === "pending"}
                          onClick={() => void onCheckProxy(p)}
                        />
                      )}
                      {canRotate && !!p.rotate_url && rowLocked === null && (
                        <IconButton
                          icon="refresh"
                          label={rotationLabel}
                          title={rotationTitle}
                          disabled={locked || action?.status === "pending"}
                          onClick={() => void onRotateProxy(p)}
                        />
                      )}
                      <IconButton icon="pencil" label={t("row.edit")} disabled={locked} onClick={() => setEditing(p)} />
                      <IconButton
                        icon="trash"
                        danger
                        label={t("row.delete")}
                        title={rowLocked ?? undefined}
                        disabled={rowLocked !== null || locked}
                        onClick={() => void removeProxies([p])}
                      />
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editing !== undefined && (
        <ProxyForm
          editing={editing}
          myEmail={myEmail}
          onClose={() => setEditing(undefined)}
          onSaved={async (id) => {
            onProxySaved(id);
            setEditing(undefined);
            await load();
          }}
        />
      )}

      {pasting && (
        <ProxyPaste origin={local ? "local" : "team"} onClose={() => setPasting(false)} onSaved={() => void load()} />
      )}

      {subscribing && (
        <MihomoImport onClose={() => setSubscribing(false)} onSaved={() => void load()} />
      )}
    </>
  );
}
