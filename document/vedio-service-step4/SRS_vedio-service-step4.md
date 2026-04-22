# Software Requirements Specification (SRS): Video Service — Phase 4 WebSocket Real-Time & Multi-Resolution

# 軟體需求規格書（SRS）：影片服務 — 第四階段 WebSocket 即時推送與多解析度轉碼

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: Define requirements for Phase 4 — real-time browser notification via API Gateway WebSocket and dual-resolution (720p + 480p) FFmpeg transcoding.
  定義第四階段需求：透過 API Gateway WebSocket 實現瀏覽器即時通知，以及 FFmpeg 雙解析度（720p + 480p）轉碼。
- **Scope / 涵蓋範圍**: API Gateway WebSocket (`$connect`, `$disconnect`, `$default` routes), `ConnectLambda`, `DisconnectLambda`, DynamoDB `connections` table (TTL 24h), `VideoProcessor Lambda` extended with `PostToConnection` (GoneException handling), FFmpeg `-filter_complex` dual output, Lambda ephemeral storage 2048 MB, Vue WebSocket client.
- **Audience**: Product Owner, Architect, Backend Engineer, Frontend Engineer, QA.

### 1.2 References (參考資料)

| Type     | File                                                            |
| :------- | :-------------------------------------------------------------- |
| Business | `.source/vedio_service_v1.md`                                  |
| Policy   | `core-policies/cloud-cdk.md`                                    |
| Feature  | `feature-library/vedio-service-step4/feature-prompt.md`        |
| Previous | `document/vedio-service-step3/SRS_vedio-service-step3.md`      |

### 1.3 Revision History

| Version | Date       | Author          | Summary         |
| :------ | :--------- | :-------------- | :-------------- |
| v0.1    | 2026-04-22 | Architect Prime | 初版草稿        |

---

## 2. Business Context / 業務背景

### 2.1 Problem Statement (問題陳述)

- **Phase 3 Gap**: After upload, the user has no way to know when processing is complete without manually refreshing or polling. Phase 3 returns a `videoId` but has no notification mechanism.
  第三階段上傳後，用戶無法得知何時處理完成，只能手動重新整理或輪詢。第三階段回傳 `videoId` 但無通知機制。
- **Business Impact**: Without real-time notifications, user experience is broken for long-running processing jobs (720p video may take 20–60s). Without dual-resolution output, the system produces only a thumbnail — not usable video content.
  缺乏即時通知會破壞長時間處理工作的用戶體驗；缺乏雙解析度輸出，系統只產出縮圖而非可用的影片內容。

### 2.2 Product Vision & Value (產品願景與價值)

- **Vision**: Upload completes → browser immediately receives a WebSocket push notification with processing status — no polling required. Video is available in 720p and 480p.
  上傳完成後，瀏覽器立即透過 WebSocket 推送通知收到處理狀態 — 無需輪詢。影片以 720p 和 480p 提供。
- **Value**: Eliminates polling, reduces infrastructure cost (no API GW polling loop), provides two quality tiers for different bandwidth conditions.

---

## 3. Objectives & Success Metrics / 目標與成功指標

### 3.1 Business Objectives

- [x] **Goal 1**: Browser receives a WebSocket push notification with `{ videoId, status: "COMPLETED" }` within 5s of Lambda completing processing.
- [x] **Goal 2**: FFmpeg produces 720p and 480p MP4 outputs in a single Lambda invocation using `-filter_complex`.
- [x] **Goal 3**: Stale WebSocket connections (browser closed) handled silently via GoneException.
- [x] **Goal 4**: `connections` DynamoDB table with TTL 24h automatically cleans up stale connection records.

### 3.2 Success Metrics

| Metric                                 | Target                          | Measurement Method                          |
| :------------------------------------- | :------------------------------ | :------------------------------------------ |
| WebSocket notification latency         | < 5s after Lambda completes     | Browser WebSocket message timestamp vs CloudWatch log |
| Dual-resolution output                 | Both 720p.mp4 and 480p.mp4 in S3 | S3 `ls` check post-processing              |
| GoneException handled silently         | No Lambda error on closed connection | CloudWatch logs show GoneException caught |
| `connections` TTL record cleanup       | Expired items deleted within 48h (DynamoDB TTL SLA) | DynamoDB TTL scan |

---

## 4. Scope Definition / 範圍定義

### 4.1 In Scope

1. API Gateway WebSocket API (`videoWsApi`): `$connect`, `$disconnect`, `$default` routes.
2. `ConnectLambda`: Stores `connectionId` + `videoId` in DynamoDB `connections` table.
3. `DisconnectLambda`: Deletes `connectionId` from `connections` table.
4. DynamoDB `connections` table: PK `connectionId` (String), TTL attribute `ttl`, `PAY_PER_REQUEST`, `RETAIN`.
5. `VideoProcessor Lambda` extension: After COMPLETED/FAILED, scan `connections` for `videoId` → `PostToConnection`.
6. `GoneException` handling: Lambda catches `GoneException`, deletes stale connection record, logs silently.
7. FFmpeg multi-output: Single invocation with `-filter_complex` for 720p + 480p.
8. Lambda ephemeral storage: Increase from 512 MB to 2048 MB.
9. Vue WebSocket client: Connect to `WS_ENDPOINT`; display real-time processing status.
10. `WS_ENDPOINT` env var in Vue app (injected via `VITE_WS_URL`).

### 4.2 Out of Scope

1. Cognito authentication for WebSocket — not in MVP scope.
2. 1080p / 4K resolution output — deferred.
3. WebSocket heartbeat / reconnect logic — Phase 4 MVP uses simple connect/listen.
4. Multi-tenant `videoId` scoping — not in MVP.

---

## 5. User Personas & User Journeys / 使用者角色與旅程

### 5.1 End-to-End User Workflow (Phase 4 extended)

1. User opens the app and is connected to the WebSocket automatically (`WS_ENDPOINT`).
2. User uploads a video (Phase 3 flow).
3. Vue app sends `{ action: "subscribeVideo", videoId }` to WebSocket (or Lambda stores `connectionId` on `$connect`).
4. Lambda processes video (720p + 480p).
5. After completion, Lambda reads DynamoDB `connections` for `videoId` → calls `PostToConnection`.
6. Browser WebSocket receives `{ videoId, status: "COMPLETED", outputs: ["720p", "480p"] }`.
7. Vue app displays: "Processing complete! Your video is ready in 720p and 480p."
8. If browser was closed: GoneException caught silently; connection record deleted.

---

## 6. Functional Requirements / 功能需求

### 6.1 Feature List

| ID  | Requirement                              | Description                                                                               | Priority |
| :-- | :--------------------------------------- | :---------------------------------------------------------------------------------------- | :------- |
| F01 | WebSocket API `$connect` route          | Lambda stores `{ connectionId, videoId, ttl }` in DDB `connections` table                | P0       |
| F02 | WebSocket API `$disconnect` route       | Lambda deletes `connectionId` from `connections` table                                    | P0       |
| F03 | `connections` DynamoDB table            | PK: `connectionId`, TTL attribute `ttl` (24h from connect time), `RETAIN`                | P03       |
| F04 | `VideoProcessor` → `PostToConnection`   | After COMPLETED/FAILED, query DDB for connectionId(s) by videoId, call PostToConnection  | P0       |
| F05 | `GoneException` handling                | Catch `GoneException` from `PostToConnection`; delete stale record; log silently         | P0       |
| F06 | FFmpeg dual output (720p + 480p)        | Use `-filter_complex` to produce both resolutions in single Lambda invocation             | P0       |
| F07 | Lambda ephemeral storage 2048 MB        | Increase `/tmp` from 512 MB to 2048 MB to hold input + 2 output files                   | P0       |
| F08 | `WS_ENDPOINT` env var                   | WebSocket management API URL passed to VideoProcessor Lambda as `WS_ENDPOINT`            | P0       |
| F09 | Vue WebSocket client                    | Connect to `VITE_WS_URL`; display real-time status on receive                            | P0       |
| F10 | DDB `connections` GSI on `videoId`      | Optional GSI on `videoId` for efficient lookup by videoId (avoid full table scan)        | P1       |

### 6.2 Detailed Functional Specifications

#### F01 / ConnectLambda — `$connect` Route

- **Trigger**: `$connect` WebSocket event.
- **Input**: Query string param `videoId` from connection URL (e.g., `wss://{ws-endpoint}/?videoId={uuid}`).
- **Behavior**: Parse `connectionId` from event context. Write to DynamoDB `connections`: `{ connectionId, videoId, ttl: now + 86400 }`.
- **Business Rules**: `ttl` is Unix timestamp (DynamoDB TTL format). Write must be idempotent (duplicate connections overwrite via `PutItem`).

#### F02 / DisconnectLambda — `$disconnect` Route

- **Trigger**: `$disconnect` WebSocket event.
- **Behavior**: Delete item `{ connectionId }` from DDB `connections`.
- **Note**: `$disconnect` may not fire on ungraceful disconnects (browser crash, network drop). TTL handles cleanup.

#### F04 / VideoProcessor PostToConnection

- **Trigger**: After `status: COMPLETED` or `FAILED` is written to DDB `videos`.
- **Behavior**:
  1. Query DDB `connections` for items where `videoId = {videoId}` (via GSI or scan).
  2. For each `connectionId`, call `ApiGatewayManagementApi.postToConnection({ ConnectionId, Data })`.
  3. Data payload: `{ videoId, status, outputs: ["720p", "480p"] }`.
- **Error Handling**: Catch `GoneException` (410 response) → delete connection record → continue (no Lambda error).

#### F06 / FFmpeg Dual Output (`-filter_complex`)

- **Command Pattern**:
  ```bash
  ffmpeg -i /tmp/input.mp4 \
    -filter_complex "[0:v]split=2[v720][v480]; [v720]scale=1280:720[out720]; [v480]scale=854:480[out480]" \
    -map [out720] -map 0:a? /tmp/output_720p.mp4 \
    -map [out480] -map 0:a? /tmp/output_480p.mp4
  ```
- **S3 Outputs**: Upload `{videoId}/720p.mp4` and `{videoId}/480p.mp4` to public bucket.
- **Ephemeral storage required**: Input (400 MB max) + 720p output (~200 MB) + 480p output (~100 MB) = ~700 MB minimum → 2048 MB configured for headroom.

---

## 7. Data Requirements / 資料需求

### 7.1 DynamoDB `connections` Table Schema

| Attribute      | Type   | Key  | Required | Description                                |
| :------------- | :----- | :--- | :------- | :----------------------------------------- |
| `connectionId` | String | PK   | Yes      | API GW WebSocket connection ID             |
| `videoId`      | String | —    | Yes      | Uploaded video UUID (from Phase 3)         |
| `ttl`          | Number | TTL  | Yes      | Unix timestamp: `Date.now()/1000 + 86400`  |

### 7.2 WebSocket Message Payloads (資料契約)

**Client → Server (on connect)**:
```
wss://{ws-endpoint}/?videoId={uuid}
```

**Server → Client (PostToConnection)**:
```json
{
  "videoId": "550e8400-...",
  "status": "COMPLETED",
  "outputs": [
    "https://{CF-domain}/{videoId}/720p.mp4",
    "https://{CF-domain}/{videoId}/480p.mp4"
  ]
}
```

---

## 8. Non-Functional Requirements / 非功能需求

| Attribute     | Requirement                                            | Target                      |
| :------------ | :----------------------------------------------------- | :-------------------------- |
| Latency       | WebSocket notification within 5s of Lambda completion  | < 5 seconds                 |
| Reliability   | GoneException does not cause Lambda retry/DLQ          | 0 unhandled GoneExceptions  |
| Storage       | Lambda ephemeral storage sufficient for dual output    | `/tmp` = 2048 MB configured |
| Scalability   | Multiple concurrent uploads all receive WS notification | N connections notified in parallel |
| TTL Cleanup   | Stale connections auto-deleted within 48h              | DynamoDB TTL SLA            |
| Security      | No unauthorized WebSocket connections can receive notifications | connectionId is unguessable (API GW generated) |

---

## 9. Edge Cases, Failure Scenarios & Risks

### 9.1 Edge Cases

- **Browser closed before notification**: GoneException from PostToConnection → delete connection record → log silently. No Lambda failure.
- **Multiple browser tabs for same videoId**: All connectionIds matching videoId receive the notification (loop in VideoProcessor).
- **Duplicate `$connect` from browser reconnect**: DynamoDB `PutItem` overwrites with new connectionId; old connectionId becomes stale but TTL cleans it up.
- **Video with no audio**: FFmpeg `-map 0:a?` (conditional) skips audio mapping silently; doesn't fail.

### 9.2 Key Risks

| Risk                                      | Impact                                 | Mitigation                                              |
| :---------------------------------------- | :------------------------------------- | :------------------------------------------------------ |
| `/tmp` overflow during dual transcoding   | Lambda crashes; message goes to DLQ    | Ephemeral storage = 2048 MB; `HeadObject` size check before download |
| GoneException not caught                  | Lambda error → SQS retry loop          | Explicit try/catch on `postToConnection`                |
| DDB `connections` table full scan (no GSI) | O(n) scan latency on large tables     | GSI on `videoId` (F10); Phase 4 MVP scale allows scan   |
| WebSocket endpoint URL wrong in Lambda    | PostToConnection fails with 403        | `WS_ENDPOINT` env var with correct format `wss://...`   |

---

## 10. Acceptance Criteria / 驗收標準

- [ ] `cdk deploy WebSocketStack` succeeds.
- [ ] Browser WebSocket connects to `VITE_WS_URL` without error.
- [ ] Upload video → within 5 seconds of Lambda completion, browser receives `{ videoId, status: "COMPLETED" }`.
- [ ] S3 public bucket contains both `{videoId}/720p.mp4` and `{videoId}/480p.mp4` after processing.
- [ ] Close browser tab before processing completes → GoneException logged silently; Lambda completes normally (no DLQ).
- [ ] DDB `connections` record deleted after browser disconnect ($disconnect route).
- [ ] Lambda ephemeral storage = 2048 MB confirmed via CDK assertion.

---

## 11. Traceability / 可追溯性

| SRS ID | Feature Prompt Section             | SAD Reference          | Test Plan Reference |
| :----- | :--------------------------------- | :--------------------- | :------------------ |
| F01    | feature-prompt §1.1 ($connect)     | SAD §4 (WS routes)     | T01, T02            |
| F02    | feature-prompt §1.2 ($disconnect)  | SAD §4.3 (Sequence)    | T03                 |
| F03    | feature-prompt §3.3 (connections)  | SAD §5 (ERD)           | T04, CDK Assert     |
| F04    | feature-prompt §2.1 (PostToConn)   | SAD §4.3 (Sequence)    | T05, T06            |
| F05    | feature-prompt §5 (GoneException)  | SAD §6.2 (Error)       | N01                 |
| F06    | feature-prompt §2.2 (FFmpeg)       | SAD §7 (FFmpeg)        | T07, T08            |
| F07    | feature-prompt §4 Rule 2 (storage) | SAD §7.2 (Lambda cfg)  | CDK Assert T09      |
| F08    | feature-prompt §4 (WS_ENDPOINT)    | SAD §6.3 (Env Vars)    | T10                 |
| F09    | feature-prompt §3.1 (Vue WS)       | SAD §8 (Frontend)      | T06                 |
| F10    | feature-prompt §3.3 (GSI)          | SAD §5.2 (Access)      | N03 (scan fallback) |
