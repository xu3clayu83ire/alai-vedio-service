# Software Requirements Specification (SRS): Video Service — Phase 3 Upload API & Frontend

# 軟體需求規格書（SRS）：影片服務 — 第三階段 上傳 API 與前端介面

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: Define requirements for Phase 3 — introducing a user-facing frontend (Vue 3) and an API Gateway REST endpoint that generates pre-signed S3 POST URLs for secure, direct browser-to-S3 video uploads.
  定義第三階段需求：引入面向用戶的前端（Vue 3）與 API Gateway REST 端點，生成預簽名 S3 POST URL，供瀏覽器直接安全上傳影片至 S3。
- **Scope / 涵蓋範圍**: API Gateway REST (`GET /upload-url`), `GetUploadUrlLambda`, Pre-signed S3 POST URL (15-min expiry), `FrontendStack` (S3 website + CloudFront OAC), Vue 3 + Bootstrap 5 + Vite upload UI, CORS policy.
- **Audience / 讀者對象**: Product Owner, Architect, Frontend Engineer, Backend Engineer, QA, DevOps.

### 1.2 References (參考資料)

| Type / 類型  | File / 檔案                                                              | Purpose                               |
| :----------- | :----------------------------------------------------------------------- | :------------------------------------ |
| Business Input | `.source/vedio_service_v1.md`                                          | Phase 3 業務情境                      |
| Policy       | `core-policies/cloud-cdk.md`                                             | AWS CDK 標準                          |
| Feature Doc  | `feature-library/vedio-service-step3/feature-prompt.md`                 | 功能範圍與驗收訊號                    |
| Prerequisite SRS | `document/vedio-service-step2/SRS_vedio-service-step2.md`           | Phase 2 需求基準（前置依賴）          |

### 1.3 Revision History (版本修訂紀錄)

| Version | Date       | Author          | Summary                   |
| :------ | :--------- | :-------------- | :------------------------ |
| v0.1    | 2026-04-22 | Architect Prime | 初版草稿，依 feature-prompt v0.1 產出 |

---

## 2. Business Context / 業務背景

### 2.1 Problem Statement (問題陳述)

- **Phase 2 Gap**: Phase 1–2 required engineers to manually run `aws s3 cp` — not usable by end users. There is no browser interface and no secure upload mechanism that protects S3 bucket credentials.
  第一/二階段需工程師手動執行 `aws s3 cp`，無法供終端用戶使用，且無保護 S3 桶憑證的安全上傳機制。
- **Business Impact**: Without a frontend, the system cannot be demonstrated or used by non-technical stakeholders. Without pre-signed URLs, the backend S3 bucket would require public write access — a security risk.
  沒有前端無法向非技術利害關係人展示；沒有預簽名 URL，後端 S3 桶將需要公開寫入權限，產生安全風險。

### 2.2 Product Vision & Value (產品願景與價值)

- **Vision**: A clean, secure browser-based video upload UI that calls an API to obtain a time-limited upload token, then uploads directly to S3 — with a progress bar showing upload completion.
  簡潔、安全的瀏覽器影片上傳 UI：呼叫 API 取得有時限的上傳憑證，再直接上傳至 S3，並顯示進度條。
- **Value**: Eliminates CLI dependency, protects S3 credentials, enables browser-direct S3 upload without Lambda as a proxy (no Lambda timeout on large files).
  消除 CLI 依賴，保護 S3 憑證，讓瀏覽器直接上傳 S3（不透過 Lambda 代理，無大型檔案 Lambda 逾時問題）。

### 2.3 Stakeholders (利害關係人)

| Role           | Concern                                      | Success Criteria                                     |
| :------------- | :------------------------------------------- | :--------------------------------------------------- |
| End User       | Simple, reliable video upload UI             | File picker → progress bar → "Upload complete" message |
| Security Team  | No S3 credentials exposed in frontend        | Pre-signed URL expires in 15 min; no AWS keys in frontend code |
| DevOps         | Frontend deployed via CDK; no manual hosting | `cdk deploy FrontendStack` → CloudFront URL accessible |
| Phase 4 Team   | `videoId` returned to frontend for future WebSocket use | API returns `{ uploadUrl, fields, videoId }` |

---

## 3. Objectives & Success Metrics / 目標與成功指標

### 3.1 Business Objectives (業務目標)

- [x] **Goal 1**: Provide a browser-accessible video upload UI served via CloudFront.
- [x] **Goal 2**: Secure upload using API Gateway → pre-signed S3 POST URL (15-min expiry). No AWS credentials in frontend.
- [x] **Goal 3**: Upload progress bar rendered in browser during direct S3 multipart upload.
- [x] **Goal 4**: `videoId` returned to browser for Phase 4 WebSocket polling/notification.

### 3.2 Success Metrics (成功指標)

| Metric                            | Target                               | Measurement Method                      |
| :-------------------------------- | :----------------------------------- | :-------------------------------------- |
| Upload URL API response time      | < 2 seconds                          | API Gateway `IntegrationLatency` metric |
| Pre-signed URL expiry enforcement | 400 error after 15 min              | Manual test: use expired URL            |
| Direct S3 upload via frontend     | Progress bar reaches 100%            | Browser network tab + S3 object check  |
| CloudFront distribution           | Accessible over HTTPS                | `curl -I https://{cloudfront-domain}/` |
| API CORS enforcement              | Non-CloudFront origins rejected      | Browser preflight test                  |

---

## 4. Scope Definition / 範圍定義

### 4.1 In Scope (本次範圍)

1. `ApiStack`: API Gateway REST API with `GET /upload-url?filename=` resource.
2. `GetUploadUrlLambda`: Returns `{ uploadUrl, fields, videoId }` with 15-min expiry.
3. IAM: Lambda role with `s3:PutObject` scoped to `sourceBucket/uploads/*`.
4. CORS: API GW CORS restricted to CloudFront domain origin.
5. `FrontendStack`: S3 website bucket (private) + CloudFront distribution with OAC + 404→index.html for SPA routing.
6. Vue 3 app: file picker, XHR upload with `FormData`, progress bar, success/error display.
7. Vite build with `VITE_API_URL` env var injection.

### 4.2 Out of Scope (非本次範圍)

1. WebSocket real-time status notification — deferred to Phase 4.
2. Multi-resolution transcoding — deferred to Phase 4.
3. User authentication / Cognito — not in scope for MVP.
4. Video list / gallery page — not in scope for MVP.
5. Payment or subscription — not applicable.

---

## 5. User Personas & User Journeys / 使用者角色與旅程

### 5.1 User Persona (使用者角色)

- **Primary User**: "Alex" — a non-technical content creator who wants to upload video clips for processing. Uses Chrome/Firefox on desktop.
- **Secondary User**: DevOps Engineer — deploys frontend via CDK; validates CloudFront URL and CORS config.

### 5.2 End-to-End User Workflow (端到端使用流程)

1. **Alex opens** the CloudFront URL in their browser.
2. **Alex clicks** "Choose File" and selects a `.mp4` file.
3. **Alex clicks** "Upload".
4. **Frontend calls** `GET {VITE_API_URL}/upload-url?filename=myvideo.mp4`.
5. **API returns** `{ uploadUrl, fields, videoId }` (pre-signed POST URL).
6. **Frontend constructs** a `FormData` with all `fields` plus the selected file.
7. **Frontend POSTs** directly to `uploadUrl` (S3 endpoint).
8. **Progress bar** updates via `xhr.upload.onprogress`.
9. **On completion** (XHR status 204), frontend displays: "Upload complete. Video ID: {videoId}".
10. **Background**: S3 `ObjectCreated` triggers SQS → Lambda → DynamoDB (Phase 2 pipeline).

---

## 6. Functional Requirements / 功能需求

### 6.1 Feature List (功能清單)

| ID  | Requirement                          | Description                                                                 | Priority | Actor            |
| :-- | :----------------------------------- | :-------------------------------------------------------------------------- | :------- | :--------------- |
| F01 | API Gateway REST `GET /upload-url`  | Returns pre-signed S3 POST URL + `videoId` for frontend to upload directly | P0       | Frontend / User  |
| F02 | GetUploadUrlLambda                  | Generates `videoId` (UUID), creates pre-signed POST URL with 15-min expiry | P0       | Lambda           |
| F03 | IAM Least Privilege for Upload URL  | Lambda role: `s3:PutObject` scoped to `sourceBucket/uploads/*` only        | P0       | IAM / CDK        |
| F04 | CORS Policy on API Gateway          | Allow only CloudFront origin; reject all other origins                      | P0       | API Gateway      |
| F05 | FrontendStack: S3 + CloudFront OAC  | Private S3 bucket served via CloudFront with OAC; 404 → index.html (SPA)  | P0       | CDK              |
| F06 | Vue 3 File Upload UI                | File picker + XHR upload with FormData + progress bar + status display      | P0       | Frontend         |
| F07 | `VITE_API_URL` Env Var              | API URL injected at Vite build time; not hardcoded                          | P0       | Frontend / Build |
| F08 | Pre-signed URL expiry enforcement   | URL must expire after 15 minutes; POST with expired URL returns 400/403    | P0       | S3 / Security    |
| F09 | `videoId` returned to frontend      | API response includes `videoId` (UUID) for Phase 4 WebSocket use           | P0       | Lambda / API     |

### 6.2 Detailed Functional Specifications

#### F01–F02 / API Gateway + GetUploadUrlLambda

- **Endpoint**: `GET /upload-url?filename={filename}`
- **Response Body**:
  ```json
  {
    "uploadUrl": "https://s3.amazonaws.com/{bucket}",
    "fields": {
      "key": "uploads/{videoId}.mp4",
      "AWSAccessKeyId": "...",
      "Policy": "...",
      "Signature": "...",
      "x-amz-security-token": "...",
      "Content-Type": "video/mp4"
    },
    "videoId": "550e8400-e29b-41d4-a716-446655440000"
  }
  ```
- **Business Rules**:
  - `videoId` is a UUID v4 generated by the Lambda (not from the user).
  - `key` in `fields` must be scoped to `uploads/{videoId}.mp4` (prevents overwrite attacks).
  - `Content-Type` restricted to `video/mp4` in the policy.
  - Expiry = 900 seconds (15 minutes).

#### F04 / CORS Policy

- **Allowed Origin**: `https://{cloudfront-domain}` only (injected as env var `CLOUDFRONT_DOMAIN`).
- **Allowed Methods**: `GET, OPTIONS`.
- **Not allowed**: `*` wildcard origin in production.

#### F05 / FrontendStack

- **S3 Bucket**: Private (`BlockPublicAccess.BLOCK_ALL`). Static website files stored in S3.
- **CloudFront OAC**: Distribution uses Origin Access Control to grant read-only access to S3 without making S3 public.
- **Error Page**: `403/404` → `/index.html` (enables Vue Router SPA routing).
- **HTTPS**: `ViewerProtocolPolicy.REDIRECT_TO_HTTPS`.

#### F06 / Vue 3 Upload UI

- **Components**: Single-page app with: file input, upload button, progress bar (`<progress>` or Bootstrap), status text.
- **Upload Flow**: On form submit → `GET /upload-url` → construct `FormData` → `XHR.open("POST", uploadUrl)` → upload with `onprogress` callback.
- **Error Handling**: Show error message if API returns non-200, or if S3 POST returns non-204.

---

## 7. Data Requirements / 資料需求

### 7.1 API Contracts (API 契約)

| Endpoint              | Method | Query Params       | Response Fields               | Status Codes         |
| :-------------------- | :----- | :----------------- | :---------------------------- | :------------------- |
| `/upload-url`         | GET    | `filename` (string)| `uploadUrl, fields, videoId`  | 200 OK, 400 (missing param), 500 (S3 error) |

### 7.2 Data Classification (資料分類)

| Data Element     | Sensitivity | Location                       | Retention            |
| :--------------- | :---------- | :----------------------------- | :------------------- |
| Pre-signed URL   | Medium      | API response (transient)       | Expires after 15 min |
| `videoId` (UUID) | Low         | API response + S3 key prefix   | Used in S3 key name  |
| MP4 file content | User-owned  | S3 source bucket               | 1-day lifecycle (Phase 1 rule) |
| No PII           | —           | —                              | No PII stored        |

---

## 8. Non-Functional Requirements / 非功能需求

| Attribute          | Requirement                                              | Target               |
| :----------------- | :------------------------------------------------------- | :------------------- |
| Performance        | API `/upload-url` response < 2s                          | API GW latency < 2000ms |
| Security           | No AWS credentials in frontend code or browser           | Pre-signed URL pattern only |
| Security           | CORS blocks non-CloudFront origins                       | CloudFront domain only |
| Security           | Pre-signed URL scoped to `uploads/` prefix and `video/mp4` Content-Type | S3 policy conditions |
| Availability       | CloudFront distribution accessible 99.9%                | SLA from CloudFront  |
| Maintainability    | All infrastructure in CDK; no manual console config      | 100% IaC             |

---

## 9. Edge Cases, Failure Scenarios & Risks

### 9.1 Edge Cases (邊界情境)

- **Missing `filename` query param**: Lambda returns `400 Bad Request: filename is required`.
- **Large file (> 400 MB)**: S3 accepts via pre-signed POST (no Lambda proxy); Phase 2 Lambda handles the FFmpeg timeout separately.
- **Non-MP4 file selected**: Frontend validates extension before calling API; if bypass, S3 Policy rejects non-`video/mp4` Content-Type.
- **Expired pre-signed URL**: S3 returns `403 Forbidden`; frontend displays "Upload failed. Please try again."
- **CORS preflight from non-CloudFront origin**: API Gateway returns 403; CORS headers not set.

### 9.2 Key Risks (主要風險)

| Risk                                   | Impact                                 | Mitigation                                                  |
| :------------------------------------- | :------------------------------------- | :---------------------------------------------------------- |
| AWS credentials leaked in frontend     | S3 full-access compromise              | Pre-signed URL pattern; no credentials in Vue app code      |
| S3 CORS misconfiguration               | Browser upload fails with CORS error   | CDK sets S3 CORS policy; integration test verifies          |
| CloudFront OAC misconfigured           | 403 on all frontend requests           | CDK assertion + integration test verifying CloudFront URL   |
| Pre-signed URL key injection (`../../key`) | Path traversal to wrong S3 prefix   | Lambda validates `filename`; key always `uploads/{videoId}.mp4` |

---

## 10. Acceptance Criteria / 驗收標準

- [ ] `cdk deploy ApiStack FrontendStack` succeeds.
- [ ] `GET /upload-url?filename=test.mp4` returns `{ uploadUrl, fields, videoId }` with HTTP 200.
- [ ] Browser uploads `.mp4` directly to S3 via pre-signed POST URL; S3 object appears in `uploads/` prefix.
- [ ] Upload progress bar reaches 100% in browser.
- [ ] Pre-signed URL used after 15 min → S3 returns 403.
- [ ] `GET /upload-url` from non-CloudFront origin → CORS error in browser (API GW rejects).
- [ ] CloudFront URL accessible over HTTPS; returns Vue app `index.html`.
- [ ] `VITE_API_URL` is injected at build time; no hardcoded API URL in Vue source.

---

## 11. Traceability / 可追溯性

| SRS ID | Feature Prompt Section                   | SAD Reference      | Test Plan Reference |
| :----- | :--------------------------------------- | :----------------- | :------------------ |
| F01    | feature-prompt §1.1 (API Endpoint)       | SAD §4 (ApiStack)  | T01, T02            |
| F02    | feature-prompt §2.1 (Lambda logic)       | SAD §4.3 (Sequence)| T03, T04            |
| F03    | feature-prompt §4 (IAM)                  | SAD §8.1 (IAM)     | N01                 |
| F04    | feature-prompt §4 (CORS)                 | SAD §6 (CORS)      | T05, N02            |
| F05    | feature-prompt §3.1 (FrontendStack)      | SAD §5 (CDK)       | T06, T07            |
| F06    | feature-prompt §2.2 (Vue UI)             | SAD §7 (Frontend)  | T08, T09            |
| F07    | feature-prompt §3.2 (Vite env)           | SAD §7.3 (Vite)    | T10                 |
| F08    | feature-prompt §5 (Expiry edge case)     | SAD §8.2 (Security)| N03                 |
| F09    | feature-prompt §2.1 (videoId)            | SAD §4.3 (Sequence)| T04                 |
