# Frontend — Vue 3 SPA (vedio-service Phase 3)

> **技術棧**: Vue 3 + Vite + Bootstrap 5 + TypeScript  
> **部署方式**: CDK `BucketDeployment` → S3 (private) → CloudFront OAC  
> **API**: API Gateway REST `GET /upload-url` → GetUploadUrl Lambda → S3 Pre-signed POST

---

## 目錄結構

```
frontend/
├── src/
│   ├── api/
│   │   └── upload.ts          # requestUploadUrl() + uploadToS3() API helpers
│   ├── components/
│   │   └── VideoUploader.vue  # 檔案選擇器 + 進度條 + 狀態顯示
│   ├── App.vue                # 根元件，wraps VideoUploader
│   └── main.ts                # createApp + Bootstrap CSS
├── dist/                      # Vite build 輸出（git 不追蹤真實內容）
├── .env.local                 # 本機環境變數（不進 git）
├── env.d.ts                   # VITE_API_URL TypeScript 型別宣告
├── index.html                 # Vite HTML entry point
├── vite.config.ts
├── tsconfig.json
├── tsconfig.node.json
└── package.json
```

---

## 快速開始

### 前置條件

- Node.js >= 18
- `cdk deploy --all` 已成功完成（需要 API Gateway URL）

### 1. 安裝依賴

```powershell
cd frontend
npm install
```

### 2. 設定 API URL

從 AWS Console 取得 API Gateway Invoke URL：

> [API Gateway Console](https://console.aws.amazon.com/apigateway) → `VedioServiceApi` → **Stages** → `prod` → 複製 **Invoke URL**

建立 `.env.local`（不進 git，會覆蓋 Vite 的預設值）：

```powershell
# 將 URL 替換為實際值，結尾不加斜線
'VITE_API_URL=https://xxxxxxxxxx.execute-api.ap-northeast-1.amazonaws.com/prod' |
  Out-File -FilePath .env.local -Encoding utf8
```

> ⚠️ `VITE_API_URL` 在 `npm run build` 時**靜態燒入** JS bundle。  
> 若之後 API URL 有變動，須重新 build + redeploy。

### 3. 本機開發伺服器

```powershell
npm run dev
# → http://localhost:5173
```

### 4. 建置生產版本

```powershell
npm run build
# 輸出至 frontend/dist/
```

建置完成確認：

```powershell
Get-ChildItem dist/
# 應看到 index.html + assets/ 目錄
```

### 5. 部署到 AWS（S3 + CloudFront）

回到 `vedio-service/` 目錄執行 CDK deploy：

```powershell
cd ..
npx cdk deploy VedioService-FrontendStack
```

CDK 會自動：
1. 將 `frontend/dist/` 壓縮成 `.zip` 並上傳至 CDK staging bucket
2. 觸發 BucketDeployment custom resource Lambda，解壓並逐一 `s3:PutObject` 到 `frontendBucket`
3. 呼叫 CloudFront `CreateInvalidation`（路徑 `/*`），清除舊版快取

部署完成後，CloudFormation Output `VedioServiceStep3-CloudFrontUrl` 即為前端網址。

---

## 打包與部署流程圖

```
開發者                 Vite               CDK CLI           Custom Resource Lambda   S3 (frontendBucket)   CloudFront
  │                     │                   │                        │                      │                   │
  ├─ npm run build ─────►                   │                        │                      │                   │
  │  產生 dist/         │                   │                        │                      │                   │
  ├─ cdk deploy ────────┼───────────────────►                        │                      │                   │
  │                     │   dist/ → .zip ───►                        │                      │                   │
  │                     │                   ├─ CloudFormation ───────►                      │                   │
  │                     │                   │                        ├─ 解壓 + PutObject ───►                   │
  │                     │                   │                        ├─ CreateInvalidation ──┼───────────────────►
  │                     │                   │                        │                      │  快取失效 '/*'     │
```

---

## 上傳流程（瀏覽器端）

```
使用者點 Upload
  │
  ├─ 1. GET /upload-url?filename=xxx.mp4  →  API Gateway  →  GetUploadUrl Lambda
  │      回傳 { uploadUrl, fields, videoId }（S3 pre-signed POST，有效期 15 分鐘）
  │
  ├─ 2. XHR FormData POST 直接到 S3（不經過 API Gateway）
  │      Content-Type: video/mp4
  │      進度條由 xhr.upload progress 事件驅動
  │
  └─ 3. S3 回傳 204 → Vue 顯示 "Upload complete! Video ID: {uuid}"
         └─ Phase 2 S3 事件通知自動觸發 SQS → VideoProcessor Lambda
```

---

## 環境變數說明

| 變數 | 必填 | 說明 |
|------|------|------|
| `VITE_API_URL` | ✅ | API Gateway Invoke URL（不含末尾斜線），例如 `https://xxx.execute-api.ap-northeast-1.amazonaws.com/prod` |

> 在 `env.d.ts` 有 TypeScript 型別宣告，Vite 會在 build 時以 `import.meta.env.VITE_API_URL` 注入。

---

## 常見問題

### 頁面顯示 "Placeholder — run cd frontend && npm install && npm run build before deploying."

原因：`cdk deploy` 時 `frontend/dist/` 只有佔位檔案，Vue 應用程式尚未 build。  
修復：依序執行 **Step 1–5**（上方快速開始），重新 build 後再 `cdk deploy VedioService-FrontendStack`。

### CORS 錯誤（上傳時瀏覽器 console 出現 CORS blocked）

- API Gateway：已設定 `defaultCorsPreflightOptions.allowOrigins = Cors.ALL_ORIGINS`（Phase 3 dev）
- S3 sourceBucket：已設定 `cors` 允許 `POST/PUT/GET/HEAD`
- 若仍有錯誤，確認 `VITE_API_URL` 末尾**沒有**斜線，以及 `.env.local` 已在 build 前建立。

### 上傳後 DynamoDB status 卡在 PROCESSING

查看 VideoProcessor Lambda 的 CloudWatch Logs：

```
Log Group: /aws/lambda/VedioService-BackendStack-VideoProcessor
```

---

## npm Scripts

| 指令 | 說明 |
|------|------|
| `npm run dev` | 啟動 Vite dev server（http://localhost:5173） |
| `npm run build` | 產生 `dist/`（TypeScript 型別檢查 + Vite bundle） |
| `npm run preview` | 本機預覽 `dist/`（驗證 build 結果） |
