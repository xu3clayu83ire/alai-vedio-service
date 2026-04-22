# Test Plan: Video Service — Phase 1 MVP

# 測試計畫書：影片服務 — 第一階段 MVP

---

## 1. Test Document Overview / 測試文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: This test plan validates that all Phase 1 functional and non-functional requirements are met: FFmpeg executes correctly in Lambda, S3 permissions are correctly scoped, CDK infrastructure deploys successfully, and every invocation is observable via CloudWatch.
  本測試計畫驗證第一階段所有功能與非功能需求：FFmpeg 在 Lambda 中正確執行、S3 權限正確設定、CDK 基礎設施成功部署，以及每次呼叫可透過 CloudWatch 觀測。
- **Scope / 測試範圍**: CDK stack deployment (`cdk synth` + `cdk deploy`), Lambda invocation (happy path, error cases, edge cases), S3 bucket configuration, IAM policy validation, FFmpeg Layer path verification, CloudWatch log emission.
- **Audience / 讀者對象**: QA, Backend Engineer, DevOps, Architect.

### 1.2 References (參考資料)

| Type / 類型  | File or Source / 檔案或來源                                              | Purpose / 用途                     |
| :----------- | :----------------------------------------------------------------------- | :--------------------------------- |
| SRS          | `document/vedio-service-step1/SRS_vedio-service-step1.md`               | 需求 ID 對應與驗收標準             |
| SAD          | `document/vedio-service-step1/SAD_vedio-service-step1.md`               | 架構邊界與整合測試範圍             |
| Feature Doc  | `feature-library/vedio-service-step1/feature-prompt.md`                 | 業務情境、邊界案例與驗收訊號       |
| Policy       | `core-policies/cloud-cdk.md`                                             | CDK 基礎設施測試標準（assertions） |

### 1.3 Revision History (版本修訂紀錄)

| Version / 版本 | Date / 日期 | Author / 作者   | Summary / 修訂摘要                   |
| :------------- | :---------- | :-------------- | :----------------------------------- |
| v0.1           | 2026-04-22  | Architect Prime | 初版草稿，依 SRS v0.1 與 SAD v0.1 產出 |

---

## 2. Test Objectives & Quality Gates / 測試目標與品質門檻

### 2.1 Test Objectives (測試目標)

1. Prove that the `VideoProcessor Lambda` correctly executes FFmpeg and produces a `thumbnail.jpg` in the S3 public bucket for valid `.mp4` inputs.
   證明 `VideoProcessor Lambda` 正確執行 FFmpeg 並在 S3 公共桶中產出 `thumbnail.jpg`（對有效 `.mp4` 輸入）。
2. Validate that the IAM execution role enforces least privilege — `AccessDenied` occurs as expected when permissions are removed.
   驗證 IAM 執行角色執行最小權限 — 移除權限時預期出現 `AccessDenied`。
3. Confirm that CDK infrastructure (S3 buckets, lifecycle rules, Lambda config) is correctly provisioned and verifiable via CDK assertions.
   確認 CDK 基礎設施（S3 桶、生命週期規則、Lambda 配置）正確佈建，並可透過 CDK assertions 驗證。
4. Verify that every Lambda invocation produces a structured JSON log entry in CloudWatch.
   驗證每次 Lambda 呼叫都在 CloudWatch 中產出結構化 JSON 日誌。

### 2.2 Entry Criteria (進場條件)

- [ ] SRS v0.1 is available and reviewed.
- [ ] SAD v0.1 is available and reviewed.
- [ ] CDK project is initialized; `cdk synth` has been run at least once without build errors.
- [ ] FFmpeg binary for Amazon Linux 2 is present at `layers/ffmpeg/bin/ffmpeg`.
- [ ] AWS test account credentials are configured with permissions to deploy Lambda, S3, IAM, and CloudWatch.
- [ ] Test `.mp4` files of various sizes (< 1 MB for unit test mocks, ~10 MB for integration tests) are available.

### 2.3 Exit Criteria (離場條件)

- [ ] All P0 test cases have passed.
- [ ] No unresolved blocker or critical defects remain.
- [ ] Requirement coverage matrix is complete (100% P0 coverage).
- [ ] CDK assertion unit tests pass in CI.
- [ ] Lambda duration < 30s for 10 MB `.mp4` confirmed by CloudWatch metric.

### 2.4 Quality Gates (品質門檻)

| Gate / 門檻                          | Target / 目標值                          | Evidence / 驗證證據                                 |
| :----------------------------------- | :--------------------------------------- | :-------------------------------------------------- |
| CDK Synth                            | 0 errors, 0 warnings                     | `cdk synth` terminal output                         |
| CDK Assertion Unit Tests             | 100% pass                                | `npm run test` output in CI                         |
| P0 Functional Test Cases             | 100% pass                                | Manual test report + CloudWatch logs                |
| Lambda Duration (10 MB input)        | < 30 seconds                             | CloudWatch `Duration` metric for test invocation    |
| Thumbnail Present (P0)               | 100% of happy-path invocations           | S3 `aws s3 ls` check post-invocation                |
| Structured Log Present               | 100% of invocations (success + failure)  | CloudWatch Logs Insights query result               |
| IAM AccessDenied on permission removal | Confirmed AccessDenied error logged   | CloudWatch error log + S3 access denied event       |
| FFmpeg Path Verified                 | `/opt/bin/ffmpeg` accessible in Lambda   | Test invocation returning `ffmpeg version` in logs  |

---

## 3. Test Strategy / 測試策略

### 3.1 Testing Scope by Level (依測試層級定義範圍)

- **CDK Assertion Tests (IaC Unit Tests)**: Validate S3 bucket properties (encryption, public access, lifecycle), Lambda configuration (memory, timeout, environment vars, layer), and IAM role resource scoping. Run with `npm run test` (Jest + `aws-cdk-lib/assertions`).
  驗證 S3 桶屬性（加密、公共存取、生命週期）、Lambda 配置（記憶體、逾時、環境變數、Layer）及 IAM 角色資源範圍。

- **Integration Tests (Deployed)**: Invoke the Lambda against real AWS resources (deployed to `dev` environment). Validate end-to-end data flow from S3 source → FFmpeg → S3 public bucket.
  對部署至 `dev` 環境的真實 AWS 資源呼叫 Lambda，驗證端到端資料流。

- **Negative Tests (Deployed)**: Invoke Lambda with invalid inputs, missing permissions, or corrupted files to verify error handling and structured logging.
  以無效輸入、缺少權限或損壞檔案呼叫 Lambda，驗證錯誤處理與結構化日誌。

- **Manual Exploratory Tests**: Verify CloudWatch log content, S3 object metadata, and Lambda execution duration via the AWS Console.
  透過 AWS Console 驗證 CloudWatch 日誌內容、S3 物件 metadata 與 Lambda 執行時間。

### 3.2 Test Types (測試類型)

| Test Type / 類型       | Purpose / 目的                                          | Mandatory / 是否必做 | Notes / 備註                                      |
| :--------------------- | :------------------------------------------------------ | :------------------- | :------------------------------------------------ |
| CDK Assertion (Unit)   | Validate infrastructure config without deploying        | Yes                  | Run in CI on every PR                             |
| Functional Integration | Validate happy-path end-to-end flow                     | Yes                  | Requires `dev` environment deployed               |
| Negative               | Validate error inputs, permission removal, file errors  | Yes                  | Requires `dev` environment deployed               |
| Security               | Validate IAM role scoping, no public S3 access          | Yes                  | CDK assertion + AWS Console check                 |
| Performance            | Validate Lambda duration < 30s for 10 MB input          | Yes (Phase 1 gate)  | CloudWatch `Duration` metric                      |
| Resilience             | N/A in Phase 1 (no retry/SQS logic yet)                 | No                   | Deferred to Phase 2                               |

### 3.3 Test Prioritization (測試優先順序)

- **P0 (Must Pass)**: FFmpeg Layer accessible, thumbnail produced, CDK synth passes, structured logs emitted, IAM least privilege confirmed.
- **P1 (Should Pass)**: CDK assertion unit tests for all resource properties, Lambda duration < 30s, error cases returning structured JSON.
- **P2 (Nice to Have)**: Edge cases (very large files, very short videos), CloudWatch alarm verification.

---

## 4. Requirement Coverage & Traceability / 需求覆蓋與追蹤

### 4.1 Requirement Coverage Matrix (需求覆蓋矩陣)

| Requirement ID | Requirement Summary / 需求摘要                          | Test Case ID         | Level / 測試層級          | Status / 狀態 |
| :------------- | :------------------------------------------------------ | :------------------- | :------------------------ | :------------ |
| F01            | S3 Source Bucket with lifecycle rule                    | T01, T08             | CDK Assertion             | Planned       |
| F02            | S3 Public Bucket, IAM-only access                       | T02, T07             | CDK Assertion             | Planned       |
| F03            | FFmpeg Lambda Layer at `/opt/bin/ffmpeg`                | T03, N01             | Integration + Negative    | Planned       |
| F04            | VideoProcessor Lambda — thumbnail extraction            | T04, T05, T06        | Integration               | Planned       |
| F05            | Least-privilege IAM Role                                | T07, N02             | Security + Negative       | Planned       |
| F06            | Structured CloudWatch logging                           | T09                  | Integration               | Planned       |
| F07            | Manual test invoke script                               | T04                  | Integration (manual)      | Planned       |
| F08            | CDK Unit Tests (Assertions)                             | T01, T02, T08, T10   | CDK Assertion             | Planned       |

### 4.2 Risk-Based Coverage (風險導向覆蓋)

| Risk Area / 風險區域             | Potential Failure / 潛在失敗                    | Test Approach / 測試策略                        | Owner / 負責角色 |
| :------------------------------- | :---------------------------------------------- | :---------------------------------------------- | :--------------- |
| FFmpeg Layer path mismatch       | Every invocation fails with `ENOENT`            | T03: Invoke Lambda with test event, check logs  | Backend Engineer |
| Lambda architecture mismatch     | `Exec format error` on FFmpeg execution         | T03: Verify `ffmpeg --version` in test output   | Backend Engineer |
| IAM AccessDenied                 | Lambda cannot read source or write to public    | T07, N02: Permission removal test               | QA / DevOps      |
| S3 lifecycle rule missing        | Storage cost accumulation over time             | T08: CDK assertion for lifecycle rule existence | DevOps           |
| Lambda duration > 30s            | Phase 1 performance gate not met                | T05: Time 10 MB invocation via CloudWatch       | Backend Engineer |

---

## 5. Test Design / 測試設計

### 5.1 Functional Test Cases (功能測試案例)

| ID   | Scenario / 測試場景                                     | Preconditions / 前置條件                                        | Input / 輸入                                        | Steps / 步驟摘要                                                                                          | Expected Result / 預期結果                                                             | Level / 層級    | Priority |
| :--- | :------------------------------------------------------ | :-------------------------------------------------------------- | :-------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------- | :-------------- | :------- |
| T01  | Source bucket encryption & lifecycle                    | `cdk synth` or `cdk deploy` completed                           | CDK template JSON                                   | Run CDK assertion: assert `BucketEncryption: S3_MANAGED`; assert lifecycle rule `ExpirationInDays: 1`     | Both assertions pass with no error                                                     | CDK Assertion   | P0       |
| T02  | Public bucket public access blocked                     | `cdk synth` or `cdk deploy` completed                           | CDK template JSON                                   | Run CDK assertion: assert `BlockPublicAccess.BLOCK_ALL` on public bucket                                   | Assertion passes                                                                       | CDK Assertion   | P0       |
| T03  | FFmpeg Layer path accessible                            | `cdk deploy BackendStack` completed                             | Test event: `{ action: "ffmpeg_version_check" }` (custom) | Invoke Lambda with test event that runs `exec("/opt/bin/ffmpeg -version")`, log output               | CloudWatch log contains `ffmpeg version` string; exit code 0                          | Integration     | P0       |
| T04  | Happy path: 10 MB MP4 → thumbnail                       | Source bucket contains `uploads/test-10mb.mp4`                  | `{ s3Bucket: "...", s3Key: "uploads/test-10mb.mp4" }` | 1. Run `scripts/test-invoke.sh`. 2. Wait for Lambda completion. 3. Check S3 public bucket for thumbnail. | `thumbnail.jpg` present in `thumbnails/` prefix; Lambda returns `{ status: "OK" }`    | Integration     | P0       |
| T05  | Lambda duration < 30s for 10 MB MP4                    | T04 completed                                                   | Same as T04                                         | Check CloudWatch `Duration` metric for the T04 invocation                                                 | `Duration < 30,000 ms`                                                                 | Performance     | P0       |
| T06  | Happy path: small MP4 (< 1 MB) → thumbnail             | Source bucket contains `uploads/test-small.mp4`                 | `{ s3Key: "uploads/test-small.mp4" }`               | Invoke Lambda; check result                                                                               | `thumbnail.jpg` produced; `status: "OK"`                                               | Integration     | P1       |
| T07  | IAM: Lambda cannot access wrong bucket prefix           | `dev` environment deployed                                      | Valid event with key `secret/test.mp4` (outside grant) | Invoke Lambda with key outside the IAM-granted prefix `uploads/*`                                        | CloudWatch log shows `AccessDenied`; Lambda returns `{ status: "FAILED", error: "..." }` | Security      | P0       |
| T08  | CDK assertion: Lambda memory = 2048 MB, timeout = 3 min | `cdk synth` completed                                           | CDK template JSON                                   | Assert `MemorySize: 2048`; assert `Timeout: 180` (seconds)                                                | Both CDK assertions pass                                                               | CDK Assertion   | P0       |
| T09  | Structured JSON log for every invocation                | T04 completed                                                   | CloudWatch Logs                                     | Query CloudWatch Logs Insights: `fields @message | filter @message like /status/`                         | Every T04 invocation has a structured log with `videoId`, `status`, `durationMs` fields | Integration    | P0       |
| T10  | CDK assertion: FFmpeg Layer attached to Lambda           | `cdk synth` completed                                           | CDK template JSON                                   | Assert that Lambda `Layers` property contains the FFmpeg LayerVersion ARN                                 | Assertion passes                                                                       | CDK Assertion   | P0       |

### 5.2 Negative & Edge Case Tests (異常與邊界測試)

| ID   | Scenario / 場景                                  | Fault Type / 類型              | Expected Behavior / 預期行為                                                         | Automation / 自動化 |
| :--- | :----------------------------------------------- | :----------------------------- | :----------------------------------------------------------------------------------- | :------------------ |
| N01  | Invoke Lambda without FFmpeg Layer attached       | Configuration fault (simulated) | Lambda throws `ENOENT` on ffmpeg exec; CloudWatch log shows error; status `FAILED`  | No (manual)         |
| N02  | Remove `s3:GetObject` from IAM role (temp)        | Permission fault (simulated)   | Lambda throws `AccessDenied` on S3 GetObject; log shows `FAILED`; no crash          | No (manual)         |
| N03  | Invalid `s3Key` — no `.mp4` extension             | Input validation fault         | Lambda returns `{ status: "FAILED", error: "Invalid input" }` without S3 call       | Yes (unit test)     |
| N04  | Empty `s3Key` in event                            | Input validation fault         | Lambda returns `{ status: "FAILED", error: "s3Key is required" }` immediately       | Yes (unit test)     |
| N05  | `s3Key` with path traversal (`../test.mp4`)       | Security input validation      | Lambda returns `400 FAILED` before any S3 call; logs the rejected key               | Yes (unit test)     |
| N06  | Non-existent S3 key (`uploads/ghost.mp4`)         | S3 NoSuchKey                   | Lambda catches `NoSuchKey`, logs `{ status: "FAILED", error: "NoSuchKey" }`, no crash | Yes (integration) |
| N07  | Zero-byte `.mp4` file                             | FFmpeg processing fault        | FFmpeg returns non-zero exit; Lambda logs `FAILED`; no crash                        | Yes (integration)   |
| N08  | Source file > 400 MB (soft limit)                 | Input size validation          | Lambda detects oversized file before download via S3 `HeadObject`; returns `FAILED` | Yes (integration)   |

### 5.3 Resilience & Recovery Tests (韌性與恢復測試)

| ID   | Scenario / 場景                      | Trigger / 觸發條件                   | Expected Recovery / 預期恢復                             | Evidence / 驗證依據             |
| :--- | :----------------------------------- | :----------------------------------- | :------------------------------------------------------- | :------------------------------ |
| R01  | Lambda forced timeout (timeout = 5s) | Temporarily set Lambda timeout to 5s | Lambda is killed; invocation marked as error by Lambda service; no silent failure | CloudWatch error metric + log  |
| R02  | `/tmp` space simulation (future)     | N/A in Phase 1 (manual test only)    | Lambda logs `No space left on device` if triggered       | CloudWatch log                  |

### 5.4 Security Test Scenarios (安全測試情境)

- **IAM Least Privilege Verification**: Manually verify in AWS Console that the Lambda execution role has exactly 2 custom S3 statements — no wildcard resources, no extra actions. (T07)
  在 AWS Console 手動驗證 Lambda 執行角色恰好有 2 個自訂 S3 語句，無萬用字元資源，無多餘操作。
- **Bucket Public Access Block**: AWS Console → S3 → Source Bucket → Permissions tab → confirm `Block all public access` is ON. Repeat for public bucket. (T02)
  AWS Console 確認兩個 S3 桶的「封鎖所有公開存取」已啟用。
- **No Hardcoded Credentials**: Code review — confirm no AWS access key ID or secret in Lambda handler code, `package.json`, or Layer. (Code Review)
  程式碼審查：確認 Lambda handler 程式碼、`package.json` 或 Layer 中無 AWS 存取金鑰。
- **Input Injection Prevention**: N05 — path traversal in `s3Key` is rejected before S3 call. (N05)
  路徑穿越注入在 S3 呼叫前被拒絕。
- **Encryption at Rest**: CDK assertion — both buckets use `S3_MANAGED` encryption. (T01, T02)
  CDK assertion 確認兩個桶使用 `S3_MANAGED` 靜態加密。

---

## 6. Test Data Management / 測試資料管理

### 6.1 Test Data Sets (測試資料集)

| Data Set / 資料集         | Content / 內容                    | Size / 大小  | Usage / 用途             | Source / 來源            |
| :------------------------ | :-------------------------------- | :----------- | :----------------------- | :----------------------- |
| `test-10mb.mp4`           | Valid MP4, H.264, 1920x1080, 30s  | ~10 MB       | T04, T05 (happy path)    | Engineering-generated    |
| `test-small.mp4`          | Valid MP4, short (5s)             | < 1 MB       | T06 (small file)         | Engineering-generated    |
| `test-zero.mp4`           | Zero-byte file (touch command)    | 0 bytes      | N07 (corrupted input)    | Engineering-generated    |
| `test-notmp4.txt`         | Plain text file                   | < 1 KB       | N03 (wrong extension)    | Engineering-generated    |

### 6.2 Test Environment (測試環境)

| Environment / 環境 | Purpose / 用途                          | Stacks / Stack 部署                               |
| :----------------- | :-------------------------------------- | :------------------------------------------------ |
| `dev`              | Integration and negative testing        | `StorageStack` + `BackendStack` (`removalPolicy: DESTROY`) |
| CI (GitHub Actions) | CDK assertion unit tests               | No AWS deployment needed (template analysis only) |

---

## 7. Test Execution Plan / 測試執行計畫

### 7.1 Phase 1 Test Execution Sequence

```
Step 1: Run CDK Assertion Unit Tests (CI)
  → npm run test
  → Validates: T01, T02, T08, T10
  → Must pass before deploying to dev

Step 2: Deploy to Dev Environment
  → cdk deploy StorageStack BackendStack --require-approval never

Step 3: Verify FFmpeg Layer (T03)
  → aws lambda invoke --function-name VideoProcessor \
      --payload '{"action":"ffmpeg_version_check"}' response.json
  → Check CloudWatch Logs for "ffmpeg version"

Step 4: Upload Test Files to Source Bucket
  → aws s3 cp test-10mb.mp4 s3://{source-bucket}/uploads/test-10mb.mp4
  → aws s3 cp test-small.mp4 s3://{source-bucket}/uploads/test-small.mp4

Step 5: Run Happy Path Tests (T04, T05, T06)
  → scripts/test-invoke.sh uploads/test-10mb.mp4
  → scripts/test-invoke.sh uploads/test-small.mp4
  → Verify thumbnails in S3 public bucket
  → Check CloudWatch Duration metric < 30,000 ms

Step 6: Run Structured Log Verification (T09)
  → CloudWatch Logs Insights query
  → Confirm all fields present

Step 7: Run Negative Tests (N03–N08)
  → Invoke with invalid inputs, missing keys, zero-byte files
  → Verify structured FAILED logs, no crashes

Step 8: Run Security Tests (T07, N02, N05)
  → Temporarily remove IAM permission, invoke, verify AccessDenied
  → Restore permission after test

Step 9: Capture Evidence and Close Quality Gates
  → Collect CloudWatch screenshots, S3 object list, CDK test report
```

---

## 8. Acceptance Criteria Summary / 驗收標準總覽

| # | Criterion / 標準                                                  | Evidence / 證據                             | Status / 狀態 |
| :-- | :--------------------------------------------------------------- | :------------------------------------------ | :------------ |
| 1   | `cdk synth` completes with 0 errors and 0 warnings               | Terminal output                             | [ ] |
| 2   | CDK assertion unit tests pass (memory, timeout, lifecycle, layer) | `npm run test` CI output                    | [ ] |
| 3   | Both S3 buckets deployed with encryption and public access blocked | AWS Console + CDK assertions               | [ ] |
| 4   | Source bucket 1-day lifecycle rule active                         | CDK assertion T08                           | [ ] |
| 5   | FFmpeg Layer accessible at `/opt/bin/ffmpeg`                      | T03 CloudWatch log: "ffmpeg version"        | [ ] |
| 6   | `thumbnail.jpg` produced in public bucket after T04               | `aws s3 ls s3://{public-bucket}/thumbnails/` | [ ] |
| 7   | Lambda duration < 30s for 10 MB input (T05)                       | CloudWatch Duration metric < 30,000 ms      | [ ] |
| 8   | Structured JSON log for every invocation (T09)                    | CloudWatch Logs Insights query              | [ ] |
| 9   | Invalid S3 key → structured FAILED log, no crash (N06)            | CloudWatch Logs                             | [ ] |
| 10  | IAM permission removal → `AccessDenied` logged (N02, T07)         | CloudWatch Logs                             | [ ] |

---

## 9. Defect Management / 缺陷管理

| Severity / 嚴重度 | Definition / 定義                                                      | Resolution Time / 解決時限 |
| :---------------- | :--------------------------------------------------------------------- | :------------------------ |
| P0 Blocker        | Lambda fails on every invocation; CDK synth fails; data loss risk      | Same day                  |
| P1 Critical       | Performance gate not met; IAM misconfigured; missing structured logs   | Within 1 sprint           |
| P2 Major          | Edge case not handled gracefully; minor logging inconsistency          | Within 2 sprints          |
| P3 Minor          | Cosmetic log message inconsistency; non-breaking CDK warning           | Best effort               |

---

## 10. Traceability / 可追溯性

| Test Case ID | SRS Requirement ID | SAD Section             | Feature Prompt Section      |
| :----------- | :----------------- | :---------------------- | :-------------------------- |
| T01          | F01                | SAD §7.2 (StorageStack) | feature-prompt.md §4 (Rule 3) |
| T02          | F02                | SAD §8.2 (S3 Security)  | feature-prompt.md §4 (Rule 2) |
| T03          | F03                | SAD §4.4 ADR-001        | feature-prompt.md §5 (Risk 1) |
| T04, T06     | F04                | SAD §4.3 (Sequence)     | feature-prompt.md §2.1        |
| T05          | NFR (Performance)  | SAD §2.3 (Performance)  | feature-prompt.md §7 (Acceptance) |
| T07, N02     | F05                | SAD §8.1 (IAM Policy)   | feature-prompt.md §4 (Rule 1) |
| T08          | F04, F08           | SAD §7.3 (CDK Stack)    | feature-prompt.md §6 (CDK)    |
| T09          | F06                | SAD §9.1 (Logging)      | feature-prompt.md §6 (Operational) |
| T10          | F03, F08           | SAD §4.2 (Component)    | feature-prompt.md §1.2        |
| N03–N05      | F04 (Validation)   | SAD §6.2 (API Contract) | feature-prompt.md §5 (Edge Cases) |
| N06–N07      | F04 (Failure)      | SAD §6.1 (Interfaces)   | feature-prompt.md §2.3        |
