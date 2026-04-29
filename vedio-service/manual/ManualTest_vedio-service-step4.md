# Manual Integration Test Guide — vedio-service-step4

> **Referenced Prompts / 參考提示**: `.github/prompts/main.md`, `.github/prompts/feature-library/vedio-service-step4/feature-prompt.md`
> **環境 / Environment**: AWS Console (us-east-1)
> **前置條件 / Prerequisites**: `cdk deploy --all` 已成功完成，70/70 CDK tests pass

---

## Step 0 — 取得 Stack Outputs / Collect Stack Outputs

1. 開啟 [AWS Console → CloudFormation](https://console.aws.amazon.com/cloudformation)
2. 找到 `VedioService-BackendStack` → 點 **Outputs** tab
3. 記下以下三個值：

| Output Key | 說明 | 範例格式 |
|---|---|---|
| `WebSocketUrl` | WebSocket 連線端點（wss://） | `wss://<api-id>.execute-api.us-east-1.amazonaws.com/prod` |
| `ApiGatewayUrl` | REST API 端點（https://） | `https://<api-id>.execute-api.us-east-1.amazonaws.com/prod/` |
| `VideoProcessorFunctionName` | Lambda 函數名稱 | `VedioService-BackendStack-VideoProcessorFn...` |

4. 找到 `VedioService-DataStack` → **Outputs** tab → 記下 `ConnectionsTableName`

---

## Step 1 — 驗證 WebSocket API 路由是否存在 / Verify WebSocket Routes

1. 開啟 [AWS Console → API Gateway](https://console.aws.amazon.com/apigateway)
2. 左側選 **WebSocket APIs** → 找到 `VedioServiceWsApi`
3. 點進去 → 確認以下路由存在：
   - `$connect` ✅
   - `$disconnect` ✅
4. 點 **Stages** → 確認 `prod` stage 存在且 Auto-deploy 為 **Enabled** ✅

---

## Step 2 — 測試 $connect 帶有效 videoId / Test $connect with Valid videoId

> **工具需求**: 需安裝 `wscat`（若未安裝：`npm install -g wscat`）

開啟 PowerShell 或 Terminal，執行下方命令（替換 `<WebSocketUrl>`）：

```bash
wscat -c "wss://<api-id>.execute-api.us-east-1.amazonaws.com/prod?videoId=550e8400-e29b-41d4-a716-446655440000"
```

**預期結果**：
- 成功建立連線，不出現錯誤訊息 ✅
- wscat 顯示 `Connected (press CTRL+C to quit)`

**驗證 DynamoDB**：
1. 開啟 [AWS Console → DynamoDB](https://console.aws.amazon.com/dynamodb)
2. 找到 `ConnectionsTableName` 所指的 Table
3. 點 **Explore table items**
4. 確認一筆新記錄存在，包含：
   - `connectionId` (String) ✅
   - `videoId` = `550e8400-e29b-41d4-a716-446655440000` ✅
   - `ttl` = 約 `now + 86400` 秒 ✅

---

## Step 3 — 測試 $connect 帶無效 videoId（負向測試）/ Negative: Invalid videoId

```bash
wscat -c "wss://<api-id>.execute-api.us-east-1.amazonaws.com/prod?videoId=not-a-uuid"
```

**預期結果**：
- 連線被拒絕，回傳 HTTP 400 或立即關閉 ✅
- DynamoDB 中**不應**出現新記錄 ✅

---

## Step 4 — 測試 $connect 不帶 videoId（負向測試）/ Negative: Missing videoId

```bash
wscat -c "wss://<api-id>.execute-api.us-east-1.amazonaws.com/prod"
```

**預期結果**：
- 連線被拒絕或回傳錯誤 ✅

---

## Step 5 — 測試 $disconnect 清除記錄 / Test $disconnect Removes Record

1. 先執行 Step 2 建立一條連線記錄
2. 在 wscat 視窗按 `CTRL+C` 中斷連線
3. 回到 DynamoDB → Explore table items
4. 確認剛才的 `connectionId` 記錄已**被刪除** ✅

---

## Step 6 — 完整流程測試：上傳 → 轉檔 → WebSocket 通知 / Full E2E Flow

### 6.1 取得 Pre-signed Upload URL

```bash
curl -X GET "https://<ApiGatewayUrl>/upload-url?filename=test_10mb.mp4"
```

**預期回傳**：
```json
{
  "uploadUrl": "https://...",
  "videoId": "550e8400-...",
  "key": "uploads/550e8400-.../test_10mb.mp4"
}
```

記下 `videoId` 與 `uploadUrl`。

### 6.2 開啟 WebSocket 連線（上傳前先連）

```bash
wscat -c "wss://<api-id>.execute-api.us-east-1.amazonaws.com/prod?videoId=<videoId>"
```

**保持此視窗開啟**，等待通知。

### 6.3 上傳影片到 S3

```bash
curl -X PUT "<uploadUrl>" \
  -H "Content-Type: video/mp4" \
  --data-binary "@C:\Amber\awtw-projects-github\alai-prompt-vedio-service\.source\test_10mb.mp4"
```

> 或透過 AWS Console → S3 → 手動上傳到 `uploads/<videoId>/` 前綴。

### 6.4 等待 WebSocket 通知

**預期**：在 Lambda 完成後（約 30–90 秒），wscat 視窗收到訊息：

```json
{
  "status": "COMPLETED",
  "thumbnailKey": "thumbnails/<videoId>.jpg",
  "outputs": [
    "outputs/<videoId>/720p.mp4",
    "outputs/<videoId>/480p.mp4"
  ]
}
```

✅ 收到即代表即時通知成功（「秒跳通知」）。

---

## Step 7 — 驗證雙解析度輸出 / Verify Multi-Resolution Outputs

1. 開啟 [AWS Console → S3](https://console.aws.amazon.com/s3)
2. 找到 `public` bucket（名稱包含 `publicbucket`）
3. 瀏覽路徑 `outputs/<videoId>/`
4. 確認以下檔案存在：
   - `720p.mp4` ✅
   - `480p.mp4` ✅
5. 瀏覽路徑 `thumbnails/`
   - 確認縮圖 `<videoId>.jpg` 存在 ✅

---

## Step 8 — 驗證 DynamoDB videos 表已更新 / Verify videos Table Updated

1. 開啟 DynamoDB → 找到 `videos` Table（`VideosTableName` 輸出值）
2. Explore table items → 找到 `videoId` 對應的記錄
3. 確認記錄包含：

| Attribute | 預期值 |
|---|---|
| `status` | `COMPLETED` |
| `output720pKey` | `outputs/<videoId>/720p.mp4` |
| `output480pKey` | `outputs/<videoId>/480p.mp4` |
| `thumbnailKey` | `thumbnails/<videoId>.jpg` |

✅

---

## Step 9 — 測試瀏覽器關閉中途（GoneException 情境）/ Test GoneException Scenario

1. 執行 Step 6.1–6.3（取得 URL、開啟 WS、上傳）
2. 上傳後**立即關閉** wscat（`CTRL+C`）
3. 等待 Lambda 完成（約 30–90 秒）
4. 開啟 CloudWatch Logs → Lambda `VideoProcessorFn` 最新 log stream
5. 確認 log 中出現 `GoneException` 或類似訊息，但**不出現 ERROR 等級** ✅
6. 確認 SQS 訊息**沒有**回到 queue（即 Lambda 正常完成，非失敗重試）：
   - 開啟 [SQS Console](https://console.aws.amazon.com/sqs) → 找到 VideoQueue
   - `Messages Available` 應為 `0` ✅

---

## Step 10 — 驗證 Lambda /tmp 使用量 / Verify Ephemeral Storage

1. 開啟 [CloudWatch → Lambda → VideoProcessorFn → Monitor](https://console.aws.amazon.com/cloudwatch)
2. 選 **Lambda Insights**（若已啟用）或查看 **tmp_used_max**
3. 確認最大 tmp 使用量 < **2048 MB** ✅

也可從 CloudWatch Logs 直接找到 Lambda 的 `REPORT` 行：

```
REPORT RequestId: ...  Duration: ...  Init Duration: ...
```

確認 `Init Duration` 與 `Duration` 均正常（< 120,000 ms）✅

---

## Step 11 — 驗證 CloudWatch Logs 結構化輸出 / Verify Structured Logs

1. 開啟 CloudWatch Logs → `VideoProcessorFn` 最新 log stream
2. 確認 log 中包含：
   - `POST_WS_OK` 或類似 WebSocket 推播成功的結構化訊息 ✅
   - `output720pKey` 與 `output480pKey` 的 S3 上傳記錄 ✅
3. 開啟 `ConnectFn` log stream → 確認 `$connect` 觸發的 PutItem 記錄 ✅
4. 開啟 `DisconnectFn` log stream → 確認 `$disconnect` 觸發的 DeleteItem 記錄 ✅

---

## Step 12 — 驗證 IAM 最小權限 / Verify IAM Least Privilege

> 本步驟防止因缺少 S3 權限導致 pre-signed URL 產生 403 AccessDenied（Phase 4 已發生過的 bug）。

1. 開啟 [AWS Console → IAM → Roles](https://console.aws.amazon.com/iam/home#/roles)
2. 搜尋 `VideoProcessorRole`（或 `VideoProcessorFnRole`）
3. 點進去 → **Permissions** tab → 展開 inline policy
4. 確認以下權限**存在且 resource scope 正確**：

| Action | Resource Scope | 說明 |
|--------|----------------|------|
| `s3:GetObject` | `{source-bucket}/uploads/*` | 下載來源影片 |
| `s3:ListBucket` | `{source-bucket}` (含 prefix 條件) | 區分 NoSuchKey / AccessDenied |
| `s3:PutObject` | `{public-bucket}/thumbnails/*` | 上傳縮圖 |
| `s3:PutObject` | `{public-bucket}/outputs/*` | 上傳轉檔輸出 |
| `s3:GetObject` | `{public-bucket}/outputs/*` + `thumbnails/*` | **簽發 pre-signed GET URL 必需** |
| `dynamodb:PutItem`, `dynamodb:UpdateItem`, `dynamodb:Query` | videos table ARN | 讀寫影片狀態 |
| `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes` | videoQueue ARN | SQS 事件觸發 |
| `execute-api:ManageConnections` | WebSocket API ARN | 推播 WebSocket 通知 |

5. 確認**沒有** `s3:*` 萬用字元 ✅
6. 確認 output bucket 的 `s3:GetObject` **存在**（這是 pre-signed GET URL 能正常運作的前提，缺少此項會導致播放 403）✅

---

## Checklist / 驗收清單

| # | 測試項目 | 結果 |
|---|---|---|
| T01 | WebSocket API 存在，$connect / $disconnect 路由正常 | ☐ |
| T02 | $connect + 有效 UUID → DynamoDB 記錄建立，含 ttl | ☐ |
| T03 | $connect + 無效 videoId → 拒絕，DynamoDB 無記錄 | ☐ |
| T04 | $connect 不帶 videoId → 拒絕 | ☐ |
| T05 | $disconnect → DynamoDB 記錄刪除 | ☐ |
| T06 | 完整流程：上傳 → SQS → Lambda → WebSocket 通知收到 | ☐ |
| T07 | S3 `outputs/<videoId>/720p.mp4` 存在 | ☐ |
| T08 | S3 `outputs/<videoId>/480p.mp4` 存在 | ☐ |
| T09 | DynamoDB videos 表 status=COMPLETED，含 output keys | ☐ |
| T10 | GoneException 情境：Lambda 正常完成，無 SQS 重試 | ☐ |
| T11 | Lambda /tmp 使用量 < 2048 MB | ☐ |
| T12 | CloudWatch Logs 含結構化 WebSocket 推播記錄 | ☐ |
| T13 | IAM Role 含 `s3:GetObject` on output bucket（pre-signed URL 必需） | ☐ |
| T14 | IAM Role 無 `s3:*` 萬用字元 | ☐ |
