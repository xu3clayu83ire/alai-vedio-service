# Test Plan: Video Service — Phase 4 WebSocket Real-Time & Multi-Resolution

# 測試計畫書：影片服務 — 第四階段 WebSocket 即時推送與多解析度轉碼

---

## 1. Test Document Overview / 測試文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 目的**: Validate Phase 4 WebSocket notification delivery, GoneException handling, dual-resolution FFmpeg output, DynamoDB `connections` TTL, and Lambda ephemeral storage configuration.
  驗證第四階段 WebSocket 通知傳遞、GoneException 處理、雙解析度 FFmpeg 輸出、DynamoDB `connections` TTL，以及 Lambda 暫存儲存設定。
- **Scope**: `WebSocketStack` deployment, `$connect`/`$disconnect` Lambda routes, `PostToConnection` in VideoProcessor, FFmpeg `-filter_complex` dual output, Vue WebSocket client, Lambda `/tmp` = 2048 MB.
- **Audience**: QA, Backend Engineer, Frontend Engineer, DevOps, Architect.

### 1.2 References

| Type     | File                                                            |
| :------- | :-------------------------------------------------------------- |
| SRS      | `document/vedio-service-step4/SRS_vedio-service-step4.md`      |
| SAD      | `document/vedio-service-step4/SAD_vedio-service-step4.md`      |
| Feature  | `feature-library/vedio-service-step4/feature-prompt.md`        |

### 1.3 Revision History

| Version | Date       | Author          | Summary         |
| :------ | :--------- | :-------------- | :-------------- |
| v0.1    | 2026-04-22 | Architect Prime | 初版草稿        |

---

## 2. Test Objectives & Quality Gates / 測試目標與品質門檻

### 2.1 Test Objectives

1. Browser receives `{ videoId, status: "COMPLETED" }` WebSocket push within 5s of Lambda completion.
2. S3 contains both `{videoId}/720p.mp4` and `{videoId}/480p.mp4` after processing.
3. GoneException (stale connection) is caught silently — Lambda does not error, DLQ is not triggered.
4. DynamoDB `connections` record is deleted on `$disconnect`.
5. DynamoDB `connections` TTL = 24h confirmed via CDK assertion.
6. Lambda ephemeral storage = 2048 MB confirmed via CDK assertion.

### 2.2 Entry Criteria

- [ ] Phase 1–3 all quality gates passed.
- [ ] `WebSocketStack` CDK code written; `cdk synth` passes.
- [ ] `VideoProcessor Lambda` extended with PostToConnection + dual FFmpeg output.
- [ ] Vue WebSocket client implemented with `VITE_WS_URL`.
- [ ] AWS `dev` account with permissions for API GW WebSocket, DynamoDB, Lambda, SQS, S3.

### 2.3 Exit Criteria

- [ ] All P0 test cases passed.
- [ ] Browser E2E: upload → WebSocket push received.
- [ ] Dual-resolution S3 objects confirmed.
- [ ] GoneException test: Lambda completes normally; DLQ depth = 0.
- [ ] No unresolved P0 defects.

### 2.4 Quality Gates

| Gate                                     | Target                              | Evidence                                   |
| :--------------------------------------- | :---------------------------------- | :----------------------------------------- |
| CDK Synth WebSocketStack                 | 0 errors                            | `cdk synth` output                         |
| CDK Assertion Unit Tests                 | 100% pass                           | `npm run test`                             |
| Lambda ephemeral storage = 2048 MB       | CDK assertion pass                  | `npm run test` CI                          |
| WebSocket push latency                   | < 5s after Lambda completion        | CloudWatch log timestamp + browser message time |
| Dual-resolution output                   | Both 720p.mp4 + 480p.mp4 in S3      | `aws s3 ls` check                          |
| GoneException handled silently           | DLQ depth = 0 after stale connection test | CloudWatch DLQ metric                |
| $disconnect removes connection record    | DDB record deleted                  | DynamoDB `get-item` returns empty          |

---

## 3. Test Strategy / 測試策略

| Test Type              | Mandatory | Notes                                         |
| :--------------------- | :-------- | :-------------------------------------------- |
| CDK Assertion          | Yes       | CI on every PR                                |
| WebSocket Integration  | Yes       | `dev` environment required + `wscat` tool     |
| Browser E2E            | Yes       | Chrome + DevTools WebSocket inspector         |
| Chaos (GoneException)  | Yes       | Simulate stale connection                     |
| FFmpeg Output Verify   | Yes       | `aws s3 ls` + optional `ffprobe` check        |
| Lambda Config          | Yes       | CDK assertion for ephemeral storage           |

---

## 4. Requirement Coverage / 需求覆蓋

| SRS ID | Requirement                          | Test Case ID    | Level          | Status  |
| :----- | :----------------------------------- | :-------------- | :------------- | :------ |
| F01    | WebSocket `$connect` stores record   | T01, T02        | Integration    | Planned |
| F02    | WebSocket `$disconnect` removes record | T03           | Integration    | Planned |
| F03    | `connections` DDB table TTL          | T04 (CDK)       | CDK Assertion  | Planned |
| F04    | VideoProcessor PostToConnection      | T05, T06        | Integration    | Planned |
| F05    | GoneException handled silently       | N01             | Chaos          | Planned |
| F06    | FFmpeg dual 720p + 480p output       | T07, T08        | Integration    | Planned |
| F07    | Lambda ephemeral storage 2048 MB     | T09 (CDK)       | CDK Assertion  | Planned |
| F08    | `WS_ENDPOINT` env var                | T10 (CDK)       | CDK Assertion  | Planned |
| F09    | Vue WebSocket client (E2E)           | T06             | Browser E2E    | Planned |
| F10    | GSI on `videoId`                     | T05 (index use) | Integration    | Planned |

---

## 5. Test Design / 測試設計

### 5.1 Functional Test Cases

| ID   | Scenario                                           | Preconditions                                     | Input / Action                                                     | Steps                                                                                                                 | Expected Result                                                                 | Level         | Priority |
| :--- | :------------------------------------------------- | :------------------------------------------------ | :----------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ | :------------ | :------- |
| T01  | $connect stores connection in DynamoDB             | `WebSocketStack` deployed; `wscat` installed      | `wscat -c "wss://{ws-url}/prod?videoId={uuid}"`                   | 1. Connect via wscat. 2. Immediately check DDB: `aws dynamodb get-item --key '{"connectionId":{"S":"{connId}"}}'`    | DDB record: `{ connectionId, videoId, ttl > now }`                             | Integration   | P0       |
| T02  | CDK assertion: $connect route + ConnectLambda      | `cdk synth` done                                 | CDK template JSON                                                  | Assert `AWS::ApiGatewayV2::Api` (WebSocket); assert `$connect` route integration with ConnectLambda ARN              | Both assertions pass                                                            | CDK Assertion | P0       |
| T03  | $disconnect removes connection from DynamoDB       | T01 completed; `connectionId` known              | Close wscat connection                                             | 1. Disconnect wscat. 2. `aws dynamodb get-item` for same connectionId                                                | DDB returns empty / `Item` not found                                           | Integration   | P0       |
| T04  | CDK assertion: `connections` table TTL attribute   | `cdk synth` done                                 | CDK template JSON                                                  | Assert `TimeToLiveSpecification.AttributeName: ttl`; assert `PAY_PER_REQUEST`; assert `RETAIN`                       | All assertions pass                                                             | CDK Assertion | P0       |
| T05  | PostToConnection uses GSI to find connectionId     | `WebSocketStack` deployed; connection made via T01 | Upload video with same videoId as T01 connection               | 1. Upload video. 2. Monitor VideoProcessor CloudWatch log for `Query videoId-index` log entry                        | Log shows query on `videoId-index` returning T01's connectionId                | Integration   | P0       |
| T06  | Browser E2E: upload → WebSocket push received      | All stacks deployed; Vue app accessible          | Browser: open app, connect WS, upload 10 MB MP4                   | 1. Open Chrome DevTools → WS tab. 2. Upload video. 3. Monitor WS messages. 4. Wait for Lambda to complete.           | WebSocket message: `{ videoId, status: "COMPLETED", outputs: [...] }` received | Browser E2E   | P0       |
| T07  | Dual-resolution: S3 has both 720p and 480p         | T06 completed; videoId known                     | `aws s3 ls s3://{public-bucket}/{videoId}/`                        | Run S3 ls; check for both keys                                                                                        | Both `720p.mp4` and `480p.mp4` present in S3                                  | Integration   | P0       |
| T08  | FFmpeg output resolution verification              | T07 completed; optional (needs ffprobe)          | Download one output file; run `ffprobe`                            | `ffprobe -v quiet -select_streams v:0 -show_entries stream=width,height 720p.mp4`                                    | `width=1280, height=720` for 720p; `width=854, height=480` for 480p            | Integration   | P1       |
| T09  | CDK assertion: Lambda ephemeral storage = 2048 MB  | `cdk synth` done                                 | CDK template JSON                                                  | Assert `EphemeralStorage.Size: 2048` on VideoProcessor Lambda function                                               | Assertion passes                                                                | CDK Assertion | P0       |
| T10  | CDK assertion: `WS_ENDPOINT` env var present       | `cdk synth` done                                 | CDK template JSON                                                  | Assert Lambda env var `WS_ENDPOINT` is defined (non-empty value)                                                     | Assertion passes                                                                | CDK Assertion | P0       |

### 5.2 Negative & Chaos Tests

| ID   | Scenario                                             | Fault Type                  | Expected Behavior                                                                                          | Level   |
| :--- | :--------------------------------------------------- | :-------------------------- | :--------------------------------------------------------------------------------------------------------- | :------ |
| N01  | GoneException: browser closed before notification   | Stale connection (410)      | VideoProcessor: catches GoneException, deletes DDB record, logs `stale_connection_cleaned`, NO Lambda error | Chaos   |
| N02  | `$connect` without `videoId` query param            | Input validation            | ConnectLambda returns `{ statusCode: 400, body: "videoId required" }`. WS connection rejected.             | Negative|
| N03  | `connections` DDB table has no connection for videoId | No active subscriber       | VideoProcessor: Query returns empty; no PostToConnection call; Lambda completes normally; DLQ depth = 0    | Negative|
| N04  | VideoProcessor `WS_ENDPOINT` env var missing        | Configuration fault         | `PostToConnection` initialization fails; Lambda error; SQS retries; DLQ alerted                           | Negative|
| N05  | `/tmp` space simulation: very large input (400 MB)  | Ephemeral storage stress    | Lambda processes without `/tmp` overflow (2048 MB headroom); both outputs produced                         | Stress  |

### 5.3 GoneException Test Procedure (N01 Detail)

```
Setup:
  1. Open browser tab, connect WebSocket with videoId=X
  2. Note connectionId from DDB
  3. Close the browser tab (simulate browser closed)
  4. Wait 10s (but connection record still in DDB — $disconnect may not fire on hard close)

Test Execution:
  5. Upload video with same videoId=X → Lambda processes
  6. VideoProcessor queries DDB → finds connectionId
  7. PostToConnection → receives GoneException (410)

Verification:
  8. CloudWatch log: { event: "stale_connection_cleaned", connectionId: "..." }
  9. Lambda return code: 0 (success) — no error thrown
  10. DLQ depth: 0 (message was deleted normally)
  11. DDB: connectionId record deleted (cleaned up by GoneException handler)
```

---

## 6. Test Execution Plan / 測試執行計畫

```
Step 1: CDK Assertion Unit Tests (CI)
  → npm run test
  → Validates: T02, T04, T09, T10
  → Must pass before deployment

Step 2: Deploy WebSocketStack
  → cdk deploy WebSocketStack
  → Note WS endpoint URL output

Step 3: Update BackendStack with WS_ENDPOINT
  → cdk deploy BackendStack (with updated env: WS_ENDPOINT)
  → Rebuild Vue: VITE_WS_URL={wss-url} npm run build
  → aws s3 sync dist/ s3://{frontend-bucket}/
  → aws cloudfront create-invalidation --paths '/*'

Step 4: $connect / $disconnect Test (T01, T03)
  → npm install -g wscat
  → wscat -c "wss://{ws-url}/prod?videoId={test-uuid}"
  → Check DDB connections record
  → Disconnect wscat; check DDB record deleted

Step 5: WebSocket Push + Dual Output (T05, T06, T07)
  → Browser: open app, select 10MB MP4, upload
  → Watch DevTools WebSocket panel for incoming message
  → aws s3 ls s3://{public-bucket}/{videoId}/ → verify 720p.mp4 + 480p.mp4

Step 6: Resolution Verification (T08 — optional)
  → aws s3 cp s3://{public-bucket}/{videoId}/720p.mp4 /tmp/
  → ffprobe check dimensions

Step 7: GoneException Chaos Test (N01)
  → Connect browser, note connection
  → Hard-close browser tab
  → Upload video with same videoId
  → Check CloudWatch log for stale_connection_cleaned
  → Verify DLQ depth = 0

Step 8: Input Validation Tests (N02, N03)
  → wscat without videoId → verify 400
  → Upload video with no connected subscriber → verify Lambda completes

Step 9: Collect Evidence and Close Quality Gates
```

---

## 7. Test Data Management / 測試資料管理

| Data Set               | Content             | Size   | Usage                    |
| :--------------------- | :------------------ | :----- | :----------------------- |
| `test-10mb.mp4`        | Valid MP4, H.264    | 10 MB  | T06, T07, T08, N01, N05  |
| `test-large.mp4`       | Valid MP4, 400 MB   | 400 MB | N05 (storage stress)     |
| Stale connectionId     | DDB record manually inserted | N/A | N01 (GoneException test) |

---

## 8. Acceptance Criteria Summary / 驗收標準總覽

| # | Criterion                                                               | Evidence                              | Status |
| :-- | :-------------------------------------------------------------------- | :------------------------------------ | :----- |
| 1   | CDK synth WebSocketStack: 0 errors                                      | Terminal output                       | [ ]    |
| 2   | CDK assertions: Lambda ephemeral = 2048 MB; TTL attr = "ttl"; WS route | `npm run test`                        | [ ]    |
| 3   | $connect → DDB record `{ connectionId, videoId, ttl }` created         | DynamoDB get-item output              | [ ]    |
| 4   | $disconnect → DDB record deleted                                        | DynamoDB get-item returns empty       | [ ]    |
| 5   | Browser receives WS push `{ status: "COMPLETED" }` within 5s           | Browser DevTools WS panel             | [ ]    |
| 6   | S3 contains both `{videoId}/720p.mp4` and `{videoId}/480p.mp4`         | `aws s3 ls` output                    | [ ]    |
| 7   | GoneException: Lambda completes normally; DLQ depth = 0                 | CloudWatch logs + DLQ metric          | [ ]    |
| 8   | Stale connection record deleted after GoneException                     | DynamoDB get-item returns empty       | [ ]    |
| 9   | $connect without videoId → 400 response                                 | wscat output                          | [ ]    |
| 10  | No active subscriber → Lambda completes normally (no DLQ)               | CloudWatch logs                       | [ ]    |

---

## 9. Traceability / 可追溯性

| Test Case ID | SRS ID | SAD Section                | Feature Prompt Section         |
| :----------- | :----- | :------------------------- | :----------------------------- |
| T01, T02     | F01    | SAD §4.2 (WebSocketStack)  | feature-prompt §1.1            |
| T03          | F02    | SAD §4.2 (DisconnectLambda)| feature-prompt §1.2            |
| T04          | F03    | SAD §5.1 (ERD)             | feature-prompt §3.3 (connections) |
| T05          | F04, F10 | SAD §5.2 (GSI)           | feature-prompt §3.3 (GSI)      |
| T06          | F04, F09 | SAD §4.3 (Sequence)      | feature-prompt §2.1, §3.1      |
| T07, T08     | F06    | SAD §7.3 (FFmpeg)          | feature-prompt §2.2            |
| T09          | F07    | SAD §7.2 (Lambda config)   | feature-prompt §4 Rule 2       |
| T10          | F08    | SAD §6.3 (Env Vars)        | feature-prompt §4 (WS_ENDPOINT)|
| N01          | F05    | SAD §6.2 (GoneException)   | feature-prompt §5 (GoneException) |
| N02          | F01    | SAD §6.1 ($connect handler)| feature-prompt §1.1            |
| N03          | F04    | SAD §4.3 (Sequence)        | feature-prompt §5 (Edge Cases) |
