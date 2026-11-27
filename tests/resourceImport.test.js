// Excel 匯入資源（doc/specs/resource-import.md）：範本格式、讀取與欄位對應、檢查規則、重複偵測、匯入後的預設值、權限
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "./helpers/memoryStorage.js";

const session = memoryStorage();
globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = session;

const ExcelJS = (await import("exceljs")).default;
const imp = await import("../src/services/resourceImport.js");
const cfg = await import("../src/config/resourceImport.js");
const { createResource, getAllResources, getResourceById } = await import("../src/services/resourceService.js");
const { DEMO_ACCOUNTS, ROLE_CODES } = await import("../src/config/roles.js");
const { checkRouteAccess } = await import("../src/services/accessControl.js");
const { routeMeta } = await import("../src/router/access.js");
const { resolvePath } = await import("./helpers/routing.js");
const { NEED_TAGS } = await import("../src/config/needTags.js");
const { CITIES } = await import("../src/config/districts.js");

beforeEach(() => {
  session.data = {};
});

// 存檔後再讀回（與使用者上傳相同的路徑）
async function roundTrip(workbook) {
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  return loaded;
}

// 以範本為底，依欄位名稱填入每一筆（陣列中的 null 代表整欄空白）
function bookWith(resources, { template = true } = {}) {
  const workbook = template ? imp.createTemplateWorkbook(ExcelJS) : new ExcelJS.Workbook();
  const sheet = workbook.getWorksheet(cfg.SHEET_NAME);
  resources.forEach((values, n) => {
    if (!values) return;
    for (const [label, value] of Object.entries(values)) {
      const index = cfg.IMPORT_FIELDS.findIndex((f) => f.label === label);
      assert.ok(index >= 0, `沒有欄位 ${label}`);
      sheet.getCell(index + 2, cfg.FIRST_DATA_COLUMN + n).value = value;
    }
  });
  return workbook;
}

const BASE = {
  資源名稱: "範例健走班（虛構）",
  所屬單位: "範例協會（虛構）",
  資源內容: "每週二早上一起健走",
  需求標籤: "運動健身",
  可容納人數: "不限",
  服務量能: "有名額",
  服務週期: "常態性",
  頻率: "每週",
  星期: "週二",
  開始時間: "07:00",
  結束時間: "08:00",
  縣市: "花蓮縣",
  行政區: "花蓮市",
  詳細地址: "範例路 9 號",
  適合年齡: "長者",
  適合身分: "不指定",
  參與條件: "自由參加",
  語言: "國語",
  費用: "免費",
  公眾聯絡人姓名: "林範例",
  公眾聯絡人電話: "03-0000-0201",
  關鍵字: "健走、運動",
  對應生活情境: "想出門走走的長者",
};

async function preview(resources, existing = []) {
  const read = imp.readImportWorkbook(await roundTrip(bookWith(resources)));
  assert.equal(read.ok, true, read.error);
  return imp.previewImport(read.columns, existing);
}
const lines = (row, kind = "errors") => row[kind].map((m) => imp.messageLine(row, m));

describe("範本", () => {
  test("只有一個工作表「資源資料」；凍結窗格在 E2；標題列為 A～D 說明與「資源 1」～「資源 10」", async () => {
    const book = await roundTrip(imp.createTemplateWorkbook(ExcelJS));
    assert.deepEqual(book.worksheets.map((w) => w.name), ["資源資料"]);
    const sheet = book.getWorksheet("資源資料");
    assert.equal(sheet.state ?? "visible", "visible");
    const view = sheet.views[0];
    assert.deepEqual([view.state, view.xSplit, view.ySplit], ["frozen", 4, 1]);
    const header = sheet.getRow(1).values.slice(1);
    assert.deepEqual(header, ["區塊", "欄位", "必填", "可以填的選項", ...Array.from({ length: 10 }, (_, i) => `資源 ${i + 1}`)]);
  });

  test("每列一個欄位，B 欄名稱不重複；不含管理、風險、合作、行政聯絡人、追蹤方式、人力配置、資源編碼、處方類型", async () => {
    const sheet = (await roundTrip(imp.createTemplateWorkbook(ExcelJS))).getWorksheet("資源資料");
    const labels = cfg.IMPORT_FIELDS.map((_, i) => sheet.getCell(i + 2, 2).value);
    assert.deepEqual(labels, cfg.IMPORT_FIELDS.map((f) => f.label));
    assert.equal(new Set(labels).size, labels.length);
    for (const banned of ["驗證者類型", "資源狀態", "機構管理", "合作狀態", "追蹤方式", "人力配置", "資源編碼", "處方類型", "行政聯絡人同公眾聯絡人"]) {
      assert.equal(labels.includes(banned), false, banned);
    }
    assert.equal(sheet.getCell(2, 1).value, "二、資源內容");
    assert.ok(sheet.getCell(2, 1).isMerged, "同區塊合併");
    assert.equal(sheet.getCell(2, 3).value, "必填");
  });

  test("選項由設定檔產生：需求標籤、縣市；單選加下拉（直接寫選項，不參照其他工作表）；資料儲存格為文字格式", async () => {
    const sheet = (await roundTrip(imp.createTemplateWorkbook(ExcelJS))).getWorksheet("資源資料");
    const rowOf = (label) => cfg.IMPORT_FIELDS.findIndex((f) => f.label === label) + 2;
    const tagText = sheet.getCell(rowOf("需求標籤"), 4).value;
    for (const t of NEED_TAGS) assert.ok(tagText.includes(t.label), t.label);
    assert.match(tagText, /^可複選，用「、」分隔：/);
    const cityValidation = sheet.getCell(rowOf("縣市"), 5).dataValidation;
    assert.equal(cityValidation.type, "list");
    assert.equal(cityValidation.formulae[0], `"${CITIES.map((c) => c.name).join(",")}"`);
    assert.match(sheet.getCell(rowOf("服務週期"), 4).value, /^擇一：常態性／梯次性／單次性/);
    assert.equal(sheet.getCell(rowOf("行政區"), 5).dataValidation?.type, undefined, "行政區不做下拉");
    assert.match(sheet.getCell(rowOf("人數上限"), 4).value, /可容納人數為「有上限」時填/);
    assert.match(sheet.getCell(rowOf("開始日期"), 4).value, /2027-01-15/);
    assert.equal(sheet.getCell(rowOf("開始時間"), 14).numFmt, "@");
  });

  test("外觀：第 1 列底色（A～D 深綠、E 欄起橘色）、各區塊底色、欄寬、字型、凍結窗格在 E2；填寫範例同樣格式", async () => {
    const S = imp.TEMPLATE_STYLE;
    const hex = (cell) => `#${cell.fill.fgColor.argb.slice(2)}`;
    for (const sample of [false, true]) {
      const sheet = (await roundTrip(imp.createTemplateWorkbook(ExcelJS, { sample }))).getWorksheet("資源資料");
      const header = sheet.getRow(1);
      assert.equal(header.height, 26);
      for (let c = 1; c <= 4; c += 1) assert.equal(hex(header.getCell(c)), "#1E3B3F", `第 1 列 ${c} 欄`);
      for (let c = 5; c <= 14; c += 1) assert.equal(hex(header.getCell(c)), "#B35A12", `第 1 列 ${c} 欄`);
      assert.deepEqual([header.getCell(1).font.bold, header.getCell(1).font.color.argb], [true, "FFFFFFFF"]);
      assert.equal(header.getCell(1).font.name, "Microsoft JhengHei");

      const EXPECTED = {
        "二、資源內容": ["#2C5A57", "#E3EFED"],
        "四、適用對象與可近性": ["#3E5C8A", "#E3EAF4"],
        "五、協作介面": ["#7A4E7E", "#EFE5F0"],
        "六、AI 輔助欄位": ["#6B6B3A", "#EFEFE2"],
      };
      cfg.IMPORT_FIELDS.forEach((field, i) => {
        const row = sheet.getRow(i + 2);
        const [strong, light] = EXPECTED[field.section];
        assert.equal(hex(row.getCell(1)), strong, field.label);
        for (let c = 2; c <= 4; c += 1) assert.equal(hex(row.getCell(c)), light, `${field.label} ${c} 欄`);
        assert.ok(row.height >= 20, `${field.label} 列高`);
        assert.notEqual(row.getCell(5).fill?.pattern, "solid", "資料儲存格不加底色");
        assert.equal(row.getCell(5).font.color?.argb ?? "FF000000", "FF000000", "資料一般黑色字");
      });
      const nameRow = sheet.getRow(2);
      assert.equal(nameRow.getCell(2).font.color.argb, "FFC0392B", "必填欄位的 B 欄紅字");
      assert.equal(nameRow.getCell(3).font.color.argb, "FFC0392B", "必填欄位的 C 欄紅字");
      // exceljs 讀回時字級只取整數（檔案中寫的是 9.5），字級在存檔前檢查
      const fresh = imp.createTemplateWorkbook(ExcelJS, { sample }).getWorksheet("資源資料");
      assert.deepEqual([fresh.getCell(2, 4).font.size, fresh.getCell(2, 3).font.size, fresh.getCell(2, 5).font.size], [9.5, 9.5, 10.5]);

      assert.deepEqual([1, 2, 3, 4].map((c) => sheet.getColumn(c).width), [14, 18, 7, 40]);
      for (let c = 5; c <= 14; c += 1) assert.equal(sheet.getColumn(c).width, 26, `${c} 欄寬`);
      const view = sheet.views[0];
      assert.deepEqual([view.state, view.xSplit, view.ySplit, view.topLeftCell], ["frozen", 4, 1, "E2"]);
    }
  });

  test("列高依文字長度增加：選項很多的欄位（需求標籤）比短的欄位高", async () => {
    const sheet = (await roundTrip(imp.createTemplateWorkbook(ExcelJS))).getWorksheet("資源資料");
    const heightOf = (label) => sheet.getRow(cfg.IMPORT_FIELDS.findIndex((f) => f.label === label) + 2).height;
    assert.ok(heightOf("需求標籤") > heightOf("所屬單位") * 3);
    assert.ok(heightOf("縣市") > heightOf("所屬單位"));
  });

  test("下載的範本與填寫範例可以被匯入程式讀回：範本 0 筆；範例 3 筆都可以匯入", async () => {
    const blank = imp.readImportWorkbook(await roundTrip(imp.createTemplateWorkbook(ExcelJS)));
    assert.deepEqual([blank.ok, blank.columns.length, blank.notes], [true, 0, []]);
    const sample = imp.readImportWorkbook(await roundTrip(imp.createTemplateWorkbook(ExcelJS, { sample: true })));
    const rows = imp.previewImport(sample.columns, []);
    assert.deepEqual(rows.map((r) => [r.title, r.resource.name, r.status]), [
      ["資源 1（E 欄）", "範例太極班（虛構）", "ok"],
      ["資源 2（F 欄）", "範例太極班（虛構）", "ok"],
      ["資源 3（G 欄）", "範例社區共餐（虛構）", "ok"],
    ]);
  });
});

describe("讀取", () => {
  test("以 B 欄名稱對應欄位，列的順序不同也能讀", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("資源資料");
    sheet.addRow(["區塊", "欄位", "必填", "可以填的選項", "資源 1"]);
    sheet.addRow(["", "行政區", "", "", "吉安鄉"]);
    sheet.addRow(["", "縣市", "", "", "花蓮縣"]);
    sheet.addRow(["", "資源名稱", "", "", "倒序範例（虛構）"]);
    const read = imp.readImportWorkbook(await roundTrip(workbook));
    assert.equal(read.ok, true);
    const [row] = imp.previewImport(read.columns, []);
    assert.equal(row.resource.name, "倒序範例（虛構）");
    assert.deepEqual([row.resource.address.city, row.resource.address.district, row.resource.address.zip], ["花蓮縣", "吉安鄉", "973"]);
    assert.ok(read.notes.some((n) => n.startsWith("檔案中沒有這些欄位，視為空白")));
  });

  test("整欄空白跳過；欄位名稱標示 Excel 欄（資源 3（G 欄））", async () => {
    const rows = await preview([null, { 資源名稱: "第二欄範例" }, null, { 資源名稱: "第四欄範例" }]);
    assert.deepEqual(rows.map((r) => r.title), ["資源 2（F 欄）", "資源 4（H 欄）"]);
  });

  test("使用者往右增加的欄位也會讀；沒有標題時顯示「第 n 欄」", async () => {
    const workbook = bookWith([]);
    workbook.getWorksheet("資源資料").getCell(2, 16).value = "第十二筆範例";
    const read = imp.readImportWorkbook(await roundTrip(workbook));
    assert.deepEqual(read.columns.map((c) => c.title), ["第 16 欄（P 欄）"]);
  });

  test("缺少「資源名稱」這一列、沒有「資源資料」工作表時整份拒絕並說明；不認得的列略過", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("資源資料");
    sheet.addRow(["區塊", "欄位", "必填", "可以填的選項", "資源 1"]);
    sheet.addRow(["", "名稱", "", "", "少了資源名稱"]);
    const read = imp.readImportWorkbook(await roundTrip(workbook));
    assert.equal(read.ok, false);
    assert.match(read.error, /找不到「資源名稱」這一列/);

    const other = new ExcelJS.Workbook();
    other.addWorksheet("工作表1");
    assert.match(imp.readImportWorkbook(other).error, /找不到「資源資料」工作表/);

    sheet.addRow(["", "資源名稱", "", "", "有名稱"]);
    const ok = imp.readImportWorkbook(await roundTrip(workbook));
    assert.ok(ok.notes.includes("第 2 列「名稱」不是可以匯入的欄位，已略過"));
  });

  test("一次最多 500 筆", async () => {
    const workbook = bookWith([]);
    const sheet = workbook.getWorksheet("資源資料");
    for (let n = 0; n < 501; n += 1) sheet.getCell(2, cfg.FIRST_DATA_COLUMN + n).value = `範例 ${n}`;
    const read = imp.readImportWorkbook(workbook);
    assert.equal(read.ok, false);
    assert.match(read.error, /一次最多匯入 500 筆，這份檔案有 501 筆/);
  });

  test("Excel 日期與時間格式的儲存格、日期序號、各種日期寫法都能讀", async () => {
    const [row] = await preview([
      {
        ...BASE,
        服務週期: "梯次性",
        頻率: "",
        開始日期: new Date(Date.UTC(2027, 0, 5)),
        結束日期: "2027/2/28",
        開始時間: new Date(Date.UTC(1899, 11, 30, 9, 30)),
        結束時間: 0.4375,
      },
    ]);
    assert.deepEqual(row.errors, []);
    const s = row.resource.schedule;
    assert.deepEqual([s.type, s.startDate, s.endDate, s.startTime, s.endTime, s.weekdays], ["batch", "2027-01-05", "2027-02-28", "09:30", "10:30", [2]]);
    assert.equal(imp.cellText(46388, "date"), "2027-01-01");
  });

  test("複選接受「、」、半形逗號、全形逗號分隔，前後空白忽略", async () => {
    const [row] = await preview([{ ...BASE, 語言: " 國語,台語，客語 、 其他 ", 其他語言: "英語" }]);
    assert.deepEqual(row.resource.languages, ["mandarin", "taiwanese", "hakka", "other"]);
    assert.equal(row.resource.languageOther, "英語");
  });
});

describe("檢查：錯誤（不能匯入）", () => {
  const errorOf = async (patch) => {
    const [row] = await preview([{ ...BASE, ...patch }]);
    assert.equal(row.status, "error", JSON.stringify(patch));
    return lines(row);
  };

  test("資源名稱空白", async () => {
    assert.ok((await errorOf({ 資源名稱: "" })).includes("資源 1（E 欄）｜資源名稱：請填寫資源名稱"));
  });

  test("單選、複選的值不在選項內；「不指定」與其他選項同時出現", async () => {
    assert.match((await errorOf({ 可容納人數: "很多" })).join(), /可容納人數：『很多』不在選項內，請從下拉選單選擇：有上限／不限／其他/);
    assert.match((await errorOf({ 需求標籤: "運動健身、打麻將" })).join(), /需求標籤：『打麻將』不在選項內/);
    assert.match((await errorOf({ 適合身分: "不指定、獨居者" })).join(), /適合身分：「不指定」不能和其他選項一起填/);
  });

  test("行政區不屬於所填縣市；只寫「板橋」時提示完整名稱；台與臺都可以", async () => {
    assert.ok((await errorOf({ 縣市: "新北市", 行政區: "板橋" })).includes("資源 1（E 欄）｜行政區：『板橋』不正確，請填完整名稱，例如『板橋區』"));
    assert.match((await errorOf({ 縣市: "花蓮縣", 行政區: "板橋區" })).join(), /『板橋區』不是「花蓮縣」的行政區/);
    assert.match((await errorOf({ 縣市: "", 行政區: "板橋區" })).join(), /有填行政區但沒有填縣市/);
    const [row] = await preview([{ ...BASE, 縣市: "台北市", 行政區: "大安區" }]);
    assert.deepEqual([row.status, row.resource.address.city, row.resource.address.zip], ["ok", "臺北市", "106"]);
  });

  test("日期、時間格式；結束日期早於開始日期；結束時間不晚於開始時間", async () => {
    const batch = { 服務週期: "梯次性", 頻率: "" };
    assert.match((await errorOf({ ...batch, 開始日期: "2027-02-30", 結束日期: "2027-03-01" })).join(), /開始日期：『2027-02-30』日期格式不正確，請填 YYYY-MM-DD/);
    assert.match((await errorOf({ 開始時間: "早上九點" })).join(), /開始時間：『早上九點』時間格式不正確/);
    assert.match((await errorOf({ ...batch, 開始日期: "2027-03-01", 結束日期: "2027-02-01" })).join(), /結束日期：結束日期不可早於開始日期/);
    assert.match((await errorOf({ 開始時間: "09:00", 結束時間: "09:00" })).join(), /結束時間：結束時間需晚於開始時間/);
  });

  test("資源內容超過 100 字；人數上限、可用名額不是正確的整數", async () => {
    assert.match((await errorOf({ 資源內容: "長".repeat(101) })).join(), /資源內容：資源內容請在 100 字以內/);
    assert.match((await errorOf({ 可容納人數: "有上限", 人數上限: "20人" })).join(), /人數上限：『20人』不是正確的整數，請填大於 0 的整數/);
    assert.match((await errorOf({ 可容納人數: "有上限", 人數上限: "0" })).join(), /人數上限：『0』不是正確的整數/);
    assert.match((await errorOf({ 可用名額: "-1" })).join(), /可用名額：『-1』不是正確的整數，請填 0 以上的整數/);
  });

  test("只填緯度或經度其中一個、超出臺灣範圍；連結不是 http:// 或 https:// 開頭", async () => {
    assert.match((await errorOf({ 緯度: "23.97" })).join(), /緯度、經度：緯度與經度需要一起填寫/);
    assert.match((await errorOf({ 緯度: "35.6", 經度: "139.7" })).join(), /緯度、經度：座標不在臺灣範圍內/);
    assert.match((await errorOf({ 網站或社群連結: "www.example.com" })).join(), /網站或社群連結：連結需以 http:\/\/ 或 https:\/\/ 開頭/);
  });
});

describe("檢查：提醒（仍可匯入）", () => {
  test("建議欄位空白；電話與 Email／LINE 都沒填", async () => {
    const [row] = await preview([{ 資源名稱: "只有名稱的範例" }]);
    assert.equal(row.status, "warning");
    const text = lines(row, "warnings").join("\n");
    assert.match(text, /資源 1（E 欄）｜建議欄位：空白：服務週期、所屬單位、資源內容、需求標籤/);
    assert.match(text, /公眾聯絡人電話、Email 或 LINE：都沒填/);
    assert.doesNotMatch(text, /郵遞區號|驗證者|合作狀態|機構管理|追蹤方式/, "範本以外的欄位不列出");
  });

  test("條件欄位有填但條件不成立：提醒並且不匯入該值", async () => {
    const [row] = await preview([{ ...BASE, 人數上限: "30", 其他身分: "學生" }]);
    assert.equal(row.status, "warning");
    assert.match(lines(row, "warnings").join(), /人數上限：有填『30』，但這個欄位只在「可容納人數為「有上限」」時使用，這一筆不符合，這個值不會匯入/);
    assert.equal(row.resource.capacity.limit, null);
    assert.equal(row.resource.identityOther, null);
  });

  test("可能重複：與既有資源、或同一份檔案內其他資源的「名稱＋詳細地址」相同；預設不勾選", async () => {
    const existing = createResource({ name: "範例健走班（虛構）", address: { city: "花蓮縣", district: "花蓮市", detail: "範例路9號" } });
    const rows = await preview(
      [BASE, { ...BASE, 詳細地址: "範例路 10 號" }, { ...BASE, 詳細地址: "範例路 10 號" }],
      getAllResources()
    );
    assert.match(lines(rows[0], "warnings").join(), new RegExp(`可能重複：與既有資源 ${existing.code}「範例健走班（虛構）」的名稱與詳細地址相同`));
    assert.equal(rows[1].duplicate, false, "同名不同地址（多據點）不算重複");
    assert.match(lines(rows[2], "warnings").join(), /可能重複：與資源 2（F 欄）的名稱與詳細地址相同/);
    assert.deepEqual(rows.map(imp.defaultSelected), [false, true, false]);
  });

  test("沒有任何問題的資源為「可以匯入」", async () => {
    const [row] = await preview([BASE]);
    assert.deepEqual([row.status, row.errors, row.warnings], ["ok", [], []]);
  });
});

describe("匯入", () => {
  test("只建立沒有錯誤的資源；編碼依序產生；預設值與手動新增相同；修改紀錄記一筆「由 Excel 匯入建立」", async () => {
    createResource({ name: "既有資源" });
    const rows = await preview([BASE, { ...BASE, 資源名稱: "" }, { ...BASE, 詳細地址: "範例路 11 號", 郵遞區號: "" }]);
    const actor = { name: "林範例", role: "resource_manager" };
    const { created } = imp.importResources(rows, { actor, fileName: "多據點.xlsx" });
    assert.deepEqual(created.map((r) => r.code), ["Res002", "Res003"]);
    const r = getResourceById(created[0].id);
    assert.equal(r.status, "active");
    assert.equal(r.partnership, "unconfirmed");
    assert.deepEqual(r.prescriptionTypes, ["health"]);
    assert.equal(r.address.zip, "970");
    assert.deepEqual([r.riskLevel, r.lastVerifiedAt, r.nextVerifyAt, r.verifiedBy.type], ["", "", "", ""]);
    assert.deepEqual(r.riskCriteria, { management: "", insurance: "", environment: "", complaints: "", staffQualification: "" });
    assert.deepEqual(r.changeLog.length, 1);
    assert.deepEqual([r.changeLog[0].note, r.changeLog[0].actor, r.changeLog[0].changes], ["由 Excel 匯入建立（檔名：多據點.xlsx）", actor, []]);
    assert.equal(getAllResources().length, 3);
    assert.equal(imp.skipReason(rows[1]), "有 1 個錯誤（資源名稱）");
    assert.match(imp.AFTER_IMPORT_REMINDER, /合作狀態為「尚未確認」/);
  });

  test("匯入的資源在探索頁與轉介選單都不顯示（合作尚未確認、沒有風險評級）", async () => {
    const { getRecommendableResources } = await import("../src/services/resourceService.js");
    imp.importResources(await preview([BASE]));
    assert.deepEqual(getRecommendableResources("explore"), []);
  });
});

describe("權限", () => {
  test("只有系統管理員、資源管理員可以進入匯入頁", () => {
    const route = resolvePath("/admin/resources/import");
    assert.equal(route.name, "resource-import");
    const allowed = ROLE_CODES.filter((role) => {
      const user = DEMO_ACCOUNTS.find((a) => a.role === role);
      return checkRouteAccess({ ...route, meta: routeMeta(route.name) }, user).ok;
    });
    assert.deepEqual(allowed, ["admin", "resource_manager"]);
  });
});
