# Manual Integration Test Guide — vedio-service-step2

> **環境**: AWS Console / AWS CLI (ap-northeast-1)  
> **前置條件**: `cdk deploy --all` 已成功完成、AWS CLI 已設定正確帳號/區域

---

## 事前準備 — 取得資源名稱

> ℹ️ 若 IAM 使用者沒有 `cloudformation:DescribeStacks` 權限，改用以下各服務 CLI 直接查詢。

```powershell
# Source Bucket（名稱含 "vedieservice" 且含 "source"，CDK 自動加 hash）
aws s3 ls | Select-String -Pattern "vedio" -CaseSensitive:$false

# SQS Queues（列出全部，找含 VideoQueue / DLQ 的）
aws sqs list-queues --queue-name-prefix "VedioService" --output json

# DynamoDB Tables（找含 VideosTable 的）
aws dynamodb list-tables --output json
```

執行後記下對應的值，後續步驟以以下變數代指：

| 變數 | 說明 | 範例 |
|------|------|------|
| `{source-bucket}` | S3 來源桶名稱 | `vedioservice-storagestack-sourcebucket-xxxx` |
| `{public-bucket}` | S3 公開桶名稱 | `vedioservice-storagestack-publicbucket-xxxx` |
| `{queue-url}` | SQS VideoQueue URL | `https://sqs.ap-northeast-1.amazonaws.com/xxxx/VedioService-DataStack-VideoQueue-xxxx` |
| `{dlq-url}` | SQS DLQ URL | `https://sqs.ap-northeast-1.amazonaws.com/xxxx/VedioService-DataStack-VideoProcessorDLQ-xxxx` |
| `{table-name}` | DynamoDB Table 名稱 | `VedioService-DataStack-VideosTable-xxxx` |

---

## Step 1 — 確認 SQS Queue 已建立 (T01, T02)

1. 開啟 [AWS Console → SQS](https://console.aws.amazon.com/sqs)
2. 確認存在兩個 Queue：一個名稱含 `VideoQueue`，一個含 `DLQ`
3. 點選 `VideoQueue` → **Details** tab 確認：
   - Visibility timeout = **4 minutes** ✅
   - Dead-Letter Queue = 指向上述 DLQ ✅
   - Max receives = **3** ✅

---

## Step 2 — 確認 DynamoDB Table 已建立 (T03)

1. 開啟 [AWS Console → DynamoDB → Tables](https://console.aws.amazon.com/dynamodb)
2. 找到名稱含 `VideosTable` 的資料表
3. 確認：
   - Partition key = `videoId` (String) ✅
   - Billing mode = **PAY_PER_REQUEST** ✅
   - Encryption = **AWS managed key (KMS)** ✅

---

## Step 3 — Happy Path：單一影片上傳 → DynamoDB COMPLETED (T04, T05, T08)

### 3.1 上傳測試影片（S3 Console）

> ℹ️ `dtc-dev-cdk-amber` IAM user 無 `s3:PutObject` CLI 權限，改用 Console 上傳。

1. 開啟 [S3 Console](https://s3.console.aws.amazon.com/s3/buckets) → 點選 `{source-bucket}`
2. 若 `uploads/` 資料夾不存在：點 **Create folder** → 輸入 `uploads` → **Create folder**
3. 進入 `uploads/` → 點 **Upload** → **Add files**
4. 選擇 `C:\Amber\awtw-projects-github\alai-vedio-service\.source\test_10mb.mp4`
5. 點 **Upload**，等待進度條完成 ✅

### 3.2 確認 SQS 收到事件 (T05)

上傳後 10 秒內：

```powershell
aws sqs get-queue-attributes `
  --queue-url {queue-url} `
  --attribute-names ApproximateNumberOfMessages
```

**預期**：`ApproximateNumberOfMessages` 短暫 > 0（Lambda 尚未消費），或已為 0（Lambda 已處理）✅

### 3.3 等待 Lambda 處理（約 90 秒）

### 3.4 驗證 DynamoDB 狀態為 COMPLETED (T04)

```powershell
aws dynamodb get-item `
  --table-name {table-name} `
  --key '{"videoId": {"S": "test-step2-001"}}' `
  --output json
```

**預期結果**：

```json
{
  "Item": {
    "videoId": { "S": "test-step2-001" },
    "status": { "S": "COMPLETED" },
    "thumbnailKey": { "S": "thumbnails/test-step2-001.jpg" }
  }
}
```

### 3.5 確認縮圖出現在 Public Bucket (T04)

1. 開啟 [S3 Console](https://s3.console.aws.amazon.com/s3/buckets) → 點選 `{public-bucket}`
2. 進入 `thumbnails/` 資料夾
3. 確認 `test_10mb.jpg` 或 `test-step2-001.jpg` 出現 ✅

### 3.6 確認 CloudWatch Log 狀態順序 PROCESSING → COMPLETED (T08)

1. 開啟 [AWS Console → CloudWatch → Log groups](https://console.aws.amazon.com/cloudwatch/home#logsV2:log-groups)
2. 找到 `/aws/lambda/VedioService-BackendStack-VideoProcessor`
3. 點最新 log stream，確認出現：
   - `"status":"PROCESSING"` 的 log（早）
   - `"status":"COMPLETED"` 的 log（晚）✅

---

## Step 4 — 5 個檔案並發上傳 → 全部 COMPLETED (T06)

### 4.1 上傳 5 個檔案（S3 Console）

1. 開啟 [S3 Console](https://s3.console.aws.amazon.com/s3/buckets) → 點選 `{source-bucket}` → 進入 `uploads/`
2. 點 **Upload** → **Add files**
3. 同時選取 5 個不同檔名的測試影片（或同一支影片重複上傳 5 次，每次改不同檔名）
   - 建議命名：`test-step2-batch-001.mp4` … `test-step2-batch-005.mp4`
4. 點 **Upload** 一次送出全部 5 個 ✅

### 4.2 等待 3 分鐘後掃描 DynamoDB

```powershell
aws dynamodb scan --table-name {table-name} `
  --filter-expression "#s = :completed" `
  --expression-attribute-names '{"#s":"status"}' `
  --expression-attribute-values '{":completed":{"S":"COMPLETED"}}' `
  --select COUNT `
  --output json
```

**預期**：`Count` >= 5（包含先前 Step 3 的 1 筆）✅

### 4.3 確認 SQS 深度回歸 0

```powershell
aws sqs get-queue-attributes `
  --queue-url {queue-url} `
  --attribute-names ApproximateNumberOfMessages
```

**預期**：`ApproximateNumberOfMessages` = **0** ✅

---

## Step 5 — 冪等性測試 (N03)：重複事件不建立重複記錄

直接把相同的 S3 事件 JSON 送兩次到 SQS：

```powershell
$body = '{"Records":[{"eventName":"ObjectCreated:Put","s3":{"bucket":{"name":"{source-bucket}"},"object":{"key":"uploads/test-step2-001.mp4","size":10485760}}}]}'

# 送兩次
aws sqs send-message --queue-url {queue-url} --message-body $body
aws sqs send-message --queue-url {queue-url} --message-body $body
```

等待 60 秒後掃描：

```powershell
aws dynamodb scan --table-name {table-name} `
  --filter-expression "videoId = :v" `
  --expression-attribute-values '{":v":{"S":"test-step2-001"}}' `
  --select COUNT
```

**預期**：`Count` = **1**（第二次 PutItem 被 ConditionExpression 拒絕，無重複記錄）✅

---

## Step 6 — DLQ 重試測試 (N05)：3 次失敗後進入 DLQ

> ⚠️ 此步驟需要暫時修改 Lambda 程式碼，測試後必須還原。

### 6.1 暫時讓 Lambda 強制拋錯

在 `lambda/video-processor/index.ts` 的 `handler` 函數最上方加入：

```typescript
throw new Error('CHAOS_TEST: forced failure for DLQ test');
```

重新部署：

```powershell
cd "c:\Amber\awtw-projects-github\alai-vedio-service\vedio-service"
npx cdk deploy VedioService-BackendStack
```

### 6.2 上傳一個測試檔案觸發流程

```powershell
aws s3 cp "C:\Amber\awtw-projects-github\alai-vedio-service\.source\test_10mb.mp4" `
  s3://{source-bucket}/uploads/test-step2-dlq.mp4
```

### 6.3 等待 DLQ 收到訊息（最長 3 × 4 min = 12 分鐘）

```powershell
# 每 2 分鐘查詢一次 DLQ 深度
aws sqs get-queue-attributes `
  --queue-url {dlq-url} `
  --attribute-names ApproximateNumberOfMessages
```

**預期**：12 分鐘內 `ApproximateNumberOfMessages` = **1** ✅

### 6.4 確認 DynamoDB 有 FAILED 記錄

```powershell
aws dynamodb get-item `
  --table-name {table-name} `
  --key '{"videoId": {"S": "test-step2-dlq"}}' `
  --output json
```

**預期**：`status` = `"FAILED"` ✅

### 6.5 還原 Lambda 程式碼

移除 Step 6.1 加入的 `throw` 行，重新部署：

```powershell
npx cdk deploy VedioService-BackendStack
```

---

## Step 7 — CloudWatch DLQ 告警驗證 (T09)

手動送一則訊息到 DLQ 觸發告警（不需要改程式碼）：

```powershell
aws sqs send-message `
  --queue-url {dlq-url} `
  --message-body "manual-alarm-test"
```

1. 開啟 [AWS Console → CloudWatch → Alarms](https://console.aws.amazon.com/cloudwatch/home#alarmsV2:)
2. 搜尋 `DLQ-Depth-NonZero`
3. 等待最多 **5 分鐘**，確認告警狀態從 `OK` 變為 `ALARM` ✅

測試完成後清空 DLQ（避免持續告警）：

```powershell
aws sqs purge-queue --queue-url {dlq-url}
```

---

## Step 8 — IAM 安全驗證 (N01, N02)

1. 開啟 [AWS Console → IAM → Roles](https://console.aws.amazon.com/iam/home#/roles)
2. 搜尋 `VideoProcessorFnRole`
3. 點 **Permissions** tab，確認 inline policy 包含：
   - `dynamodb:PutItem` / `dynamodb:UpdateItem` 限制在 `{table-name}` ARN ✅
   - `sqs:ReceiveMessage` / `sqs:DeleteMessage` / `sqs:GetQueueAttributes` 限制在 `{queue-url}` ARN ✅
   - **沒有** `dynamodb:*` 或 `sqs:*` 萬用字元 ✅

---

## 驗收標準清單

| # | 測試項目 | 對應案例 | 驗證方式 | 狀態 |
|---|---------|----------|----------|------|
| 1 | CDK 斷言 40/40 通過 | — | `npm test` | ✅ 已完成 |
| 2 | Deploy 全部 Stack 成功 | — | `cdk deploy --all` | ✅ 已完成 |
| 3 | SQS Queue visibilityTimeout = 4 min, maxReceiveCount = 3 | T01 | Step 1 | ✅ 2026-04-23 |
| 4 | DynamoDB videoId PK, PAY_PER_REQUEST, KMS 加密 | T03 | Step 2 | ✅ 2026-04-23 |
| 5 | 上傳 MP4 → SQS 收到事件 | T05 | Step 3.2 | ✅ 2026-04-23 |
| 6 | Lambda 先寫 PROCESSING 再寫 COMPLETED | T08 | Step 3.6 | ✅ 2026-04-23 |
| 7 | DynamoDB 記錄 status = COMPLETED | T04 | Step 3.4 | ✅ 2026-04-23 |
| 8 | Public Bucket 出現縮圖 | T04 | Step 3.5 | ✅ 2026-04-23 |
| 9 | 5 並發上傳 → 5 筆 COMPLETED，SQS 深度 = 0 | T06 | Step 4 | ☐ |
| 10 | 重複事件只有 1 筆 DynamoDB 記錄 | N03 | Step 5 | ☐ |
| 11 | 3 次失敗後訊息進 DLQ，DDB 狀態 = FAILED | N05 | Step 6 | ☐ |
| 12 | CloudWatch DLQ 告警觸發 | T09 | Step 7 | ☐ |
| 13 | IAM 無萬用字元，scope 限定資源 ARN | N01/N02 | Step 8 | ☐ |
