# Feature Asset: Video Processor Lambda & FFmpeg Layer (Phase 1 — MVP)

# 功能資產：VideoProcessor Lambda 與 FFmpeg Layer（第一階段 — MVP）

> **參考政策 / Referenced Policies**: `core-policies/cloud-cdk.md`
> **來源文件 / Source Document**: `.source/vedio_service_v1.md` — 第一階段

---

## 1. Feature Overview / 功能概述

### 1.1 Purpose (功能目的)

- **Business Goal / 業務目標**: Validate that FFmpeg can run inside an AWS Lambda environment and that S3 permissions are correctly configured to read source videos and write processed output.
  確認 FFmpeg 能在 AWS Lambda 環境中正常執行，且 S3 權限配置正確，能讀取來源影片並將成品寫回 S3。
- **Primary Value / 主要價值**: Establish the compute and storage foundation of the async video processing system.
  建立非同步影片處理系統的運算與儲存基礎。
- **Target Users / 目標使用者**: Backend engineers validating the infrastructure before wiring up the full pipeline. 後端工程師在串接完整流程前，先行驗證基礎設施。

### 1.2 Scope (功能範圍)

- **In Scope / 本次範圍**:
  - `StorageStack`: provision the S3 Source Bucket with lifecycle policy (delete source after 1 day).
  - `BackendStack`: provision the VideoProcessor Lambda and FFmpeg Lambda Layer.
  - Manual trigger test script that invokes Lambda, reads a `.mp4` from S3, and writes `thumbnail.jpg` back to S3.
- **Out of Scope / 非本次範圍**:
  - SQS, DynamoDB, API Gateway, WebSocket, and frontend are NOT in this phase.
  - Multi-resolution transcoding (720p/480p) is deferred to Phase 4.
- **Dependencies / 相依條件**:
  - FFmpeg static binary compiled for Amazon Linux 2 (arm64 or x86_64 as applicable).
  - AWS CDK v2 project initialised with TypeScript.

---

## 2. User Scenarios / 使用情境

### 2.1 Primary Scenario (主要情境)

1. **Trigger / 觸發條件**: Engineer manually uploads a `.mp4` file to the S3 Source Bucket.
2. **Main Flow / 主流程**:
   a. Engineer executes the test script (`scripts/test-invoke.sh` or similar) to invoke the Lambda directly with a test event payload containing the S3 key.
   b. Lambda retrieves the `.mp4` from the source bucket using the IAM role.
   c. Lambda calls FFmpeg (via the Layer) to extract a single thumbnail (`thumbnail.jpg`) at the 1-second mark.
   d. Lambda uploads the `thumbnail.jpg` to the S3 Public Bucket.
3. **Result / 預期結果**: `thumbnail.jpg` appears in the public bucket; Lambda completes within 30 seconds for a 10 MB file; no path errors for the FFmpeg binary.

### 2.2 Alternative Scenarios (替代情境)

- **Alternative Scenario 1**: Lambda is invoked with a video longer than 5 minutes — FFmpeg should still produce the thumbnail without timeout (monitor Lambda timeout setting, recommend 3 min for Phase 1).
- **Alternative Scenario 2**: Source bucket is empty or key is wrong — Lambda logs a structured error and exits without crashing.

### 2.3 Failure Scenarios (失敗情境)

- **Failure Scenario 1 / 失敗情境 1**: FFmpeg binary is missing or the Layer path is incorrect (`/opt/bin/ffmpeg`) — Lambda throws `Error: spawn ffmpeg ENOENT`. Must verify the layer ARN and extraction path.
- **Failure Scenario 2 / 失敗情境 2**: Lambda IAM role lacks `s3:GetObject` on source bucket or `s3:PutObject` on public bucket — results in `AccessDenied`. Least-privilege policy must be explicitly defined in CDK.

---

## 3. Input, Output & Data / 輸入、輸出與資料

### 3.1 Inputs (輸入)

| Field / 欄位     | Required / 是否必填 | Format / 格式       | Validation / 驗證規則           | Notes / 備註                                         |
| :--------------- | :------------------ | :------------------ | :------------------------------ | :--------------------------------------------------- |
| `s3Bucket`       | Yes                 | String (bucket name)| Must match source bucket name   | Passed via Lambda event or env var                   |
| `s3Key`          | Yes                 | String (object key) | Must end with `.mp4`            | e.g. `uploads/video-001.mp4`                         |
| `outputBucket`   | Yes (env var)       | String              | Must match public bucket name   | Set as Lambda environment variable `OUTPUT_BUCKET`   |
| `thumbnailAtSec` | No                  | Number (seconds)    | Default: 1                      | Configurable via env var `THUMBNAIL_AT_SEC`          |

### 3.2 Outputs (輸出)

| Output / 輸出項目        | Type / 型別   | Meaning / 說明                                   | Notes / 備註                        |
| :----------------------- | :------------ | :----------------------------------------------- | :---------------------------------- |
| `thumbnail.jpg`          | S3 Object     | JPEG thumbnail extracted at configured timestamp | Written to `OUTPUT_BUCKET`          |
| Lambda execution log     | CloudWatch    | Structured JSON log with duration, status, error | Log group: `/aws/lambda/VideoProcessor` |
| Lambda return value      | JSON          | `{ status: "OK", thumbnailKey: "..." }`          | For manual test validation          |

### 3.3 Core Data Entities (核心資料實體)

| Entity / 實體    | Purpose / 用途                          | Sensitive Data / 敏感資料 | Notes / 備註                             |
| :--------------- | :-------------------------------------- | :------------------------ | :--------------------------------------- |
| S3 Source Bucket | Stores original uploaded video files    | No                        | Lifecycle: expire objects after 1 day    |
| S3 Public Bucket | Stores processed thumbnails and transcoded outputs | No | Lifecycle: expire objects after 1 day; access via IAM / CloudFront only |
| Lambda function  | Runs FFmpeg logic in managed compute    | No                        | Memory: 2048 MB; Timeout: 3 min          |
| FFmpeg Layer     | Provides the FFmpeg static binary       | No                        | Mounted at `/opt/bin/ffmpeg`             |

---

## 4. Business Rules / 業務規則

- **Rule 1**: Lambda memory MUST be set to **at least 2048 MB** because Lambda CPU allocation is proportional to memory, and FFmpeg is CPU-intensive.
  Lambda 記憶體**至少配置 2048 MB**，因 Lambda CPU 與記憶體成正比，FFmpeg 屬 CPU 密集型工作負載。
- **Rule 2**: The FFmpeg binary in the Layer must target **Amazon Linux 2** (`x86_64` or `arm64`), matching the Lambda architecture.
  Layer 中的 FFmpeg binary 必須針對 **Amazon Linux 2** 架構（`x86_64` 或 `arm64`）編譯，需與 Lambda 架構一致。
- **Rule 3**: Source bucket must have a **lifecycle rule** to expire objects after 1 day to control storage costs.
  Source Bucket 必須設定**生命週期規則**，1 天後自動刪除物件以控制儲存費用。
- **Rule 4**: Public bucket (transcoded outputs + thumbnails) must also have a **lifecycle rule** to expire objects after 1 day to avoid accumulating processed video storage costs.
  Public Bucket（轉檔輸出 + 縮圖）同樣**必須**設定 1 天生命週期規則，避免已處理影片持續累積儲存費用。
- **Validation Rules**: Lambda handler must validate that the incoming event contains a non-empty `s3Key` ending with `.mp4` before invoking FFmpeg.
- **Permission Rules**: The Lambda execution role must follow the **least-privilege** principle — only `s3:GetObject` on the source bucket prefix and `s3:PutObject` on the output bucket prefix.

---

## 5. Edge Cases & Risks / 邊界情境與風險

- **Edge Case 1**: The `.mp4` file is corrupted or zero-byte — FFmpeg will fail with a non-zero exit code. Lambda must catch the error, log it, and NOT retry indefinitely.
- **Edge Case 2**: Lambda ephemeral storage (`/tmp`) is 512 MB by default. A very large video file downloaded to `/tmp` may exceed this limit. For Phase 1, set a soft guard: reject files larger than 400 MB.
- **Risk 1 / 風險 1**: **FFmpeg Layer path mismatch** — The most common failure. After deploying the Layer, confirm the binary is accessible at `/opt/bin/ffmpeg` via a simple `ls /opt/bin/` test event.
  **FFmpeg Layer 路徑不符** — 最常見的失敗點。部署 Layer 後，需透過測試 event 確認 binary 位於 `/opt/bin/ffmpeg`。
- **Risk 2 / 風險 2**: **Lambda cold start + FFmpeg overhead** could cause the first invocation to appear slow. Use provisioned concurrency in later stages if needed; for Phase 1, document and accept.

---

## 6. Architecture & Implementation Notes / 架構與實作備註

### CDK Stack Design

```
StorageStack
  └── sourceBucket (S3, versioning disabled, lifecycle 1-day expiry, encryption: S3_MANAGED)
  └── publicBucket (S3, public read blocked; access via IAM only in Phase 1; lifecycle 1-day expiry)

BackendStack
  └── ffmpegLayer (LayerVersion, compatible runtime: nodejs18.x / python3.11)
  └── videoProcessorFn (Function)
        ├── runtime: Runtime.NODEJS_18_X
        ├── memorySize: 2048
        ├── timeout: Duration.minutes(3)
        ├── layers: [ffmpegLayer]
        ├── environment:
        │     OUTPUT_BUCKET: publicBucket.bucketName
        │     THUMBNAIL_AT_SEC: "1"
        └── role: least-privilege IAM role
              ├── s3:GetObject → sourceBucket/*
              └── s3:PutObject → publicBucket/*
```

- **Suggested Components / 建議組件**: AWS S3, AWS Lambda (Node.js 18 or Python 3.11), AWS Lambda Layers, AWS IAM, Amazon CloudWatch Logs.
- **Integration Notes / 整合備註**: Phase 2 will add SQS as trigger. For Phase 1, the Lambda event schema should already be aligned with the S3 event format so the Phase 2 migration is seamless.
- **Security Notes / 安全備註**:
  - Do NOT use `*` wildcards in IAM policies. Scope to specific bucket ARN prefixes.
  - Do NOT store AWS credentials inside the Lambda code or Layer. Use the execution role.
  - Enable CloudTrail for S3 data events in production.
- **Operational Notes / 維運備註**:
  - Log every invocation with structured JSON: `{ videoId, status, durationMs, error? }`.
  - Set a CloudWatch alarm for Lambda error rate > 0 to catch failures early.

### FFmpeg Layer Build Steps (Layer 建置步驟)

```bash
# Option A: Use pre-built static binary for Amazon Linux 2
# Source: https://johnvansickle.com/ffmpeg/ (verify checksum)
mkdir -p layers/ffmpeg/bin
curl -L https://johnvansickle.com/ffmpeg/builds/ffmpeg-git-amd64-static.tar.xz -o ffmpeg.tar.xz
tar -xf ffmpeg.tar.xz --strip-components=1 -C layers/ffmpeg/bin ffmpeg
chmod +x layers/ffmpeg/bin/ffmpeg

# CDK: reference this folder as LayerVersion asset
```

### Lambda Handler Pseudocode

```typescript
// lambda/video-processor/index.ts
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { execSync } from "child_process";
import { writeFileSync, unlinkSync } from "fs";

export const handler = async (event: any) => {
  const s3Key = event.s3Key; // will come from SQS in Phase 2
  // 1. Validate input
  // 2. Download MP4 to /tmp
  // 3. Run: /opt/bin/ffmpeg -ss 1 -i /tmp/input.mp4 -vframes 1 /tmp/thumb.jpg
  // 4. Upload /tmp/thumb.jpg to OUTPUT_BUCKET
  // 5. Return { status: "OK", thumbnailKey }
};
```

---

## 7. Testing & Acceptance Focus / 測試與驗收重點

- **Critical Test Focus / 關鍵測試重點**:
  1. Deploy the stacks with `cdk deploy --all` and confirm no synth errors.
  2. Manually upload a 10 MB `.mp4` to the source bucket.
  3. Run `scripts/test-invoke.sh` and confirm `thumbnail.jpg` appears in the public bucket.
  4. Lambda execution duration must be **< 30 seconds** for a 10 MB file.

- **Negative Tests / 負向測試**:
  1. Invoke Lambda with a non-existent S3 key → confirm structured error log, no crash.
  2. Remove `s3:GetObject` from IAM role → confirm `AccessDenied` is logged and the error is not swallowed.
  3. Provide a zero-byte file → confirm FFmpeg error is caught and logged.

- **Acceptance Signals / 驗收訊號**:
  - [ ] `cdk synth` succeeds with no warnings.
  - [ ] `thumbnail.jpg` is present in the public bucket after test invocation.
  - [ ] Lambda duration < 30s for 10 MB input.
  - [ ] CloudWatch logs show structured JSON for each invocation.
  - [ ] No `ENOENT` or `AccessDenied` errors in CloudWatch.

---

## 8. Traceability Notes / 可追溯性備註

- Source document: `.source/vedio_service_v1.md` — 第一階段
- Applied policy: `core-policies/cloud-cdk.md`
- Next phase: `feature-library/vedio-service-step2/feature-prompt.md` (SQS + DynamoDB)
