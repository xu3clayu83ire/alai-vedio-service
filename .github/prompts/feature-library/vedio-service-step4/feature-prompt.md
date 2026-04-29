# Feature Asset: Real-time Notification & Multi-Resolution Transcoding (Phase 4 — WebSocket + Production Ready)

# 功能資產：即時通知與多解析度轉檔（第四階段 — WebSocket + 正式上線準備）

> **參考政策 / Referenced Policies**: `core-policies/cloud-cdk.md`
> **來源文件 / Source Document**: `.source/vedio_service_v1.md` — 第四階段
> **前置階段 / Prerequisite**: `feature-library/vedio-service-step3/feature-prompt.md` 已完成且驗證通過

---

## 1. Feature Overview / 功能概述

### 1.1 Purpose (功能目的)

- **Business Goal / 業務目標**: Replace the simulated polling status display (Phase 3) with a true real-time WebSocket push notification, so users are instantly informed when their video finishes processing. Expand transcoding to produce both 720p and 480p outputs.
  將第三階段的模擬輪詢狀態顯示，替換為真正的 WebSocket 即時推播通知，讓使用者在影片處理完成後立即收到通知；同時擴充轉檔功能，產出 720p 與 480p 兩種解析度。
- **Primary Value / 主要價值**: Near-instant UX feedback ("秒跳通知") without polling overhead. Multi-resolution output supports adaptive streaming for different device capabilities.
  接近即時的使用者體驗回饋（「秒跳通知」）且無輪詢開銷；多解析度輸出支援不同裝置的自適應播放。
- **Target Users / 目標使用者**: End users who uploaded a video and are waiting for processing to complete; mobile users who expect immediate feedback.

### 1.2 Scope (功能範圍)

- **In Scope / 本次範圍**:
  - `API Gateway WebSocket` with `$connect`, `$disconnect`, and `$default` routes.
  - `ConnectLambda` / `DisconnectLambda` — store and remove `connectionId` in DynamoDB `connections` table (or `videos` table extension).
  - `VideoProcessor Lambda` extended to call `ApiGatewayManagementApi.postToConnection` after processing is complete.
  - FFmpeg command extended to produce **720p** and **480p** outputs simultaneously using `scale=-2:720` / `scale=-2:480` (fixed height, auto width — preserves portrait aspect ratio).
  - Vue frontend updated to open a WebSocket connection after upload and display the real-time "COMPLETED" notification.
  - Vue frontend video player: portrait phone layout (`width: 240px; aspect-ratio: 9/16`) with resolution selector tabs (720p / 480p); player renders below the two-step status indicator after processing completes.
  - Pre-signed GET URL expiry info displayed below the player: "播放連結 1 小時後失效，請重新上傳以取得新連結".
- **Out of Scope / 非本次範圍**:
  - Authentication/authorization on the WebSocket connection (can be added via Lambda authorizer in a future phase).
  - Adaptive bitrate streaming (HLS/DASH) — out of scope; plain MP4 outputs are sufficient.
- **Dependencies / 相依條件**:
  - Phases 1–3 must be fully operational.
  - DynamoDB `videos` table must be extended with a `connectionId` attribute.

---

## 2. User Scenarios / 使用情境

### 2.1 Primary Scenario (主要情境)

1. **Trigger / 觸發條件**: User opens the Vue app on a mobile browser, selects a `.mp4`, and clicks "Upload".
2. **Main Flow / 主流程**:
   a. After requesting the pre-signed URL, the Vue app receives a `videoId` from the API.
   b. Vue immediately opens a WebSocket connection to the WebSocket API endpoint, sending `{ action: "subscribe", videoId }`.
   c. `$connect` Lambda stores `{ connectionId, videoId }` in DynamoDB `connections` table.
   d. Vue uploads the file directly to S3 (Phase 3 flow).
   e. S3 → SQS → VideoProcessor Lambda runs FFmpeg: produces `video-720p.mp4`, `video-480p.mp4`, and `thumbnail.jpg`.
   f. VideoProcessor Lambda queries DynamoDB `connections` for the `connectionId` associated with the `videoId`.
   g. VideoProcessor Lambda calls `PostToConnection` with the payload `{ status: "COMPLETED", thumbnailKey, outputs: [...] }`.
   h. Vue receives the WebSocket message and displays "✓ Processing complete!" with the thumbnail.
3. **Result / 預期結果**: User sees the completion notification within seconds of the Lambda finishing, without refreshing or polling. Both 720p and 480p files are present in the S3 public bucket.

### 2.2 Alternative Scenarios (替代情境)

- **Alternative Scenario 1 / 替代情境 1**: User closes the browser tab before processing completes — `$disconnect` Lambda removes the `connectionId` from DynamoDB. VideoProcessor Lambda finds no connection and skips `PostToConnection` gracefully (no error).
- **Alternative Scenario 2 / 替代情境 2**: Multiple users upload simultaneously — each has a distinct `connectionId`; each receives only their own completion notification.

### 2.3 Failure Scenarios (失敗情境)

- **Failure Scenario 1 / 失敗情境 1**: `PostToConnection` fails with `GoneException` (client disconnected mid-processing) — Lambda catches the exception, logs it, and continues without retrying the push.
- **Failure Scenario 2 / 失敗情境 2**: FFmpeg runs out of `/tmp` space while producing two resolution outputs simultaneously — Lambda must check available space before processing and reject oversized files (guard: max 400 MB input, same as Phase 1).

---

## 3. Input, Output & Data / 輸入、輸出與資料

### 3.1 Inputs (輸入)

| Field / 欄位            | Required / 是否必填 | Format / 格式   | Validation / 驗證規則                        | Notes / 備註                                           |
| :---------------------- | :------------------ | :-------------- | :------------------------------------------- | :----------------------------------------------------- |
| `connectionId`          | Derived             | String          | Set by API Gateway on `$connect`             | Stored in DynamoDB `connections` table by Connect Lambda |
| `videoId` (WS message)  | Yes                 | String (UUID)   | Must match a valid pending videoId           | Sent by Vue client on `$connect` or via `$default` route |

### 3.2 Outputs (輸出)

| Output / 輸出項目          | Type / 型別     | Meaning / 說明                                          | Notes / 備註                                       |
| :------------------------- | :-------------- | :------------------------------------------------------ | :------------------------------------------------- |
| `video-720p.mp4`           | S3 Object       | 720p transcoded MP4                                     | Written to public bucket: `outputs/{videoId}/720p.mp4` |
| `video-480p.mp4`           | S3 Object       | 480p transcoded MP4                                     | Written to public bucket: `outputs/{videoId}/480p.mp4` |
| `thumbnail.jpg`            | S3 Object       | As per Phase 1                                          | Written to public bucket                           |
| WebSocket push message     | JSON            | `{ status: "COMPLETED", thumbnailKey, outputs: [...], url720p, url480p, thumbnailUrl }` | Sent via `PostToConnection`; includes pre-signed GET URLs for playback |
| `url720p` / `url480p` / `thumbnailUrl` | Pre-signed URL | S3 GetObject URL for browser playback | **TTL: 1 hour** — frontend must inform users; re-upload to obtain new URLs. S3 bucket stays BLOCK_ALL (never public). |
| DynamoDB `videos` record   | DDB Item        | Updated with `status: COMPLETED`, output keys          | Extended from Phase 2                              |

### 3.3 Core Data Entities (核心資料實体)

| Entity / 實體           | Purpose / 用途                                             | Sensitive Data / 敏感資料 | Notes / 備註                                             |
| :---------------------- | :--------------------------------------------------------- | :------------------------ | :------------------------------------------------------- |
| API GW WebSocket        | Manages persistent connections; routes messages to Lambdas | No                        | Billing: per-message and per-connection-minute           |
| DynamoDB `connections`  | Maps `connectionId` ↔ `videoId` for push routing           | No                        | TTL: 24h to auto-clean stale connections                 |
| DynamoDB `videos`       | Extended: stores output keys after multi-res transcoding   | No                        | Unchanged PK from Phase 2                                |

---

## 4. Business Rules / 業務規則

- **Rule 1**: `PostToConnection` must be wrapped in a `try/catch`. A `GoneException` (410) means the client disconnected and must be silently handled — it is NOT an error that should trigger SQS retry.
  `PostToConnection` **必須**包在 `try/catch` 中。`GoneException`（410）表示客戶端已斷線，必須靜默處理，不得觸發 SQS 重試。
- **Rule 2**: The WebSocket API endpoint URL must be injected into the VideoProcessor Lambda as an environment variable (`WS_ENDPOINT`) — it cannot be hardcoded.
- **Rule 3**: FFmpeg must produce both 720p and 480p in a **single invocation** using multiple `-vf` output mappings to minimize Lambda execution time and avoid downloading the source file twice.
  FFmpeg 必須在**單次調用**中同時產出 720p 與 480p，使用多輸出映射以最小化 Lambda 執行時間，避免重複下載原始檔案。
- **Rule 4**: DynamoDB `connections` table items must have a **TTL attribute** set to 24 hours after creation to automatically purge stale connections.
- **Validation Rules**: `$connect` Lambda must validate that `videoId` is a non-empty UUID before writing to DynamoDB. Malformed connections must be rejected.
- **Permission Rules**: VideoProcessor Lambda must additionally receive `execute-api:ManageConnections` on the WebSocket API ARN to call `PostToConnection`.

---

## 5. Edge Cases & Risks / 邊界情境與風險

- **Edge Case 1**: `/tmp` space: two output files (720p + 480p) + the original file could consume ~600–800 MB for a 200 MB input. Lambda ephemeral storage must be increased to **2048 MB** in Phase 4.
  `/tmp` 空間：720p + 480p 加上原始檔案可能消耗 600–800 MB（200 MB 輸入）。Lambda 臨時儲存必須在第四階段增加至 **2048 MB**。
- **Edge Case 2**: The same `videoId` connects twice (browser refreshed mid-upload) — the second `$connect` overwrites the `connectionId` in DynamoDB; the first connection becomes stale and is ignored at `PostToConnection` time.
- **Risk 1 / 風險 1**: **WebSocket API billing surprise** — API Gateway WebSocket charges per connection-minute. If clients leave the connection open indefinitely, costs accumulate. Implement an idle timeout: disconnect clients after 10 minutes of inactivity using API GW's built-in idle timeout setting.
  **WebSocket API 計費意外** — API Gateway WebSocket 依連線分鐘數計費。若客戶端長期保持連線，成本將累積。應設定 API GW 的閒置逾時（10 分鐘）自動斷開閒置連線。
- **Risk 2 / 風險 2**: **FFmpeg multi-output — two common traps**:
  1. `scale=1280:720` forces 16:9 and **distorts portrait videos** into landscape. Always use `scale=-2:720` (auto width) to preserve the original aspect ratio.
  2. `-filter_complex` and `-vf` **cannot coexist** on the same stream. When splitting with `split`, all scale filters must be defined inside the `-filter_complex` string. Adding `-vf scale=...` after `-map` causes a "Filter graph was defined for video output stream ... but codec copy was requested" error and Lambda exits non-zero.

---

## 6. Architecture & Implementation Notes / 架構與實作備註

### CDK Stack Design (New Additions)

```
DataStack (extended)
  └── connectionsTable (DynamoDB)
        ├── partitionKey: { name: "connectionId", type: AttributeType.STRING }
        ├── billingMode: BillingMode.PAY_PER_REQUEST
        ├── timeToLiveAttribute: "ttl"
        └── removalPolicy: RemovalPolicy.DESTROY  // connection data is ephemeral

BackendStack (extended)
  └── webSocketApi (WebSocketApi)
        ├── $connect route → connectFn
        ├── $disconnect route → disconnectFn
        └── $default route (optional for future commands)
  └── webSocketStage (WebSocketStage, stageName: "prod")
  └── connectFn (Lambda)
        ├── IAM: dynamodb:PutItem → connectionsTable
        └── writes: { connectionId, videoId, ttl: now+24h }
  └── disconnectFn (Lambda)
        └── IAM: dynamodb:DeleteItem → connectionsTable
  └── videoProcessorFn (Phase 1, extended)
        ├── environment: WS_ENDPOINT: webSocketStage.callbackUrl
        ├── IAM: execute-api:ManageConnections → webSocketApi ARN
        └── IAM: dynamodb:GetItem/Query → connectionsTable
```

### FFmpeg Multi-Output Command

> **IMPORTANT — Use two separate FFmpeg calls, NOT one combined command.**
>
> A single command with `-filter_complex '[0:v]split=2[v1][v2]'` consumes `[0:v]` entirely.
> After `-map '[v1]'` and `-map '[v2]'` are used, the thumbnail output has no unmapped video stream
> (no `-map` directive) → FFmpeg exits non-zero → Lambda writes `FAILED`, no S3 uploads.

**Call 1 — Multi-resolution video:**
```bash
/opt/bin/ffmpeg -i /tmp/input.mp4 \
  -filter_complex "[0:v]split=2[v1][v2];[v1]scale=-2:720[out1];[v2]scale=-2:480[out2]" \
  -map "[out1]" -c:v libx264 -crf 23 -an -y /tmp/720p.mp4 \
  -map "[out2]" -c:v libx264 -crf 23 -an -y /tmp/480p.mp4
```

> **CRITICAL — `scale=-2:720` vs `scale=1280:720`**:
> `scale=1280:720` forces a 16:9 output and **stretches portrait (9:16) videos into landscape**.
> `scale=-2:720` fixes the height at 720 and calculates width automatically (rounded to even number), preserving the original aspect ratio for both portrait and landscape inputs.
> Same logic applies to 480p: use `scale=-2:480`.
>
> **CRITICAL — `-filter_complex` vs `-vf`**:
> `-vf` and `-filter_complex` cannot coexist on the same stream. When using `-filter_complex` with `split`, all scaling must be inside the filter graph (as `[v1]scale=-2:720[out1]` etc.). Do NOT add `-vf` after `-map`.

**Call 2 — Thumbnail (use `-ss` as INPUT option for fast keyframe seek):**
```bash
/opt/bin/ffmpeg -ss 1 -i /tmp/input.mp4 \
  -vframes 1 -q:v 2 -y /tmp/thumbnail.jpg
```
> Note: Adjust `-crf` value to balance quality vs. file size. 23 is a reasonable default.
> `-ss` placed BEFORE `-i` uses fast keyframe seek; placed after is frame-accurate but slow.

### Vue WebSocket Client Logic

**Phase state machine** (replaces the single `uploading: boolean` from Phase 3):

```typescript
// VideoUploader.vue — phase state machine
type Phase = 'idle' | 'uploading' | 'waiting' | 'completed' | 'error';
const phase = ref<Phase>('idle');
const currentVideoId = ref('');
```

**Two-step UI pattern** (ensures async waiting is visually apparent):
1. Upload progress bar → S3 POST completes → transition to `waiting`
2. `waiting` displays: ✓ Upload complete row **+** spinner "Processing video on server…" simultaneously
3. WebSocket `COMPLETED` message arrives → transition to `completed`
4. `completed` displays: ✓ Upload complete row **+** ✓ Processing complete row

```typescript
// After S3 upload succeeds (httpStatus 204/200):
currentVideoId.value = videoId;
phase.value = 'waiting';          // ← show spinner; keep button disabled
openProcessingWs(videoId);        // ← open WS; does NOT block the UI

function openProcessingWs(videoId: string): void {
  const wsUrl = import.meta.env.VITE_WS_URL;
  if (!wsUrl) { phase.value = 'completed'; return; }  // fallback for dev

  const ws = new WebSocket(`${wsUrl}?videoId=${videoId}`);
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.status === 'COMPLETED') {
      phase.value = 'completed';  // ← spinner → ✓ tick
      ws.close();
    }
  };
  ws.onerror = () => { if (phase.value === 'waiting') phase.value = 'completed'; };
  ws.onclose = () => { if (phase.value === 'waiting') phase.value = 'completed'; };
}
```

- **Design Rationale / 設計理由**: Single `status` string with `statusClass` caused blue→green flash and no visible async gap. Phase state machine makes the server-side processing wait explicit and eliminates message overlap.
- **Fallback / 降級**: If `VITE_WS_URL` is not set (dev without WebSocket), `phase` jumps directly to `completed`.

- **Suggested Components / 建議組件**: AWS API Gateway WebSocket, AWS Lambda (connect/disconnect/videoProcessor), Amazon DynamoDB (connections table), Vue 3 WebSocket client.
- **Integration Notes / 整合備註**:
  - `webSocketStage.callbackUrl` must be passed to VideoProcessor Lambda as `WS_ENDPOINT` environment variable.
  - The Vue app needs `VITE_WS_URL` in its environment (injected at CDK deploy time via `BucketDeployment` environment config or build step).
- **Security Notes / 安全備註**:
  - WebSocket `$connect` should validate the `videoId` query parameter. In production, add a Lambda authorizer to verify a short-lived token.
  - `execute-api:ManageConnections` permission must be scoped to the specific WebSocket API ARN, not `*`.
- **Operational Notes / 維運備註**:
  - Monitor `CallbackURLErrors` metric on the WebSocket API — indicates failed `PostToConnection` calls.
  - Set Lambda ephemeral storage to 2048 MB in this phase (from 512 MB).
  - Log all `PostToConnection` attempts including `connectionId` and success/failure.

---

## 7. Testing & Acceptance Focus / 測試與驗收重點

- **Critical Test Focus / 關鍵測試重點**:
  1. Open the Vue app on a mobile browser, upload a file, and verify the WebSocket completion notification fires ("秒跳通知") within 5 seconds of Lambda finishing.
  2. Verify both `720p.mp4` and `480p.mp4` are present in the S3 public bucket after processing.
  3. Close the browser tab mid-processing — verify `$disconnect` fires and the `connectionId` is removed from DynamoDB.
  4. Check Lambda `/tmp` usage metrics: confirm no ephemeral storage overflow for a 200 MB input.

- **Negative Tests / 負向測試**:
  1. Simulate `GoneException` in `PostToConnection` — confirm Lambda does NOT fail/retry the SQS message.
  2. Open 10 WebSocket connections simultaneously (stress test) — confirm each receives only its own notification.
  3. Send a `$connect` request without a `videoId` parameter — Lambda must reject with `400`.
  4. Intentionally set FFmpeg to fail on 480p output — confirm 720p is still saved, `status: FAILED` is written, and the WebSocket push delivers the failure status.

- **Acceptance Signals / 驗收訊號**:
  - [ ] `cdk synth` succeeds with no warnings.
  - [ ] WebSocket notification received on mobile browser within 5s of Lambda completion.
  - [ ] Both `720p.mp4` and `480p.mp4` exist in the public S3 bucket after processing.
  - [ ] Portrait video (9:16) retains its original aspect ratio after processing — NOT stretched to 16:9 landscape.
  - [ ] Frontend video player displays in portrait phone layout (`aspect-ratio: 9/16`); resolution selector tabs (720p / 480p) switch playback source correctly.
  - [ ] Pre-signed URL expiry note visible below the player.
  - [ ] `$disconnect`: `connectionId` removed from DynamoDB `connections` table.
  - [ ] `GoneException` handled silently — no SQS message retry triggered.
  - [ ] Lambda ephemeral storage set to 2048 MB; no `/tmp` overflow for ≤ 200 MB inputs.
  - [ ] All 4 phases integrated: upload via Vue → S3 → SQS → Lambda (multi-res) → WebSocket push → Vue notification.

---

## 8. Traceability Notes / 可追溯性備註

- Source document: `.source/vedio_service_v1.md` — 第四階段
- Applied policy: `core-policies/cloud-cdk.md`
- Previous phase: `feature-library/vedio-service-step3/feature-prompt.md`
- End of roadmap: All 4 phases complete. System is production-ready per `.source/vedio_service_v1.md`.
