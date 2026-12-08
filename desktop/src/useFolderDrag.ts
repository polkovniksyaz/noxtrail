// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { ProfileFolder } from "./profileFolders";

const scale = () => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
const motion = () => document.documentElement.dataset.motion === "on";

/** Keep pointer capture on the table: virtualized folder headers can unmount. */
export function useFolderDrag(table: RefObject<HTMLTableElement | null>, order: string[], commit: (key: string, target: string, after: boolean) => void) {
  const [marker, setMarker] = useState<{ key: string; target: string; after: boolean } | null>(null);
  const [preview, setPreview] = useState<{ name: string; count: number; left: number; top: number; width: number } | null>(null);
  const drag = useRef<{ key: string; name: string; count: number; start: number; offset: number; left: number; width: number; target: string; after: boolean; moved: boolean; pointer: number } | null>(null);
  const positions = useRef<Map<string, number> | null>(null);
  const animations = useRef(new Set<Animation>());
  const cancelAnimations = () => { animations.current.forEach(animation => animation.cancel()); animations.current.clear(); };
  const cancel = () => {
    const pointer = drag.current?.pointer;
    drag.current = null; setMarker(null); setPreview(null);
    if (pointer !== undefined && table.current?.hasPointerCapture(pointer)) table.current.releasePointerCapture(pointer);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && drag.current) { event.preventDefault(); cancel(); } };
    const observer = new MutationObserver(() => { if (!motion()) { positions.current = null; cancelAnimations(); } });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
    document.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
    return () => { observer.disconnect(); document.removeEventListener("keydown", key); window.removeEventListener("blur", cancel); cancelAnimations(); };
  }, []);
  const reorder = (key: string, target: string, after: boolean) => {
    if (key === target) return;
    positions.current = motion() ? new Map(Array.from(table.current?.querySelectorAll<HTMLElement>("[data-folder-motion-key]") ?? [], row => [row.dataset.folderMotionKey!, row.getBoundingClientRect().top])) : null;
    cancelAnimations();
    commit(key, target, after);
  };
  useLayoutEffect(() => {
    const before = positions.current; positions.current = null;
    if (!before || !motion()) return;
    table.current?.querySelectorAll<HTMLElement>("[data-folder-motion-key]").forEach(row => {
      const old = before.get(row.dataset.folderMotionKey!);
      const delta = old === undefined ? 0 : (old - row.getBoundingClientRect().top) / scale();
      if (Math.abs(delta) < 1) return;
      const animation = row.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
      animations.current.add(animation);
      animation.onfinish = animation.oncancel = () => animations.current.delete(animation);
    });
  }, [order.join("\n")]);
  const begin = (event: PointerEvent, folder: ProfileFolder) => {
    if (event.button !== 0) return;
    const bar = event.currentTarget.closest(".profileFolderBar");
    if (!bar) return;
    event.preventDefault(); (event.currentTarget as HTMLElement).focus();
    const box = bar.getBoundingClientRect();
    drag.current = { key: folder.key, name: folder.name, count: folder.profiles.length, start: event.clientY, offset: event.clientY - box.top, left: box.left, width: box.width, target: folder.key, after: false, moved: false, pointer: event.pointerId };
    table.current?.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    const current = drag.current;
    if (!current || (!current.moved && Math.abs(event.clientY - current.start) < 6)) return;
    current.moved = true;
    const headers = Array.from(table.current?.querySelectorAll<HTMLTableRowElement>("tr[data-folder-key]") ?? []);
    const target = headers.reduce<HTMLTableRowElement | null>((nearest, row) => {
      const center = (item: HTMLElement) => { const box = item.getBoundingClientRect(); return box.top + box.height / 2; };
      return !nearest || Math.abs(center(row) - event.clientY) < Math.abs(center(nearest) - event.clientY) ? row : nearest;
    }, null);
    if (target) {
      current.target = target.dataset.folderKey!;
      const box = target.getBoundingClientRect();
      current.after = event.clientY > box.top + box.height / 2;
    }
    setMarker({ key: current.key, target: current.target, after: current.after });
    const zoom = scale();
    setPreview({ name: current.name, count: current.count, left: current.left / zoom, top: (event.clientY - current.offset) / zoom, width: current.width / zoom });
    const scroller = table.current?.closest<HTMLElement>(".tableWrap");
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (event.clientY < box.top + 55) scroller.scrollTop -= 18;
      if (event.clientY > box.bottom - 55) scroller.scrollTop += 18;
    }
  };
  const end = (event: PointerEvent) => {
    const current = drag.current;
    const surface = table.current?.parentElement;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    cancel();
    if (current?.moved && hit && surface?.contains(hit)) reorder(current.key, current.target, current.after);
  };
  return { marker, preview, begin, move, end, cancel, reorder };
}
