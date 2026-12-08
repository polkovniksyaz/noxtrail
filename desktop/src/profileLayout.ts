// SPDX-License-Identifier: AGPL-3.0-or-later

export const profileColumns = ["lastOpened", "status", "tags", "notes", "proxy", "project"] as const;
export type ProfileColumn = typeof profileColumns[number];

export interface ProfileLayout {
  hidden: ProfileColumn[];
  density: "compact" | "comfortable";
}

const storageKey = "noxtrail.profileLayout";
export const defaultProfileLayout: ProfileLayout = { hidden: [], density: "compact" };

export function loadProfileLayout(): ProfileLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!saved) return defaultProfileLayout;
    const hidden: unknown[] = Array.isArray(saved.hidden) ? saved.hidden : [];
    return {
      hidden: profileColumns.filter((column) => hidden.includes(column)),
      density: saved.density === "comfortable" ? "comfortable" : "compact",
    };
  } catch {
    return defaultProfileLayout;
  }
}

export function saveProfileLayout(layout: ProfileLayout) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(layout));
  } catch {
    // The current window can still use the new layout if storage is unavailable.
  }
}

const labels = {
  en: { search: "Search profiles…", filters: "Filters", layout: "View", columns: "Columns", density: "Row height", compact: "Compact", comfortable: "Comfortable", reset: "Reset view", more: "Profile actions", details: "Profile details", shown: "{shown} of {total} rows" },
  ru: { search: "Поиск профилей…", filters: "Фильтры", layout: "Вид", columns: "Столбцы", density: "Высота строк", compact: "Компактная", comfortable: "Увеличенная", reset: "Сбросить вид", more: "Действия с профилем", details: "Сведения о профиле", shown: "{shown} из {total} строк" },
  zh: { search: "搜索环境…", filters: "筛选", layout: "视图", columns: "列", density: "行高", compact: "紧凑", comfortable: "宽松", reset: "重置视图", more: "环境操作", details: "环境详情", shown: "{shown} / {total} 行" },
};

export function profileLayoutLabels(language: string) {
  if (language === "ru") return labels.ru;
  if (language === "zh" || language === "zh-TW") return labels.zh;
  return labels.en;
}

export function workspaceSectionLabels(language: string) {
  if (language === "ru") return { account: "Аккаунт", integrations: "Интеграции", ownServer: "Свой сервер", searchRows: "Поиск строк…", noMatches: "Ничего не найдено" };
  if (language === "zh" || language === "zh-TW") return { account: "账户", integrations: "集成", ownServer: "自有服务器", searchRows: "搜索行…", noMatches: "未找到匹配项" };
  return { account: "Account", integrations: "Integrations", ownServer: "Your server", searchRows: "Search rows…", noMatches: "No matching rows" };
}
