// Excel 匯入資源的欄位設定（doc/specs/resource-import.md）
// 範本是直式：一列一個欄位、一欄一筆資源。欄位名稱與選項一律由資源表單用的設定檔產生，不另外寫死
// 不包含：一、管理欄位；三、安全與風險評級；合作狀態、行政聯絡人、追蹤方式；人力配置；資源編碼；處方類型

import {
  ACCESSIBILITY_OPTIONS,
  AGE_GROUPS,
  AVAILABILITY_TYPES,
  CAPACITY_TYPES,
  FEE_TYPES,
  FREQUENCY_OPTIONS,
  IDENTITIES,
  LANGUAGES,
  PARTICIPATION_OPTIONS,
  SCHEDULE_TYPES,
  TRANSPORT_OPTIONS,
  WEEKDAYS,
} from "./resourceOptions.js";
import { NEED_TAGS } from "./needTags.js";
import { CITIES } from "./districts.js";
import { DESCRIPTION_MAX_LENGTH } from "../services/resourceValidation.js";

export const SHEET_NAME = "資源資料";
export const HEADER_LABELS = ["區塊", "欄位", "必填", "可以填的選項"];
export const FIRST_DATA_COLUMN = 5; // E 欄
export const TEMPLATE_RESOURCE_COLUMNS = 10; // 範本預設「資源 1」～「資源 10」
export const MAX_IMPORT_ROWS = 500;
export const resourceColumnTitle = (n) => `資源 ${n}`;

// 必填欄（C 欄）
export const LEVEL = { required: "必填", suggested: "建議", either: "擇一", optional: "" };

// 範本 A 欄的區塊名稱（資源表單的小標題）
export const SECTIONS = {
  content: "二、資源內容",
  audience: "四、適用對象與可近性",
  collaboration: "五、協作介面",
  ai: "六、AI 輔助欄位",
};

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => ({ code: i + 1, label: `${i + 1} 日` }));
const CITY_OPTIONS = CITIES.map((c) => ({ code: c.name, label: c.name }));

const labelOf = (options, code) => options.find((o) => o.code === code)?.label ?? code;
const isRegular = (v) => (v["schedule.type"] || "regular") === "regular";

/**
 * 欄位清單（順序與資源表單相同）
 *   key      資源資料的欄位路徑
 *   kind     text 文字、multiline 多行文字、single 單選、multi 複選、date 日期、time 時間、
 *            int 大於 0 的整數、intZero 0 以上的整數、district 行政區、zip 郵遞區號、lat／lng 緯度／經度、list 多個文字（連結、關鍵字）
 *   exclusive  複選中與其他選項互斥的代碼（「不指定」）
 *   when     出現條件：依已讀到的值（代碼）判斷；條件不成立時有填也不匯入
 *   whenText 出現條件的說明（D 欄）
 *   note     格式說明（D 欄）
 */
export const IMPORT_FIELDS = [
  { key: "name", label: "資源名稱", section: SECTIONS.content, level: LEVEL.required, kind: "text", note: "服務或活動全名" },
  { key: "organization", label: "所屬單位", section: SECTIONS.content, level: LEVEL.suggested, kind: "text", note: "機構或團體全名" },
  {
    key: "description",
    label: "資源內容",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "multiline",
    note: `何人、何時、何地、提供何種服務給何對象，${DESCRIPTION_MAX_LENGTH} 字以內`,
  },
  { key: "needTags", label: "需求標籤", section: SECTIONS.content, level: LEVEL.suggested, kind: "multi", options: NEED_TAGS },
  {
    key: "needTagOther",
    label: "其他標籤",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "text",
    when: (v) => (v.needTags || []).includes("other"),
    whenText: "需求標籤有「其他」時填",
  },
  { key: "capacity.type", label: "可容納人數", section: SECTIONS.content, level: LEVEL.suggested, kind: "single", options: CAPACITY_TYPES },
  {
    key: "capacity.limit",
    label: "人數上限",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "int",
    note: "大於 0 的整數，例如 20",
    when: (v) => v["capacity.type"] === "limited",
    whenText: `可容納人數為「${labelOf(CAPACITY_TYPES, "limited")}」時填`,
  },
  { key: "availability.type", label: "服務量能", section: SECTIONS.content, level: LEVEL.suggested, kind: "single", options: AVAILABILITY_TYPES },
  { key: "availability.slots", label: "可用名額", section: SECTIONS.content, level: LEVEL.optional, kind: "intZero", note: "0 以上的整數，例如 5" },
  {
    key: "availability.nextBatch",
    label: "下梯次",
    section: SECTIONS.content,
    level: LEVEL.optional,
    kind: "text",
    note: "例如：2027 年 1 月開放報名",
    when: (v) => v["availability.type"] === "full",
    whenText: `服務量能為「${labelOf(AVAILABILITY_TYPES, "full")}」時填`,
  },
  {
    key: "schedule.type",
    label: "服務週期",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "single",
    options: SCHEDULE_TYPES,
    note: `空白時視為「${labelOf(SCHEDULE_TYPES, "regular")}」`,
  },
  {
    key: "schedule.frequency",
    label: "頻率",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "single",
    options: FREQUENCY_OPTIONS,
    note: `空白時視為「${labelOf(FREQUENCY_OPTIONS, "weekly")}」`,
    when: isRegular,
    whenText: `服務週期為「${labelOf(SCHEDULE_TYPES, "regular")}」時填`,
  },
  {
    key: "schedule.weekdays",
    label: "星期",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "multi",
    options: WEEKDAYS,
    when: (v) => (isRegular(v) && (v["schedule.frequency"] || "weekly") === "weekly") || v["schedule.type"] === "batch",
    whenText: `服務週期為「${labelOf(SCHEDULE_TYPES, "regular")}」且頻率為「${labelOf(FREQUENCY_OPTIONS, "weekly")}」，或服務週期為「${labelOf(SCHEDULE_TYPES, "batch")}」時填`,
  },
  {
    key: "schedule.monthDays",
    label: "每月日期",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "multi",
    options: MONTH_DAYS,
    note: "也可以只寫數字，例如 5、20",
    when: (v) => isRegular(v) && v["schedule.frequency"] === "monthly",
    whenText: `服務週期為「${labelOf(SCHEDULE_TYPES, "regular")}」且頻率為「${labelOf(FREQUENCY_OPTIONS, "monthly")}」時填`,
  },
  ...[
    ["schedule.startDate", "開始日期"],
    ["schedule.endDate", "結束日期"],
  ].map(([key, label]) => ({
    key,
    label,
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "date",
    when: (v) => v["schedule.type"] === "batch",
    whenText: `服務週期為「${labelOf(SCHEDULE_TYPES, "batch")}」時填`,
  })),
  {
    key: "schedule.date",
    label: "日期",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "date",
    when: (v) => v["schedule.type"] === "once",
    whenText: `服務週期為「${labelOf(SCHEDULE_TYPES, "once")}」時填`,
  },
  { key: "schedule.startTime", label: "開始時間", section: SECTIONS.content, level: LEVEL.suggested, kind: "time" },
  { key: "schedule.endTime", label: "結束時間", section: SECTIONS.content, level: LEVEL.suggested, kind: "time" },
  { key: "placeName", label: "地點名稱", section: SECTIONS.content, level: LEVEL.optional, kind: "text", note: "例如：XX 社區活動中心" },
  { key: "address.city", label: "縣市", section: SECTIONS.content, level: LEVEL.suggested, kind: "single", options: CITY_OPTIONS, note: "「台」與「臺」都可以" },
  {
    key: "address.district",
    label: "行政區",
    section: SECTIONS.content,
    level: LEVEL.suggested,
    kind: "district",
    note: "填完整名稱，例如：花蓮市、板橋區；須屬於所填的縣市（沒有下拉選單，匯入時檢查）",
  },
  {
    key: "address.zip",
    label: "郵遞區號",
    section: SECTIONS.content,
    level: LEVEL.optional,
    kind: "zip",
    note: "3、5 或 6 碼數字；空白時依行政區自動帶入",
  },
  { key: "address.detail", label: "詳細地址", section: SECTIONS.content, level: LEVEL.suggested, kind: "text", note: "含路名、門牌、樓層" },
  { key: "geo.lat", label: "緯度", section: SECTIONS.content, level: LEVEL.optional, kind: "lat", note: "例如 25.0143；與經度一起填，須在臺灣範圍內" },
  { key: "geo.lng", label: "經度", section: SECTIONS.content, level: LEVEL.optional, kind: "lng", note: "例如 121.4635；與緯度一起填" },

  { key: "ageGroups", label: "適合年齡", section: SECTIONS.audience, level: LEVEL.suggested, kind: "multi", options: AGE_GROUPS, exclusive: "all" },
  { key: "identities", label: "適合身分", section: SECTIONS.audience, level: LEVEL.suggested, kind: "multi", options: IDENTITIES, exclusive: "all" },
  {
    key: "identityOther",
    label: "其他身分",
    section: SECTIONS.audience,
    level: LEVEL.optional,
    kind: "text",
    when: (v) => (v.identities || []).includes("other"),
    whenText: "適合身分有「其他」時填",
  },
  { key: "notSuitableFor", label: "不適合對象", section: SECTIONS.audience, level: LEVEL.optional, kind: "text", note: "例如：含堅果無法替換" },
  { key: "participation", label: "參與條件", section: SECTIONS.audience, level: LEVEL.suggested, kind: "single", options: PARTICIPATION_OPTIONS },
  {
    key: "participationOther",
    label: "其他參與條件",
    section: SECTIONS.audience,
    level: LEVEL.optional,
    kind: "text",
    when: (v) => v.participation === "other",
    whenText: "參與條件為「其他」時填",
  },
  { key: "languages", label: "語言", section: SECTIONS.audience, level: LEVEL.suggested, kind: "multi", options: LANGUAGES },
  {
    key: "indigenousTribe",
    label: "原住民族別",
    section: SECTIONS.audience,
    level: LEVEL.suggested,
    kind: "text",
    when: (v) => (v.languages || []).includes("indigenous"),
    whenText: `語言有「${labelOf(LANGUAGES, "indigenous")}」時填`,
  },
  {
    key: "languageOther",
    label: "其他語言",
    section: SECTIONS.audience,
    level: LEVEL.optional,
    kind: "text",
    when: (v) => (v.languages || []).includes("other"),
    whenText: "語言有「其他」時填",
  },
  { key: "transport", label: "交通可近性", section: SECTIONS.audience, level: LEVEL.optional, kind: "multi", options: TRANSPORT_OPTIONS },
  ...[
    ["transportNote.publicTransit", "大眾運輸說明", "public_transit", "例如：捷運站步行 10 分鐘"],
    ["transportNote.shuttle", "專車接駁說明", "shuttle", ""],
    ["transportNote.other", "其他交通說明", "other", ""],
  ].map(([key, label, code, note]) => ({
    key,
    label,
    section: SECTIONS.audience,
    level: LEVEL.optional,
    kind: "text",
    note,
    when: (v) => (v.transport || []).includes(code),
    whenText: `交通可近性有「${labelOf(TRANSPORT_OPTIONS, code)}」時填`,
  })),
  { key: "accessibility", label: "無障礙與包容性", section: SECTIONS.audience, level: LEVEL.optional, kind: "multi", options: ACCESSIBILITY_OPTIONS },
  {
    key: "accessibilityOther",
    label: "其他包容性規劃",
    section: SECTIONS.audience,
    level: LEVEL.optional,
    kind: "text",
    when: (v) => (v.accessibility || []).includes("other"),
    whenText: "無障礙與包容性有「其他」時填",
  },
  { key: "fee.type", label: "費用", section: SECTIONS.audience, level: LEVEL.suggested, kind: "single", options: FEE_TYPES },
  {
    key: "fee.detail",
    label: "收費標準或補助資格",
    section: SECTIONS.audience,
    level: LEVEL.suggested,
    kind: "text",
    when: (v) => v["fee.type"] === "paid" || v["fee.type"] === "subsidized",
    whenText: `費用為「${labelOf(FEE_TYPES, "paid")}」或「${labelOf(FEE_TYPES, "subsidized")}」時填`,
  },
  { key: "notice", label: "參與須知", section: SECTIONS.audience, level: LEVEL.optional, kind: "multiline", note: "例如：穿運動服、帶健保卡" },

  // 表單上三個欄位的標籤是「姓名」「電話」「Email 或 LINE」（在「公眾聯絡人」小標題下）；範本一列一個欄位，加上「公眾聯絡人」才不會與其他欄位混淆
  { key: "publicContact.name", label: "公眾聯絡人姓名", section: SECTIONS.collaboration, level: LEVEL.suggested, kind: "text" },
  { key: "publicContact.phone", label: "公眾聯絡人電話", section: SECTIONS.collaboration, level: LEVEL.either, kind: "text", note: "電話、Email 或 LINE 至少填一項" },
  {
    key: "publicContact.emailOrLine",
    label: "公眾聯絡人 Email 或 LINE",
    section: SECTIONS.collaboration,
    level: LEVEL.either,
    kind: "text",
    note: "電話、Email 或 LINE 至少填一項",
  },
  {
    key: "links",
    label: "網站或社群連結",
    section: SECTIONS.collaboration,
    level: LEVEL.optional,
    kind: "list",
    note: "以 http:// 或 https:// 開頭；多個連結換行或用「、」分隔",
  },

  { key: "keywords", label: "關鍵字", section: SECTIONS.ai, level: LEVEL.suggested, kind: "list", note: "用「、」或逗號分隔，例如：運動、社交、長者" },
  { key: "scenarios", label: "對應生活情境", section: SECTIONS.ai, level: LEVEL.suggested, kind: "multiline", note: "例如：適合平日白天想找人聊天的獨居者" },
];

export const fieldByKey = (key) => IMPORT_FIELDS.find((f) => f.key === key) ?? null;
export const fieldByLabel = (label) => IMPORT_FIELDS.find((f) => f.label === label) ?? null;

// D 欄「可以填的選項」
export function optionText(field) {
  const parts = [];
  if (field.kind === "single") parts.push(`擇一：${field.options.map((o) => o.label).join("／")}`);
  if (field.kind === "multi") {
    const list = field.options.map((o) => o.label).join("、");
    parts.push(`可複選，用「、」分隔：${list}`);
    if (field.exclusive) parts.push(`「${labelOf(field.options, field.exclusive)}」不能和其他選項一起填`);
  }
  if (field.kind === "date") parts.push("日期，例如 2027-01-15");
  if (field.kind === "time") parts.push("時間（24 小時制），例如 09:00");
  if (field.note) parts.push(field.note);
  if (field.whenText) parts.push(`（${field.whenText}）`);
  return parts.join("；");
}

// 「填寫範例」的三筆（明顯虛構；兩個「範例太極班（虛構）」的不同據點、一個「範例社區共餐（虛構）」）
// 值寫成畫面上的文字（選項用中文），與使用者自己填寫的方式相同
export const SAMPLE_RESOURCES = [
  {
    name: "範例太極班（虛構）",
    organization: "範例長青協會（虛構）",
    description: "每週一、三早上由教練帶長者打太極拳，結束後一起量血壓、喝茶聊天。",
    needTags: "運動健身、社交陪伴",
    "capacity.type": "有上限",
    "capacity.limit": "25",
    "availability.type": "有名額",
    "availability.slots": "8",
    "schedule.type": "常態性",
    "schedule.frequency": "每週",
    "schedule.weekdays": "週一、週三",
    "schedule.startTime": "07:30",
    "schedule.endTime": "08:30",
    placeName: "範例里活動中心（第一據點）",
    "address.city": "花蓮縣",
    "address.district": "花蓮市",
    "address.detail": "範例路 1 號",
    ageGroups: "長者",
    identities: "不指定",
    participation: "自由參加",
    languages: "國語、台語",
    transport: "門口可下車、大眾運輸",
    "transportNote.publicTransit": "公車「範例站」下車步行 3 分鐘",
    accessibility: "長者友善",
    "fee.type": "免費",
    notice: "請穿輕便服裝與平底鞋",
    "publicContact.name": "林範例",
    "publicContact.phone": "03-0000-0101",
    links: "https://example.com/taichi",
    keywords: "太極、運動、長者、免費",
    scenarios: "適合想早上出門活動筋骨、認識鄰居的長者",
  },
  {
    name: "範例太極班（虛構）",
    organization: "範例長青協會（虛構）",
    description: "每週二、四早上由教練帶長者打太極拳，結束後一起量血壓、喝茶聊天。",
    needTags: "運動健身、社交陪伴",
    "capacity.type": "有上限",
    "capacity.limit": "20",
    "availability.type": "額滿預約",
    "availability.nextBatch": "2027 年 1 月開放報名",
    "schedule.type": "常態性",
    "schedule.frequency": "每週",
    "schedule.weekdays": "週二、週四",
    "schedule.startTime": "07:30",
    "schedule.endTime": "08:30",
    placeName: "範例社區公園（第二據點）",
    "address.city": "花蓮縣",
    "address.district": "吉安鄉",
    "address.detail": "範例街 22 號旁",
    ageGroups: "長者",
    identities: "不指定",
    participation: "須報名",
    languages: "國語、台語",
    transport: "有停車位",
    "fee.type": "免費",
    "publicContact.name": "陳範例",
    "publicContact.phone": "03-0000-0102",
    "publicContact.emailOrLine": "taichi-2@example.com",
    keywords: "太極、運動、長者",
    scenarios: "適合住在吉安、想規律運動的長者",
  },
  {
    name: "範例社區共餐（虛構）",
    organization: "範例社區發展協會（虛構）",
    description: "每週五中午在社區活動中心共餐，志工備餐，也有健康講座。",
    needTags: "食物援助、飲食營養、社交陪伴",
    "capacity.type": "有上限",
    "capacity.limit": "40",
    "availability.type": "須即時確認",
    "schedule.type": "常態性",
    "schedule.frequency": "每週",
    "schedule.weekdays": "週五",
    "schedule.startTime": "11:30",
    "schedule.endTime": "13:00",
    placeName: "範例社區活動中心",
    "address.city": "花蓮縣",
    "address.district": "花蓮市",
    "address.detail": "範例路 300 號",
    ageGroups: "長者、成人",
    identities: "獨居者、照顧者",
    participation: "須報名",
    languages: "國語、台語、原住民語",
    indigenousTribe: "阿美族",
    accessibility: "無障礙空間、長者友善",
    "fee.type": "優惠或補助",
    "fee.detail": "每餐 30 元，低收入戶免費",
    notice: "請自備餐具",
    "publicContact.name": "王範例",
    "publicContact.phone": "03-0000-0103",
    "publicContact.emailOrLine": "meal@example.com",
    links: "https://example.com/meal",
    keywords: "共餐、營養、獨居、社區",
    scenarios: "適合一個人吃飯、想有人一起用餐聊天的長者",
  },
];
