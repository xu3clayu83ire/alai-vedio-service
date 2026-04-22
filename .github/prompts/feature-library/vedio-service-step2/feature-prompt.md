# Feature Asset: Async Decoupling & State Persistence (Phase 2 — SQS + DynamoDB)

# 功能資產：非同步解耦與資料持久化（第二階段 — SQS + DynamoDB）

> **參考政策 / Referenced Policies**: `core-policies/cloud-cdk.md`
> **來源文件 / Source Document**: `.source/vedio_service_v1.md` — 第二階段
> **前置階段 / Prerequisite**: `feature-library/vedio-service-step1/feature-prompt.md` 已完成且驗證通過

---

## 1. Feature Overview / 功能概述

### 1.1 Purpose (功能目的)

- **Business Goal / 業務目標**: Introduce SQS to buffer burst traffic and prevent Lambda concurrency limit from being hit. Persist video processing state to DynamoDB so the system can track each video's lifecycle.
  引入 SQS 削峰填谷，避免 Lambda 超出併發限制；並將影片處理狀態持久化至 DynamoDB，讓系統能追蹤每部影片的處理生命週期。
- **Primary Value / 主要價值**: Decouple S3 upload events from Lambda execution. Guarantee message durability via DLQ. Enable downstream features (Phase 4 WebSocket) to query video status.
  解耦 S3 上傳事件與 Lambda 執行；透過 DLQ 保障訊息持久性；讓後續功能（第四階段 WebSocket）能查詢影片狀態。
- **Target Users / 目標使用者**: Backend engineers and the system runtime. No end-user interaction in this phase.

### 1.2 Scope (功能範圍)

- **In Scope / 本次範圍**:
  - SQS Standard Queue + Dead Letter Queue (DLQ).
  - S3 Event Notification on the source bucket (from Phase 1) — sends `ObjectCreated` events to SQS.
  - Lambda Event Source Mapping: SQS triggers VideoProcessor Lambda.
  - DynamoDB Table (`videos`, PK: `videoId`) — records `status: PROCESSING | COMPLETED | FAILED`.
  - Lambda writes `status: COMPLETED` (or `FAILED`) to DynamoDB upon job completion.
- **Out of Scope / 非本次範圍**:
  - API Gateway, frontend, WebSocket — deferred to Phase 3 and 4.
  - Multi-resolution transcoding — deferred to Phase 4.
- **Dependencies / 相依條件**:
  - Phase 1 `StorageStack` (source bucket) and `BackendStack` (VideoProcessor Lambda) must be deployed.

---

## 2. User Scenarios / 使用情境

### 2.1 Primary Scenario (主要情境)

1. **Trigger / 觸發條件**: User (or test script) uploads 5 `.mp4` files to the S3 Source Bucket simultaneously.
2. **Main Flow / 主流程**:
   a. Each `ObjectCreated` event is forwarded from S3 to the SQS Queue.
   b. SQS batches or delivers messages to VideoProcessor Lambda (batch size: 1 for simplicity in Phase 2).
   c. Lambda processes each video: extracts thumbnail, writes to public bucket.
   d. Lambda writes a record to DynamoDB: `{ videoId, status: "COMPLETED", processedAt }`.
3. **Result / 預期結果**: All 5 videos are processed sequentially (or with controlled concurrency). DynamoDB contains 5 completed records. SQS queue depth returns to 0.

### 2.2 Alternative Scenarios (替代情境)

- **Alternative Scenario 1 / 替代情境 1**: Lambda is temporarily throttled — SQS retains messages and retries with exponential backoff until the Lambda processes them.
- **Alternative Scenario 2 / 替代情境 2**: Lambda partially processes a batch — only successfully processed messages are deleted; failed ones remain and will retry.

### 2.3 Failure Scenarios (失敗情境)

- **Failure Scenario 1 / 失敗情境 1**: Lambda intentionally throws an error (simulated) after `maxReceiveCount` retries — the message is moved to the DLQ. DynamoDB should record `status: "FAILED"`.
- **Failure Scenario 2 / 失敗情境 2**: DynamoDB write fails due to a provisioned throughput error — Lambda catches the exception, logs it, and allows SQS to retry the entire message.

---

## 3. Input, Output & Data / 輸入、輸出與資料

### 3.1 Inputs (輸入)

| Field / 欄位         | Required / 是否必填 | Format / 格式             | Validation / 驗證規則                        | Notes / 備註                              |
| :------------------- | :------------------ | :------------------------ | :------------------------------------------- | :---------------------------------------- |
| SQS Message Body     | Yes                 | JSON (S3 Event Notification) | Must contain `s3.object.key`              | Lambda extracts `s3Key` and `bucket` from message |
| `videoId`            | Derived             | String (UUID or S3 ETag)  | Must be unique                               | Derived from S3 object key or ETag        |

### 3.2 Outputs (輸出)

| Output / 輸出項目        | Type / 型別       | Meaning / 說明                                        | Notes / 備註                              |
| :----------------------- | :---------------- | :---------------------------------------------------- | :---------------------------------------- |
| DynamoDB record          | DDB Item          | `{ videoId, status, processedAt, thumbnailKey }`      | PK: `videoId`                             |
| `thumbnail.jpg`          | S3 Object         | As per Phase 1                                        | Unchanged from Phase 1                    |
| DLQ message              | SQS Message       | Original message forwarded after `maxReceiveCount`    | Trigger alarm on DLQ depth > 0            |

### 3.3 Core Data Entities (核心資料實體)

| Entity / 實體       | Purpose / 用途                                         | Sensitive Data / 敏感資料 | Notes / 備註                                         |
| :------------------ | :----------------------------------------------------- | :------------------------ | :--------------------------------------------------- |
| SQS Queue           | Buffers S3 upload events; decouples S3 from Lambda     | No                        | Visibility timeout > Lambda timeout (e.g., 4 min)   |
| SQS DLQ             | Captures messages that failed after max retries        | No                        | `maxReceiveCount`: 3                                 |
| DynamoDB `videos`   | Stores video processing lifecycle state                | No                        | PK: `videoId` (String); TTL optional                 |

---

## 4. Business Rules / 業務規則

- **Rule 1**: SQS visibility timeout must be **greater than** Lambda timeout to prevent duplicate processing. Recommended: Lambda timeout = 3 min → SQS visibility timeout = 4 min.
  SQS 可見性逾時**必須大於** Lambda 逾時，防止重複處理。建議：Lambda 逾時 3 分鐘 → SQS 可見性逾時 4 分鐘。
- **Rule 2**: DLQ `maxReceiveCount` = 3. After 3 failures, the message is moved to DLQ and a CloudWatch alarm fires.
- **Rule 3**: Lambda must write `status: "FAILED"` to DynamoDB before allowing the SQS message to go to DLQ, so the failure is traceable even if the DLQ is not immediately inspected.
- **Rule 4**: Lambda batch size = 1 in Phase 2 to simplify error handling. Do NOT use batch size > 1 until error handling is mature.
- **Validation Rules**: Lambda must validate that the SQS message body can be parsed as a valid S3 Event Notification before processing.
- **Permission Rules**: Lambda IAM role must additionally receive `dynamodb:PutItem` and `dynamodb:UpdateItem` on the `videos` table, and `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes` on the SQS queue.

---

## 5. Edge Cases & Risks / 邊界情境與風險

- **Edge Case 1**: S3 sends duplicate events (S3 at-least-once delivery) — DynamoDB `videoId` PK prevents duplicate records (use `ConditionExpression: "attribute_not_exists(videoId)"` on first write).
- **Edge Case 2**: SQS `maxReceiveCount` is set too low (e.g., 1) — transient Lambda errors immediately flood the DLQ. Set to 3 minimum.
- **Risk 1 / 風險 1**: **SQS Visibility Timeout Misconfiguration** — If visibility timeout < Lambda execution time, SQS will redeliver the message while Lambda is still processing, causing duplicate runs. Validate this in CDK assertions.
  **SQS 可見性逾時設定錯誤** — 若可見性逾時小於 Lambda 執行時間，SQS 會重新派送訊息，導致重複執行。必須在 CDK 單元測試中驗證此設定。
- **Risk 2 / 風險 2**: DynamoDB on-demand mode may cause cold-start latency spikes under sudden heavy load. For Phase 2 testing scale (< 100 videos), on-demand is acceptable and cost-effective.

---

## 6. Architecture & Implementation Notes / 架構與實作備註

### CDK Stack Design (Updated)

```
StorageStack (Phase 1, extended)
  └── sourceBucket — ADD: Event Notification → SQS

DataStack (NEW)
  └── videoQueue (SQS Standard Queue)
        ├── visibilityTimeout: Duration.minutes(4)
        └── deadLetterQueue:
              └── dlq (SQS Queue, maxReceiveCount: 3)
  └── videosTable (DynamoDB Table)
        ├── partitionKey: { name: "videoId", type: AttributeType.STRING }
        ├── billingMode: BillingMode.PAY_PER_REQUEST
        └── removalPolicy: RemovalPolicy.RETAIN  // production safety

BackendStack (Phase 1, extended)
  └── videoProcessorFn — ADD:
        ├── Event Source: SqsEventSource(videoQueue, batchSize: 1)
        ├── environment: TABLE_NAME: videosTable.tableName
        └── IAM: dynamodb:PutItem, dynamodb:UpdateItem, sqs:ReceiveMessage/DeleteMessage
```

- **Suggested Components / 建議組件**: Amazon SQS, Amazon DynamoDB, AWS Lambda (SQS trigger), Amazon CloudWatch Alarms.
- **Integration Notes / 整合備註**:
  - S3 event notification must be added to the existing `sourceBucket` (use `addEventNotification` in CDK).
  - DynamoDB `videosTable` will be extended in Phase 4 to store `connectionId` for WebSocket push.
- **Security Notes / 安全備註**:
  - DynamoDB table must have encryption at rest enabled (`encryption: TableEncryption.AWS_MANAGED`).
  - IAM policies must be scoped to specific table ARN and SQS queue ARN (no `*`).
- **Operational Notes / 維運備註**:
  - Set CloudWatch Alarm: DLQ `ApproximateNumberOfMessagesVisible` > 0 → SNS alert.
  - Log SQS message ID and DynamoDB write result in each Lambda invocation for traceability.

### DynamoDB Item Schema

```typescript
interface VideoRecord {
  videoId: string;          // PK — derived from S3 object key (strip path prefix)
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  s3Key: string;            // original source key
  thumbnailKey?: string;    // output key on success
  errorMessage?: string;    // populated on FAILED
  createdAt: string;        // ISO 8601
  processedAt?: string;     // ISO 8601, on COMPLETED/FAILED
}
```

---

## 7. Testing & Acceptance Focus / 測試與驗收重點

- **Critical Test Focus / 關鍵測試重點**:
  1. Upload 5 `.mp4` files concurrently to the source bucket.
  2. Confirm all 5 SQS messages are enqueued (CloudWatch `NumberOfMessagesSent` = 5).
  3. After processing, confirm all 5 DynamoDB records have `status: "COMPLETED"`.
  4. Simulate Lambda failure: throw an intentional error inside the handler and confirm the message lands in DLQ after 3 retries.

- **Negative Tests / 負向測試**:
  1. Set Lambda timeout to 1 second (temporarily) to force a timeout — confirm message goes to DLQ, not lost.
  2. Remove `dynamodb:PutItem` from IAM — confirm error is logged and SQS retries (not silently swallowed).
  3. Send a malformed SQS message (non-JSON body) — Lambda must log a parse error and acknowledge the message (to avoid infinite retry loop for bad data).

- **Acceptance Signals / 驗收訊號**:
  - [ ] `cdk synth` succeeds with no warnings.
  - [ ] 5-video concurrent upload test: all 5 DynamoDB records show `status: COMPLETED`.
  - [ ] SQS queue depth = 0 after all videos are processed.
  - [ ] Intentional Lambda error: message appears in DLQ after 3 retries, DynamoDB record shows `status: FAILED`.
  - [ ] CloudWatch DLQ alarm fires when DLQ depth > 0.

---

## 8. Traceability Notes / 可追溯性備註

- Source document: `.source/vedio_service_v1.md` — 第二階段
- Applied policy: `core-policies/cloud-cdk.md`
- Previous phase: `feature-library/vedio-service-step1/feature-prompt.md`
- Next phase: `feature-library/vedio-service-step3/feature-prompt.md` (API Gateway REST + Vue Frontend)
