<template>
  <div class="import-page">
    <div class="top-bar">
      <div class="header-left">
        <router-link v-if="canOpen(listPath)" :to="listPath" class="back-link">← 資源管理</router-link>
      </div>
      <div class="header-center">
        <h2>匯入資源</h2>
      </div>
      <div class="header-right"></div>
    </div>

    <div class="main-content">
      <!-- 完成 -->
      <template v-if="result">
        <section class="card" role="status" data-tour="import-result">
          <h3><i class="fa-solid fa-circle-check" aria-hidden="true"></i> 匯入完成</h3>
          <p>成功 <strong>{{ result.created.length }}</strong> 筆，跳過 <strong>{{ result.skipped.length }}</strong> 筆。</p>
          <p class="reminder">
            <i class="fa-solid fa-circle-info" aria-hidden="true"></i>
            {{ AFTER_IMPORT_REMINDER }}
          </p>

          <template v-if="result.created.length">
            <h4>成功</h4>
            <ul class="result-list">
              <li v-for="r in result.created" :key="r.id">
                <router-link v-if="canOpen(detailPath(r.id))" :to="detailPath(r.id)">{{ r.code }} {{ r.name }}</router-link>
                <span v-else>{{ r.code }} {{ r.name }}</span>
              </li>
            </ul>
          </template>
          <template v-if="result.skipped.length">
            <h4>跳過</h4>
            <ul class="result-list">
              <li v-for="s in result.skipped" :key="s.title">{{ s.title }}｜{{ s.name || "未填名稱" }}：{{ s.reason }}</li>
            </ul>
          </template>
          <div class="actions">
            <router-link v-if="canOpen(listPath)" :to="listPath" class="outline-btn">回資源管理</router-link>
            <button type="button" class="primary-btn" @click="startOver">再匯入一份</button>
          </div>
        </section>
      </template>

      <template v-else>
        <!-- 1. 下載範本 -->
        <section class="card" data-tour="import-download">
          <h3>1. 下載範本並填寫</h3>
          <p class="hint">
            一欄一筆資源（「資源 1」「資源 2」…），不夠時可以自己往右增加欄位；一次最多 {{ MAX_IMPORT_ROWS }} 筆。
            單選欄位有下拉選單，複選欄位用「、」分隔。
          </p>
          <p class="hint">
            範本不含管理欄位、安全與風險評級、合作狀態、行政聯絡人、追蹤方式、人力配置，匯入後再到資源詳細頁逐筆補齊。
          </p>
          <div class="actions">
            <button type="button" class="primary-btn" :disabled="busy" @click="download(false)">
              <i class="fa-solid fa-file-arrow-down" aria-hidden="true"></i> 下載匯入範本
            </button>
            <button type="button" class="outline-btn" :disabled="busy" @click="download(true)">
              <i class="fa-solid fa-file-lines" aria-hidden="true"></i> 下載填寫範例
            </button>
          </div>
          <p class="hint">填寫範例裡的三筆資源是虛構的，只供參考，請不要用來匯入。</p>
        </section>

        <!-- 2. 上傳 -->
        <section class="card" data-tour="import-upload">
          <h3>2. 上傳填好的檔案</h3>
          <label class="file-label">
            <span>選擇 Excel 檔（.xlsx）</span>
            <input ref="fileInput" type="file" accept=".xlsx" :disabled="busy" @change="onFileChange" />
          </label>
          <p v-if="busy" class="hint" role="status">讀取中…</p>
          <p v-if="fileError" class="field-error" role="alert">{{ fileError }}</p>
          <ul v-if="fileNotes.length" class="notes">
            <li v-for="n in fileNotes" :key="n">{{ n }}</li>
          </ul>
        </section>

        <!-- 3. 預覽檢查 -->
        <section v-if="rows" class="card" data-tour="import-preview">
          <h3>3. 預覽檢查（{{ fileName }}）</h3>
          <p v-if="!rows.length" class="hint">這份檔案沒有任何資源，請確認從 E 欄開始填寫。</p>
          <template v-else>
            <p class="summary">
              共 {{ rows.length }} 筆：可以匯入 {{ counts.ok }} 筆、有提醒 {{ counts.warning }} 筆、有錯誤 {{ counts.error }} 筆。
              有錯誤的不能匯入；可能重複的預設不勾選，請確認後再決定。
            </p>
            <div class="table-wrap">
              <table class="preview-table">
                <thead>
                  <tr>
                    <th scope="col">匯入</th>
                    <th scope="col">Excel 欄位</th>
                    <th scope="col">資源名稱</th>
                    <th scope="col">縣市行政區</th>
                    <th scope="col">檢查結果</th>
                    <th scope="col"><span class="visually-hidden">細節</span></th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="row in rows" :key="row.column">
                    <tr :class="row.status">
                      <td>
                        <input
                          type="checkbox"
                          :checked="selected.has(row.column)"
                          :disabled="row.status === 'error'"
                          :aria-label="`匯入 ${row.title}`"
                          @change="toggle(row.column)"
                        />
                      </td>
                      <td>{{ row.title }}</td>
                      <td>{{ row.resource.name || "（未填）" }}</td>
                      <td>{{ region(row.resource) || "—" }}</td>
                      <td>
                        <span :class="['status-badge', row.status]">{{ STATUS_TEXT[row.status] }}</span>
                        <span v-if="row.duplicate" class="dup-badge">可能重複</span>
                      </td>
                      <td>
                        <button
                          v-if="row.errors.length || row.warnings.length"
                          type="button"
                          class="text-btn"
                          :aria-expanded="expanded.has(row.column)"
                          @click="toggleExpand(row.column)"
                        >
                          {{ expanded.has(row.column) ? "收合" : "展開" }}
                        </button>
                      </td>
                    </tr>
                    <tr v-if="expanded.has(row.column)" class="detail-row">
                      <td colspan="6">
                        <ul class="messages">
                          <li v-for="(m, i) in row.errors" :key="`e${i}`" class="error-text">
                            <i class="fa-solid fa-circle-xmark" aria-hidden="true"></i> 錯誤｜{{ messageLine(row, m) }}
                          </li>
                          <li v-for="(m, i) in row.warnings" :key="`w${i}`" class="warning-text">
                            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> 提醒｜{{ messageLine(row, m) }}
                          </li>
                        </ul>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
            <div class="actions">
              <button type="button" class="primary-btn" :disabled="!selected.size" data-tour="import-confirm" @click="confirmImport">
                匯入 {{ selected.size }} 筆
              </button>
              <button type="button" class="outline-btn" @click="startOver">重新選擇檔案</button>
            </div>
          </template>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from "vue";
import { useCanOpen } from "../composables/useCanOpen.js";
import { MAX_IMPORT_ROWS } from "../config/resourceImport.js";
import {
  AFTER_IMPORT_REMINDER,
  createTemplateWorkbook,
  defaultSelected,
  importResources,
  messageLine,
  previewImport,
  readImportWorkbook,
  skipReason,
} from "../services/resourceImport.js";
import { pathOf } from "../router/routes.js";
import { currentActor } from "../utils/auth.js";

const canOpen = useCanOpen();
const listPath = pathOf("list");
const detailPath = (id) => pathOf("resource-detail", { id });

const STATUS_TEXT = { ok: "可以匯入", warning: "有提醒", error: "有錯誤" };
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// exceljs 只在這一頁使用，需要時才載入
const loadExcel = async () => {
  const mod = await import("exceljs");
  return mod.default ?? mod;
};

const busy = ref(false);
const fileInput = ref(null);
const fileName = ref("");
const fileError = ref("");
const fileNotes = ref([]);
const rows = ref(null);
const selected = ref(new Set());
const expanded = ref(new Set());
const result = ref(null);

const counts = computed(() => {
  const list = rows.value ?? [];
  return {
    ok: list.filter((r) => r.status === "ok").length,
    warning: list.filter((r) => r.status === "warning").length,
    error: list.filter((r) => r.status === "error").length,
  };
});

const region = (r) => [r.address.city, r.address.district].filter(Boolean).join(" ");

const download = async (sample) => {
  busy.value = true;
  try {
    const ExcelJS = await loadExcel();
    const buffer = await createTemplateWorkbook(ExcelJS, { sample }).xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: XLSX_TYPE }));
    const link = document.createElement("a");
    link.href = url;
    link.download = sample ? "資源匯入填寫範例.xlsx" : "資源匯入範本.xlsx";
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error(error);
    fileError.value = "範本產生失敗，請重新整理頁面後再試一次";
  } finally {
    busy.value = false;
  }
};

const resetPreview = () => {
  rows.value = null;
  fileError.value = "";
  fileNotes.value = [];
  selected.value = new Set();
  expanded.value = new Set();
};

const onFileChange = async (event) => {
  const file = event.target.files?.[0];
  resetPreview();
  if (!file) return;
  fileName.value = file.name;
  if (!/\.xlsx$/i.test(file.name)) {
    fileError.value = "請上傳 .xlsx 檔（Excel 活頁簿）；.xls、.csv 請先在 Excel 另存為 .xlsx";
    return;
  }
  busy.value = true;
  try {
    const ExcelJS = await loadExcel();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const read = readImportWorkbook(workbook);
    if (!read.ok) {
      fileError.value = read.error;
      return;
    }
    fileNotes.value = read.notes;
    rows.value = previewImport(read.columns);
    selected.value = new Set(rows.value.filter(defaultSelected).map((r) => r.column));
    // 有錯誤的預設展開，方便修正
    expanded.value = new Set(rows.value.filter((r) => r.status === "error").map((r) => r.column));
  } catch (error) {
    console.error(error);
    fileError.value = "無法讀取這個檔案，請確認是 Excel 的 .xlsx 檔，且沒有設定密碼保護";
  } finally {
    busy.value = false;
  }
};

const toggleIn = (setRef, key) => {
  const next = new Set(setRef.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  setRef.value = next;
};
const toggle = (column) => toggleIn(selected, column);
const toggleExpand = (column) => toggleIn(expanded, column);

const confirmImport = () => {
  const chosen = rows.value.filter((r) => selected.value.has(r.column) && r.status !== "error");
  const { created } = importResources(chosen, { actor: currentActor(), fileName: fileName.value });
  result.value = {
    created,
    skipped: rows.value
      .filter((r) => !chosen.includes(r))
      .map((r) => ({ title: r.title, name: r.resource.name, reason: skipReason(r) })),
  };
  window.scrollTo({ top: 0 });
};

const startOver = () => {
  resetPreview();
  result.value = null;
  fileName.value = "";
  if (fileInput.value) fileInput.value.value = "";
};
</script>

<style scoped>
.import-page {
  background: #fcfaf8;
  min-height: 100vh;
  padding-bottom: 48px;
}
.top-bar {
  background: #5d4037;
  color: #fff;
  padding: 15px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.header-left,
.header-right {
  flex: 1;
}
.header-center {
  flex: 2;
  text-align: center;
}
.header-center h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}
.back-link {
  color: #fff;
  font-size: 13px;
  text-decoration: none;
}
.back-link:hover {
  text-decoration: underline;
}
.main-content {
  max-width: 980px;
  margin: 20px auto 0;
  padding: 0 16px;
}
.card {
  background: #fff;
  border: 1px solid #f0e6e0;
  border-radius: 14px;
  box-shadow: 0 4px 12px rgba(93, 64, 55, 0.08);
  padding: 18px 20px;
  margin-bottom: 16px;
}
.card h3 {
  margin: 0 0 10px;
  font-size: 17px;
  font-weight: 700;
  color: #3e2723;
}
.card h4 {
  margin: 14px 0 6px;
  font-size: 15px;
  font-weight: 700;
  color: #5d4037;
}
.hint {
  margin: 6px 0;
  font-size: 13px;
  color: #8d6e63;
}
.summary {
  font-size: 14px;
  color: #5d4037;
}
.reminder {
  padding: 10px 14px;
  border-radius: 10px;
  background: #fff8e1;
  color: #6d4c00;
  font-size: 14px;
}
.field-error,
.error-text {
  color: #c62828;
}
.warning-text {
  color: #8d5a00;
}
.notes {
  margin: 8px 0 0;
  padding-left: 18px;
  font-size: 13px;
  color: #8d6e63;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
}
.primary-btn,
.outline-btn {
  border-radius: 10px;
  padding: 9px 18px;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.primary-btn {
  background: #5d4037;
  color: #fff;
  border: none;
}
.primary-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.outline-btn {
  background: #fff;
  color: #5d4037;
  border: 1px solid #c8b5a8;
}
.text-btn {
  border: none;
  background: none;
  color: #8d6e63;
  font-size: 13px;
  text-decoration: underline;
  cursor: pointer;
}
.file-label {
  display: grid;
  gap: 6px;
  font-size: 14px;
  font-weight: 700;
  color: #5d4037;
}
.table-wrap {
  overflow-x: auto;
}
.preview-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.preview-table th,
.preview-table td {
  padding: 8px 10px;
  border-bottom: 1px solid #f0e6e0;
  text-align: left;
  vertical-align: top;
}
.preview-table thead th {
  background: #faf6f2;
  color: #5d4037;
  white-space: nowrap;
}
.preview-table tr.error td {
  background: #fff6f6;
}
.detail-row td {
  background: #fcfaf8;
}
.messages {
  margin: 0;
  padding-left: 0;
  list-style: none;
  font-size: 13px;
  display: grid;
  gap: 4px;
}
.status-badge,
.dup-badge {
  display: inline-block;
  font-size: 12px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 999px;
  white-space: nowrap;
}
.status-badge.ok {
  background: #e8f5e9;
  color: #2e7d32;
}
.status-badge.warning {
  background: #fff3e0;
  color: #8d5a00;
}
.status-badge.error {
  background: #ffebee;
  color: #c62828;
}
.dup-badge {
  margin-left: 4px;
  background: #ede7f6;
  color: #4527a0;
}
.result-list {
  margin: 0;
  padding-left: 20px;
  font-size: 14px;
}
.primary-btn:focus-visible,
.outline-btn:focus-visible,
.text-btn:focus-visible {
  outline: 3px solid #c2956e;
  outline-offset: 2px;
}
</style>
