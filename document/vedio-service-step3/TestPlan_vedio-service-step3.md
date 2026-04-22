# Test Plan: Video Service — Phase 3 Upload API & Frontend

# 測試計畫書：影片服務 — 第三階段 上傳 API 與前端介面

---

## 1. Test Document Overview / 測試文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 目的**: Validate that the Phase 3 upload API, pre-signed URL security, frontend deployment, browser upload flow, and CORS enforcement all function correctly.
  驗證第三階段上傳 API、預簽名 URL 安全性、前端部署、瀏覽器上傳流程與 CORS 執行機制。
- **Scope**: API GW `GET /upload-url`, GetUploadUrlLambda, pre-signed POST URL, S3 direct upload, CloudFront, Vue 3 app, CORS, `VITE_API_URL` injection, IAM scoping.
- **Audience**: QA, Frontend Engineer, Backend Engineer, DevOps, Architect.

### 1.2 References

| Type     | File                                                            |
| :------- | :-------------------------------------------------------------- |
| SRS      | `document/vedio-service-step3/SRS_vedio-service-step3.md`      |
| SAD      | `document/vedio-service-step3/SAD_vedio-service-step3.md`      |
| Feature  | `feature-library/vedio-service-step3/feature-prompt.md`        |

### 1.3 Revision History

| Version | Date       | Author          | Summary         |
| :------ | :--------- | :-------------- | :-------------- |
| v0.1    | 2026-04-22 | Architect Prime | 初版草稿        |

---

## 2. Test Objectives & Quality Gates / 測試目標與品質門檻

### 2.1 Test Objectives

1. Confirm `GET /upload-url?filename=test.mp4` returns `{ uploadUrl, fields, videoId }` with HTTP 200.
2. Confirm browser can upload `.mp4` directly to S3 using the pre-signed POST URL fields.
3. Confirm pre-signed URL expires after 15 minutes (S3 returns 403).
4. Confirm CORS blocks non-CloudFront origins.
5. Confirm CloudFront distribution serves the Vue 3 app over HTTPS.
6. Confirm `VITE_API_URL` is injected at build time; no hardcoded URL in dist bundle.

### 2.2 Entry Criteria (進場條件)

- [ ] Phase 1–2 passed all quality gates.
- [ ] `FrontendStack` and `ApiStack` CDK code written; `cdk synth` passes.
- [ ] Vite build configured with `VITE_API_URL` env var.
- [ ] AWS `dev` account with permissions for API GW, Lambda, S3, CloudFront.

### 2.3 Exit Criteria (離場條件)

- [ ] All P0 test cases passed.
- [ ] Browser upload flow completes end-to-end with progress bar and success message.
- [ ] Pre-signed URL expiry test confirms 403 after 15 min.
- [ ] CORS rejection test confirms non-CloudFront origin is blocked.
- [ ] No unresolved P0 defects.

### 2.4 Quality Gates (品質門檻)

| Gate                                  | Target                          | Evidence                              |
| :------------------------------------ | :------------------------------ | :------------------------------------ |
| CDK Synth (ApiStack + FrontendStack)  | 0 errors                        | `cdk synth` output                    |
| CDK Assertion Unit Tests              | 100% pass                       | `npm run test` CI output              |
| API `/upload-url` response            | HTTP 200 + correct JSON schema  | `curl` + JSON response validation     |
| Browser S3 upload (pre-signed POST)   | HTTP 204 from S3 + object exists| Browser network tab + S3 `ls`         |
| CloudFront HTTPS                      | HTTPS accessible; HTTP redirects | `curl -I` test                       |
| CORS enforcement                      | Non-CloudFront origin → blocked | Browser preflight test                |
| Pre-signed URL expiry                 | 403 after 15 min                | Manual delayed test                   |
| `VITE_API_URL` not hardcoded          | grep in dist bundle finds env var | `grep -r "execute-api" dist/`       |

---

## 3. Test Strategy / 測試策略

| Test Type           | Mandatory | Notes                                          |
| :------------------ | :-------- | :--------------------------------------------- |
| CDK Assertion       | Yes       | CI on every PR                                 |
| API Integration     | Yes       | `dev` environment required                     |
| Browser E2E         | Yes       | Manual test with Chrome/Firefox                |
| Security (CORS, expiry, IAM) | Yes | `curl` + manual browser test              |
| Frontend Build      | Yes       | Vite build verification + S3 sync              |

---

## 4. Requirement Coverage / 需求覆蓋

| SRS ID | Requirement                          | Test Case ID  | Level           | Status  |
| :----- | :----------------------------------- | :------------ | :-------------- | :------ |
| F01    | API GW `GET /upload-url`            | T01, T02      | Integration     | Planned |
| F02    | GetUploadUrlLambda response schema  | T03, T04      | Integration     | Planned |
| F03    | IAM `s3:PutObject` scope            | N01           | Security        | Planned |
| F04    | CORS (CloudFront origin only)       | T05, N02      | Security        | Planned |
| F05    | CloudFront OAC distribution         | T06, T07      | Integration     | Planned |
| F06    | Vue 3 upload UI (E2E)               | T08, T09      | Browser E2E     | Planned |
| F07    | `VITE_API_URL` injected at build    | T10           | Build           | Planned |
| F08    | Pre-signed URL expiry               | N03           | Security        | Planned |
| F09    | `videoId` in API response           | T04           | Integration     | Planned |

---

## 5. Test Design / 測試設計

### 5.1 Functional Test Cases

| ID   | Scenario                                       | Preconditions                                   | Input                                               | Steps                                                                                         | Expected Result                                                                 | Level       | Priority |
| :--- | :--------------------------------------------- | :---------------------------------------------- | :-------------------------------------------------- | :-------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ | :---------- | :------- |
| T01  | CDK assertion: API GW exists with `/upload-url` | `cdk synth` done                               | CDK template JSON                                   | Assert `AWS::ApiGateway::RestApi` resource; assert method `GET` on `/upload-url` resource    | Both assertions pass                                                            | CDK Assert  | P0       |
| T02  | CDK assertion: Lambda memory, timeout, env vars | `cdk synth` done                               | CDK template JSON                                   | Assert `MemorySize: 256`; assert `Timeout: 10`; assert env `SOURCE_BUCKET` present           | All assertions pass                                                             | CDK Assert  | P0       |
| T03  | API returns HTTP 200 with correct schema        | `ApiStack` deployed                             | `curl "https://{api-url}/upload-url?filename=t.mp4"` | Run curl; parse JSON response                                                               | HTTP 200; response has `uploadUrl`, `fields`, `videoId` (UUID v4)              | Integration | P0       |
| T04  | `videoId` is a UUID v4                          | T03 completed                                  | API response body                                   | Regex validate `videoId` format: `/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/` | Match | Integration | P0       |
| T05  | CORS allows CloudFront origin                   | `ApiStack` deployed                             | Preflight: `Origin: https://{cloudfront-domain}`    | `curl -X OPTIONS -H "Origin: https://{CF-domain}" {api-url}/upload-url`                     | Response: `Access-Control-Allow-Origin: https://{CF-domain}` header present     | Security    | P0       |
| T06  | CDK assertion: CloudFront OAC + error pages     | `cdk synth` done                               | CDK template JSON                                   | Assert `AWS::CloudFront::Distribution` has OAC; assert `ErrorResponse 404 → /index.html`    | Assertions pass                                                                 | CDK Assert  | P0       |
| T07  | CloudFront serves app over HTTPS                | `FrontendStack` deployed; `dist/` synced to S3  | `curl -I https://{CF-domain}/`                      | Run curl; check headers                                                                      | HTTP 200; `Content-Type: text/html`; `Strict-Transport-Security` header (CF)   | Integration | P0       |
| T08  | Browser E2E: file picker → upload → success     | Both stacks deployed; browser open              | `.mp4` test file (10 MB)                            | 1. Open `https://{CF-domain}`. 2. Pick file. 3. Click Upload. 4. Monitor progress bar.     | Progress bar reaches 100%; "Upload complete. Video ID: {uuid}" displayed; S3 object exists | Browser E2E | P0 |
| T09  | Browser upload triggers Phase 2 pipeline        | T08 completed                                  | DynamoDB scan by `videoId` from T08                 | `aws dynamodb get-item --key '{"videoId":{"S":"{uuid}"}}'`                                   | DynamoDB record: `status: COMPLETED`                                           | Integration | P0       |
| T10  | `VITE_API_URL` injected at build; not hardcoded | Vite build completed                           | `grep -r "execute-api" dist/`                       | Run grep in dist/ folder                                                                     | `grep` returns NO matches (env var substituted at build time to the actual URL, not hardcoded as string) | Build | P1 |

### 5.2 Negative & Security Tests

| ID   | Scenario                                         | Fault Type               | Expected Behavior                                                                             | Level       |
| :--- | :----------------------------------------------- | :----------------------- | :-------------------------------------------------------------------------------------------- | :---------- |
| N01  | Lambda IAM lacks `s3:PutObject` on `uploads/*`   | Permission fault         | `createPresignedPost` succeeds (it's IAM-bound at execution), but actual S3 upload fails 403 | Security    |
| N02  | CORS: request from `https://evil.example.com`    | CORS rejection           | API GW returns `403 Forbidden`; no `Access-Control-Allow-Origin` in response                | Security    |
| N03  | Use expired pre-signed URL (15+ min old)         | Expired URL security     | S3 returns `403 Forbidden` with `RequestExpired` error XML                                   | Security    |
| N04  | Upload non-MP4 file via pre-signed URL           | Content-Type enforcement | S3 policy rejects file; returns `400 Bad Request`                                            | Security    |
| N05  | `GET /upload-url` without `filename` param       | Input validation         | Lambda returns `HTTP 400 Bad Request: filename is required`                                  | Negative    |
| N06  | CloudFront origin via HTTP (not HTTPS)           | Protocol enforcement     | CloudFront redirects to HTTPS (301); no plain HTTP serving                                   | Security    |
| N07  | Access S3 frontend bucket directly (without CF)  | S3 public access blocked | S3 returns `403 AccessDenied`; bucket is not public                                          | Security    |

---

## 6. Test Execution Plan / 測試執行計畫

```
Step 1: CDK Assertion Unit Tests (CI)
  → npm run test
  → Validates: T01, T02, T06
  → Must pass before deployment

Step 2: Deploy FrontendStack
  → cdk deploy FrontendStack
  → Note CloudFront domain output

Step 3: Vite Build with VITE_API_URL
  → (ApiStack not yet deployed — use placeholder URL first for build test)
  → Deploy ApiStack with CloudFront domain in CORS config
  → Rebuild: VITE_API_URL={api-url} npm run build
  → aws s3 sync dist/ s3://{frontend-bucket}/ --delete
  → aws cloudfront create-invalidation --paths '/*'

Step 4: API Integration Tests (T03, T04, T05)
  → curl GET /upload-url?filename=test.mp4
  → Validate JSON response schema and videoId UUID
  → Test CORS preflight

Step 5: CloudFront HTTPS Test (T07)
  → curl -I https://{CF-domain}/
  → Confirm HTTP 200 + Content-Type

Step 6: Browser E2E Upload Test (T08, T09)
  → Open Chrome; open DevTools Network tab
  → Upload test-10mb.mp4 via UI
  → Verify progress bar + success message
  → Verify DynamoDB record COMPLETED

Step 7: Security Tests (N02, N03, N04, N05, N06, N07)
  → CORS rejection test with wrong origin
  → Expired URL test (wait 16 min after getting URL)
  → Non-MP4 upload attempt
  → Missing filename param test

Step 8: Collect Evidence and Close Quality Gates
```

---

## 7. Acceptance Criteria Summary / 驗收標準總覽

| # | Criterion                                                              | Evidence                              | Status |
| :-- | :------------------------------------------------------------------- | :------------------------------------ | :----- |
| 1   | CDK synth: ApiStack + FrontendStack pass                               | Terminal output                       | [ ]    |
| 2   | `GET /upload-url` → HTTP 200 `{ uploadUrl, fields, videoId }`         | `curl` JSON output                    | [ ]    |
| 3   | Browser upload via pre-signed POST → HTTP 204; S3 object created       | Browser network tab + S3 `ls`         | [ ]    |
| 4   | Progress bar reaches 100%; success message displayed                  | Browser UI screenshot                 | [ ]    |
| 5   | `videoId` from API response matches DDB record after processing       | DynamoDB `get-item` output            | [ ]    |
| 6   | Expired pre-signed URL (16 min) → S3 returns 403                      | S3 error response                     | [ ]    |
| 7   | Non-CloudFront CORS origin → API GW 403                               | `curl` response                       | [ ]    |
| 8   | CloudFront serves HTTPS; HTTP redirects to HTTPS                      | `curl -I` header check                | [ ]    |
| 9   | S3 frontend bucket not directly accessible (403)                      | Direct S3 URL returns 403             | [ ]    |
| 10  | `VITE_API_URL` not hardcoded in dist bundle                           | `grep` output in dist/                | [ ]    |

---

## 8. Traceability / 可追溯性

| Test Case ID | SRS ID | SAD Section            | Feature Prompt Section       |
| :----------- | :----- | :--------------------- | :--------------------------- |
| T01, T02     | F01, F02 | SAD §4.2 (ApiStack)  | feature-prompt §1.1, §2.1    |
| T03, T04     | F02, F09 | SAD §4.3 (Sequence)  | feature-prompt §2.1          |
| T05, N02     | F04    | SAD §6.2 (CORS)        | feature-prompt §4 (CORS)     |
| T06, T07     | F05    | SAD §4.2 (Frontend)    | feature-prompt §3.1          |
| T08, T09     | F06    | SAD §7 (Vue App)       | feature-prompt §2.2          |
| T10          | F07    | SAD §6.3 (Vite)        | feature-prompt §3.2          |
| N01          | F03    | SAD §8.2 (IAM)         | feature-prompt §4            |
| N03          | F08    | SAD §8.1 (Threat Model)| feature-prompt §5 (Expiry)   |
| N04          | F08    | SAD §8.1               | feature-prompt §5 (Content-Type) |
| N05          | F01    | SAD §6.1 (Contract)    | feature-prompt §5 (missing param) |
