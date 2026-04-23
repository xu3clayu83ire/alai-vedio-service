# Manual Integration Test Guide — vedio-service-step3

> **環境**: AWS Console + 本機瀏覽器 (ap-northeast-1)
> **前置條件**: `cdk deploy --all` 已成功完成、Phase 2 Pipeline 正常運作

---

## 事前準備 — 取得部署輸出值

### A. 從 CloudFormation Outputs 讀取（Console）

1. 開啟 [AWS Console → CloudFormation → Stacks](https://console.aws.amazon.com/cloudformation/home?region=ap-northeast-1#/stacks)
2. 各 Stack 的 **Outputs** tab 取得以下值：

| 變數 | Stack | Output Key |
|------|-------|-----------|
| `{api-url}` | `VedioService-BackendStack` | `VedioServiceStep3-ApiGatewayUrl` |
| `{cf-url}` | `VedioService-FrontendStack` | `VedioServiceStep3-CloudFrontUrl` |
| `{frontend-bucket}` | `VedioService-FrontendStack` | `VedioServiceStep3-FrontendBucketName` |
| `{cf-dist-id}` | `VedioService-FrontendStack` | `VedioServiceStep3-CloudFrontDistributionId` |
| `{source-bucket}` | `VedioService-StorageStack` | (Phase 2 output) |
| `{table-name}` | `VedioService-DataStack` | (Phase 2 output) |

> 格式範例：
> - `{api-url}` → `https://xxxxxxxxxx.execute-api.ap-northeast-1.amazonaws.com/prod/`
> - `{cf-url}` → `https://xxxxxxxxxxxx.cloudfront.net`

---

## Step 1 — 確認 API Gateway 端點可呼叫 (T09, T10)

在瀏覽器網址列或 PowerShell 呼叫 GET /upload-url，驗證端點正常回應。

### 1.1 用瀏覽器測試（最快）

在瀏覽器直接開啟：

```
{api-url}upload-url?filename=test.mp4
```

**預期回應**（HTTP 200）：

```json
{
  "uploadUrl": "https://{source-bucket}.s3.amazonaws.com/",
  "fields": {
    "bucket": "...",
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": "...",
    "X-Amz-Date": "...",
    "key": "uploads/{uuid}.mp4",
    "Policy": "...",
    "X-Amz-Signature": "..."
  },
  "videoId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

> ✅ 看到 JSON 且 `videoId` 為 UUID 格式即代表 API Gateway + GetUploadUrl Lambda 正常。

### 1.2 PowerShell 確認（選用）

```powershell
$apiUrl = "{api-url}"
Invoke-RestMethod -Uri "${apiUrl}upload-url?filename=test.mp4" -Method GET | ConvertTo-Json -Depth 5
```

**預期**：同上 JSON 結構。

---

## Step 2 — 確認檔名驗證（邊界情境）(T10)

以下呼叫應收到 **HTTP 400**：

### 2.1 副檔名非 .mp4

```
{api-url}upload-url?filename=test.avi
```

**預期**：`400 Bad Request`，body 含 `"Invalid filename"`。

### 2.2 含路徑穿越字元

```
{api-url}upload-url?filename=../../../etc/passwd.mp4
```

**預期**：`400 Bad Request`，body 含 `"Invalid filename"`。

### 2.3 無 filename 參數

```
{api-url}upload-url
```

**預期**：`400 Bad Request`，body 含 `"Invalid filename"`。

---

## Step 3 — 建置並部署 Vue 前端

> 若 cdk deploy 時已使用真實 build（非 placeholder），可跳至 Step 4。

### 3.1 建置前端

```powershell
cd frontend

# 首次執行需安裝依賴
npm install

# 設定 API URL（以實際值取代）
# 建立 .env.local 檔案（不會被 git 追蹤）
'VITE_API_URL={api-url}' | Out-File -FilePath .env.local -Encoding utf8

npm run build
```

**預期**：`dist/` 目錄出現 `index.html`、`assets/` 等檔案。

### 3.2 重新部署前端到 S3 + CloudFront

```powershell
cd ..   # 回到 vedio-service/
npx cdk deploy VedioService-FrontendStack
```

**預期**：Deploy 成功，CloudFront 快取自動失效。

---

## Step 4 — 確認 CloudFront 提供前端頁面 (T04–T07)

### 4.1 用瀏覽器開啟 CloudFront URL

```
{cf-url}
```

**預期**：看到「Vedio Service — Upload」頁面，包含：
- 標題「Vedio Service — Upload」
- 「Select an MP4 file」檔案選擇器
- 「Upload」按鈕（初始為 disabled）

> ✅ 頁面正常顯示代表 S3 BucketDeployment + CloudFront OAC 設定正確。

### 4.2 確認 HTTPS 重導

嘗試以 `http://` 開啟（部分瀏覽器會自動轉換）：

```
http://{cf-domain}.cloudfront.net
```

**預期**：自動 301/302 重導至 `https://`。

### 4.3 確認 SPA 路由（404 → index.html）

在瀏覽器開啟不存在的路徑：

```
{cf-url}/some/deep/route
```

**預期**：頁面正常顯示（HTTP 200，回傳 index.html），Vue Router 接管路由，不出現 S3 XML 404 錯誤。

---

## Step 5 — Happy Path：透過 Vue 前端上傳影片 (主要情境)

### 5.1 選擇測試檔案

1. 在瀏覽器開啟 `{cf-url}`
2. 點選 **Select an MP4 file** 選擇以下任一測試檔：
   - `C:\Amber\awtw-projects-github\alai-vedio-service\.source\test_10mb.mp4`（建議用小檔案）

### 5.2 執行上傳

1. 點選 **Upload** 按鈕
2. 觀察：
   - 進度條從 0% 爬升至 100%（XHR `progress` 事件驅動）✅
   - 按鈕顯示 spinner + `Uploading…` ✅
3. 上傳完成後，頁面顯示：
   ```
   Upload complete! Video ID: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   ```
   記下此 `videoId`，後續 Step 6 用到。

> ✅ 代表整條路徑正常：CloudFront → Vue → API Gateway → GetUploadUrl Lambda → S3 pre-signed POST

### 5.3 確認檔案已存入 S3

1. 開啟 [S3 Console](https://s3.console.aws.amazon.com/s3/buckets) → 點選 `{source-bucket}`
2. 進入 `uploads/` 資料夾
3. 確認存在一個名稱為 `{videoId}.mp4` 的物件 ✅

---

## Step 6 — 確認 Phase 2 Pipeline 被觸發 (端對端整合)

上傳完成後，Phase 2 S3 → SQS → Lambda pipeline 應自動觸發：

### 6.1 等待 Lambda 處理（約 30–90 秒）

### 6.2 查詢 DynamoDB 狀態

1. 開啟 [DynamoDB Console](https://console.aws.amazon.com/dynamodb) → **Explore items** → `{table-name}`
2. 搜尋 `videoId` = Step 5.2 取得的 UUID

**預期結果**：

```json
{
  "videoId": "{uuid}",
  "status": "COMPLETED",
  "thumbnailKey": "thumbnails/{uuid}.jpg"
}
```

> ✅ COMPLETED 代表整個 Phase 3 + Phase 2 端對端流程全部正常。

> ⏳ 若 status 仍為 `PROCESSING`，等待後重新查詢；若為 `FAILED` 則查看 CloudWatch Logs（下方 Step 8）。

---

## Step 7 — 用戶端檔案大小驗證（替代情境 1）

### 7.1 超過 500 MB 的大檔案（用戶端攔截）

在瀏覽器 DevTools Console 中模擬：

1. 開啟 `{cf-url}` → F12 → Console
2. 執行以下 JS 模擬大檔案選取（不會實際上傳）：

```javascript
const dt = new DataTransfer();
const bigFile = new File([new ArrayBuffer(600 * 1024 * 1024)], 'big.mp4', { type: 'video/mp4' });
dt.items.add(bigFile);
document.getElementById('videoFile').files = dt.files;
document.getElementById('videoFile').dispatchEvent(new Event('change', { bubbles: true }));
```

**預期**：頁面顯示紅色警告：
```
File too large (600.0 MB). Maximum allowed size is 500 MB.
```
「Upload」按鈕保持 disabled ✅

---

## Step 8 — 查看 CloudWatch Logs（除錯用）

若任何步驟失敗，查看對應 Lambda 的日誌：

### GetUploadUrl Lambda Logs

```
Log Group: /aws/lambda/VedioService-BackendStack-GetUploadUrl
```

1. [CloudWatch Console → Log groups](https://console.aws.amazon.com/cloudwatch/home?region=ap-northeast-1#logsV2:log-groups)
2. 搜尋 `VedioService-BackendStack-GetUploadUrl`
3. 點選最新的 Log stream，確認無 ERROR

### VideoProcessor Lambda Logs（Phase 2 pipeline）

```
Log Group: /aws/lambda/VedioService-BackendStack-VideoProcessor
```

---

## 測試結果記錄

| Step | 項目 | 預期 | 結果 | 日期 |
|------|------|------|------|------|
| Step 1 | API Gateway GET /upload-url 回應 200 + JSON | ✅ | ☐ | |
| Step 2.1 | 非 .mp4 副檔名 → 400 | ✅ | ☐ | |
| Step 2.2 | 路徑穿越字元 → 400 | ✅ | ☐ | |
| Step 2.3 | 無 filename → 400 | ✅ | ☐ | |
| Step 3 | 前端 build + deploy 成功 | ✅ | ☐ | |
| Step 4.1 | CloudFront 顯示 Vue 頁面 | ✅ | ☐ | |
| Step 4.2 | HTTP 自動 redirect 至 HTTPS | ✅ | ☐ | |
| Step 4.3 | 深層路徑回傳 index.html (SPA routing) | ✅ | ☐ | |
| Step 5 | Vue 上傳 → 進度條 → Upload complete | ✅ | ☐ | |
| Step 5.3 | S3 `uploads/{uuid}.mp4` 存在 | ✅ | ☐ | |
| Step 6 | DynamoDB status = COMPLETED | ✅ | ☐ | |
| Step 7 | 超過 500 MB → 用戶端警告，不上傳 | ✅ | ☐ | |
