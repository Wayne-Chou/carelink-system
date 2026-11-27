// Excel 匯入資源（doc/specs/resource-import.md）：產生範本、讀取上傳的檔案、預覽檢查、建立資源
// Excel 的讀寫用 exceljs，由呼叫端（匯入頁動態載入、測試直接載入）傳入，這裡不靜態引用，避免打包進主程式
// 資源一律透過 resourceService 建立；檢查規則沿用資源表單的 validateResource

import {
  FIRST_DATA_COLUMN,
  HEADER_LABELS,
  IMPORT_FIELDS,
  LEVEL,
  MAX_IMPORT_ROWS,
  SAMPLE_RESOURCES,
  SECTIONS,
  SHEET_NAME,
  TEMPLATE_RESOURCE_COLUMNS,
  fieldByKey,
  fieldByLabel,
  optionText,
  resourceColumnTitle,
} from "../config/resourceImport.js";
import { getDistricts, getZipCode, normalizeCityName } from "../config/districts.js";
import { checkGeo } from "../utils/geo.js";
import { validateResource } from "./resourceValidation.js";
import { createEmptyResource, createEmptySchedule, createResources, getAllResources } from "./resourceService.js";

// ── 共用 ──────────────────────────────────────────────────

// 欄號 → 欄名（1 → A、27 → AA）
export function columnLetter(n) {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

const pad = (n) => String(n).padStart(2, "0");

// 儲存格的值 → 文字：Excel 日期與時間（Date）、數字、超連結、公式、多種字型的文字都轉成字串
export function cellText(value, kind = "text") {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const isTimeOnly = value.getUTCFullYear() <= 1900;
    if (kind === "time" || (isTimeOnly && kind !== "date")) return `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`;
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  if (typeof value === "number") {
    // 一般格式儲存格裡的 Excel 日期序號、時間（一天的小數）
    if (kind === "date" && value > 59) return cellText(new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86_400_000), "date");
    if (kind === "time" && value >= 0 && value < 1) {
      const minutes = Math.round(value * 1440);
      return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
    }
    return String(value);
  }
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join("").trim();
    if ("result" in value) return cellText(value.result, kind);
    if ("text" in value) return cellText(value.text, kind);
    if ("hyperlink" in value) return String(value.hyperlink).trim();
    return "";
  }
  return String(value).trim();
}

// 複選與多個文字：「、」、半形逗號、全形逗號（連結另接受換行）分隔，前後空白忽略
const splitList = (text, { lines = false } = {}) =>
  String(text ?? "")
    .split(lines ? /[、,，\n]/ : /[、,，]/)
    .map((s) => s.trim())
    .filter(Boolean);

function setPath(target, path, value) {
  const keys = path.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) node = node[key];
  node[keys.at(-1)] = value;
}

const labelsText = (options, sep = "／") => options.map((o) => o.label).join(sep);
const quote = (v) => `『${v}』`;

// ── 範本 ──────────────────────────────────────────────────

// ── 範本外觀 ──
const FONT_NAME = "Microsoft JhengHei";
const FONT_SIZE = 10.5;
const NOTE_SIZE = 9.5;
const argb = (hex) => `FF${hex.replace("#", "").toUpperCase()}`;
const fillOf = (hex) => ({ type: "pattern", pattern: "solid", fgColor: { argb: argb(hex) } });
const font = (extra = {}) => ({ name: FONT_NAME, size: FONT_SIZE, ...extra, ...(extra.color ? { color: { argb: argb(extra.color) } } : {}) });
const THIN = { style: "thin", color: { argb: argb("#C9D3D1") } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const WHITE = "#FFFFFF";

export const TEMPLATE_STYLE = {
  headerGuide: "#1E3B3F", // 第 1 列 A～D 欄
  headerResource: "#B35A12", // 第 1 列 E 欄起
  required: "#C0392B", // 必填欄位的 B、C 欄文字
  note: "#4E6361", // D 欄文字
  // 各區塊：A 欄底色（白色粗體字）、B～D 欄淺色底
  sections: {
    [SECTIONS.content]: { strong: "#2C5A57", light: "#E3EFED" },
    [SECTIONS.audience]: { strong: "#3E5C8A", light: "#E3EAF4" },
    [SECTIONS.collaboration]: { strong: "#7A4E7E", light: "#EFE5F0" },
    [SECTIONS.ai]: { strong: "#6B6B3A", light: "#EFEFE2" },
  },
  widths: { guide: [14, 18, 7, 40], resource: 26 },
  headerHeight: 26,
  minRowHeight: 20,
};

// 估計文字在某欄寬、字級下要幾行（中文字約占 2 個字元寬，英數約占 1 個；換行符號另起一行）
function lineCount(text, width, size) {
  const perLine = Math.max(1, (width - 1) * (FONT_SIZE / size));
  return String(text ?? "")
    .split("\n")
    .reduce((sum, line) => {
      const units = [...line].reduce((n, ch) => n + (/[\u0000-\u00ff]/.test(ch) ? 1 : 2), 0);
      return sum + Math.max(1, Math.ceil(units / perLine));
    }, 0);
}

// 列高：依 B、D 欄說明與範例內容中最長的一格，讓文字完整顯示（最少 minRowHeight）
function rowHeightFor(cells) {
  const lines = Math.max(...cells.map(({ text, width, size }) => lineCount(text, width, size)));
  return Math.max(TEMPLATE_STYLE.minRowHeight, Math.ceil(lines * FONT_SIZE * 1.45 + 6));
}

/**
 * 產生範本工作簿：只有一個工作表「資源資料」，A～D 為說明欄、E 欄起一欄一筆資源
 * 外觀：微軟正黑體；標題列 A～D 深綠、E 欄起橘色；A 欄依區塊上色、B～D 欄用區塊的淺色底；凍結窗格在 E2
 * @param {object} ExcelJS  exceljs 模組
 * @param {{ sample?: boolean }} options  sample 為 true 時「資源 1～3」填入填寫範例（一般黑色字，不加底色）
 */
export function createTemplateWorkbook(ExcelJS, { sample = false } = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CareLink";
  const sheet = workbook.addWorksheet(SHEET_NAME, { views: [{ state: "frozen", xSplit: 4, ySplit: 1, topLeftCell: "E2" }] });
  const lastColumn = FIRST_DATA_COLUMN + TEMPLATE_RESOURCE_COLUMNS - 1;
  const { widths } = TEMPLATE_STYLE;

  sheet.columns = [
    ...widths.guide.map((width) => ({ width })),
    ...Array.from({ length: TEMPLATE_RESOURCE_COLUMNS }, () => ({ width: widths.resource, style: { numFmt: "@" } })),
  ];

  // 第 1 列：標題
  const header = sheet.getRow(1);
  header.height = TEMPLATE_STYLE.headerHeight;
  HEADER_LABELS.forEach((label, i) => (header.getCell(i + 1).value = label));
  for (let c = FIRST_DATA_COLUMN; c <= lastColumn; c += 1) {
    header.getCell(c).value = resourceColumnTitle(c - FIRST_DATA_COLUMN + 1);
  }
  for (let c = 1; c <= lastColumn; c += 1) {
    const cell = header.getCell(c);
    cell.font = font({ bold: true, color: WHITE });
    cell.fill = fillOf(c < FIRST_DATA_COLUMN ? TEMPLATE_STYLE.headerGuide : TEMPLATE_STYLE.headerResource);
    cell.border = BORDER;
    cell.alignment = { vertical: "middle", horizontal: c < FIRST_DATA_COLUMN ? "left" : "center", wrapText: true };
  }

  const sampleValue = (field, n) => (sample ? SAMPLE_RESOURCES[n]?.[field.key] : undefined);

  IMPORT_FIELDS.forEach((field, i) => {
    const row = sheet.getRow(i + 2);
    const colors = TEMPLATE_STYLE.sections[field.section];
    const required = field.level === LEVEL.required;
    const note = optionText(field);
    row.getCell(1).value = field.section;
    row.getCell(2).value = field.label;
    row.getCell(3).value = field.level;
    row.getCell(4).value = note;

    const a = row.getCell(1);
    a.fill = fillOf(colors.strong);
    a.font = font({ bold: true, color: WHITE });
    const b = row.getCell(2);
    b.font = font({ bold: true, ...(required ? { color: TEMPLATE_STYLE.required } : {}) });
    const c = row.getCell(3);
    c.font = font({ size: NOTE_SIZE, ...(required ? { bold: true, color: TEMPLATE_STYLE.required } : {}) });
    row.getCell(4).font = font({ size: NOTE_SIZE, color: TEMPLATE_STYLE.note });
    for (let col = 1; col <= 4; col += 1) {
      const cell = row.getCell(col);
      if (col > 1) cell.fill = fillOf(colors.light);
      cell.border = BORDER;
      cell.alignment = { vertical: "top", horizontal: col === 3 ? "center" : "left", wrapText: true };
    }

    for (let col = FIRST_DATA_COLUMN; col <= lastColumn; col += 1) {
      const cell = row.getCell(col);
      const value = sampleValue(field, col - FIRST_DATA_COLUMN);
      if (value !== undefined) cell.value = value;
      cell.numFmt = "@";
      cell.font = font();
      cell.border = BORDER;
      cell.alignment = { vertical: "top", wrapText: true };
      // 單選：下拉選單，選項直接寫在資料驗證中（不參照其他工作表）
      if (field.kind === "single") {
        cell.dataValidation = {
          type: "list",
          allowBlank: true,
          showErrorMessage: true,
          errorTitle: field.label,
          error: `請從下拉選單選擇：${labelsText(field.options)}`,
          formulae: [`"${field.options.map((o) => o.label).join(",")}"`],
        };
      }
    }

    row.height = rowHeightFor([
      { text: field.label, width: widths.guide[1], size: FONT_SIZE },
      { text: note, width: widths.guide[3], size: NOTE_SIZE },
      ...Array.from({ length: TEMPLATE_RESOURCE_COLUMNS }, (_, n) => ({
        text: sampleValue(field, n) ?? "",
        width: widths.resource,
        size: FONT_SIZE,
      })),
    ]);
  });

  // 同區塊合併 A 欄（文字靠上）
  let start = 2;
  IMPORT_FIELDS.forEach((field, i) => {
    const next = IMPORT_FIELDS[i + 1];
    if (!next || next.section !== field.section) {
      const end = i + 2;
      if (end > start) sheet.mergeCells(start, 1, end, 1);
      start = end + 1;
    }
  });
  return workbook;
}

// ── 讀取 ──────────────────────────────────────────────────

/**
 * 讀取上傳的工作簿：以 B 欄的欄位名稱對應欄位（列的順序可以不同），E 欄起一欄一筆資源，整欄空白的跳過
 * @returns {{ ok: false, error: string } | { ok: true, columns: Array<{ column, letter, title, values }>, notes: string[] }}
 *   values：欄位 key → 儲存格文字；notes：檔案層級的說明（例如略過的不認得的列）
 */
export function readImportWorkbook(workbook) {
  const sheet = workbook.getWorksheet(SHEET_NAME);
  if (!sheet) {
    return { ok: false, error: `找不到「${SHEET_NAME}」工作表，請使用「下載匯入範本」產生的檔案填寫` };
  }
  const notes = [];
  const rowOf = {};
  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const label = cellText(sheet.getRow(r).getCell(2).value);
    if (!label) continue;
    const field = fieldByLabel(label);
    if (!field) notes.push(`第 ${r} 列「${label}」不是可以匯入的欄位，已略過`);
    else if (rowOf[field.key]) notes.push(`第 ${r} 列「${label}」重複，只讀取第 ${rowOf[field.key]} 列`);
    else rowOf[field.key] = r;
  }
  if (!rowOf.name) {
    return { ok: false, error: `B 欄找不到「資源名稱」這一列，無法對應資源。請使用「下載匯入範本」產生的檔案，不要修改 B 欄的欄位名稱` };
  }
  const missing = IMPORT_FIELDS.filter((f) => !rowOf[f.key]).map((f) => f.label);
  if (missing.length) notes.push(`檔案中沒有這些欄位，視為空白：${missing.join("、")}`);

  const columns = [];
  const lastColumn = Math.max(sheet.columnCount, FIRST_DATA_COLUMN);
  for (let c = FIRST_DATA_COLUMN; c <= lastColumn; c += 1) {
    const values = {};
    for (const field of IMPORT_FIELDS) {
      const r = rowOf[field.key];
      values[field.key] = r ? cellText(sheet.getRow(r).getCell(c).value, field.kind) : "";
    }
    if (!Object.values(values).some(Boolean)) continue;
    const letter = columnLetter(c);
    const heading = cellText(sheet.getRow(1).getCell(c).value);
    columns.push({ column: c, letter, title: `${heading || `第 ${c} 欄`}（${letter} 欄）`, values });
  }
  if (columns.length > MAX_IMPORT_ROWS) {
    return { ok: false, error: `一次最多匯入 ${MAX_IMPORT_ROWS} 筆，這份檔案有 ${columns.length} 筆，請分成幾個檔案匯入` };
  }
  return { ok: true, columns, notes };
}

// ── 檢查一筆 ──────────────────────────────────────────────

const DATE_PATTERN = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const TIME_PATTERN = /^(\d{1,2})[:：](\d{2})$/;

function parseDate(text) {
  const m = DATE_PATTERN.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

function parseTime(text) {
  const m = TIME_PATTERN.exec(text);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${pad(Number(m[1]))}:${m[2]}`;
}

function matchOption(field, text) {
  const target = field.key === "address.city" ? normalizeCityName(text) : text;
  const option = field.options.find((o) => o.label === target);
  if (option) return option;
  // 每月日期也可以只寫數字（5 → 5 日）
  if (field.key === "schedule.monthDays") return field.options.find((o) => o.label === `${text.replace(/\s*日$/, "")} 日`) ?? null;
  return null;
}

// 一個欄位的值：回傳 { value } 或 { error }
function parseField(field, text) {
  switch (field.kind) {
    case "single": {
      const option = matchOption(field, text);
      return option ? { value: option.code } : { error: `${quote(text)}不在選項內，請從下拉選單選擇：${labelsText(field.options)}` };
    }
    case "multi": {
      const parts = splitList(text);
      const bad = parts.filter((p) => !matchOption(field, p));
      if (bad.length) {
        return { error: `${bad.map(quote).join("、")}不在選項內，可以填：${labelsText(field.options, "、")}（用「、」分隔）` };
      }
      const codes = [...new Set(parts.map((p) => matchOption(field, p).code))];
      if (field.exclusive && codes.includes(field.exclusive) && codes.length > 1) {
        const label = field.options.find((o) => o.code === field.exclusive).label;
        return { error: `「${label}」不能和其他選項一起填，請只留「${label}」，或刪除「${label}」只留其他選項` };
      }
      // 依選項順序排列
      return { value: field.options.map((o) => o.code).filter((code) => codes.includes(code)) };
    }
    case "date": {
      const value = parseDate(text);
      return value ? { value } : { error: `${quote(text)}日期格式不正確，請填 YYYY-MM-DD，例如 2027-01-15` };
    }
    case "time": {
      const value = parseTime(text);
      return value ? { value } : { error: `${quote(text)}時間格式不正確，請填 24 小時制的「時:分」，例如 09:00` };
    }
    case "int":
    case "intZero": {
      const min = field.kind === "int" ? 1 : 0;
      const ok = /^\d+$/.test(text) && Number(text) >= min;
      return ok
        ? { value: Number(text) }
        : { error: `${quote(text)}不是正確的整數，請填${min ? "大於 0 的整數，例如 20" : " 0 以上的整數，例如 5"}（不要加單位）` };
    }
    case "list":
      return { value: splitList(text, { lines: field.key === "links" }) };
    default:
      return { value: text };
  }
}

// 行政區：須屬於所填的縣市；只寫「板橋」時提示完整名稱
function checkDistrict(city, text) {
  if (!city) return { error: "有填行政區但沒有填縣市，請先填縣市" };
  const districts = getDistricts(city);
  const target = normalizeCityName(text);
  if (districts.some((d) => d.name === target)) return { value: target };
  const near = districts.find((d) => d.name.startsWith(target));
  if (near) return { error: `${quote(text)}不正確，請填完整名稱，例如${quote(near.name)}` };
  return { error: `${quote(text)}不是「${city}」的行政區，請確認縣市與行政區，填完整名稱（例如${quote(districts[0]?.name ?? "")}）` };
}

// validateResource 的欄位路徑 → 範本的欄位名稱；不在範本中的欄位（管理、風險、合作等）不列出
const PATH_LABELS = {
  geo: "緯度、經度",
  "publicContact.phone": "公眾聯絡人電話、Email 或 LINE",
};
const pathLabel = (path) => PATH_LABELS[path] ?? fieldByKey(path)?.label ?? null;

/**
 * 檢查一筆（Excel 的一欄），組成要建立的資源
 * @returns {{ resource: object, errors: Message[], warnings: Message[] }}
 *   Message：{ field, text }，畫面顯示為「資源 3（G 欄）｜欄位：內容」
 */
export function checkResourceColumn(values) {
  const errors = [];
  const warnings = [];
  const parsed = {};
  const failed = new Set();

  for (const field of IMPORT_FIELDS) {
    const text = String(values[field.key] ?? "").trim();
    if (!text) continue;
    if (field.when && !field.when(parsed)) {
      warnings.push({
        field: field.label,
        text: `有填${quote(text)}，但這個欄位只在「${field.whenText.replace(/時填$/, "")}」時使用，這一筆不符合，這個值不會匯入`,
      });
      continue;
    }
    const result = field.kind === "district" ? checkDistrict(parsed["address.city"], text) : parseField(field, text);
    if (result.error) {
      errors.push({ field: field.label, text: result.error });
      failed.add(field.key);
    } else {
      parsed[field.key] = result.value;
    }
  }

  // 緯度與經度要一起填、在臺灣範圍內
  const hasLat = values["geo.lat"] !== undefined && String(values["geo.lat"]).trim() !== "";
  const hasLng = values["geo.lng"] !== undefined && String(values["geo.lng"]).trim() !== "";
  let geo = null;
  if (hasLat || hasLng) {
    const check = checkGeo(parsed["geo.lat"] ?? "", parsed["geo.lng"] ?? "");
    if (check.ok) geo = check.geo;
    else {
      errors.push({ field: "緯度、經度", text: check.error });
      failed.add("geo");
    }
  }

  // 組成資源：預設值與資源表單新增時相同（資源狀態「活躍」、合作狀態「尚未確認」），風險與驗證欄位留空
  const resource = createEmptyResource();
  const scheduleType = parsed["schedule.type"] || "regular";
  resource.schedule = createEmptySchedule(scheduleType);
  for (const [key, value] of Object.entries(parsed)) {
    if (key.startsWith("geo.")) continue;
    if (key.startsWith("schedule.") && !(key.split(".")[1] in resource.schedule)) continue;
    setPath(resource, key, value);
  }
  resource.geo = geo;
  if (!resource.address.zip && resource.address.district) resource.address.zip = getZipCode(resource.address.city, resource.address.district);

  // 與資源表單相同的檢查：格式錯誤不能匯入；建議欄位空白列為提醒
  const result = validateResource(resource);
  for (const [path, message] of Object.entries(result.errors)) {
    const label = pathLabel(path);
    if (!label || failed.has(path) || (path === "geo" && failed.has("geo"))) continue;
    errors.push({ field: label, text: message });
  }
  // 郵遞區號會依行政區自動帶入，行政區空白時只提醒行政區
  const missing = Object.keys(result.missing).filter(
    (path) => !["publicContact.phone", "address.zip"].includes(path) && pathLabel(path)
  );
  if (!parsed["schedule.type"]) missing.unshift("schedule.type");
  const blank = [...new Set(missing.filter((path) => !failed.has(path)).map(pathLabel))];
  if (blank.length) warnings.push({ field: "建議欄位", text: `空白：${blank.join("、")}` });
  if (result.missing["publicContact.phone"]) {
    warnings.push({ field: "公眾聯絡人電話、Email 或 LINE", text: "都沒填，建議至少填一項，民眾才知道怎麼聯絡" });
  }
  return { resource, errors, warnings };
}

// ── 檢查整份 ──────────────────────────────────────────────

const duplicateKey = (r) =>
  `${String(r.name ?? "").replace(/\s+/g, "")}|${String(r.address?.detail ?? "").replace(/\s+/g, "")}`;

/**
 * 預覽：每筆的檢查結果與可能重複（與既有資源，或同一份檔案內其他資源的「名稱＋詳細地址」相同）
 * @returns {Array<{ column, letter, title, resource, errors, warnings, duplicate: boolean, status: "ok"|"warning"|"error" }>}
 */
export function previewImport(columns, existing = getAllResources()) {
  const existingByKey = new Map();
  for (const r of existing) if (!existingByKey.has(duplicateKey(r))) existingByKey.set(duplicateKey(r), r);
  const seen = new Map();
  return columns.map((col) => {
    const { resource, errors, warnings } = checkResourceColumn(col.values);
    let duplicate = false;
    if (resource.name) {
      const key = duplicateKey(resource);
      const same = existingByKey.get(key);
      if (same) {
        duplicate = true;
        warnings.push({ field: "可能重複", text: `與既有資源 ${same.code || ""}「${same.name}」的名稱與詳細地址相同` });
      }
      const earlier = seen.get(key);
      if (earlier) {
        duplicate = true;
        warnings.push({ field: "可能重複", text: `與${earlier}的名稱與詳細地址相同` });
      } else seen.set(key, col.title);
    }
    const status = errors.length ? "error" : warnings.length ? "warning" : "ok";
    return { ...col, resource, errors, warnings, duplicate, status };
  });
}

// 預設勾選：沒有錯誤、也不是可能重複的
export const defaultSelected = (row) => row.status !== "error" && !row.duplicate;

// 畫面上的一行訊息：「資源 3（G 欄）｜行政區：『板橋』不正確，…」
export const messageLine = (row, message) => `${row.title}｜${message.field}：${message.text}`;

// 沒有匯入的原因（完成畫面「跳過」）
export function skipReason(row) {
  if (row.status === "error") return `有 ${row.errors.length} 個錯誤（${row.errors.map((m) => m.field).join("、")}）`;
  if (row.duplicate) return "可能重複，未勾選";
  return "未勾選";
}

export const AFTER_IMPORT_REMINDER =
  "匯入的資源合作狀態為「尚未確認」，完成驗證與風險評級、確認合作後，才會出現在探索頁與轉介選單";

/**
 * 建立勾選的資源（有錯誤的一律不建立）；每筆的修改紀錄記一筆「由 Excel 匯入建立」，含操作者與檔名
 * @param {object[]} rows  previewImport 的結果中要匯入的列
 * @returns {{ created: object[] }}
 */
export function importResources(rows, { actor = null, fileName = "" } = {}) {
  const usable = rows.filter((row) => row.status !== "error");
  const note = `由 Excel 匯入建立${fileName ? `（檔名：${fileName}）` : ""}`;
  return { created: createResources(usable.map((row) => row.resource), { actor, note }) };
}
