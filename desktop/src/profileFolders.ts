// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import type { Profile, Project } from "./api";

export interface FolderLayout { order: string[]; collapsed: string[]; hidden: string[] }
export interface ProfileFolder { key: string; name: string; profiles: Profile[] }
export type FolderEntry = { kind: "folder"; folder: ProfileFolder } | { kind: "profile"; profile: Profile } | { kind: "empty"; key: string };
export const emptyFolderLayout = (): FolderLayout => ({ order: [], collapsed: [], hidden: [] });
const storageKey = (scope: string) => `noxtrail.profileFolders.${encodeURIComponent(scope)}`;
export function loadFolderLayout(scope: string): FolderLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(scope)) ?? "null");
    const list = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === "string"))] : [];
    return { order: list(saved?.order), collapsed: list(saved?.collapsed), hidden: list(saved?.hidden) };
  } catch { return emptyFolderLayout(); }
}
export function saveFolderLayout(scope: string, layout: FolderLayout) {
  localStorage.setItem(storageKey(scope), JSON.stringify(layout));
}
/** Projects are the owning folders. Unassigned and unavailable projects retain their rows. */
export function profileFolders(profiles: Profile[], projects: Project[], layout: FolderLayout, unassigned: string): ProfileFolder[] {
  const groups = new Map<string, ProfileFolder>();
  for (const project of projects) {
    const key = `${project.origin}:${project.id}`;
    groups.set(key, { key, name: project.name, profiles: [] });
  }
  for (const profile of profiles) {
    const key = profile.project_id ? `${profile.origin}:${profile.project_id}` : `unassigned:${profile.origin}`;
    if (!groups.has(key)) groups.set(key, { key, name: profile.project_name || unassigned, profiles: [] });
    groups.get(key)!.profiles.push(profile);
  }
  const rank = new Map(layout.order.map((key, index) => [key, index]));
  return [...groups.values()].sort((a, b) => (rank.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.key) ?? Number.MAX_SAFE_INTEGER));
}
export function moveFolder(order: string[], key: string, target: string, after: boolean): string[] {
  if (key === target || !order.includes(key) || !order.includes(target)) return order;
  const next = order.filter(item => item !== key);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, key);
  return next;
}
