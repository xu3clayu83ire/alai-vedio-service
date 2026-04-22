# Test Plan: Video Service — Phase 2 Async Decoupling & State

# 測試計畫書：影片服務 — 第二階段 非同步解耦與資料持久化

---

## 1. Test Document Overview / 測試文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: Validate that Phase 2 SQS + DLQ + DynamoDB integration functions correctly — S3 events flow to SQS, Lambda processes messages and writes state to DynamoDB, and DLQ alerting works as expected.
  驗證第二階段 SQS + DLQ + DynamoDB 整合：S3 事件流至 SQS、Lambda 處理訊息並將狀態寫入 DynamoDB、DLQ 告警如預期運作。
- **Scope / 測試範圍**: CDK `DataStack` deployment, SQS message delivery, Lambda SQS trigger, DynamoDB state writes, DLQ retry behavior, CloudWatch DLQ alarm, idempotency validation.
- **Audience / 讀者對象**: QA, Backend Engineer, DevOps, Architect.

### 1.2 References (參考資料)

| Type / 類型  | File / 檔案                                                              |
| :----------- | :----------------------------------------------------------------------- |
| SRS          | `document/vedio-service-step2/SRS_vedio-service-step2.md`               |
| SAD          | `document/vedio-service-step2/SAD_vedio-service-step2.md`               |
| Feature Doc  | `feature-library/vedio-service-step2/feature-prompt.md`                 |
| Policy       | `core-policies/cloud-cdk.md`                                             |

### 1.3 Revision History (版本修訂紀錄)

| Version / 版本 | Date / 日期 | Author / 作者   | Summary / 修訂摘要              |
| :------------- | :---------- | :-------------- | :------------------------------ |
| v0.1           | 2026-04-22  | Architect Prime | 初版草稿，依 SRS/SAD v0.1 產出  |

---

## 2. Test Objectives & Quality Gates / 測試目標與品質門檻

### 2.1 Test Objectives (測試目標)

1. Confirm that S3 `ObjectCreated` events are reliably forwarded to SQS `videoQueue`.
   確認 S3 `ObjectCreated` 事件可靠轉發至 SQS `videoQueue`。
2. Confirm that Lambda processes each SQS message and writes the correct state transitions to DynamoDB.
   確認 Lambda 處理每個 SQS 訊息並寫入正確的狀態轉換至 DynamoDB。
3. Confirm that `maxReceiveCount = 3` causes failed messages to move to DLQ after 3 retries.
   確認 `maxReceiveCount = 3` 使失敗訊息在 3 次重試後移至 DLQ。
4. Confirm that the CloudWatch DLQ alarm fires when DLQ depth > 0.
   確認 CloudWatch DLQ 告警在深度 > 0 時觸發。
5. Confirm idempotency: duplicate S3 events do not create duplicate DynamoDB records.
   確認冪等性：重複 S3 事件不會建立重複的 DynamoDB 記錄。

### 2.2 Entry Criteria (進場條件)

- [ ] Phase 1 `StorageStack` and `BackendStack` are deployed and validated (Phase 1 test plan passed).
- [ ] `DataStack` CDK code is written and `cdk synth` passes.
- [ ] AWS `dev` account credentials configured with permissions for SQS, DynamoDB, Lambda, CloudWatch.
- [ ] Test `.mp4` files available (10 MB and small).

### 2.3 Exit Criteria (離場條件)

- [ ] All P0 test cases passed.
- [ ] 5-file concurrent upload test shows 5 DynamoDB `COMPLETED` records and SQS depth = 0.
- [ ] DLQ retry test shows message in DLQ after 3 Lambda errors.
- [ ] CDK assertion unit tests pass in CI.
- [ ] No unresolved blocker or critical defects.

### 2.4 Quality Gates (品質門檻)

| Gate / 門檻                                | Target / 目標值                              | Evidence / 驗證證據                        |
| :----------------------------------------- | :------------------------------------------- | :----------------------------------------- |
| CDK Synth DataStack                        | 0 errors                                     | `cdk synth` output                         |
| CDK Assertion Unit Tests                   | 100% pass                                    | `npm run test` output                      |
| 5-file concurrent upload                   | 5/5 DDB records COMPLETED                   | DynamoDB scan output                       |
| SQS queue depth post-processing            | 0                                            | CloudWatch SQS metric                      |
| DLQ retry behavior                         | Message in DLQ after 3 Lambda errors         | DLQ depth CloudWatch metric                |
| DLQ Alarm                                  | Alarm fires when DLQ depth > 0              | CloudWatch Console alarm state             |
| Idempotency                                | 0 duplicate DynamoDB records                | DynamoDB scan count on duplicate event     |

---

## 3. Test Strategy / 測試策略

### 3.1 Testing Levels (測試層級)

- **CDK Assertion Tests**: Validate `visibilityTimeout`, `maxReceiveCount`, DynamoDB billing mode, encryption, removal policy, DLQ attachment.
- **Integration Tests**: Deploy to `dev`; upload `.mp4` files; verify DynamoDB state transitions via `aws dynamodb scan`.
- **Chaos / Negative Tests**: Inject Lambda errors; manually send malformed messages to SQS; remove IAM permissions temporarily.
- **Idempotency Test**: Send the same S3 event JSON twice to SQS; verify only one DynamoDB record exists.

### 3.2 Test Types (測試類型)

| Test Type          | Mandatory | Notes                                            |
| :----------------- | :-------- | :----------------------------------------------- |
| CDK Assertion      | Yes       | CI on every PR                                   |
| Functional Integration | Yes   | `dev` environment required                       |
| Negative (Lambda error → DLQ) | Yes | Requires temporarily erroring Lambda code     |
| Security (IAM scoping) | Yes    | CDK assertion + manual check                     |
| Idempotency        | Yes       | Duplicate SQS message send test                  |
| Performance        | P1        | SQS message → DDB COMPLETED within 2 min         |

---

## 4. Requirement Coverage / 需求覆蓋

| SRS ID | Requirement Summary                    | Test Case ID    | Level              | Status  |
| :----- | :------------------------------------- | :-------------- | :----------------- | :------ |
| F01    | SQS Queue + DLQ config                 | T01, T02        | CDK Assertion      | Planned |
| F02    | DynamoDB table config                  | T03             | CDK Assertion      | Planned |
| F03    | S3 Event Notification → SQS           | T05             | Integration        | Planned |
| F04    | Lambda SQS Trigger (batchSize: 1)      | T06, T07        | Integration        | Planned |
| F05    | Lambda DynamoDB State Write            | T04, T08        | Integration        | Planned |
| F06    | Lambda IAM Extension                   | N01, N02        | Security/Negative  | Planned |
| F07    | CloudWatch DLQ Alarm                   | T09             | Integration        | Planned |
| F08    | Idempotent DynamoDB Write              | N03             | Negative           | Planned |

---

## 5. Test Design / 測試設計

### 5.1 Functional Test Cases (功能測試案例)

| ID   | Scenario / 場景                                     | Preconditions                               | Input / 輸入                                                  | Steps / 步驟                                                                                        | Expected Result / 預期結果                                            | Level          | Priority |
| :--- | :-------------------------------------------------- | :------------------------------------------ | :------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :------------- | :------- |
| T01  | SQS visibility timeout = 4 min; maxReceiveCount = 3 | `cdk synth` completed                       | CDK template JSON                                             | Assert `visibilityTimeout: 240s`; assert DLQ `maxReceiveCount: 3`                                   | Both assertions pass                                                  | CDK Assertion  | P0       |
| T02  | SQS DLQ attached to main queue                      | `cdk synth` completed                       | CDK template JSON                                             | Assert `RedrivePolicy` references DLQ; assert DLQ encryption = SQS_MANAGED                          | Assertions pass                                                       | CDK Assertion  | P0       |
| T03  | DynamoDB: PK, billing, encryption, removal policy   | `cdk synth` completed                       | CDK template JSON                                             | Assert `PartitionKey: videoId String`; assert `PAY_PER_REQUEST`; assert `RETAIN`; assert `AWS_MANAGED` | All 4 assertions pass                                               | CDK Assertion  | P0       |
| T04  | Happy path: 1 video → DynamoDB COMPLETED            | `DataStack` deployed; source bucket empty   | `aws s3 cp test-10mb.mp4 s3://{source}/uploads/test-001.mp4` | 1. Upload. 2. Wait 90s. 3. `aws dynamodb get-item --key '{"videoId":{"S":"test-001"}}'`            | DynamoDB record: `{ status: "COMPLETED", thumbnailKey: "..." }`       | Integration    | P0       |
| T05  | S3 Event Notification → SQS message                 | `DataStack` deployed                        | Upload any MP4                                                | 1. Upload MP4. 2. Check SQS `NumberOfMessagesSent` CloudWatch metric                               | Metric `NumberOfMessagesSent` increases by 1 within 10s              | Integration    | P0       |
| T06  | 5 concurrent uploads → 5 DDB COMPLETED records      | `DataStack` deployed                        | 5 × `aws s3 cp` in parallel                                  | 1. Upload 5 files simultaneously. 2. Wait 3 min. 3. `aws dynamodb scan` count results             | 5 records with `status: COMPLETED`; SQS visible messages = 0        | Integration    | P0       |
| T07  | Lambda SQS trigger batchSize = 1                    | `DataStack` deployed + Lambda verbose log   | SQS message with 1 record                                     | Invoke Lambda via SQS (normal upload flow); check CloudWatch log `event.Records.length`            | Log shows `Records.length = 1` for every invocation                  | Integration    | P1       |
| T08  | DynamoDB PROCESSING written before FFmpeg           | `DataStack` deployed; Lambda has verbose log | Upload MP4                                                    | Check CloudWatch logs timeline: PROCESSING record timestamp < FFmpeg start timestamp               | PROCESSING written first; COMPLETED written after FFmpeg exits       | Integration    | P1       |
| T09  | CloudWatch DLQ alarm fires                          | `DataStack` deployed; DLQ alarm created     | Manually send message to DLQ                                  | `aws sqs send-message --queue-url {dlq-url} --message-body "test"` → check CloudWatch alarm       | CloudWatch alarm transitions to ALARM state within 5 min             | Integration    | P1       |

### 5.2 Negative & Edge Case Tests

| ID   | Scenario / 場景                                    | Fault / 類型                       | Expected Behavior                                                                                     | Level          |
| :--- | :------------------------------------------------- | :--------------------------------- | :---------------------------------------------------------------------------------------------------- | :------------- |
| N01  | Lambda IAM lacks `dynamodb:PutItem`                | Permission fault (simulated)       | Lambda logs `AccessDenied` on DDB PutItem; throws error; SQS retries; DDB record shows `PROCESSING` | Negative       |
| N02  | Lambda IAM lacks `sqs:ReceiveMessage`              | Permission fault (simulated)       | Lambda service cannot poll SQS; no invocations; CloudWatch `Invocations` metric = 0                  | Negative       |
| N03  | Duplicate S3 event (same `videoId`)                | Idempotency test                   | DynamoDB `PutItem` fails silently (ConditionExpression); no duplicate record; Lambda returns OK     | Negative/Idempotency |
| N04  | Malformed SQS message body (not S3 event JSON)     | Input validation                   | Lambda catches JSON parse error; logs `FAILED`; deletes message (prevents infinite DLQ loop)        | Negative       |
| N05  | Lambda error 3 times (artificial throw)            | DLQ retry test                     | After 3 retries, message appears in DLQ; DDB record shows `status: FAILED`                           | Chaos          |
| N06  | S3 key does not exist (event before upload flush)  | S3 NoSuchKey race condition        | Lambda catches `NoSuchKey`; writes `status: FAILED` to DDB; does NOT retry (prevents DLQ on stale) | Negative       |

### 5.3 Resilience Tests

| ID   | Scenario / 場景                          | Trigger                              | Expected Recovery                                         | Evidence                              |
| :--- | :--------------------------------------- | :----------------------------------- | :-------------------------------------------------------- | :------------------------------------ |
| R01  | Lambda burst: 20 simultaneous uploads    | Upload 20 files in rapid succession  | SQS queues all 20; Lambda processes sequentially; all COMPLETED | DynamoDB scan = 20 COMPLETED       |
| R02  | DynamoDB table throttled (PAY_PER_REQUEST) | N/A in Phase 2 scale                | Not applicable at < 100 RPS                              | Defer to load testing if needed        |

---

## 6. Test Execution Plan / 測試執行計畫

```
Step 1: CDK Assertion Unit Tests (CI)
  → npm run test
  → Validates: T01, T02, T03
  → Must pass before dev deployment

Step 2: Deploy DataStack to Dev
  → cdk deploy StorageStack DataStack BackendStack

Step 3: Happy Path Single Video (T04, T05, T08)
  → aws s3 cp test-10mb.mp4 s3://{source}/uploads/test-001.mp4
  → Wait 90s
  → aws dynamodb get-item → verify COMPLETED
  → Check CloudWatch logs for PROCESSING → COMPLETED timeline

Step 4: Concurrent 5-File Upload (T06)
  → Parallel upload 5 files
  → Wait 3 min
  → aws dynamodb scan → count 5 COMPLETED

Step 5: Lambda batchSize Verification (T07)
  → Review CloudWatch logs for Records.length = 1

Step 6: Idempotency Test (N03)
  → aws sqs send-message with identical S3 event body twice
  → aws dynamodb scan → confirm 1 record only

Step 7: DLQ Retry Test (N05)
  → Temporarily change Lambda to always throw error
  → Upload 1 file
  → Wait for 3 retries × visibility timeout (3 × 4 min = 12 min)
  → Check DLQ message count; DDB record shows FAILED
  → Restore Lambda code

Step 8: DLQ Alarm Verification (T09)
  → aws sqs send-message to DLQ
  → Verify CloudWatch alarm transitions to ALARM

Step 9: IAM Negative Tests (N01, N02)
  → Temporarily remove IAM policy statement
  → Verify expected AccessDenied behavior
  → Restore policy

Step 10: Collect Evidence and Close Quality Gates
```

---

## 7. Test Data Management / 測試資料管理

| Data Set              | Content                | Size     | Usage             |
| :-------------------- | :--------------------- | :------- | :---------------- |
| `test-10mb.mp4`       | Valid MP4, H.264       | ~10 MB   | T04, T06, T08     |
| `test-small.mp4`      | Valid MP4, 5s clip     | < 1 MB   | T06 (5-file test) |
| Malformed SQS body    | Plain text string      | < 1 KB   | N04               |
| Duplicate S3 event JSON | Same key twice       | < 1 KB   | N03               |

---

## 8. Acceptance Criteria Summary / 驗收標準總覽

| # | Criterion / 標準                                                          | Evidence / 證據                          | Status |
| :-- | :----------------------------------------------------------------------- | :---------------------------------------- | :----- |
| 1   | CDK synth DataStack: 0 errors                                             | Terminal output                           | [ ]    |
| 2   | CDK assertions: SQS visibility=4min, DLQ maxReceiveCount=3               | `npm run test` CI                         | [ ]    |
| 3   | CDK assertions: DynamoDB PK, on-demand, RETAIN                           | `npm run test` CI                         | [ ]    |
| 4   | 5 concurrent uploads → 5 DDB records COMPLETED                            | `aws dynamodb scan` output                | [ ]    |
| 5   | SQS queue depth = 0 after processing                                      | CloudWatch SQS metric                     | [ ]    |
| 6   | Lambda error → DLQ after 3 retries                                        | DLQ CloudWatch metric                     | [ ]    |
| 7   | CloudWatch DLQ alarm fires (depth > 0)                                    | CloudWatch Console alarm state            | [ ]    |
| 8   | Duplicate S3 event → no duplicate DDB record                              | DynamoDB scan count                       | [ ]    |
| 9   | Malformed SQS message → FAILED log, message deleted (no DLQ loop)        | CloudWatch Logs                           | [ ]    |
| 10  | PROCESSING written before FFmpeg; COMPLETED written after                 | CloudWatch log timestamps                 | [ ]    |

---

## 9. Traceability / 可追溯性

| Test Case ID | SRS ID | SAD Section              | Feature Prompt Section        |
| :----------- | :----- | :----------------------- | :---------------------------- |
| T01, T02     | F01    | SAD §4.2 (DataStack CDK) | feature-prompt §1.2           |
| T03          | F02    | SAD §5.1 (ERD)           | feature-prompt §3.3           |
| T05          | F03    | SAD §6.1 (SQS Contract)  | feature-prompt §2.1           |
| T04, T06     | F05    | SAD §4.3 (Sequence)      | feature-prompt §2.1           |
| T07          | F04    | SAD §4.3 (Sequence)      | feature-prompt §4 Rule 4      |
| T08          | F05    | SAD §6.3 (DDB Ops)       | feature-prompt §2.1           |
| T09          | F07    | SAD §9.2 (Alarms)        | feature-prompt §6             |
| N01, N02     | F06    | SAD §8.1 (IAM)           | feature-prompt §4 Permissions |
| N03          | F08    | SAD §6.3 (DDB Ops)       | feature-prompt §5 Edge 1      |
| N04–N05      | F01    | SAD §4.4 ADR-004         | feature-prompt §5 Edge 2      |
