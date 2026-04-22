# Software Requirements Specification (SRS): Video Service — Phase 2 Async Decoupling & State

# 軟體需求規格書（SRS）：影片服務 — 第二階段 非同步解耦與資料持久化

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: Define requirements for Phase 2 of the async video processing system — introducing SQS for traffic buffering and DynamoDB for video processing state persistence. Serves as the acceptance baseline for engineers and QA.
  定義非同步影片處理系統第二階段需求：引入 SQS 進行流量緩衝，DynamoDB 持久化影片處理狀態。作為工程師與 QA 的驗收基準。
- **Scope / 涵蓋範圍**: SQS Standard Queue + DLQ, S3 Event Notification to SQS, Lambda SQS trigger, DynamoDB `videos` table, CloudWatch DLQ alarm.
- **Audience / 讀者對象**: Product Owner, Architect, Backend Engineer, QA, DevOps.

### 1.2 References (參考資料)

| Type / 類型  | File or Source / 檔案或來源                                              | Purpose / 用途                             |
| :----------- | :----------------------------------------------------------------------- | :----------------------------------------- |
| Business Input | `.source/vedio_service_v1.md`                                           | 業務情境與第二階段架構說明                 |
| Policy       | `core-policies/cloud-cdk.md`                                             | AWS CDK 基礎設施標準                       |
| Policy       | `core-policies/doc-standard.md`                                          | 文件品質標準                               |
| Feature Doc  | `feature-library/vedio-service-step2/feature-prompt.md`                 | 功能範圍、業務規則與驗收訊號               |
| Prerequisite SRS | `document/vedio-service-step1/SRS_vedio-service-step1.md`           | 第一階段需求基準（前置依賴）               |

### 1.3 Revision History (版本修訂紀錄)

| Version / 版本 | Date / 日期 | Author / 作者   | Summary / 修訂摘要              |
| :------------- | :---------- | :-------------- | :------------------------------ |
| v0.1           | 2026-04-22  | Architect Prime | 初版草稿，依 feature-prompt v0.1 產出 |

---

## 2. Business Context / 業務背景

### 2.1 Problem Statement (問題陳述)

- **Current Pain Point / 現況痛點**: Phase 1 Lambda is invoked manually with no buffering. Simultaneous uploads would hit Lambda concurrency limits, and there is no record of processing state — making failures undetectable.
  第一階段 Lambda 為手動呼叫，無緩衝機制。同時上傳會超過 Lambda 併發限制，且無處理狀態紀錄導致故障無法被偵測。
- **Business Impact / 業務影響**: Without SQS, burst uploads cause silent Lambda throttling and lost processing jobs. Without DynamoDB state, there is no way for Phase 4 WebSocket to know which video is done.
  缺少 SQS 會導致突發上傳靜默節流和處理工作丟失；缺少 DynamoDB 狀態，第四階段 WebSocket 無法得知影片完成狀況。
- **Urgency / 緊迫性**: Phase 3 (API Gateway) and Phase 4 (WebSocket) both depend on DynamoDB `videoId` state records. Phase 2 must be complete before Phase 3 begins.

### 2.2 Product Vision & Value (產品願景與價值)

- **Vision / 願景**: A durable, observable, burst-tolerant processing queue that guarantees every uploaded video is eventually processed and its lifecycle state is recorded.
  耐久、可觀測、耐突發的處理佇列，確保每部上傳影片最終被處理，且其生命週期狀態被記錄。
- **Value Proposition / 價值主張**: SQS decouples upload throughput from Lambda execution, enabling horizontal scaling and graceful degradation. DynamoDB provides the persistent state backbone for Phase 4 real-time notifications.
  SQS 將上傳吞吐量與 Lambda 執行解耦，實現水平擴展；DynamoDB 為第四階段即時通知提供持久狀態骨幹。

### 2.3 Stakeholders (利害關係人)

| Role / 角色    | Concern / 關注點                                    | Success Criteria / 成功標準                                        |
| :------------- | :-------------------------------------------------- | :----------------------------------------------------------------- |
| Product Owner  | Reliability of processing under burst load          | 5 concurrent uploads all result in completed DynamoDB records      |
| Engineering    | SQS visibility timeout config, DLQ behavior         | Intentional Lambda error → message in DLQ after 3 retries          |
| Operations     | DLQ alarm, DynamoDB write failures                  | CloudWatch DLQ alarm fires when DLQ depth > 0                      |
| Phase 4 Team   | DynamoDB `videoId` record available for WebSocket   | Every processed video has a `COMPLETED` record in DynamoDB         |

---

## 3. Objectives & Success Metrics / 目標與成功指標

### 3.1 Business Objectives (業務目標)

- [x] **Goal 1**: Decouple S3 upload events from Lambda execution using SQS, enabling burst-tolerant processing without Lambda concurrency overflow.
  使用 SQS 解耦 S3 上傳事件與 Lambda 執行，實現耐突發處理。
- [x] **Goal 2**: Persist video processing lifecycle state (`PROCESSING` / `COMPLETED` / `FAILED`) to DynamoDB for downstream feature use.
  將影片處理生命週期狀態持久化至 DynamoDB，供後續功能使用。
- [x] **Goal 3**: Guarantee message durability via DLQ, with observable alerting when processing failures occur.
  透過 DLQ 保障訊息持久性，並在處理失敗時提供可觀測告警。

### 3.2 Success Metrics (成功指標)

| Metric / 指標                     | Baseline  | Target / 目標值                     | Measurement Method / 衡量方式          |
| :-------------------------------- | :-------- | :---------------------------------- | :------------------------------------- |
| Concurrent upload processing      | N/A       | 5/5 DDB records COMPLETED           | DynamoDB scan after 5-file upload test |
| SQS queue depth post-processing   | N/A       | 0 (all messages consumed)           | CloudWatch SQS `ApproximateNumberOfMessagesVisible` |
| DLQ behavior on Lambda error      | N/A       | Message in DLQ after 3 retries      | CloudWatch DLQ `NumberOfMessagesSent`  |
| DLQ CloudWatch Alarm              | N/A       | Fires when DLQ depth > 0            | CloudWatch Alarm state change          |

### 3.3 Assumptions & Dependencies (假設與相依條件)

- **Dependency**: Phase 1 `StorageStack` (source bucket) and `BackendStack` (VideoProcessor Lambda) are deployed and validated.
- **Assumption 1**: S3 Event Notification supports targeting SQS directly from the source bucket in the configured AWS region.
- **Assumption 2**: DynamoDB on-demand billing mode is acceptable for Phase 2 testing scale (< 100 videos).
- **Constraint**: SQS Standard Queue (not FIFO) — at-least-once delivery; Lambda handler must be idempotent for duplicate message protection.

---

## 4. Scope Definition / 範圍定義

### 4.1 In Scope (本次範圍)

1. `DataStack`: SQS Standard Queue (`videoQueue`) with visibility timeout = 4 minutes.
2. `DataStack`: SQS DLQ (`videoQueueDlq`) with `maxReceiveCount = 3`.
3. `DataStack`: DynamoDB Table `videos` (PK: `videoId`, on-demand, encrypted, `removalPolicy: RETAIN`).
4. `StorageStack` extension: S3 `ObjectCreated` Event Notification → `videoQueue`.
5. `BackendStack` extension: Lambda SQS Event Source (`batchSize: 1`), environment var `TABLE_NAME`, IAM for DynamoDB and SQS.
6. Lambda handler extension: write `status: PROCESSING` on start, `COMPLETED` / `FAILED` on end to DynamoDB.
7. CloudWatch Alarm: DLQ `ApproximateNumberOfMessagesVisible > 0`.

### 4.2 Out of Scope (非本次範圍)

1. API Gateway REST endpoint — deferred to Phase 3.
2. Vue frontend — deferred to Phase 3.
3. WebSocket notifications — deferred to Phase 4.
4. Multi-resolution transcoding — deferred to Phase 4.
5. DynamoDB `connectionId` attribute — deferred to Phase 4.

### 4.3 Release Boundaries (版本邊界)

| Release / 版本 | Included Capability / 納入能力                                            | Deferred Items / 延後項目                   |
| :------------- | :------------------------------------------------------------------------ | :------------------------------------------ |
| Phase 2        | SQS + DLQ, DynamoDB, S3→SQS event, Lambda SQS trigger, DLQ alarm         | API GW, Frontend, WebSocket, Multi-res      |

---

## 5. User Personas & User Journeys / 使用者角色與旅程

### 5.2 User Stories (使用者故事)

- **As a** Backend Engineer, **I want** S3 uploads to automatically enqueue processing jobs via SQS, **so that** I don't need to manually invoke the Lambda for each video.
  **作為** 後端工程師，**我希望** S3 上傳自動透過 SQS 排隊處理工作，**以便** 無需為每部影片手動呼叫 Lambda。
- **As a** Backend Engineer, **I want** each processed video to have a DynamoDB record with `status: COMPLETED`, **so that** Phase 4 can push WebSocket notifications based on this state.
  **作為** 後端工程師，**我希望** 每部處理完成的影片在 DynamoDB 中有 `status: COMPLETED` 記錄。
- **As an** Operations Engineer, **I want** a CloudWatch alarm when the DLQ receives messages, **so that** processing failures are immediately surfaced.
  **作為** 維運工程師，**我希望** DLQ 收到訊息時 CloudWatch 告警，讓處理失敗立即被察覺。

### 5.3 End-to-End User Workflow (端到端使用流程)

1. **Trigger**: Engineer uploads 5 `.mp4` files simultaneously to the S3 source bucket.
2. **Main Flow**:
   - Each `ObjectCreated` event is forwarded from S3 → `videoQueue` (SQS).
   - SQS delivers each message to Lambda (`batchSize: 1`).
   - Lambda writes `{ videoId, status: "PROCESSING" }` to DynamoDB.
   - Lambda downloads MP4, runs FFmpeg, uploads thumbnail.
   - Lambda updates DynamoDB: `{ status: "COMPLETED", thumbnailKey, processedAt }`.
   - Lambda deletes the SQS message (acknowledges).
3. **Alternative Flow**: Lambda temporarily throttled → SQS retains messages, retries after visibility timeout.
4. **Exception Flow**: Lambda fails 3 times → message moves to DLQ → CloudWatch alarm fires → engineer investigates DLQ.

---

## 6. Functional Requirements / 功能需求

### 6.1 Feature List (功能清單)

| ID  | Requirement / 功能名稱                    | Description / 詳細描述                                                           | Priority | Actor          | Source                   |
| :-- | :---------------------------------------- | :------------------------------------------------------------------------------- | :------- | :------------- | :----------------------- |
| F01 | SQS Standard Queue + DLQ                 | Create `videoQueue` (4 min visibility) and `videoQueueDlq` (maxReceiveCount: 3) | P0       | CDK / System   | feature-prompt §1.2      |
| F02 | DynamoDB `videos` Table                  | PK: `videoId`, on-demand, encrypted, removalPolicy RETAIN                       | P0       | CDK / System   | feature-prompt §3.3      |
| F03 | S3 Event Notification → SQS              | Add ObjectCreated notification on source bucket to `videoQueue`                 | P0       | CDK / System   | feature-prompt §2.1      |
| F04 | Lambda SQS Trigger (batchSize: 1)        | Set SQS as Lambda event source; process one message at a time                   | P0       | Lambda runtime | feature-prompt §4 Rule 4 |
| F05 | Lambda DynamoDB State Write              | Write PROCESSING on start; COMPLETED/FAILED on end                              | P0       | Lambda runtime | feature-prompt §2.1      |
| F06 | Lambda IAM Extension                     | Add DynamoDB PutItem/UpdateItem and SQS permissions to Lambda role              | P0       | CDK / Security | feature-prompt §4        |
| F07 | CloudWatch DLQ Alarm                     | Alarm: DLQ `ApproximateNumberOfMessagesVisible > 0`                             | P1       | CloudWatch     | feature-prompt §6        |
| F08 | Idempotent DynamoDB Write                | Use `ConditionExpression: attribute_not_exists(videoId)` on first write         | P0       | Lambda runtime | feature-prompt §5 Edge 1 |

### 6.2 Detailed Functional Specifications (功能細節規格)

#### F01 / SQS Standard Queue + DLQ

- **Purpose**: Buffer S3 upload events to prevent Lambda concurrency overflow under burst load.
- **Main Behavior**: CDK creates `videoQueue` with `visibilityTimeout: 4 minutes`. DLQ `videoQueueDlq` with `maxReceiveCount: 3` is attached. If a message is received 3 times without deletion, it is moved to DLQ.
- **Business Rules**:
  - SQS visibility timeout (4 min) **must** exceed Lambda timeout (3 min).
  - `maxReceiveCount` must be ≥ 3 (not 1) to allow transient error recovery.

#### F02 / DynamoDB `videos` Table

- **Purpose**: Persistent state store for the processing lifecycle of each video.
- **Main Behavior**: Table created with PK `videoId` (String), `PAY_PER_REQUEST` billing, `AWS_MANAGED` encryption, `removalPolicy: RETAIN`.
- **Item Schema**: `{ videoId, status, s3Key, thumbnailKey?, errorMessage?, createdAt, processedAt? }`.
- **Business Rules**: `removalPolicy: RETAIN` in all environments to prevent accidental data deletion.

#### F03 / S3 Event Notification → SQS

- **Purpose**: Automatically trigger the processing pipeline when a new video is uploaded.
- **Main Behavior**: Add `EventType.OBJECT_CREATED` notification on `sourceBucket` pointing to `videoQueue` using CDK `addEventNotification`. S3 delivers JSON event to SQS within seconds of upload.
- **Error Conditions**: If SQS is not reachable, S3 event is dropped silently (S3 limitation). Monitor via SQS `NumberOfMessagesSent` CloudWatch metric.

#### F04 / Lambda SQS Trigger (batchSize: 1)

- **Purpose**: Process videos one at a time to simplify error handling in Phase 2.
- **Main Behavior**: CDK adds `SqsEventSource(videoQueue, { batchSize: 1 })` to Lambda function. Lambda must explicitly delete the message (done by Lambda service on successful return). On unhandled exception, Lambda service does NOT delete the message — SQS retries after visibility timeout.
- **Business Rules**: `batchSize: 1` in Phase 2. Do not increase until error handling is mature.

#### F05 / Lambda DynamoDB State Write

- **Purpose**: Persist each video's processing state so downstream phases (Phase 4 WebSocket) can query it.
- **Main Behavior**:
  1. Parse `s3Key` and `bucket` from the SQS message body (S3 Event Notification JSON).
  2. Write `{ videoId, status: "PROCESSING", s3Key, createdAt }` to DynamoDB using `attribute_not_exists(videoId)` condition.
  3. Process video (FFmpeg).
  4. Update DynamoDB: `{ status: "COMPLETED", thumbnailKey, processedAt }` or `{ status: "FAILED", errorMessage, processedAt }`.
- **Error Conditions**: DynamoDB write failure → Lambda catches exception, logs it, and re-throws to prevent SQS message deletion (allow retry).

#### F06 / Lambda IAM Extension

- **Purpose**: Grant Lambda the minimum additional permissions needed for SQS consumption and DynamoDB writes.
- **Main Behavior**: CDK adds to the Lambda execution role:
  - `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes` on `videoQueue` ARN.
  - `dynamodb:PutItem`, `dynamodb:UpdateItem` on `videosTable` ARN.
- **Business Rules**: No `*` resource ARN. Scoped to specific queue and table ARNs.

---

## 7. Data Requirements / 資料需求

### 7.1 Core Data Entities (核心資料實體)

| Entity / 實體     | Purpose / 用途                              | Owner / 擁有者  | Sensitivity | Retention / 保留政策                  |
| :---------------- | :------------------------------------------ | :-------------- | :---------- | :------------------------------------ |
| SQS `videoQueue`  | Buffers S3 upload events for Lambda processing | SQS           | Low         | Messages retained 4 days (SQS default) |
| SQS DLQ           | Captures failed messages after max retries  | SQS             | Low         | Manual inspection; retained 14 days  |
| DynamoDB `videos` | Video processing lifecycle state            | DynamoDB        | Low         | Retained indefinitely (`RETAIN` policy) |

### 7.2 DynamoDB Item Schema (資料字典)

| Attribute / 屬性 | Type / 型別 | Key / 鍵    | Required / 必填 | Description / 說明                          |
| :--------------- | :---------- | :---------- | :-------------- | :------------------------------------------- |
| `videoId`        | String      | PK          | Yes             | Derived from S3 object key (strip prefix)    |
| `status`         | String      | —           | Yes             | `PROCESSING` / `COMPLETED` / `FAILED`        |
| `s3Key`          | String      | —           | Yes             | Original source S3 key                       |
| `thumbnailKey`   | String      | —           | No              | Output thumbnail S3 key (on COMPLETED)       |
| `errorMessage`   | String      | —           | No              | Error detail (on FAILED)                     |
| `createdAt`      | String      | —           | Yes             | ISO 8601 timestamp of first DDB write        |
| `processedAt`    | String      | —           | No              | ISO 8601 timestamp of COMPLETED/FAILED write |

### 7.3 State Transition Rules (狀態轉換規則)

```
Initial State: (none)
  → PROCESSING  : First DDB write on Lambda start (condition: attribute_not_exists(videoId))
  → COMPLETED   : DDB update on successful FFmpeg + S3 upload
  → FAILED      : DDB update on any unrecoverable error

PROCESSING → COMPLETED (allowed)
PROCESSING → FAILED (allowed)
COMPLETED → (no further transitions)
FAILED → (no further transitions; re-upload creates a new videoId)
```

---

## 8. Non-Functional Requirements / 非功能需求

### 8.1 Quality Attribute Requirements (品質屬性需求)

| Attribute / 品質屬性   | Requirement / 需求說明                                          | Target / 目標值               | Notes                                       |
| :--------------------- | :-------------------------------------------------------------- | :---------------------------- | :------------------------------------------ |
| Reliability / 可靠性   | No message loss under burst uploads                             | 0 lost messages in 5-file test | SQS durability + DLQ for failed messages   |
| Idempotency / 冪等性   | Duplicate S3 events do not create duplicate DDB records        | 0 duplicate videoId records   | ConditionExpression on PutItem              |
| Scalability / 擴充性   | SQS absorbs burst without Lambda concurrency overflow          | No throttle errors in 5-file test | SQS standard queue buffers naturally     |
| Maintainability        | All config in CDK; no manual SQS/DDB console changes           | 100% IaC                      | CDK `DataStack`                             |
| Observability          | DLQ depth alarmed; DDB write failures logged                   | DLQ alarm fires within 5 min  | CloudWatch Alarm                            |

### 8.2 Security & Compliance Requirements (安全與合規需求)

- **IAM Scope**: Lambda SQS and DynamoDB permissions scoped to specific ARNs (no `*`).
- **Encryption at Rest**: DynamoDB table uses `AWS_MANAGED` encryption; SQS uses SSE-SQS (default).
- **Data Protection**: No PII or sensitive data stored in DynamoDB. `s3Key` and `thumbnailKey` are internal identifiers only.
- **Removal Policy**: DynamoDB table `removalPolicy: RETAIN` in all environments to prevent accidental data loss.

---

## 9. Edge Cases, Failure Scenarios & Risks

### 9.1 Edge Cases (邊界情境)

- **Duplicate S3 Events**: S3 at-least-once delivery may send the same `ObjectCreated` event twice. The `ConditionExpression: attribute_not_exists(videoId)` on DynamoDB PutItem prevents duplicate PROCESSING records. Lambda processes the second message and updates status to COMPLETED again (idempotent).
- **SQS Visibility Timeout < Lambda Execution Time**: Message redelivered while Lambda is still processing → duplicate execution risk. Visibility timeout (4 min) > Lambda timeout (3 min) prevents this.
- **DynamoDB Write Failure**: Lambda catches exception, re-throws to prevent SQS acknowledgment → SQS retries.

### 9.2 Failure Scenarios (失敗情境)

- **Lambda Error (3 retries)**: After `maxReceiveCount = 3` failures, message moves to DLQ. DynamoDB record shows `status: FAILED`.
- **SQS Visibility Timeout Misconfiguration**: If visibility timeout ≤ Lambda timeout → duplicate processing. Mitigated by CDK assertion test.
- **DLQ Message Not Monitored**: Silent processing failures. Mitigated by CloudWatch DLQ alarm.

### 9.3 Key Risks (主要風險)

| Risk / 風險                                  | Impact / 影響                          | Mitigation / 緩解策略                                               | Owner           |
| :------------------------------------------- | :------------------------------------- | :------------------------------------------------------------------ | :-------------- |
| SQS visibility timeout ≤ Lambda timeout      | Duplicate Lambda execution per message | CDK assertion validates visibility > timeout; unit test T01         | Backend Engineer |
| Malformed SQS message body (non-S3-event)    | Lambda parse error → infinite DLQ loop | Catch parse errors; acknowledge bad messages (log + delete, no retry) | Backend Engineer |
| DynamoDB PutItem fails silently              | Lost state record; Phase 4 cannot push | Re-throw DDB exceptions to prevent SQS ack; alarm on Lambda errors  | DevOps           |

---

## 10. Acceptance Criteria / 驗收標準

- [ ] `cdk synth` with `DataStack` succeeds with 0 errors.
- [ ] SQS queue visibility timeout = 4 minutes; DLQ `maxReceiveCount` = 3.
- [ ] DynamoDB `videos` table: PK = `videoId` (String), on-demand billing, encryption enabled.
- [ ] Upload 5 `.mp4` files simultaneously → all 5 DynamoDB records show `status: COMPLETED`.
- [ ] SQS queue depth = 0 after all 5 videos are processed.
- [ ] Intentional Lambda error → message appears in DLQ after 3 retries; DynamoDB record shows `status: FAILED`.
- [ ] CloudWatch DLQ alarm fires when DLQ depth > 0.
- [ ] Duplicate S3 event for same `videoId` → no duplicate DynamoDB records (idempotent).

---

## 11. Traceability / 可追溯性

| SRS ID | Feature Prompt Section           | SAD Reference         | Test Plan Reference |
| :----- | :------------------------------- | :-------------------- | :------------------ |
| F01    | feature-prompt §1.2 (SQS/DLQ)   | SAD §4 (DataStack)    | T01, T02            |
| F02    | feature-prompt §3.3 (DynamoDB)   | SAD §5.2 (ERD)        | T03, T04            |
| F03    | feature-prompt §2.1 (S3→SQS)    | SAD §6.3 (Events)     | T05                 |
| F04    | feature-prompt §4 (Rule 4)       | SAD §4.3 (Sequence)   | T06, T07            |
| F05    | feature-prompt §2.1 (DDB write)  | SAD §4.3 (Sequence)   | T04, T08            |
| F06    | feature-prompt §4 (Permissions)  | SAD §8 (IAM)          | N01, N02            |
| F07    | feature-prompt §6 (Operational)  | SAD §9 (Alarms)       | T09                 |
| F08    | feature-prompt §5 (Edge Case 1)  | SAD §5.4 (Lifecycle)  | N03                 |
