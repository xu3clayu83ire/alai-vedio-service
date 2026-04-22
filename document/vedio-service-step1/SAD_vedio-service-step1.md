# Software Architecture Design (SAD): Video Service — Phase 1 MVP

# 系統架構設計書（SAD）：影片服務 — 第一階段 MVP

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: Describe the architecture decisions, component design, data flow, security model, and deployment topology for Phase 1 of the async video processing system. This document serves as the technical blueprint for implementation and as the traceability anchor for testing and handover.
  描述非同步影片處理系統第一階段的架構決策、組件設計、資料流、安全模型與部署拓樸。本文件作為實作的技術藍圖，也是測試與交付的可追溯性基準。
- **Scope / 涵蓋範圍**: `StorageStack` (S3 source & public buckets), `BackendStack` (VideoProcessor Lambda + FFmpeg Layer), IAM roles, CloudWatch log group.
- **Audience / 讀者對象**: Architect, Backend Engineer, DevOps, QA, Security.

### 1.2 References (參考資料)

| Type / 類型  | File or Source / 檔案或來源                                              | Purpose / 用途                         |
| :----------- | :----------------------------------------------------------------------- | :------------------------------------- |
| SRS          | `document/vedio-service-step1/SRS_vedio-service-step1.md`               | 功能需求與非功能需求驗證基準           |
| Policy       | `core-policies/cloud-cdk.md`                                             | AWS CDK 架構設計與安全準則             |
| Policy       | `core-policies/doc-standard.md`                                          | 文件格式與視覺化標準                   |
| Feature Doc  | `feature-library/vedio-service-step1/feature-prompt.md`                 | 模組邏輯、業務規則與邊界案例           |
| Source       | `.source/vedio_service_v1.md`                                            | 系統架構圖與開發路線圖                 |

### 1.3 Revision History (版本修訂紀錄)

| Version / 版本 | Date / 日期 | Author / 作者   | Summary / 修訂摘要            |
| :------------- | :---------- | :-------------- | :---------------------------- |
| v0.1           | 2026-04-22  | Architect Prime | 初版草稿，依 SRS v0.1 與 feature-prompt 產出 |

---

## 2. Architecture Drivers / 架構驅動因子

### 2.1 Business Goals (業務目標)

- **Goal 1**: Validate that FFmpeg executes reliably in a serverless Lambda environment — this is the foundational risk to eliminate before building the full pipeline.
  確認 FFmpeg 在無伺服器 Lambda 環境中可靠執行，這是在建構完整管道前必須消除的基礎技術風險。
- **Goal 2**: Establish a cost-controlled S3 storage layer with lifecycle policies that automatically clean up source videos.
  建立具有生命週期政策的成本受控 S3 儲存層，自動清理原始影片。
- **Goal 3**: Create a reusable CDK infrastructure baseline that Phases 2–4 can extend with minimal rework.
  建立可重用的 CDK 基礎設施基線，第二至四階段可在最小改動下擴展。

### 2.2 Functional Drivers (功能驅動因素)

| Requirement ID | Driver / 驅動因素                     | Architectural Impact / 架構影響                                      |
| :------------- | :------------------------------------ | :-------------------------------------------------------------------- |
| F03            | FFmpeg must run in Lambda             | Lambda Layer for binary distribution; `/opt/bin/ffmpeg` path contract |
| F04            | Lambda must read/write S3             | IAM execution role with scoped S3 permissions; SDK-based file I/O     |
| F01            | Source videos auto-deleted after 1 day | S3 lifecycle rule in CDK `StorageStack`                               |
| F06            | Every invocation must be observable  | Structured JSON logging; CloudWatch log group with retention          |
| F08            | Infrastructure must be test-verified | CDK assertions module; unit test suite in `/test`                     |

### 2.3 Non-Functional Drivers (非功能驅動因素)

| Attribute / 品質屬性       | Target / 目標值                      | Architectural Response / 架構對策                                   |
| :------------------------- | :----------------------------------- | :------------------------------------------------------------------- |
| Performance / 效能         | < 30s for 10 MB MP4                  | Lambda memory = 2048 MB (CPU scales with memory in Lambda)           |
| Security / 安全            | Least-privilege IAM; no public S3    | Scoped IAM policy; `BlockPublicAccess.BLOCK_ALL` on both buckets     |
| Availability / 可用性      | On-demand, cold start acceptable     | Serverless Lambda — no warm instances required in Phase 1            |
| Scalability / 擴充性       | Must support SQS trigger in Phase 2  | Lambda event schema aligned with S3 event format from Phase 1        |
| Maintainability / 可維護性 | 100% IaC, no manual console changes  | AWS CDK v2 TypeScript; no hardcoded resource names                   |
| Observability / 可觀測性   | 100% invocation log coverage         | `console.log(JSON.stringify(...))` in handler; CW log group, 30 days |

### 2.4 Assumptions & Constraints (假設與限制)

- **Assumption 1**: FFmpeg binary compiled for Amazon Linux 2 (`x86_64`) is available as a local asset at `layers/ffmpeg/bin/ffmpeg`.
- **Assumption 2**: AWS CDK v2 (TypeScript) project is initialized; `aws-cdk-lib` and `@aws-sdk/client-s3` are installed.
- **Constraint 1**: Lambda ephemeral storage default is 512 MB. Input video files must be ≤ 400 MB.
- **Constraint 2**: Lambda has a maximum timeout of 15 minutes; Phase 1 sets it to 3 minutes.
- **Out of Scope**: SQS, DynamoDB, API Gateway, WebSocket, and frontend are not included in this phase.

---

## 3. Architecture Overview / 架構總覽

### 3.1 Design Philosophy (設計哲學)

- **Architecture Style / 架構風格**: Serverless Event-Driven Architecture — no persistent compute instances; all processing is triggered by events and managed by AWS-native services.
  無伺服器事件驅動架構：無持久運算實例，所有處理由事件觸發並由 AWS 原生服務管理。
- **Key Decisions / 關鍵決策**: Lambda + Lambda Layer for compute separation (binary vs. business logic); S3 for durable, cost-effective storage; IAM execution roles for identity without hardcoded credentials.
- **Boundary Strategy / 邊界策略**: Phase 1 is intentionally minimal — compute (BackendStack) and storage (StorageStack) are in separate CDK stacks to allow independent deployment and update cycles.

### 3.2 System Context Diagram (系統上下文圖)

```mermaid
flowchart LR
    Engineer["Backend Engineer\n(手動觸發測試)"]
    CLI["AWS CLI\n(Test Invoke Script)"]
    StorageStack["StorageStack\n(S3 Source Bucket\nS3 Public Bucket)"]
    BackendStack["BackendStack\n(VideoProcessor Lambda\nFFmpeg Layer)"]
    CW["CloudWatch Logs\n(/aws/lambda/VideoProcessor)"]

    Engineer -->|"Upload MP4"| StorageStack
    Engineer -->|"Invoke Lambda"| CLI
    CLI -->|"Event JSON {s3Key}"| BackendStack
    BackendStack -->|"GetObject MP4"| StorageStack
    BackendStack -->|"PutObject thumbnail.jpg"| StorageStack
    BackendStack -->|"Structured JSON Log"| CW
```

### 3.3 Architecture Summary (架構摘要)

1. **Separation of Stacks**: `StorageStack` and `BackendStack` are independent CDK stacks. Storage can be updated without touching Lambda, and vice versa.
   `StorageStack` 與 `BackendStack` 為獨立 CDK Stack，儲存層更新不影響 Lambda，反之亦然。
2. **Lambda Layer Isolation**: The FFmpeg binary is distributed as a Lambda Layer, keeping the function deployment package small and the binary versioned independently.
   FFmpeg binary 以 Lambda Layer 分發，保持函式部署包精簡且 binary 版本獨立管理。
3. **IAM Least Privilege**: The Lambda execution role is granted only the two specific S3 actions it needs, scoped to precise key prefixes — no wildcard resources.
   Lambda 執行角色僅被授予兩個特定 S3 操作，限制在精確的 key 前綴，無萬用字元資源。
4. **Observability First**: Structured JSON logging is built into the handler from day one, enabling CloudWatch Insights queries in future phases.
   結構化 JSON 日誌從第一天起內建於 handler，讓後續階段能使用 CloudWatch Insights 查詢。
5. **Forward Compatibility**: The Lambda input event schema uses S3 event format, ensuring Phase 2 SQS integration requires no handler code changes.
   Lambda 輸入事件結構使用 S3 事件格式，確保第二階段 SQS 整合無需修改 handler 程式碼。

---

## 4. Logical Architecture / 邏輯架構設計

### 4.1 Logical Layers (邏輯分層)

| Layer / 層級        | Responsibility / 職責                                         | Key Components / 主要組件                    | Depends On / 相依對象    |
| :------------------ | :------------------------------------------------------------ | :------------------------------------------- | :----------------------- |
| Compute             | Execute FFmpeg transcoding logic; S3 read/write              | VideoProcessor Lambda, FFmpeg Layer          | Storage Layer, IAM       |
| Storage             | Durable storage for source videos and processed thumbnails   | S3 Source Bucket, S3 Public Bucket           | —                        |
| Identity & Security | Least-privilege access control for Lambda execution          | IAM Execution Role, Bucket Policies          | Compute, Storage         |
| Observability       | Capture structured invocation telemetry                      | CloudWatch Log Group, Log Retention Policy   | Compute                  |
| IaC / Build         | Define, test, and deploy infrastructure                      | CDK StorageStack, CDK BackendStack, CDK Tests| AWS CDK v2, Node.js      |

### 4.2 Component Diagram (組件圖)

```mermaid
flowchart TD
    subgraph StorageStack["StorageStack"]
        S3Src["S3 Source Bucket\n(encrypted, lifecycle 1-day)"]
        S3Pub["S3 Public Bucket\n(encrypted, IAM-only)"]
    end

    subgraph BackendStack["BackendStack"]
        Layer["FFmpeg Lambda Layer\n(/opt/bin/ffmpeg)"]
        Lambda["VideoProcessor Lambda\n(Node.js 18.x, 2048 MB, 3 min)"]
        IAM["IAM Execution Role\n(s3:GetObject | s3:PutObject)"]
    end

    subgraph Observability["Observability"]
        CWLogs["CloudWatch Log Group\n(/aws/lambda/VideoProcessor)\n30-day retention"]
    end

    CLI["AWS CLI\n(Test Script)"] -->|"Invoke with {s3Key}"| Lambda
    Lambda -->|"GetObject uploads/*.mp4"| S3Src
    Lambda -->|"PutObject thumbnails/*.jpg"| S3Pub
    Lambda -->|"JSON structured log"| CWLogs
    Layer -.->|"mounted at /opt"| Lambda
    IAM -.->|"attached to"| Lambda
```

### 4.3 Core Logic Flow — Thumbnail Extraction (核心邏輯時序圖)

```mermaid
sequenceDiagram
    actor Engineer as Engineer / 工程師
    participant CLI as AWS CLI Script
    participant Lambda as VideoProcessor Lambda
    participant FFmpeg as FFmpeg (/opt/bin/ffmpeg)
    participant S3Src as S3 Source Bucket
    participant S3Pub as S3 Public Bucket
    participant CW as CloudWatch Logs

    Engineer->>CLI: aws lambda invoke --payload {s3Key}
    CLI->>Lambda: Invoke event {s3Bucket, s3Key}
    Lambda->>Lambda: Validate s3Key (non-empty, ends .mp4)
    Lambda->>S3Src: GetObject(s3Key)
    S3Src-->>Lambda: Binary stream → /tmp/input.mp4
    Lambda->>FFmpeg: exec /opt/bin/ffmpeg -ss 1 -i /tmp/input.mp4 -vframes 1 /tmp/thumbnail.jpg
    FFmpeg-->>Lambda: Exit 0 (success) or non-zero (failure)
    alt Success
        Lambda->>S3Pub: PutObject(thumbnails/{videoId}.jpg)
        S3Pub-->>Lambda: 200 OK
        Lambda->>CW: log {videoId, status:"OK", durationMs, thumbnailKey}
        Lambda-->>CLI: {status:"OK", thumbnailKey}
    else FFmpeg error
        Lambda->>CW: log {videoId, status:"FAILED", error}
        Lambda-->>CLI: {status:"FAILED", error}
    end
    Lambda->>Lambda: cleanup /tmp files
```

### 4.4 Architectural Decisions (架構決策)

| Decision ID | Topic / 主題                    | Options Considered / 評估方案                             | Final Decision / 最終決策                          | Trade-off / 取捨                                                    |
| :---------- | :------------------------------ | :-------------------------------------------------------- | :------------------------------------------------- | :------------------------------------------------------------------ |
| ADR-001     | FFmpeg distribution method      | (A) Bundle in function zip; (B) Lambda Layer              | (B) Lambda Layer                                   | Layer keeps function pkg < 50 MB; binary versioned independently    |
| ADR-002     | Lambda runtime language         | (A) Python 3.11; (B) Node.js 18.x                         | (B) Node.js 18.x                                   | Aligns with CDK TypeScript project; async I/O suits S3 streaming    |
| ADR-003     | Lambda memory configuration     | (A) 512 MB; (B) 1024 MB; (C) 2048 MB                     | (C) 2048 MB                                        | FFmpeg is CPU-intensive; Lambda CPU is proportional to memory       |
| ADR-004     | S3 access pattern (Phase 1)     | (A) Pre-signed URL; (B) IAM role via SDK                  | (B) IAM role via SDK                               | Simpler for internal Lambda access; pre-signed URL for Phase 3 only |
| ADR-005     | CDK Stack separation            | (A) Single stack; (B) StorageStack + BackendStack          | (B) Two stacks                                     | Allows independent deploy/update cycles; aligns with Phase 2 extension |

---

## 5. Data Architecture / 資料架構

### 5.1 Data Flow Overview (資料流概觀)

Phase 1 data flows are entirely synchronous within a single Lambda invocation:

1. **Input**: S3 key provided in the Lambda event payload (direct invocation).
2. **Download**: Lambda streams the S3 object to `/tmp/input.mp4` (ephemeral local storage).
3. **Process**: FFmpeg reads from `/tmp/input.mp4`, writes to `/tmp/thumbnail.jpg`.
4. **Upload**: Lambda streams `/tmp/thumbnail.jpg` to S3 public bucket.
5. **Log**: Lambda emits structured JSON to CloudWatch.
6. **Cleanup**: Lambda deletes `/tmp` files.

第一階段資料流完全在單次 Lambda 呼叫內同步進行，無非同步邊界或外部訊息匯流排。

### 5.2 Entity Relationship Diagram (ERD)

Phase 1 has no database. Data entities are S3 objects and Lambda runtime state.

```mermaid
erDiagram
    SOURCE_VIDEO {
        string s3Key PK "e.g. uploads/video-001.mp4"
        string bucket "Source bucket name"
        number sizeBytes "Max 400 MB"
        string contentType "video/mp4"
        datetime uploadedAt "S3 LastModified"
    }

    THUMBNAIL {
        string s3Key PK "e.g. thumbnails/{videoId}.jpg"
        string bucket "Public bucket name"
        string videoId "Derived from source s3Key"
        string contentType "image/jpeg"
        datetime createdAt "S3 LastModified"
    }

    INVOCATION_LOG {
        string requestId PK "Lambda request ID"
        string videoId "Derived key"
        string status "OK | FAILED"
        number durationMs "Execution time"
        string thumbnailKey "Output key (on success)"
        string error "Error message (on failure)"
        datetime timestamp "Invocation time"
    }

    SOURCE_VIDEO ||--o| THUMBNAIL : "processed into"
    SOURCE_VIDEO ||--|| INVOCATION_LOG : "triggers"
```

### 5.3 Data Dictionary (資料字典)

#### Entity: SOURCE_VIDEO (S3 Object in Source Bucket)

| Column / 欄位 | Type / 型別 | Constraint / 約束              | Index / 索引 | Sensitivity / 敏感等級 | Protection / 保護方式          | Description / 說明                      |
| :------------ | :---------- | :----------------------------- | :----------- | :--------------------- | :----------------------------- | :--------------------------------------- |
| s3Key         | String      | Non-empty; pattern `*.mp4`     | PK (S3 key)  | Low                    | S3 bucket-level encryption     | Object key, e.g. `uploads/video-001.mp4` |
| bucket        | String      | Must match source bucket name  | —            | Low                    | —                              | Source bucket name (env var)            |
| sizeBytes     | Number      | > 0; ≤ 400 MB soft limit       | —            | Low                    | —                              | File size validated before download     |
| contentType   | String      | Must be `video/mp4`            | —            | Low                    | —                              | S3 content type header                  |

#### Entity: THUMBNAIL (S3 Object in Public Bucket)

| Column / 欄位 | Type / 型別 | Constraint / 約束            | Index / 索引 | Sensitivity / 敏感等級 | Protection / 保護方式      | Description / 說明                          |
| :------------ | :---------- | :--------------------------- | :----------- | :--------------------- | :------------------------- | :------------------------------------------- |
| s3Key         | String      | Pattern `thumbnails/*.jpg`   | PK (S3 key)  | Low                    | S3 bucket-level encryption | Object key, e.g. `thumbnails/video-001.jpg` |
| videoId       | String      | Derived from source key      | —            | Low                    | —                          | Logical identifier linking source to output |
| contentType   | String      | `image/jpeg`                 | —            | Low                    | —                          | Set explicitly on PutObject                 |

### 5.4 Data Lifecycle (資料生命週期)

- **Create / 建立**: Source video created when engineer uploads manually to S3 Source Bucket. Thumbnail created when Lambda `PutObject` succeeds.
- **Read / 讀取**: Lambda reads source video once per invocation using IAM execution role. No public read access in Phase 1.
- **Update / 更新**: Re-invoking Lambda with the same `s3Key` overwrites the existing thumbnail in the public bucket.
- **Delete / 刪除**: Source video auto-deleted after 1 day via S3 lifecycle rule. Thumbnail requires manual deletion or future lifecycle policy.
- **Retention / 保留政策**: Source video: 1 day. Thumbnail: indefinite until Phase 4 policy is added. Lambda logs: 30 days (CloudWatch retention).
- **Archival / 歸檔策略**: Not applicable in Phase 1.

---

## 6. Integration Architecture / 整合架構

### 6.1 External Interfaces (外部介面)

| Interface / 介面    | Type / 類型 | Direction / 方向 | Protocol / 協定      | Authentication / 驗證方式 | Failure Handling / 失敗處理                   |
| :------------------ | :---------- | :--------------- | :------------------- | :------------------------ | :-------------------------------------------- |
| S3 Source Bucket    | AWS Service | Inbound (read)   | AWS SDK (HTTPS/TLS)  | IAM Execution Role        | `NoSuchKey` → log and return FAILED           |
| S3 Public Bucket    | AWS Service | Outbound (write) | AWS SDK (HTTPS/TLS)  | IAM Execution Role        | `AccessDenied` → log and throw (no retry)     |
| FFmpeg Process      | OS Process  | Internal (exec)  | Process spawn (OS)   | OS execution permissions  | Non-zero exit → catch, log, return FAILED     |
| CloudWatch Logs     | AWS Service | Outbound (write) | AWS SDK (HTTPS/TLS)  | Lambda managed role       | Best-effort; no business logic dependency     |
| AWS CLI (test)      | Manual tool | Inbound trigger  | HTTPS/TLS            | IAM user/role (developer) | N/A — development-only trigger                |

### 6.2 API Contract Guidelines (API 契約準則)

Lambda is invoked directly in Phase 1 (no HTTP API). Input event schema:

```typescript
// Input Event Schema (direct invocation)
interface VideoProcessorEvent {
  s3Bucket: string;   // Required: name of source bucket
  s3Key: string;      // Required: object key, must match *.mp4
}

// Output Response Schema
interface VideoProcessorResponse {
  status: "OK" | "FAILED";
  thumbnailKey?: string;  // Present on OK
  error?: string;         // Present on FAILED
  durationMs: number;
}
```

- **Versioning**: No API versioning in Phase 1 (direct invocation).
- **Error Model**: All errors return `{ status: "FAILED", error: "<message>", durationMs }` — never throw uncaught exceptions to the caller.
- **Idempotency**: Safe to re-invoke with the same `s3Key`; overwrites the existing thumbnail.
- **Backward Compatibility**: Phase 2 wraps the input inside an SQS message body using the S3 Event Notification schema — ensure `s3Key` extraction is compatible.

### 6.3 Event & Message Design (事件與訊息設計)

Phase 1 uses direct invocation only. No event bus in this phase.

| Event / 事件           | Producer / 發送端 | Consumer / 消費端      | Delivery / 傳遞模式 | Retry / 重試 | DLQ / 死信處理 |
| :--------------------- | :---------------- | :--------------------- | :------------------ | :----------- | :------------- |
| Lambda direct invoke   | AWS CLI (dev)     | VideoProcessor Lambda  | Synchronous         | None         | None           |
| *(Phase 2: S3 Event → SQS → Lambda)* | — | — | — | — | — |

---

## 7. Deployment & Infrastructure / 基礎架構與部署

### 7.1 Deployment Strategy (部署策略)

- **Runtime / 執行環境**: AWS Lambda (managed serverless); Node.js 18.x runtime; Amazon Linux 2 OS.
- **Packaging / 封裝方式**: CDK bundles Lambda handler code via `Code.fromAsset()`. FFmpeg Layer packaged via `Code.fromAsset("layers/ffmpeg/")`.
- **Orchestration / 編排平台**: AWS CDK v2 TypeScript (`cdk deploy`). Two stacks: `StorageStack` first, then `BackendStack`.
- **Environment Strategy**: `dev` — `removalPolicy: DESTROY` for buckets; `prod` — `removalPolicy: RETAIN`.

### 7.2 Resource Distribution (資源分布圖)

```mermaid
flowchart TB
    subgraph AWSAccount["AWS Account / Region"]
        subgraph StorageStack["StorageStack (CDK)"]
            S3Src["S3 Source Bucket\n[encrypted | lifecycle 1d | block public]"]
            S3Pub["S3 Public Bucket\n[encrypted | block public | IAM-only]"]
        end

        subgraph BackendStack["BackendStack (CDK)"]
            FFmpegLayer["FFmpeg Lambda Layer\n[/opt/bin/ffmpeg]"]
            Lambda["VideoProcessor Lambda\n[Node.js 18.x | 2048 MB | 3 min]"]
            IAMRole["IAM Execution Role\n[s3:GetObject@src | s3:PutObject@pub]"]
            CWLogGroup["CW Log Group\n[/aws/lambda/VideoProcessor | 30d]"]
        end

        Lambda -->|"GetObject"| S3Src
        Lambda -->|"PutObject"| S3Pub
        Lambda -->|"Logs"| CWLogGroup
        FFmpegLayer -.->|"Layer mount"| Lambda
        IAMRole -.->|"Execution role"| Lambda
    end

    CLI["AWS CLI\n(Developer Machine)"] -->|"Invoke"| Lambda
```

### 7.3 CDK Stack Structure (CDK Stack 結構)

```typescript
// lib/storage-stack.ts
export class StorageStack extends cdk.Stack {
  public readonly sourceBucket: s3.Bucket;
  public readonly publicBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    // sourceBucket: encryption, blockPublicAccess, lifecycle 1-day expiry
    // publicBucket: encryption, blockPublicAccess
  }
}

// lib/backend-stack.ts
export class BackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: BackendStackProps) {
    // ffmpegLayer: LayerVersion from asset "layers/ffmpeg/"
    // videoProcessorFn: Function, Node.js 18.x, 2048 MB, 3 min, ffmpegLayer attached
    // IAM: grantRead(sourceBucket, "uploads/*"), grantWrite(publicBucket, "thumbnails/*")
    // env: OUTPUT_BUCKET, THUMBNAIL_AT_SEC
    // logGroup: LogGroup with retention 30 days
  }
}
```

---

## 8. Security Architecture / 安全架構

### 8.1 IAM Policy Design

Lambda execution role grants exactly:

```json
{
  "Effect": "Allow",
  "Action": ["s3:GetObject"],
  "Resource": "arn:aws:s3:::source-bucket-name/uploads/*"
},
{
  "Effect": "Allow",
  "Action": ["s3:PutObject"],
  "Resource": "arn:aws:s3:::public-bucket-name/thumbnails/*"
}
```

- No `s3:*` wildcard actions.
- No `*` resource ARN.
- CloudWatch Logs permissions added by CDK automatically via `LogGroup.grantWrite`.

### 8.2 S3 Bucket Security

| Bucket           | Public Access | Encryption         | Bucket Policy         | CORS         |
| :--------------- | :------------ | :----------------- | :-------------------- | :----------- |
| Source Bucket    | BLOCK_ALL     | S3_MANAGED         | IAM role only (read)  | None needed  |
| Public Bucket    | BLOCK_ALL     | S3_MANAGED         | IAM role only (write) | Phase 3 only |

### 8.3 Secrets & Credentials

- No hardcoded AWS credentials in Lambda code, Layer, or CDK.
- Lambda accesses AWS services exclusively via its IAM execution role (instance metadata).
- Environment variables (`OUTPUT_BUCKET`, `THUMBNAIL_AT_SEC`) contain only non-sensitive configuration values.

---

## 9. Observability Design / 可觀測性設計

### 9.1 Logging Strategy

Every Lambda invocation emits two structured JSON log entries:

```json
// Invocation start
{ "event": "start", "videoId": "...", "s3Key": "...", "timestamp": "..." }

// Invocation end
{ "event": "end", "videoId": "...", "status": "OK", "durationMs": 12345, "thumbnailKey": "thumbnails/..." }
// or on failure:
{ "event": "end", "videoId": "...", "status": "FAILED", "durationMs": 5000, "error": "FFmpeg exited with code 1" }
```

### 9.2 Alarms (Phase 1 — Basic)

| Alarm / 告警                     | Condition / 條件                        | Action / 動作          |
| :------------------------------- | :-------------------------------------- | :--------------------- |
| Lambda Error Rate                | `Errors > 0` in 5-minute window         | CloudWatch notification (SNS optional) |
| Lambda Duration                  | `Duration > 25,000 ms` (P99)            | CloudWatch notification |

### 9.3 Metrics to Monitor

- `Lambda.Duration` — Track FFmpeg processing time per invocation.
- `Lambda.Errors` — Track function failures.
- `S3.NumberOfObjects` — Track public bucket thumbnail count growth.

---

## 10. Traceability / 可追溯性

| SAD Section            | SRS Requirement               | Test Plan Reference     |
| :--------------------- | :---------------------------- | :---------------------- |
| §4.2 Component Diagram | F01, F02 (S3 buckets)         | TestPlan T01, T02       |
| §4.3 Sequence Diagram  | F04 (VideoProcessor Lambda)   | TestPlan T04–T06        |
| §4.4 ADR-001           | F03 (FFmpeg Layer)            | TestPlan T03, N01       |
| §6.1 Interfaces        | F05 (IAM Role)                | TestPlan T07, N02       |
| §8 Security            | SRS §8.3 (Security & Compliance) | TestPlan Security §5.4 |
| §9 Observability       | F06 (CloudWatch Logging)      | TestPlan T09            |
