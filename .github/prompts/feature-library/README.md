# Feature Library Guide

# 功能資產庫說明

本目錄用於存放可重用的功能資產文件。每一份功能資產應描述單一功能模組的業務目標、輸入輸出、核心規則、邊界條件、實作提醒與測試重點，供主流程在規劃、設計、實作與交付時引用。
此目錄採用「每個功能一個資料夾」原則，先建立功能資產，再進入 coding。

## 使用目的

- 將常見功能整理成可重用的規格資產。
- 降低每次從零描述需求的成本。
- 讓 SRS、SAD、Test Plan、Implementation 與 Handover 可以共享同一份功能基線。

## 建議內容

每份功能資產建議至少包含以下內容：

1. 功能概述與業務價值。
2. 使用者角色與主要情境。
3. 輸入、輸出與資料欄位。
4. 核心業務規則與驗證規則。
5. 異常情境與邊界條件。
6. 架構與實作提醒。
7. 測試重點與驗收重點。

## 目錄結構建議

每個功能請使用獨立資料夾：

- `feature-library/{feature-slug}/feature-prompt.md` (必備)
- `feature-library/{feature-slug}/api-contract.md` (可選)
- `feature-library/{feature-slug}/data-model.md` (可選)
- `feature-library/{feature-slug}/acceptance-checklist.md` (可選)

## 命名建議

- 功能資料夾名稱請使用英文 kebab-case。
- 每個資料夾只描述一個明確功能。
- 若功能有版本差異，可在資料夾名稱或內容中清楚標示。

範例：

- `api-key-manager.md`
- `tenant-user-invitation.md`
- `billing-reconciliation.md`

## 建議流程

1. 先建立 `feature-library/{feature-slug}/`。
2. 複製 `feature-template.md` 內容至 `feature-library/{feature-slug}/feature-prompt.md`。
3. 依實際情境填入功能內容與規則。
4. 在 `prompts/main.md` 的需求確認階段引用對應功能資料夾。
5. 讓 SRS、SAD、Test Plan、Implementation 與 Handover 共同參照同一份功能資產。

## 維護原則

- 功能規則有變更時，優先更新功能資產，再同步修正衍生文件。
- 不要在功能資產中混入過多通用政策內容，通用標準應留在 `core-policies/`。
- 若功能已淘汰，請在檔案中標示停用狀態或移轉說明。
