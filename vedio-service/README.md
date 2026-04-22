# vedio-service

Phase 1 MVP — 影片縮圖提取服務（AWS CDK v2 · TypeScript）

## 架構概覽

```
S3 Source Bucket  ──►  VideoProcessor Lambda  ──►  S3 Public Bucket
                           │
                      FFmpeg Layer
                      (/opt/bin/ffmpeg)
```

| Stack | 說明 |
|---|---|
| `VedioService-StorageStack` | S3 來源桶（生命週期 1 天）+ S3 公開輸出桶 |
| `VedioService-BackendStack` | FFmpeg Lambda Layer + VideoProcessor Lambda |

**Lambda 行為：** 從來源桶下載 `.mp4` → 以 FFmpeg 提取第 1 秒縮圖 → 上傳 `thumbnail.jpg` 至公開桶。

---

## 前置需求

- Node.js 20+
- AWS CDK v2：`npm install -g aws-cdk`
- 已設定 AWS 憑證（`AWS_PROFILE` 或環境變數）
- FFmpeg binary 放置於 `layers/ffmpeg/bin/ffmpeg`（參見 [layers/ffmpeg/README.md](layers/ffmpeg/README.md)）

---

## 安裝

```bash
cd vedio-service
npm install
```

---

## 建置

```bash
npm run build      # TypeScript 編譯
npm run watch      # 監看模式
```

---

## 部署

首次部署需先執行 bootstrap（每個帳號/Region 僅需一次）：

```bash
npx cdk bootstrap
```

部署所有 Stack（依依賴順序自動執行）：

```bash
npx cdk deploy --all
```

單獨部署：

```bash
npx cdk deploy VedioService-StorageStack
npx cdk deploy VedioService-BackendStack
```

---

## 測試

```bash
npm test
```

---

## 目錄結構

```
bin/
  app.ts                    # CDK App 進入點
lib/
  storage-stack.ts          # StorageStack（S3）
  backend-stack.ts          # BackendStack（Lambda + Layer）
lambda/
  video-processor/
    index.ts                # Lambda Handler
layers/
  ffmpeg/
    bin/ffmpeg              # FFmpeg static binary（需自行放置）
    README.md               # FFmpeg binary 取得說明
test/
  vedio-service-step1.test.ts
```

---

## 環境變數（Lambda 執行期）

| 變數 | 說明 | 預設值 |
|---|---|---|
| `OUTPUT_BUCKET` | 公開桶名稱 | 由 CDK 注入 |
| `THUMBNAIL_AT_SEC` | 提取縮圖的秒數 | `1` |
