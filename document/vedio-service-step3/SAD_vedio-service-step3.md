# Software Architecture Design (SAD): Video Service — Phase 3 Upload API & Frontend

# 軟體架構設計書（SAD）：影片服務 — 第三階段 上傳 API 與前端介面

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 目的**: Describe the architectural decisions and component design for Phase 3 — API Gateway REST API for pre-signed URL generation, a Vue 3 frontend served via CloudFront, and the secure browser-direct S3 upload flow.
  描述第三階段的架構決策與元件設計：API Gateway 預簽名 URL 產生、CloudFront 服務的 Vue 3 前端，以及安全的瀏覽器直接 S3 上傳流程。
- **Scope**: `ApiStack` (API GW + Lambda), `FrontendStack` (S3 + CloudFront OAC), CORS, IAM, Vite build pipeline.
- **Audience**: Architect, Frontend Engineer, Backend Engineer, DevOps, QA.

### 1.2 References (參考資料)

| Type     | File                                                            |
| :------- | :-------------------------------------------------------------- |
| SRS      | `document/vedio-service-step3/SRS_vedio-service-step3.md`      |
| Feature  | `feature-library/vedio-service-step3/feature-prompt.md`        |
| Policy   | `core-policies/cloud-cdk.md`                                    |
| Phase 2  | `document/vedio-service-step2/SAD_vedio-service-step2.md`      |

### 1.3 Revision History

| Version | Date       | Author          | Summary                  |
| :------ | :--------- | :-------------- | :----------------------- |
| v0.1    | 2026-04-22 | Architect Prime | 初版草稿                 |

---

## 2. Architecture Drivers / 架構驅動因子

### 2.1 Key Functional Drivers

- **Secure Upload**: Browser cannot have AWS credentials — pre-signed POST URL pattern solves this.
- **Direct-to-S3 Upload**: Avoid Lambda as a proxy (avoids 3-min timeout and 6 MB payload limit for large videos).
- **SPA Frontend**: Vue 3 app with client-side routing; requires CloudFront custom error page (`404 → index.html`).

### 2.2 Key Quality Attribute Drivers

- **Security**: CORS restricted to CloudFront origin; `Content-Type: video/mp4` enforced in S3 policy condition; URL expiry enforced.
- **Performance**: Browser uploads directly to S3 (no Lambda intermediary) — maximizes throughput for large files.
- **Maintainability**: All infrastructure (API GW, Lambda, S3, CloudFront) defined in CDK. Vite build vars injected at CI build time.
- **Operability**: CloudFront serves HTTPS automatically; API GW has built-in request throttling.

---

## 3. System Context Diagram / 系統情境圖

```mermaid
graph TB
    subgraph browser [Browser — User Device]
        VUE["Vue 3 App\n(served by CloudFront)"]
    end

    subgraph aws [AWS Cloud — Phase 3]
        subgraph api [ApiStack]
            APIGW["API Gateway REST\nGET /upload-url"]
            GETURL["GetUploadUrlLambda\n(Node.js 18, 256 MB)"]
        end
        subgraph frontend [FrontendStack]
            FE_S3["S3 Frontend Bucket\n(private, website assets)"]
            CF["CloudFront Distribution\n(OAC + HTTPS)"]
        end
        subgraph storage [StorageStack (Phase 1)]
            SRC["S3 Source Bucket\n(uploads/)"]
        end
        subgraph downstream [Phase 2 Pipeline]
            SQS["SQS videoQueue"]
            VP["VideoProcessor Lambda"]
            DDB["DynamoDB videos"]
        end
    end

    VUE -- "GET /upload-url?filename=" --> APIGW
    APIGW --> GETURL
    GETURL -- "createPresignedPost" --> SRC
    GETURL -- "returns {uploadUrl, fields, videoId}" --> VUE
    VUE -- "POST {uploadUrl} FormData" --> SRC
    SRC -- "ObjectCreated" --> SQS
    SQS --> VP --> DDB
    CF -- "serves" --> FE_S3
    VUE -- "loaded from" --> CF
```

---

## 4. Component Architecture / 元件架構

### 4.1 Component Diagram

```mermaid
graph LR
    subgraph ApiStack
        APIGW["API Gateway REST\n/upload-url GET\nCORS: CloudFront origin only"]
        GETURL["Lambda: GetUploadUrlLambda\nruntime: Node.js 18\nmemory: 256 MB\nenv: SOURCE_BUCKET\nenv: CLOUDFRONT_DOMAIN"]
        IAM_A["IAM Role\ns3:PutObject → sourceBucket/uploads/*"]
        APIGW -- "integration" --> GETURL
        GETURL -- "assumes" --> IAM_A
    end

    subgraph FrontendStack
        FE_S3["S3: frontendBucket\nBlockPublicAccess.BLOCK_ALL\nwebsite assets"]
        CF["CloudFront Distribution\nViewerProtocolPolicy: REDIRECT_TO_HTTPS\nOAC: grants CF read from S3\n404 → /index.html"]
        CF -- "OAC read" --> FE_S3
    end

    subgraph Build["CI / Vite Build"]
        VITE["npm run build\nVITE_API_URL injected\nVITE_WS_URL injected (Phase 4)"]
        DIST["dist/ folder → S3 sync"]
    end

    VITE --> DIST --> FE_S3
```

### 4.2 New CDK Stacks: `ApiStack` and `FrontendStack`

```typescript
// Illustrative: ApiStack
export class ApiStack extends Stack {
  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const fn = new NodejsFunction(this, 'GetUploadUrlFn', {
      runtime: Runtime.NODEJS_18_X,
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: {
        SOURCE_BUCKET: props.sourceBucket.bucketName,
        CLOUDFRONT_DOMAIN: props.cloudfrontDomain,
      },
    });

    props.sourceBucket.grantPut(fn, 'uploads/*');

    const api = new RestApi(this, 'VideoApi', {
      defaultCorsPreflightOptions: {
        allowOrigins: [`https://${props.cloudfrontDomain}`],
        allowMethods: Cors.DEFAULT_METHODS,
      },
    });
    api.root.addResource('upload-url').addMethod('GET',
      new LambdaIntegration(fn));
  }
}

// Illustrative: FrontendStack
export class FrontendStack extends Stack {
  public readonly distribution: Distribution;
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const bucket = new Bucket(this, 'FrontendBucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    this.distribution = new Distribution(this, 'FrontendDist', {
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      errorResponses: [
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html' },
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html' },
      ],
    });

    new BucketDeployment(this, 'DeployFrontend', {
      sources: [Source.asset('../frontend/dist')],
      destinationBucket: bucket,
      distribution: this.distribution,
      distributionPaths: ['/*'],
    });
  }
}
```

### 4.3 Sequence Diagram: Browser Upload Flow

```mermaid
sequenceDiagram
    participant USER as Browser (User)
    participant CF as CloudFront
    participant APIGW as API Gateway
    participant GETURL as GetUploadUrlLambda
    participant S3SRC as S3 Source Bucket
    participant SQS as SQS videoQueue

    USER->>CF: GET https://{cloudfront}/index.html
    CF-->>USER: Vue 3 app HTML/JS

    USER->>APIGW: GET /upload-url?filename=myvideo.mp4\n(Origin: https://{cloudfront})
    Note over APIGW: CORS preflight OK (CloudFront origin)
    APIGW->>GETURL: invoke
    GETURL->>GETURL: uuid() → videoId\ncreatePresignedPost(key: uploads/{videoId}.mp4, expires: 900s)
    GETURL-->>APIGW: { uploadUrl, fields, videoId }
    APIGW-->>USER: HTTP 200 { uploadUrl, fields, videoId }

    USER->>USER: Construct FormData with fields + file
    USER->>S3SRC: POST {uploadUrl} multipart FormData\n(Direct browser-to-S3 — no Lambda proxy)
    Note over S3SRC: Validates policy, expiry, Content-Type
    S3SRC-->>USER: HTTP 204 No Content

    USER->>USER: Progress bar 100%\nDisplay "Upload complete. Video ID: {videoId}"

    S3SRC->>SQS: ObjectCreated event (Phase 2 pipeline)
```

### 4.4 Architectural Decision Records (ADR)

| ADR ID  | Decision                                        | Rationale                                                      | Alternatives Rejected               |
| :------ | :---------------------------------------------- | :------------------------------------------------------------- | :---------------------------------- |
| ADR-001 | Pre-signed POST URL (not PUT URL)               | POST supports multipart `fields` (policy, signature) required for file upload; PUT requires CORS preflight with exact headers | Pre-signed PUT URL (less flexible for browser) |
| ADR-002 | Browser-direct S3 upload (not Lambda proxy)     | Lambda 6 MB payload limit and 3-min timeout make large file proxy impractical | Lambda proxy upload (size constraint) |
| ADR-003 | CloudFront OAC (not OAI)                        | OAI is deprecated in favor of OAC for new distributions; better security model | OAI (legacy, not recommended)       |
| ADR-004 | Vue 3 + Vite (not React/Angular)                | Lightweight; fast build; Bootstrap 5 integration; team familiarity | React (heavier; not specified in feature-prompt) |
| ADR-005 | `VITE_API_URL` injected at build time           | Frontend cannot call backend API without knowing the URL; env var injected by CI avoids hardcoding | Hardcoded URL (breaks multi-env support) |

---

## 5. Data Architecture / 資料架構

### 5.1 ERD — Phase 3 Additions

```mermaid
erDiagram
    BROWSER_SESSION ||--|| PRESIGNED_URL_REQUEST : "1 per upload"
    PRESIGNED_URL_REQUEST ||--|| PRESIGNED_URL : "generates"
    PRESIGNED_URL ||--|| S3_UPLOAD : "authorizes"
    S3_UPLOAD ||--|| SQS_MESSAGE : "triggers (Phase 2)"

    PRESIGNED_URL {
        string videoId PK
        string uploadUrl
        object fields
        int expirySeconds
        string s3KeyPrefix
    }
```

### 5.2 Pre-signed POST URL Fields (資料字典)

| Field               | Type   | Description                                     |
| :------------------ | :----- | :---------------------------------------------- |
| `uploadUrl`         | string | S3 endpoint URL for POST submission              |
| `fields.key`        | string | `uploads/{videoId}.mp4` — target S3 key         |
| `fields.AWSAccessKeyId` | string | Temporary credential (from Lambda execution role STS) |
| `fields.Policy`     | string | Base64-encoded S3 policy document with conditions |
| `fields.Signature`  | string | HMAC-SHA256 signature of the policy              |
| `fields.x-amz-security-token` | string | STS session token                    |
| `fields.Content-Type` | string | `video/mp4` (required condition)               |
| `videoId`           | string | UUID v4 — returned to browser for Phase 4 use  |

---

## 6. Integration Architecture / 整合架構

### 6.1 API Gateway Contract

| Attribute   | Value                                          |
| :---------- | :--------------------------------------------- |
| Method      | GET                                            |
| Path        | `/upload-url`                                  |
| Query Param | `filename` (required string)                   |
| Response    | `{ uploadUrl: string, fields: object, videoId: string }` |
| CORS Origin | `https://{CLOUDFRONT_DOMAIN}` only             |
| Status Codes| 200 (success), 400 (missing param), 500 (internal) |

### 6.2 CORS Configuration

```typescript
// API Gateway CORS
defaultCorsPreflightOptions: {
  allowOrigins: [`https://${props.cloudfrontDomain}`],
  allowMethods: ['GET', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
}

// S3 Source Bucket CORS (for browser direct upload)
cors: [{
  allowedMethods: [HttpMethods.POST],
  allowedOrigins: [`https://${props.cloudfrontDomain}`],
  allowedHeaders: ['*'],
  exposedHeaders: ['ETag'],
}]
```

### 6.3 Vite Environment Variables

| Variable        | Build-time Value Example            | Consumer         |
| :-------------- | :---------------------------------- | :--------------- |
| `VITE_API_URL`  | `https://abc123.execute-api.ap-northeast-1.amazonaws.com/prod` | Vue frontend |
| `VITE_WS_URL`   | (empty in Phase 3; used in Phase 4) | Vue frontend     |

---

## 7. Frontend Architecture / 前端架構

### 7.1 Vue 3 App Structure

```
frontend/
├── src/
│   ├── App.vue                  # Root component
│   ├── components/
│   │   └── VideoUploader.vue    # File picker + progress + status
│   ├── services/
│   │   └── api.ts               # getUploadUrl() — calls VITE_API_URL
│   └── main.ts
├── vite.config.ts               # VITE_API_URL from .env
└── package.json
```

### 7.2 Upload Flow in Vue Component (Pseudocode)

```typescript
async function upload(file: File) {
  // 1. Get pre-signed URL
  const { uploadUrl, fields, videoId } = await api.getUploadUrl(file.name);

  // 2. Build FormData
  const formData = new FormData();
  Object.entries(fields).forEach(([k, v]) => formData.append(k, v as string));
  formData.append('file', file); // Must be last

  // 3. XHR upload with progress
  const xhr = new XMLHttpRequest();
  xhr.upload.onprogress = (e) => { progress.value = (e.loaded / e.total) * 100; };
  xhr.open('POST', uploadUrl);
  xhr.send(formData);
  xhr.onload = () => {
    if (xhr.status === 204) status.value = `Upload complete. Video ID: ${videoId}`;
    else status.value = 'Upload failed. Please try again.';
  };
}
```

---

## 8. Security Architecture / 安全架構

### 8.1 Threat Model for Pre-signed URL

| Threat                        | Mitigation                                                   |
| :---------------------------- | :----------------------------------------------------------- |
| URL reuse after expiry        | S3 enforces 900-second expiry; returns 403                  |
| Key path injection            | Lambda generates key as `uploads/{uuid}.mp4`; no user input in key |
| Non-MP4 file upload           | S3 Policy condition: `Content-Type: video/mp4`              |
| Unlimited file size           | S3 policy `content-length-range` condition (0 to 500 MB)   |
| CORS bypass                   | S3 CORS only allows CloudFront origin; API GW CORS same    |

### 8.2 IAM Role for GetUploadUrlLambda

```json
{
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:PutObject"],
    "Resource": "arn:aws:s3:::{sourceBucket}/uploads/*",
    "Condition": {
      "StringEquals": { "s3:RequestObjectTag/Content-Type": "video/mp4" }
    }
  }]
}
```

---

## 9. Observability Architecture / 可觀測性架構

### 9.1 CloudWatch Logs Schema for GetUploadUrlLambda

```json
{
  "timestamp": "2026-04-22T10:01:00.000Z",
  "level": "INFO",
  "function": "GetUploadUrlLambda",
  "videoId": "550e8400-...",
  "filename": "myvideo.mp4",
  "presignedUrlExpiry": 900,
  "durationMs": 120
}
```

### 9.2 API Gateway Metrics to Monitor

| Metric                 | Purpose                                      |
| :--------------------- | :------------------------------------------- |
| `IntegrationLatency`   | Lambda response time; target < 2s            |
| `4XXError`             | CORS rejections, missing params              |
| `5XXError`             | Lambda errors, S3 access issues              |
| `Count`                | Upload URL request volume                    |

---

## 10. Deployment Architecture / 部署架構

### 10.1 CDK Stack Dependency Graph (Phase 3 additions)

```
StorageStack (Phase 1)
    ↓
DataStack (Phase 2)
    ↓
BackendStack (Phase 1+2)
    ↓
FrontendStack (Phase 3, new) ← needs CloudFront domain first
    ↓
ApiStack (Phase 3, new) ← needs CloudFront domain + source bucket
```

**Deploy order**: `FrontendStack` first (to get CloudFront domain) → `ApiStack` (inject domain into CORS) → Vite build with `VITE_API_URL` → S3 sync.

---

## 11. Traceability / 可追溯性

| SAD Section        | SRS ID    | Feature Prompt Section              | Test Plan Reference |
| :----------------- | :-------- | :---------------------------------- | :------------------ |
| §4.2 ApiStack CDK  | F01, F02  | feature-prompt §1.1, §2.1           | T01, T02, T03, T04  |
| §6.2 CORS          | F04       | feature-prompt §4 (CORS)            | T05, N02            |
| §4.2 FrontendStack | F05       | feature-prompt §3.1                 | T06, T07            |
| §7 Vue App         | F06       | feature-prompt §2.2                 | T08, T09            |
| §6.3 Vite Env Vars | F07       | feature-prompt §3.2                 | T10                 |
| §8.1 Threat Model  | F08       | feature-prompt §5 (Expiry)          | N03                 |
| §4.3 Sequence      | F09       | feature-prompt §2.1 (videoId)       | T04                 |
| §8.2 IAM           | F03       | feature-prompt §4 (Permissions)     | N01                 |
