# Feature Asset: Frontend UI Redesign — Clean Modern White (Direction B)

# 功能資產：前端 UI 全面改版 — 簡潔現代白（方向 B）

> **參考政策 / Referenced Policies**: `core-policies/cloud-cdk.md`
> **影響檔案 / Affected Files**:
> - `vedio-service/frontend/src/App.vue`
> - `vedio-service/frontend/src/components/VideoUploader.vue`
> **前置階段 / Prerequisite**: `feature-library/vedio-service-step4/feature-prompt.md` 已完成且驗證通過

---

## 1. Feature Overview / 功能概述

### 1.1 Purpose (功能目的)

- **Business Goal / 業務目標**: Replace Bootstrap-heavy layout with a brand-consistent, premium-looking white interface to create a strong first impression for interviewers and stakeholders.
  以具品牌一致性、高質感的白色介面取代原本大量依賴 Bootstrap 的排版，對面試官與評審留下更深刻的第一印象。
- **Primary Value / 主要價值**: Elevates perceived product quality without changing any backend logic. Conveys professionalism and design sensibility alongside technical competence.
  在不更動任何後端邏輯的前提下，大幅提升產品質感。讓技術能力之外，亦傳達專業的設計品味。
- **Target Users / 目標使用者**: Interviewers evaluating the portfolio project; end users uploading mobile portrait videos.

### 1.2 Scope (功能範圍)

- **In Scope / 本次範圍**:
  - `App.vue`: Hero section, project highlights grid, tech stack pill row.
  - `VideoUploader.vue`: Drop zone, progress bar, status steps, resolution tabs, video player, error state, upload button.
  - All custom CSS via `<style scoped>` — no external CSS library changes required.
- **Out of Scope / 非本次範圍**:
  - Backend Lambda functions — zero changes.
  - CDK stacks (StorageStack, DataStack, BackendStack) — zero changes.
  - `frontend/src/main.ts` and Bootstrap import — kept as-is (Bootstrap still bundled; custom styles override).
- **Dependencies / 相依條件**:
  - Vue 3 + Vite build pipeline operational.
  - `npm run --prefix frontend build` → `npx cdk deploy VedioService-FrontendStack` for deployment.

---

## 2. Design Direction / 設計方向

### 2.1 Direction B — Clean Modern White (簡潔現代白)

| Token | Value |
|:------|:------|
| Page background | `#fafafa` |
| Card background | `#ffffff` |
| Card border | `1px solid #efefef` |
| Card radius | `16px – 24px` |
| Card shadow | `0 4px 40px rgba(0,0,0,0.06)` |
| Brand gradient | `linear-gradient(135deg, #f97316, #ec4899)` (orange → pink) |
| Gradient text | Applied via `-webkit-background-clip: text; -webkit-text-fill-color: transparent` |
| Body font | `-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` |
| Transition | `0.2s ease` on hover states |

Inspiration: Linear.app / Notion — generous whitespace, subtle shadows, no decorative borders.

---

## 3. Component Specifications / 元件規格

### 3.1 App.vue

#### Hero Section (英雄區塊)
- `#fff` background, bottom border `1px solid #f0f0f0`.
- Orange pill label: `Portfolio Project · AWS Serverless` with `bg: #fff7ed; border: 1px solid #fed7aa`.
- `<h1>` with `clamp(28px, 5vw, 48px)` font size, `font-weight: 800`.
- Key phrase wrapped in `.gradient-text` (orange → pink gradient).
- Subtitle: `17px, color: #555, line-height: 1.6`.
- Tech pills: `font-size: 12px; background: #f5f5f5; border: 1px solid #e5e5e5; border-radius: 999px; padding: 4px 12px`.

#### Highlights Grid (亮點卡片區)
- `display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px`.
- Each card: `border-radius: 16px; padding: 24px; border: 1px solid #efefef`.
- Hover: `box-shadow: 0 8px 32px rgba(0,0,0,0.08); transform: translateY(-2px); transition: 0.2s`.
- Emoji icon (28px) → bold title (15px) → muted description (13px, `color: #666`).
- 6 cards covering: Event-driven 架構 / S3 直傳上傳 / FFmpeg 多解析度 / WebSocket 即時推播 / IAM 最小權限 / CDK 四層 Stack.

### 3.2 VideoUploader.vue

#### Card Wrapper (外框)
- `max-width: 520px; border-radius: 24px; padding: 32px; box-shadow: 0 4px 40px rgba(0,0,0,0.06)`.
- `display: flex; flex-direction: column; gap: 20px` — replaces Bootstrap card.

#### Drop Zone (拖放區)
- `<label for="videoFile">` as the clickable surface; `<input>` hidden via `display:none`.
- Idle state: `border: 2px dashed #e0e0e0; background: #fafafa`.
- Hover state: `border-color: #f97316; background: #fff7ed`.
- File selected state (`.drop-zone--selected`): `border-color: #22c55e; background: #f0fdf4`.
- Disabled state (`.drop-zone--disabled`): `opacity: 0.5; cursor: not-allowed`.
- SVG cloud-upload icon (40×40, `color: #bbb`) replaced by green checkmark SVG when file is selected.
- File name + size (MB) displayed after selection.

#### Progress Bar (進度條)
- Thin `6px` line: `background: #f0f0f0; border-radius: 999px`.
- Fill: `linear-gradient(90deg, #f97316, #ec4899); transition: width 0.3s ease`.
- Percentage label right-aligned below bar.

#### Status Steps (狀態步驟)
- Two-step horizontal layout with `step-connector` (`32px` wide, `2px` height, `#e5e5e5`).
- Step dot: `22×22px` circle.
  - Done: `background: #dcfce7; color: #16a34a; text: "✓"`.
  - Active/spinning: `border: 2px solid #f97316; border-top-color: transparent; animation: spin 0.8s linear infinite`.

#### Resolution Tabs (解析度切換)
- Outlined pill buttons: `border: 1.5px solid #e0e0e0; border-radius: 999px`.
- Active: `border-color: #f97316; background: #fff7ed; color: #f97316`.

#### Video Player (影片播放)
- `width: 240px; aspect-ratio: 9/16; object-fit: contain; background: #000`.
- `border-radius: 20px; box-shadow: 0 8px 32px rgba(0,0,0,0.18)`.

#### Error State (錯誤狀態)
- `background: #fff1f2; border: 1px solid #fecdd3; color: #be123c; border-radius: 12px`.

#### Upload Button (上傳按鈕)
- Full-width, `border-radius: 14px`.
- Background: `linear-gradient(135deg, #f97316, #ec4899)`.
- Hover (enabled): `opacity: 0.9; transform: translateY(-1px)`.
- Disabled: `opacity: 0.45`.
- Inline spinner: `16×16px` white bordered circle with `spin` animation.

---

## 4. Business Rules / 業務規則

1. All upload logic (`onFileChange`, `startUpload`, WebSocket wiring, `MAX_FILE_SIZE`) remains **unchanged** — only HTML template and `<style scoped>` are modified.
2. Portrait video player (`aspect-ratio: 9/16`) is mandatory — reflects the FFmpeg `scale=-2:720` fix that preserves portrait orientation.
3. Drop zone must be non-interactive (`cursor: not-allowed`, `opacity: 0.5`) while `phase === 'uploading' || phase === 'waiting'`.
4. The `<input type="file">` must remain hidden and triggered by `<label for="videoFile">` for accessibility.

---

## 5. Edge Cases & Risks / 邊界案例與風險

| Case / 情境 | Handling / 處理方式 |
|:------------|:--------------------|
| Long filename overflows drop zone | `word-break: break-all` on `.drop-text--file` or truncate with `text-overflow: ellipsis` |
| Landscape video played in portrait player | `object-fit: contain` shows letterbox — acceptable |
| Bootstrap CSS specificity conflict | Custom scoped styles use higher specificity selectors where needed |
| CloudFront cache shows old UI | CDK `BucketDeployment` automatically issues CloudFront invalidation on deploy |

---

## 6. Test Focus / 測試重點

| Test | Expected Result |
|:-----|:----------------|
| Open page — hero section visible | Gradient text renders; tech pills wrap correctly on narrow viewport |
| Highlights hover | Cards lift `2px` with shadow on mouse-over |
| Select a valid MP4 (<30 MB) | Drop zone turns green; filename + size shown; upload button becomes active |
| Click upload → uploading phase | Progress bar fills with gradient; drop zone disabled |
| Waiting phase | Spinner dot animates in step 2; step 1 shows green checkmark |
| Completed phase | Both steps green; resolution tabs appear; 9:16 video player renders |
| Select invalid file type | Browser file picker restricts to `video/mp4` (`accept` attribute) |
| Select file >30 MB | `onFileChange` rejects with error state (existing logic) |

---

## 7. Deployment / 部署流程

```powershell
# 1. Build frontend
npm run --prefix frontend build

# 2. Deploy to CloudFront + S3
npx cdk deploy VedioService-FrontendStack --require-approval never
```

Deployed URL: `https://dk13suotr04o1.cloudfront.net`

> CDK `BucketDeployment` automatically issues a CloudFront invalidation (`/*`) on every deploy — no manual cache clearing needed.

---

## 8. Acceptance Checklist / 驗收清單

- [ ] Hero gradient text renders correctly in Chrome / Safari / Firefox
- [ ] Tech pill row wraps cleanly on mobile width (375px)
- [ ] 6 highlight cards display in 3-column grid on desktop, 1-column on mobile
- [ ] Drop zone changes color on file selection
- [ ] Progress bar animates smoothly during upload
- [ ] Status steps show correct state for all phases (`idle` / `uploading` / `waiting` / `completed` / `error`)
- [ ] Resolution tabs switch video source correctly
- [ ] Portrait video player displays at correct `9:16` ratio
- [ ] Upload button gradient and disabled state correct
- [ ] No Bootstrap class leakage visible (custom styles take precedence)
- [ ] `npm run --prefix frontend build` exits with code 0 (TypeScript + Vite)
- [ ] `cdk deploy VedioService-FrontendStack` exits with code 0
