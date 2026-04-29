# Feature Asset: Secure Upload API & Vue Frontend (Phase 3 — API Gateway + Frontend)

# 功能資產：安全上傳 API 與 Vue 前端（第三階段 — API Gateway + 前端）

> **參考政策 / Referenced Policies**: `core-policies/cloud-cdk.md`
> **來源文件 / Source Document**: `.source/vedio_service_v1.md` — 第三階段
> **前置階段 / Prerequisite**: `feature-library/vedio-service-step2/feature-prompt.md` 已完成且驗證通過

---

## 1. Feature Overview / 功能概述

### 1.1 Purpose (功能目的)

- **Business Goal / 業務目標**: Allow end users to securely upload video files directly to S3 from a browser without routing file bytes through the backend API. Provide a Vue-based frontend with an upload button and progress bar.
  讓使用者能從瀏覽器安全地直接上傳影片至 S3，無需將檔案位元組經過後端 API；並提供具備上傳按鈕與進度條的 Vue 前端。
- **Primary Value / 主要價值**: Pre-signed URLs eliminate API bandwidth costs and reduce backend load. CloudFront delivers the frontend globally with low latency.
  Pre-signed URL 消除 API 頻寬成本並降低後端負擔；CloudFront 為全球使用者低延遲交付前端。
- **Target Users / 目標使用者**: End users uploading video files via browser; engineers validating CORS and pre-signed URL expiry.

### 1.2 Scope (功能範圍)

- **In Scope / 本次範圍**:
  - `API Gateway (REST)` with a single `GET /upload-url` endpoint.
  - `GetUploadUrl Lambda` — returns a pre-signed multipart upload URL and a `videoId`.
  - `FrontendStack`: S3 static website bucket + CloudFront Distribution.
  - Vue 3 SPA with Bootstrap 5: file picker, upload progress bar (real, using `XMLHttpRequest` or `fetch` with progress), and status display (simulated polling in Phase 3; replaced by WebSocket in Phase 4).
- **Out of Scope / 非本次範圍**:
  - WebSocket real-time push — deferred to Phase 4.
  - Authentication (Cognito/JWT) — not required for Phase 3; can be added later.
  - Multi-resolution transcoding — deferred to Phase 4.
- **Dependencies / 相依條件**:
  - Phase 1 source bucket and Phase 2 SQS pipeline must be operational so that uploads trigger processing automatically.

---

## 2. User Scenarios / 使用情境

### 2.1 Primary Scenario (主要情境)

1. **Trigger / 觸發條件**: User opens the Vue app in a browser, selects a `.mp4` file, and clicks "Upload".
2. **Main Flow / 主流程**:
   a. Vue app calls `GET /upload-url?filename=my-video.mp4` on API Gateway.
   b. API Gateway invokes `GetUploadUrl Lambda`, which calls S3 `createPresignedPost` and returns `{ uploadUrl, fields, videoId }`.
   c. Vue app submits a `multipart/form-data` POST directly to S3 using the pre-signed post data.
   d. XHR `progress` events drive the frontend progress bar from 0% to 100%.
   e. On upload completion, Vue displays "Upload complete — processing in background."
3. **Result / 預期結果**: File appears in the S3 source bucket. SQS event notification fires automatically (Phase 2 pipeline). User sees a success message.

### 2.2 Alternative Scenarios (替代情境)

- **Alternative Scenario 1**: User uploads a file larger than 30 MB — the frontend must reject it immediately with an error message before calling the API. The backend S3 `content-length-range` condition also enforces 30 MB as a hard server-side limit.
- **Alternative Scenario 2**: User cancels the upload mid-way — Vue aborts the XHR; the partially uploaded multipart parts expire automatically (S3 lifecycle rule for incomplete multipart uploads).

### 2.3 Failure Scenarios (失敗情境)

- **Failure Scenario 1 / 失敗情境 1**: Pre-signed URL has expired (default: 15 minutes) when the user finally submits — S3 returns `403 Forbidden`. Vue must catch this and prompt the user to retry.
- **Failure Scenario 2 / 失敗情境 2**: CORS misconfiguration on the S3 source bucket — browser receives a CORS error on the direct-to-S3 upload. Must configure `cors` on the source bucket in CDK.

---

## 3. Input, Output & Data / 輸入、輸出與資料

### 3.1 Inputs (輸入)

| Field / 欄位    | Required / 是否必填 | Format / 格式   | Validation / 驗證規則                              | Notes / 備註                              |
| :-------------- | :------------------ | :-------------- | :------------------------------------------------- | :---------------------------------------- |
| `filename`      | Yes (query param)   | String          | Must end with `.mp4`; max 255 chars                | Used to construct the S3 key              |
| File (browser)  | Yes                 | Binary (mp4)    | Client-side: max **30 MB** (JS validation); server-side: S3 `content-length-range` also enforces 30 MB hard limit; type must be `video/mp4` | Not sent through API; sent directly to S3 |

### 3.2 Outputs (輸出)

| Output / 輸出項目     | Type / 型別 | Meaning / 說明                                     | Notes / 備註                                  |
| :-------------------- | :---------- | :------------------------------------------------- | :-------------------------------------------- |
| `uploadUrl`           | String      | Pre-signed S3 POST URL                             | Expires in 15 minutes                         |
| `fields`              | Object      | Required form fields for the pre-signed POST       | Must be included in multipart form submission |
| `videoId`             | String      | UUID identifying this video in DynamoDB            | Frontend stores this for status polling (Phase 3) or WebSocket (Phase 4) |
| CloudFront URL        | String      | Public URL of the Vue frontend                     | Output from `cdk deploy`                      |

### 3.3 Core Data Entities (核心資料實體)

| Entity / 實體          | Purpose / 用途                                    | Sensitive Data / 敏感資料 | Notes / 備註                               |
| :--------------------- | :------------------------------------------------ | :------------------------ | :----------------------------------------- |
| API Gateway REST       | Exposes `GET /upload-url` to the frontend         | No                        | Enable CORS on this endpoint               |
| GetUploadUrl Lambda    | Generates pre-signed S3 POST URL + videoId        | No                        | Does NOT process video bytes               |
| S3 Frontend Bucket     | Hosts the built Vue SPA (static files)            | No                        | Block public access; serve only via CloudFront |
| CloudFront Distribution| CDN for the frontend; enforces HTTPS              | No                        | OAC (Origin Access Control) for S3 origin |

---

## 4. Business Rules / 業務規則

- **Rule 1**: Pre-signed URL **MUST NOT** be generated server-side with credentials embedded in the URL beyond what AWS SDK handles. Use the Lambda execution role with scoped `s3:PutObject` permission to generate the URL.
  Pre-signed URL **必須**由具備適當 IAM 角色的 Lambda 生成，不得在 URL 中硬編碼任何憑證。
- **Rule 2**: Pre-signed URL expiry = **15 minutes**. Frontend must display a countdown or regenerate the URL if the user delays.
- **Rule 3**: S3 source bucket CORS must allow only the CloudFront domain (not `*`) in production.
  S3 Source Bucket 的 CORS 設定在生產環境中必須限制為 CloudFront 網域，不得使用萬用字元 `*`。
- **Rule 4**: API Gateway must have CORS enabled and return the `Access-Control-Allow-Origin` header matching the CloudFront domain.
- **Rule 5**: S3 source bucket must have a lifecycle rule for **aborting incomplete multipart uploads** after 1 day to prevent orphan storage costs.
- **Rule 6**: File size limit is **30 MB**, enforced at **two layers**:
  1. **Frontend (first layer)**: `onFileChange` rejects files exceeding 30 MB with an immediate error — user never sees a failed upload.
  2. **Backend (second layer)**: `GetUploadUrl Lambda` sets `content-length-range: [1, 31457280]` in the S3 pre-signed POST conditions — even if the frontend check is bypassed, S3 returns `400 EntityTooLarge`.
  兩層防護：前端 JS 立即拒絕，後端 S3 `content-length-range` 條件作為最終防線。
- **Validation Rules**: `GetUploadUrl Lambda` must reject filenames containing path traversal characters (`../`, `./`) and only accept alphanumeric characters, hyphens, underscores, and `.mp4` extension.
- **Permission Rules**: `GetUploadUrl Lambda` role: `s3:PutObject` on `sourceBucket/uploads/*` only.

---

## 5. Edge Cases & Risks / 邊界情境與風險

- **Edge Case 1**: User uploads from a mobile browser — ensure the Vue file input uses `accept="video/mp4"` and the progress bar renders correctly on mobile viewports.
- **Edge Case 2**: CloudFront caches the API Gateway response — API Gateway must return `Cache-Control: no-cache` on the `/upload-url` endpoint to prevent stale pre-signed URLs.
- **Risk 1 / 風險 1**: **CORS Error on direct-to-S3 upload** — the most common issue when first connecting the frontend. Ensure the S3 CORS config includes `AllowedMethods: [POST, PUT]`, `AllowedOrigins: [CloudFront domain]`, `AllowedHeaders: [*]`, and `ExposeHeaders: [ETag]`.
  **直傳 S3 的 CORS 錯誤** — 前後端初次串接時最常見的問題。必須在 CDK 中明確設定 S3 CORS 規則。
- **Risk 2 / 風險 2**: **Pre-signed URL time skew** — Lambda system clock drift vs. client browser clock can cause `RequestTimeTooSkewed` errors. Mitigate by generating the URL close to when the client will use it (i.e., on button click, not on page load).

---

## 6. Architecture & Implementation Notes / 架構與實作備註

### CDK Stack Design (New Additions)

```
StorageStack (extended)
  └── sourceBucket — ADD: CORS config (Phase 3 requirement)
  └── sourceBucket — ADD: AbortIncompleteMultipartUpload lifecycle rule (1 day)
  └── publicBucket — ADD: lifecycle rule (expiration: 1 day; abortIncompleteMultipartUploadAfter: 1 day)

FrontendStack (NEW)
  └── frontendBucket (S3, block public access)
  └── distribution (CloudFront, OAC → frontendBucket)
        ├── defaultRootObject: "index.html"
        └── errorResponses: 404 → /index.html (SPA routing)

BackendStack (extended)
  └── restApi (API Gateway REST)
        ├── GET /upload-url → getUploadUrlFn
        └── CORS: allowOrigins: [distribution.distributionDomainName]
  └── getUploadUrlFn (Lambda)
        ├── runtime: Runtime.NODEJS_18_X
        ├── memorySize: 256
        ├── timeout: Duration.seconds(10)
        └── IAM: s3:PutObject → sourceBucket/uploads/*
```

### Vue Frontend Structure

```
/frontend
  ├── src/
  │   ├── App.vue           # Root; contains upload form
  │   ├── components/
  │   │   └── VideoUploader.vue  # File picker + progress bar
  │   └── api/
  │       └── upload.ts     # GET /upload-url + XHR multipart upload
  ├── public/index.html
  └── vite.config.ts        # Build tool: Vite
```

- **Suggested Components / 建議組件**: AWS API Gateway REST, AWS Lambda, Amazon S3 (frontend + source), Amazon CloudFront, Vue 3, Bootstrap 5, Vite.
- **Integration Notes / 整合備註**:
  - API Gateway URL must be injected into the Vue build as an environment variable (`VITE_API_URL`).
  - The Vue build output is deployed to the `frontendBucket` using `BucketDeployment` CDK construct after `cdk deploy`.
- **Security Notes / 安全備註**:
  - Use CloudFront OAC (not legacy OAI) for S3 origin access.
  - API Gateway: enable AWS WAF in production to rate-limit `/upload-url` endpoint.
  - Never expose AWS credentials in the frontend bundle.
- **Operational Notes / 維運備註**:
  - Enable CloudFront access logs to S3.
  - API Gateway: enable execution logging (INFO level) in non-prod environments.

---

## 7. Testing & Acceptance Focus / 測試與驗收重點

- **Critical Test Focus / 關鍵測試重點**:
  1. Open the Vue app via the CloudFront URL and upload a 10 MB `.mp4` — confirm the file appears in the S3 source bucket.
  2. Confirm the upload progress bar reaches 100%.
  3. After upload, confirm the Phase 2 SQS pipeline triggers and a DynamoDB record is created.
  4. Test from both desktop and mobile browsers.

- **Negative Tests / 負向測試**:
  1. Attempt to upload a `.txt` file — Vue must reject it client-side (accept="video/mp4").
  2. Wait 16 minutes after requesting the pre-signed URL, then submit — S3 returns `403`; Vue must handle gracefully.
  3. Open dev tools, modify `Access-Control-Allow-Origin` header — confirm S3 still rejects cross-origin requests from disallowed origins.
  4. Call `GET /upload-url` with a filename containing `../` — Lambda must return `400 Bad Request`.

- **Acceptance Signals / 驗收訊號**:
  - [ ] `cdk synth` succeeds with no warnings.
  - [ ] Vue app loads at CloudFront URL via HTTPS.
  - [ ] File upload completes: file in S3 source bucket, DynamoDB record created (via Phase 2 pipeline).
  - [ ] No CORS errors in browser console during the upload flow.
  - [ ] Pre-signed URL expiry enforced: upload rejected after 15 minutes.
  - [ ] Mobile browser: upload and progress bar work correctly.

---

## 8. Traceability Notes / 可追溯性備註

- Source document: `.source/vedio_service_v1.md` — 第三階段
- Applied policy: `core-policies/cloud-cdk.md`
- Previous phase: `feature-library/vedio-service-step2/feature-prompt.md`
- Next phase: `feature-library/vedio-service-step4/feature-prompt.md` (WebSocket real-time push + multi-resolution)
