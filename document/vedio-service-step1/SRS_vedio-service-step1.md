# Software Requirements Specification (SRS): Video Service — Phase 1 MVP

# 軟體需求規格書（SRS）：影片服務 — 第一階段 MVP

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: This document defines the functional and non-functional requirements for Phase 1 of the asynchronous video processing system — specifically the `StorageStack` (S3 source & public buckets) and `BackendStack` (VideoProcessor Lambda + FFmpeg Layer). It serves as the acceptance baseline for engineers and QA.
  本文件定義非同步影片處理系統第一階段的功能與非功能需求，涵蓋 `StorageStack`（S3 來源桶與公共桶）及 `BackendStack`（VideoProcessor Lambda + FFmpeg Layer），作為工程師與 QA 的驗收基準。
- **Scope / 涵蓋範圍**: S3 bucket provisioning with lifecycle rules, Lambda function with FFmpeg execution, IAM least-privilege policies, CloudWatch logging. Manual test trigger workflow.
  S3 桶佈建（含生命週期規則）、Lambda 函式與 FFmpeg 執行、IAM 最小權限政策、CloudWatch 日誌。手動測試觸發流程。
- **Audience / 讀者對象**: Product Owner, Architect, Backend Engineer, QA, DevOps.

### 1.2 References (參考資料)

| Type / 類型  | File or Source / 檔案或來源                                              | Purpose / 用途                       |
| :----------- | :----------------------------------------------------------------------- | :----------------------------------- |
| Business Input | `.source/vedio_service_v1.md`                                           | 業務情境與系統架構藍圖               |
| Policy       | `core-policies/cloud-cdk.md`                                             | AWS CDK 基礎設施實作標準             |
| Policy       | `core-policies/doc-standard.md`                                          | 文件產出與品質標準                   |
| Feature Doc  | `feature-library/vedio-service-step1/feature-prompt.md`                 | 功能範圍、情境、業務規則與驗收訊號   |

### 1.3 Revision History (版本修訂紀錄)

| Version / 版本 | Date / 日期 | Author / 作者  | Summary / 修訂摘要 |
| :------------- | :---------- | :------------- | :----------------- |
| v0.1           | 2026-04-22  | Architect Prime | 初版草稿，依 feature-prompt.md 產出 |

---

## 2. Business Context / 業務背景

### 2.1 Problem Statement (問題陳述)

- **Current Pain Point / 現況痛點**: There is no automated mechanism to transcode uploaded video files. Manual transcoding requires local tools, is error-prone, and does not scale.
  目前沒有自動化機制轉換上傳影片。手動轉檔需依賴本地工具，易出錯且無法擴展。
- **Business Impact / 業務影響**: Without automated transcoding, multi-device playback compatibility cannot be guaranteed, increasing support costs and reducing user satisfaction.
  缺乏自動轉檔功能，無法保障多裝置播放相容性，增加客服成本並降低使用者滿意度。
- **Urgency / 緊迫性**: Phase 1 is the foundational compute layer; all subsequent phases depend on validating that FFmpeg runs correctly inside Lambda. Delaying Phase 1 blocks the entire roadmap.
  第一階段是基礎運算層，後續所有階段都依賴此驗證。延遲第一階段將阻斷整個開發路線圖。

### 2.2 Product Vision & Value (產品願景與價值)

- **Vision / 願景**: A fully automated, serverless video processing pipeline that transforms raw uploads into multi-format outputs with zero manual intervention, at minimal cost.
  全自動、無伺服器的影片處理管道，以最低成本將原始上傳轉換為多格式輸出，無需人工介入。
- **Value Proposition / 價值主張**: Phase 1 validates the core compute primitive (FFmpeg-in-Lambda), reducing technical risk and providing an immediately testable foundation.
  第一階段驗證核心運算原語（FFmpeg in Lambda），降低技術風險並提供可立即測試的基礎。
- **Work-to-Wealth Reusability / 資產化價值**: The `StorageStack` and `BackendStack` CDK patterns are reusable across future media processing side projects.
  `StorageStack` 與 `BackendStack` CDK 模式可在未來媒體處理專案中重用。

### 2.3 Stakeholders (利害關係人)

| Role / 角色    | Concern / 關注點                             | Success Criteria / 成功標準                                  |
| :------------- | :------------------------------------------- | :----------------------------------------------------------- |
| Product Owner  | Feature delivery timeline                   | Phase 1 is deployed and validated within the sprint          |
| End User       | (Not directly involved in Phase 1)           | N/A — Phase 3 introduces the user-facing interface           |
| Engineering    | FFmpeg reliability, IAM correctness, CDK synth | `cdk synth` passes; Lambda processes a 10 MB video in < 30s |
| Operations     | CloudWatch log coverage, alarm setup        | Every invocation produces a structured JSON log              |

---

## 3. Objectives & Success Metrics / 目標與成功指標

### 3.1 Business Objectives (業務目標)

- [x] **Goal 1**: Confirm that FFmpeg executes correctly within AWS Lambda (Amazon Linux 2 runtime), producing a `thumbnail.jpg` from an `.mp4` source file.
  確認 FFmpeg 在 AWS Lambda（Amazon Linux 2）環境中正確執行，從 `.mp4` 原始檔產出 `thumbnail.jpg`。
- [x] **Goal 2**: Confirm that S3 source and public bucket IAM permissions are correctly scoped using the least-privilege principle.
  確認 S3 來源桶與公共桶的 IAM 權限遵循最小權限原則正確設定。
- [x] **Goal 3**: Establish an observable, CDK-managed infrastructure baseline that can be extended in Phases 2–4 with minimal rework.
  建立可觀測、CDK 管理的基礎設施基線，可在第二至四階段以最小改動擴展。

### 3.2 Success Metrics (成功指標)

| Metric / 指標           | Baseline / 現況基準 | Target / 目標值            | Measurement Method / 衡量方式             |
| :---------------------- | :------------------ | :------------------------- | :---------------------------------------- |
| Lambda execution time   | N/A (new)           | < 30s for 10 MB `.mp4`    | CloudWatch `Duration` metric              |
| Thumbnail presence      | N/A                 | 100% of test invocations   | S3 object check post-invocation           |
| CDK synth errors        | N/A                 | 0 errors                   | `cdk synth` output                        |
| IAM `AccessDenied` rate | N/A                 | 0 during standard workflow | CloudWatch Lambda error logs              |
| CloudWatch coverage     | N/A                 | 100% of invocations logged | Log Group `/aws/lambda/VideoProcessor`    |

### 3.3 Assumptions & Dependencies (假設與相依條件)

- **Assumption 1 / 假設 1**: The FFmpeg static binary is built for Amazon Linux 2 (`x86_64` or `arm64`) and is available as a local asset in `/layers/ffmpeg/bin/ffmpeg`.
  FFmpeg static binary 已針對 Amazon Linux 2 編譯，存於 `/layers/ffmpeg/bin/ffmpeg`。
- **Assumption 2 / 假設 2**: AWS CDK v2 with TypeScript is initialized in the project root. Node.js 18.x is the Lambda runtime.
  專案根目錄已初始化 AWS CDK v2（TypeScript）。Lambda 執行環境為 Node.js 18.x。
- **Dependency / 相依條件**: AWS account with permissions to deploy Lambda, S3, IAM roles, and CloudWatch log groups.
- **Constraint / 限制條件**: Lambda ephemeral storage is 512 MB (default). Input video files must be ≤ 400 MB to avoid `/tmp` overflow. Memory set to 2048 MB to maximize CPU allocation.

---

## 4. Scope Definition / 範圍定義

### 4.1 In Scope (本次範圍)

1. `StorageStack`: S3 Source Bucket with server-side encryption (S3_MANAGED), lifecycle rule (expire objects after 1 day), and versioning disabled.
   `StorageStack`：S3 來源桶，啟用伺服器端加密（S3_MANAGED）、生命週期規則（1 天後刪除物件）、停用版本控制。
2. `StorageStack`: S3 Public Bucket for storing processed thumbnails; IAM-only access in Phase 1.
   `StorageStack`：S3 公共桶，儲存處理後的縮圖；第一階段僅限 IAM 存取。
3. `BackendStack`: FFmpeg Lambda Layer from local asset `/layers/ffmpeg/`, mounted at `/opt/bin/ffmpeg`.
   `BackendStack`：從本地資產 `/layers/ffmpeg/` 建立 FFmpeg Lambda Layer，掛載於 `/opt/bin/ffmpeg`。
4. `BackendStack`: `VideoProcessor` Lambda function (Node.js 18.x, 2048 MB, 3-minute timeout) with FFmpeg Layer attached.
   `BackendStack`：`VideoProcessor` Lambda（Node.js 18.x，2048 MB，3 分鐘逾時），附加 FFmpeg Layer。
5. Least-privilege IAM role: `s3:GetObject` on source bucket, `s3:PutObject` on public bucket.
   最小權限 IAM 角色：source bucket 的 `s3:GetObject`、public bucket 的 `s3:PutObject`。
6. Manual test trigger script: invoke Lambda with an S3 event payload containing `s3Key`.
   手動測試觸發腳本：以含 `s3Key` 的 S3 事件 payload 呼叫 Lambda。
7. Structured JSON CloudWatch logging for every invocation.
   每次呼叫輸出結構化 JSON CloudWatch 日誌。
8. CDK unit tests using `aws-cdk-lib/assertions` to validate resource configuration.
   使用 `aws-cdk-lib/assertions` 撰寫 CDK 單元測試驗證資源配置。

### 4.2 Out of Scope (非本次範圍)

1. SQS, DynamoDB, API Gateway, WebSocket — deferred to Phases 2–4.
2. Multi-resolution transcoding (720p/480p) — deferred to Phase 4.
3. Frontend Vue application — deferred to Phase 3.
4. Authentication/authorization for API access — deferred to future phase.
5. CloudFront CDN distribution — deferred to Phase 3.
6. Automated S3 event triggering — deferred to Phase 2 (SQS integration).

### 4.3 Release Boundaries (版本邊界)

| Release / 版本  | Included Capability / 納入能力                                         | Deferred Items / 延後項目                  |
| :-------------- | :--------------------------------------------------------------------- | :----------------------------------------- |
| Phase 1 (MVP)   | S3 buckets, FFmpeg Lambda Layer, VideoProcessor Lambda, manual trigger | SQS, DynamoDB, API GW, WebSocket, Frontend |
| Phase 2         | SQS decoupling, DynamoDB state persistence                             | API GW REST, Frontend, WebSocket           |
| Phase 3         | API GW REST, Pre-signed URL, Vue Frontend, CloudFront                  | WebSocket, Multi-res transcoding           |
| Phase 4         | WebSocket real-time push, 720p + 480p transcoding                      | —                                          |

---

## 5. User Personas & User Journeys / 使用者角色與旅程

### 5.1 Personas (角色輪廓)

| Persona / 角色      | Goal / 目標                                         | Pain Point / 痛點                               | Key Capability Needed / 需要能力          |
| :------------------ | :-------------------------------------------------- | :---------------------------------------------- | :---------------------------------------- |
| Backend Engineer    | Validate FFmpeg runs in Lambda without path errors  | FFmpeg binary path mismatch in Lambda Layer      | Reliable FFmpeg Layer + test invoke script |
| DevOps / Architect  | Confirm CDK stacks deploy correctly                 | IAM misconfiguration causes silent failures      | CDK synth + assertions + CloudWatch logs  |

### 5.2 User Stories (使用者故事)

- **As a** Backend Engineer, **I want to** invoke the VideoProcessor Lambda with a test S3 key, **so that** I can confirm FFmpeg produces a `thumbnail.jpg` and the result is stored in the public bucket.
  **作為** 後端工程師，**我希望** 以測試 S3 key 呼叫 VideoProcessor Lambda，**以便** 確認 FFmpeg 產出 `thumbnail.jpg` 並存入公共桶。
- **As a** DevOps Engineer, **I want to** run `cdk synth` without errors, **so that** I can confidently deploy both stacks to AWS.
  **作為** DevOps 工程師，**我希望** `cdk synth` 無錯誤通過，**以便** 自信地將兩個 Stack 部署至 AWS。
- **As a** Backend Engineer, **I want to** see structured JSON logs in CloudWatch for each invocation, **so that** I can diagnose failures quickly.
  **作為** 後端工程師，**我希望** 每次呼叫都在 CloudWatch 看到結構化 JSON 日誌，**以便** 快速診斷失敗。

### 5.3 End-to-End User Workflow (端到端使用流程)

1. **Trigger / 觸發條件**: Engineer manually uploads a `.mp4` file to the S3 Source Bucket.
2. **Main Flow / 主流程**:
   - Engineer runs `scripts/test-invoke.sh` with the S3 key as argument.
   - Script invokes Lambda via AWS CLI with a JSON test event: `{ "s3Bucket": "...", "s3Key": "uploads/test.mp4" }`.
   - Lambda downloads the file to `/tmp/input.mp4`.
   - Lambda runs: `/opt/bin/ffmpeg -ss 1 -i /tmp/input.mp4 -vframes 1 /tmp/thumbnail.jpg`.
   - Lambda uploads `/tmp/thumbnail.jpg` to the public bucket as `thumbnails/{videoId}.jpg`.
   - Lambda returns `{ status: "OK", thumbnailKey: "thumbnails/..." }` and logs structured JSON.
3. **Alternative Flow / 替代流程**: Lambda is invoked with a key that does not end in `.mp4` → returns `400` with structured error log.
4. **Exception Flow / 例外流程**: IAM `AccessDenied` → Lambda logs error JSON with `status: "FAILED"`, exits with non-zero code, CloudWatch captures the error.

---

## 6. Functional Requirements / 功能需求

### 6.1 Feature List (功能清單)

| ID    | Requirement / 功能名稱                  | Description / 詳細描述                                                    | Priority / 優先級 | Actor / 使用角色     | Source / 來源           |
| :---- | :-------------------------------------- | :------------------------------------------------------------------------ | :---------------- | :------------------- | :---------------------- |
| F01   | S3 Source Bucket Provisioning           | Create encrypted S3 bucket with 1-day lifecycle expiry for source videos  | P0 (Must)         | CDK / System         | feature-prompt.md §1.2  |
| F02   | S3 Public Bucket Provisioning           | Create S3 bucket for processed thumbnails; IAM-only access                | P0 (Must)         | CDK / System         | feature-prompt.md §1.2  |
| F03   | FFmpeg Lambda Layer                     | Package FFmpeg binary as Lambda Layer mounted at `/opt/bin/ffmpeg`        | P0 (Must)         | CDK / System         | feature-prompt.md §1.2  |
| F04   | VideoProcessor Lambda Function          | Process uploaded MP4, extract thumbnail, upload to public bucket          | P0 (Must)         | Lambda runtime       | feature-prompt.md §2.1  |
| F05   | Least-Privilege IAM Role                | Grant only required S3 permissions to Lambda execution role               | P0 (Must)         | CDK / Security       | feature-prompt.md §4    |
| F06   | Structured CloudWatch Logging           | Log invocation result as structured JSON to `/aws/lambda/VideoProcessor`  | P0 (Must)         | Lambda runtime       | feature-prompt.md §6    |
| F07   | Manual Test Invoke Script               | Shell script to trigger Lambda with S3 event payload via AWS CLI          | P1 (Should)       | Backend Engineer     | feature-prompt.md §2.1  |
| F08   | CDK Unit Tests (Assertions)             | Assert Lambda memory, timeout, and S3 lifecycle configuration             | P1 (Should)       | CDK test suite       | cloud-cdk.md §4.2       |

### 6.2 Detailed Functional Specifications (功能細節規格)

#### F01 / S3 Source Bucket Provisioning

- **Purpose / 目的**: Provide durable, cost-controlled storage for raw video uploads. Lifecycle rule prevents orphan storage costs.
- **Preconditions / 前置條件**: AWS CDK v2 environment initialized; target AWS account and region configured.
- **Trigger / 觸發條件**: `cdk deploy StorageStack`.
- **Main Behavior / 主要行為**: Creates an S3 bucket with `BlockPublicAccess.BLOCK_ALL`, `S3_MANAGED` encryption, and a lifecycle rule that expires all objects after 1 day.
- **Postconditions / 後置結果**: Bucket exists; lifecycle rule is active; public access is blocked.
- **Error Conditions / 錯誤情境**: If the bucket name already exists in another account, CDK deployment fails with a `BucketAlreadyOwnedByYou` or `BucketAlreadyExists` error.
- **Business Rules / 業務規則**: `removalPolicy: RETAIN` must be set for the source bucket in production to prevent accidental data deletion; `DESTROY` is acceptable in dev.

#### F02 / S3 Public Bucket Provisioning

- **Purpose / 目的**: Store processed thumbnails with IAM-controlled access. Public access remains blocked until Phase 3 (CloudFront OAC).
- **Preconditions / 前置條件**: `StorageStack` is being deployed.
- **Trigger / 觸發條件**: `cdk deploy StorageStack`.
- **Main Behavior / 主要行為**: Creates an S3 bucket with `BlockPublicAccess.BLOCK_ALL` and `S3_MANAGED` encryption.
- **Postconditions / 後置結果**: Bucket exists; Lambda IAM role can `PutObject`; no public access.
- **Error Conditions / 錯誤情境**: Lambda attempting to write without the `s3:PutObject` grant → CloudWatch logs `AccessDenied`.
- **Business Rules / 業務規則**: No `*` wildcard in bucket policy. IAM grant must be scoped to `publicBucket.arnForObjects("thumbnails/*")`.

#### F03 / FFmpeg Lambda Layer

- **Purpose / 目的**: Provide the FFmpeg binary to the Lambda execution environment without bundling it in the function package (which would exceed the 50 MB direct upload limit).
- **Preconditions / 前置条件**: FFmpeg static binary compiled for Amazon Linux 2 is present at `layers/ffmpeg/bin/ffmpeg` and is executable (`chmod +x`).
- **Trigger / 觸發條件**: `cdk deploy BackendStack`.
- **Main Behavior / 主要行為**: CDK creates a `LayerVersion` from the local asset `layers/ffmpeg/`. The layer is mounted in Lambda at `/opt/`. FFmpeg binary is accessible at `/opt/bin/ffmpeg`.
- **Postconditions / 後置結果**: Layer ARN is output from the stack; Lambda can execute `/opt/bin/ffmpeg --version` successfully.
- **Error Conditions / 錯誤情境**: If the binary is missing or has wrong architecture → Lambda throws `Error: spawn /opt/bin/ffmpeg ENOENT` or `Exec format error`.
- **Business Rules / 業務規則**: Binary architecture (`x86_64` vs `arm64`) must match the Lambda function architecture configuration in CDK.

#### F04 / VideoProcessor Lambda Function

- **Purpose / 目的**: Core compute unit — downloads the source MP4 from S3, runs FFmpeg to extract a thumbnail, and uploads the result to the public bucket.
- **Preconditions / 前置條件**: Source MP4 exists at the provided S3 key; Lambda execution role has `s3:GetObject`; public bucket exists; `OUTPUT_BUCKET` env var is set.
- **Trigger / 觸發條件**: Direct invocation via AWS CLI (Phase 1) or SQS trigger (Phase 2).
- **Main Behavior / 主要行為**:
  1. Validate input: `s3Key` must be non-empty and end with `.mp4`.
  2. Download MP4 to `/tmp/input.mp4` using S3 SDK.
  3. Execute: `/opt/bin/ffmpeg -ss ${THUMBNAIL_AT_SEC} -i /tmp/input.mp4 -vframes 1 /tmp/thumbnail.jpg`.
  4. Upload `/tmp/thumbnail.jpg` to `OUTPUT_BUCKET` under key `thumbnails/{videoId}.jpg`.
  5. Return `{ status: "OK", thumbnailKey }` and log structured JSON.
  6. Delete temp files from `/tmp`.
- **Postconditions / 後置結果**: `thumbnail.jpg` present in public bucket; CloudWatch log entry created.
- **Error Conditions / 錯誤情境**: Missing `s3Key` → return `{ status: "FAILED", error: "Invalid input" }`. FFmpeg non-zero exit → catch error, log, and return `{ status: "FAILED", error: ... }`. `AccessDenied` from S3 → propagate and log.
- **Business Rules / 業務規則**: Memory must be ≥ 2048 MB. Timeout must be ≤ 3 minutes. Input file size guard: reject files > 400 MB before download. Clean up `/tmp` after every invocation (success or failure).

#### F05 / Least-Privilege IAM Role

- **Purpose / 目的**: Ensure the Lambda function has the minimum necessary permissions to prevent over-privileged access.
- **Trigger / 觸發條件**: Created during `cdk deploy BackendStack`.
- **Main Behavior / 主要行為**: CDK creates an IAM role with:
  - `s3:GetObject` on `sourceBucket.arnForObjects("uploads/*")`
  - `s3:PutObject` on `publicBucket.arnForObjects("thumbnails/*")`
  - `logs:CreateLogGroup`, `logs:CreateLogStream`, `logs:PutLogEvents` (managed by CDK).
- **Business Rules / 業務規則**: No `*` resource in any policy statement. No `s3:*` wildcard actions.

#### F06 / Structured CloudWatch Logging

- **Purpose / 目的**: Provide structured, queryable logs for every Lambda invocation to support debugging and future alarming.
- **Main Behavior / 主要行為**: Lambda handler logs a JSON object at the start and end of every invocation:
  ```json
  { "videoId": "...", "status": "OK|FAILED", "durationMs": 12345, "thumbnailKey": "...", "error": null }
  ```
- **Business Rules / 業務規則**: Log group retention must be set (e.g., 30 days) in CDK to control CloudWatch costs.

### 6.3 External Interface Requirements (外部介面需求)

| Interface / 介面    | Direction / 方向 | Protocol / 協定 | Required Data / 所需資料                   | Expected Behavior / 預期行為                            |
| :------------------ | :--------------- | :-------------- | :----------------------------------------- | :------------------------------------------------------ |
| S3 Source Bucket    | Inbound read     | AWS SDK (HTTPS) | `s3Bucket`, `s3Key` (.mp4 object)          | Return binary stream; fail with `NoSuchKey` if missing  |
| S3 Public Bucket    | Outbound write   | AWS SDK (HTTPS) | `thumbnailKey`, binary JPEG data           | Store object; fail with `AccessDenied` if role missing  |
| FFmpeg (Layer)      | Internal exec    | OS process      | Input path `/tmp/input.mp4`, output path   | Exit 0 on success; non-zero on failure                  |
| CloudWatch Logs     | Outbound write   | AWS SDK         | Structured JSON log entry                  | Always write; no business logic depends on log result   |

---

## 7. Data Requirements / 資料需求

### 7.1 Core Data Entities (核心資料實體)

| Entity / 實體        | Purpose / 用途                          | Owner / 擁有者 | Sensitivity / 敏感等級 | Retention / 保留政策                    |
| :------------------- | :-------------------------------------- | :------------- | :--------------------- | :--------------------------------------- |
| Source Video (S3)    | Store raw uploaded MP4 files            | S3 Source Bucket | Low                  | Auto-deleted after 1 day (lifecycle rule) |
| Thumbnail (S3)       | Store processed JPEG thumbnail          | S3 Public Bucket | Low                  | Retained; manual cleanup or Phase 4 policy |
| Lambda Invocation Log | Structured execution record             | CloudWatch     | Low                   | 30 days retention                        |

### 7.2 Data Rules (資料規則)

- **Validation Rules**: `s3Key` must match pattern `^[a-zA-Z0-9\-_/]+\.mp4$`. No path traversal characters (`../`, `./`).
- **Uniqueness Rules**: `videoId` (derived from S3 object key or ETag) must be unique per upload. Duplicate keys overwrite the existing thumbnail.
- **State Transition Rules**: Phase 1 has no explicit state machine. Processing is stateless — either succeeds (thumbnail produced) or fails (error logged).
- **Audit Requirements**: Every Lambda invocation must produce a CloudWatch log entry containing `videoId`, `status`, `durationMs`, and `error` (if any).

### 7.3 Data Lifecycle Expectations (資料生命週期要求)

- **Create / 建立**: Source video created when engineer uploads to S3. Thumbnail created when Lambda completes successfully.
- **Read / 讀取**: Lambda reads source video once per invocation via S3 SDK using IAM role credentials.
- **Update / 更新**: Not applicable in Phase 1; thumbnails are overwritten on re-invocation with the same key.
- **Delete / 刪除**: Source video auto-deleted after 1 day via S3 lifecycle rule.
- **Archive / 歸檔**: Not applicable in Phase 1.

---

## 8. Non-Functional Requirements / 非功能需求

### 8.1 Quality Attribute Requirements (品質屬性需求)

| Attribute / 品質屬性       | Requirement / 需求說明                                            | Target / 目標值          | Notes / 備註                                       |
| :------------------------- | :---------------------------------------------------------------- | :----------------------- | :------------------------------------------------- |
| Performance / 效能         | Lambda must process a 10 MB `.mp4` and produce thumbnail         | Duration < 30 seconds    | Validated by CloudWatch `Duration` metric          |
| Security / 安全            | Lambda role scoped to minimum required S3 operations             | 0 `AccessDenied` errors  | IAM policy scoped to specific bucket ARN prefixes  |
| Availability / 可用性      | Lambda available on-demand; no warm instance required in Phase 1 | Best-effort (cold start) | Cold start latency is accepted in Phase 1          |
| Scalability / 擴充性       | Design must support SQS trigger in Phase 2 without code rewrite  | Event schema compatible  | Use S3 event format for Lambda input in Phase 1    |
| Maintainability / 可維護性 | All infrastructure defined as CDK TypeScript code                | 100% IaC                 | No manual console changes allowed                  |
| Observability / 可觀測性   | Every invocation produces structured JSON log                    | 100% log coverage        | Log Group with 30-day retention                    |

### 8.2 Technical Constraints (技術約束)

- **Technology Constraint**: AWS CDK v2 (TypeScript); Lambda runtime Node.js 18.x; FFmpeg binary for Amazon Linux 2.
- **Deployment Constraint**: AWS region must support Lambda, S3, and CloudWatch (all standard regions). No VPC required for Phase 1.
- **Compliance Constraint**: All S3 buckets must have `BlockPublicAccess.BLOCK_ALL`. Encryption at rest required.
- **Portability Constraint**: CDK stacks must be parameterized by environment context (`dev` vs `prod`) using `cdk.context.json`.

### 8.3 Security & Compliance Requirements (安全與合規需求)

- **Authentication / 身分驗證**: Lambda uses IAM execution role — no static credentials stored in code or Layer.
- **Authorization / 授權控制**: IAM role grants only `s3:GetObject` (source bucket) and `s3:PutObject` (public bucket), scoped to specific key prefixes.
- **Data Protection / 資料保護**: S3 buckets use `S3_MANAGED` server-side encryption. No PII or sensitive data is processed.
- **Logging & Audit / 日誌與稽核**: Every Lambda invocation is logged to CloudWatch with `videoId`, `status`, `durationMs`. CloudTrail must be enabled in production for S3 data events.
- **Compliance / 合規要求**: No hardcoded AWS credentials. No `*` wildcard resource in IAM policies. Bucket public access blocked.

---

## 9. Edge Cases, Failure Scenarios & Risks / 邊界情境、失敗案例與風險

### 9.1 Edge Cases (邊界情境)

- **Oversized Input**: Source video > 400 MB — Lambda must reject before download to prevent `/tmp` overflow. Return `{ status: "FAILED", error: "File too large" }`.
- **Corrupted MP4**: FFmpeg returns non-zero exit code on a corrupted file — Lambda must catch, log, and return `FAILED` without crashing.
- **Empty Bucket / Wrong Key**: `NoSuchKey` from S3 — Lambda logs structured error and returns `FAILED`. Must not retry in Phase 1.
- **Long Video**: Video > 5 minutes — Phase 1 only extracts one frame at second 1. Duration is bounded by download time, not video length.

### 9.2 Failure Scenarios (失敗情境)

- **Timeout**: If Lambda exceeds 3-minute timeout — AWS Lambda terminates the function. `/tmp` files may not be cleaned up. Next invocation starts fresh.
- **IAM AccessDenied**: Lambda role missing required permission — `AccessDenied` exception is logged to CloudWatch; function fails.
- **FFmpeg Binary Missing**: Layer not attached or path mismatch — `ENOENT` or `Exec format error` in logs; function fails immediately.
- **Concurrent Invocations**: Phase 1 has no concurrency limit set. Multiple manual invocations can run simultaneously; each uses an independent `/tmp` space.

### 9.3 Key Risks (主要風險)

| Risk / 風險                          | Impact / 影響                           | Mitigation / 緩解策略                                               | Owner / 負責角色 |
| :----------------------------------- | :-------------------------------------- | :------------------------------------------------------------------ | :--------------- |
| FFmpeg Layer path mismatch           | Lambda fails on every invocation        | Validate path `/opt/bin/ffmpeg` with a test event post-deploy       | Backend Engineer |
| Lambda architecture mismatch (arm64 vs x86_64) | `Exec format error` at runtime | Ensure CDK `architecture` config matches FFmpeg binary build target | Backend Engineer |
| S3 lifecycle rule missing            | Storage cost accumulation               | CDK assertion validates lifecycle rule exists on source bucket      | DevOps           |
| IAM over-privilege                   | Security risk if scope is widened to `*` | CDK assertions validate no `*` in resource field                    | Architect        |

---

## 10. Acceptance Criteria / 驗收標準

- [ ] `cdk synth` completes with 0 errors and 0 warnings.
- [ ] Both S3 buckets are deployed with encryption and public access blocked.
- [ ] Source bucket has a 1-day lifecycle expiry rule.
- [ ] FFmpeg Layer is accessible at `/opt/bin/ffmpeg` — verified by a test Lambda invocation.
- [ ] `thumbnail.jpg` is present in the public bucket after test invocation with a 10 MB `.mp4`.
- [ ] Lambda execution duration < 30 seconds for a 10 MB input.
- [ ] CloudWatch log group `/aws/lambda/VideoProcessor` contains a structured JSON entry for each invocation.
- [ ] Invocation with a non-existent S3 key → structured error log, no Lambda crash.
- [ ] CDK unit tests (assertions) pass: Lambda memory = 2048 MB, timeout = 3 min, lifecycle rule exists.

---

## 11. Traceability / 可追溯性

| SRS Requirement ID | Feature Prompt Section                  | SAD Reference          | Test Plan Reference |
| :----------------- | :-------------------------------------- | :--------------------- | :------------------ |
| F01                | feature-prompt.md §1.2 (StorageStack)   | SAD §4 (Component)     | TestPlan T01, T08   |
| F02                | feature-prompt.md §1.2 (PublicBucket)   | SAD §4 (Component)     | TestPlan T02        |
| F03                | feature-prompt.md §6 (FFmpeg Layer)     | SAD §4 (BackendStack)  | TestPlan T03, N01   |
| F04                | feature-prompt.md §2.1 (Main Scenario)  | SAD §4.3 (Sequence)    | TestPlan T04–T06    |
| F05                | feature-prompt.md §4 (Business Rules)   | SAD §6.1 (IAM)         | TestPlan T07, N02   |
| F06                | feature-prompt.md §6 (Operational)      | SAD §8 (Observability) | TestPlan T09        |
| F07                | feature-prompt.md §2.1 (Trigger)        | SAD §7 (Deployment)    | TestPlan T04        |
| F08                | cloud-cdk.md §4.2 (Unit Tests)          | SAD §4 (CDK)           | TestPlan T10        |
