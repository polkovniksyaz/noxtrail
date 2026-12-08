// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import type { LocalProxy } from "./api";

export type ProxySettings = Pick<LocalProxy, "name" | "kind" | "host" | "port" | "username" | "password" | "rotate_url" | "checker_url">;
const kinds = new Set(["http", "https", "socks4", "socks5", "wireguard", "mihomo"]);

/** Portable settings only: no profile links, local IDs or runtime check results. */
export function proxyExport(rows: LocalProxy[]): string {
  if (rows.some(row => row.sealed)) throw new Error("Team proxy credentials are not available for export.");
  return JSON.stringify({ format: "noxtrail-proxies", version: 1, proxies: rows.map(row => ({
    name: row.name, kind: row.kind, host: row.host, port: row.port,
    username: row.username, password: row.password,
    rotate_url: row.rotate_url, checker_url: row.checker_url,
  })) }, null, 2);
}

/** Validate the whole document before any import writes are made. */
export function readProxyExport(text: string): ProxySettings[] | null {
  if (!text.trimStart().startsWith("{")) return null;
  const data: unknown = JSON.parse(text);
  const doc = data as { format?: unknown; version?: unknown; proxies?: unknown } | null;
  if (!doc || doc.format !== "noxtrail-proxies" || doc.version !== 1 || !Array.isArray(doc.proxies) || doc.proxies.length > 100_000) {
    throw new Error("Invalid Noxtrail proxy export.");
  }
  return doc.proxies.map((value: unknown, index: number) => {
    const row = value as Partial<ProxySettings> | null;
    if (!row || typeof row.name !== "string" || !row.name.trim() || typeof row.kind !== "string" || !kinds.has(row.kind)
      || typeof row.host !== "string" || !row.host.trim() || typeof row.port !== "number" || !Number.isInteger(row.port) || row.port < 1 || row.port > 65535
      || [row.username, row.password, row.rotate_url, row.checker_url].some(field => field !== null && typeof field !== "string")) {
      throw new Error(`Invalid proxy settings at entry ${index + 1}.`);
    }
    return { name: row.name, kind: row.kind, host: row.host, port: row.port,
      username: row.username ?? null, password: row.password ?? null,
      rotate_url: row.rotate_url ?? null, checker_url: row.checker_url ?? null };
  });
}

export function proxyAddresses(rows: LocalProxy[]): string {
  return rows.map(row => `${row.host.includes(":") && !row.host.startsWith("[") ? `[${row.host}]` : row.host}:${row.port}`).join("\n");
}
