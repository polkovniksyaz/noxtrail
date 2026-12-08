// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

import { useEffect, useRef, useState } from "react";
import { api, type Origin } from "../api";
import { dictionary, useI18n } from "../i18n";
import { readProxyExport } from "../proxyBulk";

type Result = Awaited<ReturnType<typeof api.importProxies>>;

/** A supplier's block, pasted.
 *
 *  Two hundred proxies arrive as text, in whichever shape the supplier prefers,
 *  and typing them one at a time is not a thing anyone does. The parser lives in
 *  Rust so the launcher, the agent and the CLI all read a line the same way —
 *  three parsers would be two of them being separately wrong.
 *
 *  What this screen owes the operator is the READING it took. `host:port:user:pass`
 *  and `user:pass:host:port` produce rows that look identical and exits that are
 *  not, so every saved line shows which shape matched, and every refused line
 *  shows its number and what was wrong with it. A silent drop is how someone
 *  later finds profiles pointing at nothing. */
export function ProxyPaste({
  onClose,
  onSaved,
  origin,
}: {
  onClose: () => void;
  onSaved: () => void;
  origin?: Origin;
}) {
  const { t, say, resolved } = useI18n();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dict = dictionary();
  const [text, setText] = useState("");
  const [prefix, setPrefix] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  let imported: ReturnType<typeof readProxyExport> = null;
  let importError: string | null = null;
  try { imported = readProxyExport(text); } catch (e) { importError = say(e); }
  const lines = imported?.length ?? text.split("\n").filter((l) => {
    const s = l.trim();
    return s !== "" && !s.startsWith("#") && !s.startsWith("//");
  }).length;

  return (
    <div className="scrim" onMouseDown={(e) => !busy && e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ height: "auto", maxHeight: "88vh" }} role="dialog" aria-modal="true">
        <div className="modalHead">
          <h2>{t("pp.title")}</h2>
        </div>

        <div className="form" style={{ paddingTop: "var(--s-5)", overflowY: "auto" }}>
          {!result && (
            <>
              <div className="field">
                <label htmlFor="pp-text">{t("pp.list")}</label>
                <div>
                  <label className="proxyImportFile">
                    {resolved === "ru" ? "Открыть экспорт Noxtrail (.json)" : "Open a Noxtrail export (.json)"}
                    <input type="file" accept=".json,application/json" disabled={busy} onChange={async event => {
                      const file = event.currentTarget.files?.[0]; if (!file) return;
                      try {
                        if (file.size > 40 * 1024 * 1024) throw new Error(resolved === "ru" ? "Файл больше 40 МБ." : "File is larger than 40 MB.");
                        setText(await file.text()); setError(null);
                      } catch (e) { setError(say(e)); }
                    }} />
                  </label>
                  <textarea
                    id="pp-text"
                    disabled={busy}
                    value={text}
                    autoFocus
                    spellCheck={false}
                    rows={10}
                    style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 12 }}
                    placeholder={"1.2.3.4:8080:user:pass\nsocks5://user:pass@gw.provider.net:1080\n5.6.7.8:3128"}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <p className="hint">{t("pp.formats")}</p>
                  <p className="hint">{resolved === "ru" ? "Также можно вставить JSON из массового копирования: настройки и названия сохранятся, будут созданы новые записи." : "You can also paste JSON copied from bulk actions: settings and names are preserved; new entries are created."}</p>
                </div>
              </div>

              <div className="field">
                <label htmlFor="pp-prefix">{t("pp.prefix")}</label>
                <div>
                  <input
                    id="pp-prefix"
                    value={prefix}
                    placeholder={t("pp.prefixPlaceholder")}
                    onChange={(e) => setPrefix(e.target.value)}
                  />
                  <p className="hint">{t("pp.prefixHint")}</p>
                </div>
              </div>

              {/* Said before the click, not after: someone pasting a list from a
                  supplier reasonably expects the proxies to have been tried. */}
              <p className="hint">{t("pp.noCheck")}</p>
            </>
          )}

          {result && (
            <>
              <p>{t("pp.saved", { n: result.saved.length })}</p>
              {result.saved.length > 0 && (
                <table className="grid">
                  <thead>
                    <tr>
                      <th>{t("pp.line")}</th>
                      <th>{t("pp.address")}</th>
                      <th>{t("pp.readAs")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.saved.map((s) => (
                      <tr key={s.id}>
                        <td className="muted">{s.line}</td>
                        <td className="mono">
                          {s.host}:{s.port}
                        </td>
                        <td className="muted small">{s.shape === "NoxtrailJson" ? "Noxtrail JSON" : t(`pp.shape.${s.shape}` as never)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {result.rejected.length > 0 && (
                <div className="settingsGroup">
                  <h2>{t("pp.rejected", { n: result.rejected.length })}</h2>
                  <ul className="hint" style={{ paddingLeft: "1.2em", lineHeight: 1.7 }}>
                    {result.rejected.map((r) => (
                      <li key={r.line}>
                        {/* The code is the parser's own name for the reason;
                            the English sentence it also sends is the fallback
                            for a reason nobody has translated yet. */}
                        {t("pp.lineN", { n: r.line })}:{" "}
                        {r.code && `pp.why.${r.code}` in dict
                          ? t(`pp.why.${r.code}` as never)
                          : r.error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {(error || importError) && <p className="error">{error || importError}</p>}
        </div>

        <div className="modalFoot">
          <div className="spacer" />
          {result ? (
            <button
              className="primary"
              onClick={() => {
                onSaved();
                onClose();
              }}
            >
              {t("ui.done")}
            </button>
          ) : (
            <>
              <button disabled={busy} onClick={onClose}>{t("ui.cancel")}</button>
              <button
                className="primary"
                disabled={busy || lines === 0 || importError !== null}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    if (imported !== null) {
                      const next: Result = { saved: [], rejected: [] };
                      for (const [index, proxy] of imported.entries()) {
                        if (!mounted.current) return;
                        try {
                          const saved = await api.saveProxy(proxy, origin);
                          next.saved.push({ id: saved.id, line: index + 1, host: proxy.host, port: proxy.port, shape: "NoxtrailJson" });
                        } catch (e) { next.rejected.push({ line: index + 1, error: say(e) }); }
                      }
                      setResult(next);
                    } else { setResult(await api.importProxies(text, prefix.trim(), origin)); }
                  } catch (e) {
                    setError(say(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? t("pp.importing") : t("pp.import", { n: lines })}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
