# Software Architecture Design (SAD): Video Service — Phase 2 Async Decoupling & State

# 軟體架構設計書（SAD）：影片服務 — 第二階段 非同步解耦與資料持久化

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 文件目的**: Describe the architectural decisions and component design for Phase 2 of the async video processing system — introducing SQS, DLQ, and DynamoDB to Phase 1's Lambda + S3 architecture.
  描述第二階段非同步影片處理系統的架構決策與元件設計。
- **Scope / 架構範圍**: `DataStack` (SQS + DynamoDB), `StorageStack` extension (S3 event notification), `BackendStack` extension (Lambda SQS trigger + DynamoDB integration), CloudWatch DLQ alarm.
- **Audience / 讀者對象**: Architect, Backend Engineer, DevOps, QA.

### 1.2 References (參考資料)

| Type / 類型  | File / 檔案                                                              |
| :----------- | :----------------------------------------------------------------------- |
| SRS          | `document/vedio-service-step2/SRS_vedio-service-step2.md`               |
| Feature Doc  | `feature-library/vedio-service-step2/feature-prompt.md`                 |
| Policy       | `core-policies/cloud-cdk.md`                                             |
| Phase 1 SAD  | `document/vedio-service-step1/SAD_vedio-service-step1.md`               |

### 1.3 Revision History (版本修訂紀錄)

| Version / 版本 | Date / 日期 | Author / 作者   | Summary / 修訂摘要                     |
| :------------- | :---------- | :-------------- | :------------------------------------- |
| v0.1           | 2026-04-22  | Architect Prime | 初版草稿，依 SRS v0.1 與 feature-prompt 產出 |

---

## 2. Architecture Drivers / 架構驅動因子

### 2.1 Key Functional Drivers (功能驅動)

- **SQS Buffering**: Absorb burst uploads without exceeding Lambda concurrency limits.
- **State Persistence**: Record video processing lifecycle (PROCESSING → COMPLETED/FAILED) in DynamoDB for downstream Phase 4 use.
- **DLQ Safety Net**: Capture permanently-failed messages after 3 retries with immediate observability via CloudWatch alarm.

### 2.2 Key Quality Attribute Drivers (品質屬性驅動)

- **Reliability / 可靠性**: At-least-once message delivery via SQS. DLQ prevents silent message loss.
- **Idempotency / 冪等性**: `attribute_not_exists(videoId)` DynamoDB condition prevents duplicate records on redelivered messages.
- **Scalability / 擴充性**: SQS decouples ingestion rate from Lambda concurrency, allowing messages to queue during burst without throttling.
- **Observability / 可觀測性**: Every state transition is logged to CloudWatch. DLQ depth alarm surfaces failures within minutes.

---

## 3. System Context Diagram / 系統情境圖

```mermaid
graph TB
    subgraph external [External Actors / 外部參與者]
        ENG["Engineer (CLI / test script)"]
    end

    subgraph aws [AWS Cloud — Phase 2]
        subgraph storage [StorageStack]
            SRC["S3 Source Bucket\n(+ Event Notification)"]
        end
        subgraph data [DataStack]
            SQS["SQS videoQueue\n(visibility: 4 min)"]
            DLQ["SQS DLQ\n(maxReceiveCount: 3)"]
            DDB["DynamoDB videos\n(PK: videoId)"]
            CWA["CloudWatch Alarm\n(DLQ depth > 0)"]
        end
        subgraph backend [BackendStack]
            VP["VideoProcessor Lambda\n(Node.js 18, 2048 MB, 3 min)"]
            FF["FFmpeg Lambda Layer\n(/opt/bin/ffmpeg)"]
            PUB["S3 Public Bucket\n(thumbnails/)"]
        end
        CWL["CloudWatch Logs"]
    end

    ENG -- "aws s3 cp *.mp4" --> SRC
    SRC -- "ObjectCreated event" --> SQS
    SQS -- "SQS trigger (batchSize:1)" --> VP
    SQS -- "after 3 failures" --> DLQ
    DLQ -- "depth > 0" --> CWA
    VP -- "writes state" --> DDB
    VP -- "executes ffmpeg" --> FF
    VP -- "uploads thumbnail" --> PUB
    VP -- "structured JSON log" --> CWL
```

---

## 4. Component Architecture / 元件架構

### 4.1 Component Diagram (元件圖)

```mermaid
graph LR
    subgraph DataStack
        SQS["SQS: videoQueue\nvisibilityTimeout: 4 min\nencryption: SQS_MANAGED"]
        DLQ["SQS: videoQueueDlq\nmaxReceiveCount: 3"]
        DDB["DynamoDB: videos\nPK: videoId String\nbillingMode: PAY_PER_REQUEST\nencryption: AWS_MANAGED\nremovalPolicy: RETAIN"]
        CWA["CloudWatch Alarm\nDLQ ApproxVisible > 0"]
        SQS -- "deadLetterQueue" --> DLQ
        DLQ -- "metric" --> CWA
    end

    subgraph StorageStack
        SRC["S3: sourceBucket\n+ addEventNotification\nObjectCreated → SQS"]
    end

    subgraph BackendStack
        VP["Lambda: VideoProcessor\nenv: TABLE_NAME\nenv: PUBLIC_BUCKET\nmemory: 2048 MB\ntimeout: 3 min"]
        FF["Lambda Layer: ffmpeg\n/opt/bin/ffmpeg"]
        PUB["S3: publicBucket\nthumbnails/"]
        ROLE["IAM Role\n+ sqs:ReceiveMessage\n+ sqs:DeleteMessage\n+ dynamodb:PutItem\n+ dynamodb:UpdateItem"]
        VP -- "uses" --> FF
        VP -- "uploads" --> PUB
        VP -- "assumes" --> ROLE
    end

    SRC -- "ObjectCreated" --> SQS
    SQS -- "SqsEventSource batchSize:1" --> VP
    VP -- "PutItem / UpdateItem" --> DDB
```

### 4.2 New CDK Stack: `DataStack`

```typescript
// Illustrative CDK structure for DataStack (Phase 2)
export class DataStack extends Stack {
  public readonly videoQueue: Queue;
  public readonly videosTable: Table;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    // DLQ
    const dlq = new Queue(this, 'VideoQueueDlq', {
      encryption: QueueEncryption.SQS_MANAGED,
      retentionPeriod: Duration.days(14),
    });

    // Main queue
    this.videoQueue = new Queue(this, 'VideoQueue', {
      visibilityTimeout: Duration.minutes(4),       // > Lambda timeout (3 min)
      encryption: QueueEncryption.SQS_MANAGED,
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
    });

    // DynamoDB
    this.videosTable = new Table(this, 'VideosTable', {
      tableName: 'videos',
      partitionKey: { name: 'videoId', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      encryption: TableEncryption.AWS_MANAGED,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // CloudWatch Alarm
    dlq.metricApproximateNumberOfMessagesVisible().createAlarm(this, 'DlqAlarm', {
      threshold: 1,
      evaluationPeriods: 1,
      alarmDescription: 'DLQ depth > 0: investigate failed video processing',
    });
  }
}
```

### 4.3 Sequence Diagram: S3 Upload → SQS → Lambda → DynamoDB

```mermaid
sequenceDiagram
    participant ENG as Engineer
    participant S3 as S3 Source Bucket
    participant SQS as SQS videoQueue
    participant DLQ as SQS DLQ
    participant VP as VideoProcessor Lambda
    participant DDB as DynamoDB videos
    participant PUB as S3 Public Bucket
    participant CWL as CloudWatch Logs

    ENG->>S3: PUT uploads/video001.mp4
    S3->>SQS: S3 ObjectCreated event (JSON)
    Note over SQS: Message visibility locked (4 min)

    SQS->>VP: Deliver message (batchSize:1)
    VP->>DDB: PutItem { videoId, status:"PROCESSING", s3Key, createdAt }
    Note over DDB: ConditionExpression: attribute_not_exists(videoId)

    VP->>S3: GetObject uploads/video001.mp4
    S3-->>VP: MP4 binary stream
    VP->>VP: exec /opt/bin/ffmpeg → thumbnail.jpg (in /tmp)
    VP->>PUB: PutObject thumbnails/video001.jpg
    PUB-->>VP: ETag
    VP->>DDB: UpdateItem { status:"COMPLETED", thumbnailKey, processedAt }
    VP->>CWL: log { videoId, status:"COMPLETED", durationMs }
    Note over SQS: Lambda returns → SQS deletes message

    alt FFmpeg fails (up to 3 retries)
        VP->>DDB: UpdateItem { status:"FAILED", errorMessage }
        VP->>CWL: log { videoId, status:"FAILED", error }
        VP--xSQS: throws error → visibility timeout expires
        Note over SQS: Retry 1, 2, 3...
        SQS->>DLQ: Move message to DLQ after maxReceiveCount=3
    end
```

### 4.4 Architectural Decision Records (ADR)

| ADR ID | Decision / 決策                                     | Rationale / 理由                                               | Alternatives Rejected / 棄用方案       |
| :----- | :--------------------------------------------------- | :------------------------------------------------------------- | :------------------------------------- |
| ADR-001 | Use SQS Standard Queue (not FIFO)                  | Phase 2 doesn't require strict ordering; standard is cheaper and simpler | FIFO queue (unnecessary ordering cost) |
| ADR-002 | SQS visibility timeout = 4 min (> Lambda 3 min)    | Prevents duplicate Lambda execution for the same message      | 3 min (would cause duplicate processing) |
| ADR-003 | DynamoDB `removalPolicy: RETAIN` in all environments | Prevents accidental data loss on CDK destroy                  | DESTROY (risk of data loss in dev)     |
| ADR-004 | `batchSize: 1` on SQS event source                 | Simplest error handling for Phase 2; failed message scoped to 1 video | batchSize > 1 (partial batch failures harder to handle) |
| ADR-005 | Separate `DataStack` from `StorageStack`/`BackendStack` | Independent deploy/destroy; DataStack has RETAIN resources    | Single stack (RETAIN would block all CDK destroy) |

---

## 5. Data Architecture / 資料架構

### 5.1 Entity Relationship Diagram (ERD / 實體關係圖)

```mermaid
erDiagram
    S3_SOURCE_BUCKET ||--o{ SQS_MESSAGE : "generates (ObjectCreated)"
    SQS_MESSAGE ||--o{ LAMBDA_INVOCATION : "triggers (batchSize 1)"
    LAMBDA_INVOCATION ||--|| DDB_VIDEO_RECORD : "creates / updates"
    LAMBDA_INVOCATION ||--o| S3_THUMBNAIL : "produces"

    DDB_VIDEO_RECORD {
        string videoId PK
        string status
        string s3Key
        string thumbnailKey
        string errorMessage
        string createdAt
        string processedAt
    }
    SQS_MESSAGE {
        string messageId
        string body
        int receiveCount
    }
```

### 5.2 Data Flow Description (資料流說明)

1. **S3 → SQS**: An `ObjectCreated` event JSON is placed on `videoQueue`. The message body contains `{ bucket, key }`.
2. **SQS → Lambda**: The Lambda service polls `videoQueue` and delivers one message at a time.
3. **Lambda → DynamoDB**: Lambda writes a `PROCESSING` record, then updates to `COMPLETED` or `FAILED`.
4. **DynamoDB**: Record persists indefinitely (RETAIN policy). Phase 4 reads this table to send WebSocket notifications.

### 5.3 Access Patterns (存取模式)

| Pattern / 模式           | Access Type / 存取類型 | DynamoDB Operation  | Notes                        |
| :----------------------- | :--------------------- | :------------------ | :--------------------------- |
| Write initial state      | Write                  | `PutItem` (conditional) | Lambda on message receipt   |
| Update final state       | Write                  | `UpdateItem`        | Lambda on FFmpeg completion  |
| Query by videoId (future)| Read                   | `GetItem`           | Phase 4 WebSocket / API use  |

---

## 6. Integration Architecture / 整合架構

### 6.1 SQS Message Contract (S3 Event Notification JSON)

```json
{
  "Records": [
    {
      "eventSource": "aws:s3",
      "eventName": "ObjectCreated:Put",
      "s3": {
        "bucket": { "name": "source-bucket-name" },
        "object": {
          "key": "uploads/video001.mp4",
          "size": 10485760
        }
      }
    }
  ]
}
```

### 6.2 Lambda SQS Handler Interface

```typescript
// Input: SQSEvent (records array, batchSize: 1)
// Output: void (success) | throws error (triggers SQS retry)
export const handler = async (event: SQSEvent): Promise<void> => {
  const record = event.Records[0]; // batchSize: 1 guaranteed
  const s3Event = JSON.parse(record.body);
  const s3Record = s3Event.Records[0];
  const bucket = s3Record.s3.bucket.name;
  const s3Key = decodeURIComponent(s3Record.s3.object.key.replace(/\+/g, ' '));
  const videoId = deriveVideoId(s3Key);
  // ... processing
};
```

### 6.3 DynamoDB PutItem / UpdateItem Operations

| Operation   | Condition                        | Attributes Written                               |
| :---------- | :------------------------------- | :------------------------------------------------ |
| `PutItem`   | `attribute_not_exists(videoId)`  | `videoId, status:"PROCESSING", s3Key, createdAt` |
| `UpdateItem`| None (always update)             | `status:"COMPLETED", thumbnailKey, processedAt`   |
| `UpdateItem`| None (always update)             | `status:"FAILED", errorMessage, processedAt`      |

---

## 7. Deployment Architecture / 部署架構

### 7.1 CDK Stack Dependency Graph

```
StorageStack (Phase 1)
    ↓ (S3 source bucket ref)
DataStack (Phase 2, new)
    ↓ (SQS queue ref, DynamoDB table ref)
BackendStack (Phase 1+2 extended)
    ↓ (Lambda + SQS trigger + DDB env var)
```

**Deploy order**: `cdk deploy StorageStack DataStack BackendStack`

### 7.2 Environment Variable Extensions (BackendStack Lambda)

| Variable / 變數  | Value Example / 範例值               | Consumer / 使用者       |
| :--------------- | :------------------------------------ | :---------------------- |
| `TABLE_NAME`     | `videos`                              | Lambda: DynamoDB client |
| `PUBLIC_BUCKET`  | `alai-vedio-public-{env}`             | Lambda: S3 PutObject    |

---

## 8. Security Architecture / 安全架構

### 8.1 Lambda IAM Role Extensions (Phase 2)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "SQSConsume",
      "Effect": "Allow",
      "Action": ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
      "Resource": "arn:aws:sqs:{region}:{account}:VideoQueue*"
    },
    {
      "Sid": "DynamoDBWrite",
      "Effect": "Allow",
      "Action": ["dynamodb:PutItem", "dynamodb:UpdateItem"],
      "Resource": "arn:aws:dynamodb:{region}:{account}:table/videos"
    }
  ]
}
```

### 8.2 Data Encryption (資料加密)

| Component      | At-Rest Encryption / 靜態加密 | In-Transit Encryption / 傳輸加密   |
| :------------- | :---------------------------- | :--------------------------------- |
| SQS Queue      | SQS_MANAGED (SSE-SQS)         | HTTPS (TLS 1.2+)                   |
| SQS DLQ        | SQS_MANAGED                   | HTTPS                              |
| DynamoDB Table | AWS_MANAGED (AWS KMS CMK)     | HTTPS                              |

---

## 9. Observability Architecture / 可觀測性架構

### 9.1 CloudWatch Log Schema Extension

```json
{
  "timestamp": "2026-04-22T10:05:30.000Z",
  "level": "INFO",
  "videoId": "video001",
  "status": "COMPLETED",
  "s3Key": "uploads/video001.mp4",
  "thumbnailKey": "thumbnails/video001.jpg",
  "durationMs": 14250,
  "sqsMessageId": "abc-123-..."
}
```

### 9.2 CloudWatch Alarms (告警設定)

| Alarm Name / 告警名稱     | Metric                                     | Threshold | Evaluation Period | Alarm Action |
| :------------------------ | :----------------------------------------- | :-------- | :---------------- | :----------- |
| `VideoQueueDlqAlarm`      | DLQ `ApproximateNumberOfMessagesVisible`   | > 0       | 1 × 1 min         | SNS (future) |
| `VideoProcessorErrorAlarm`| Lambda `Errors` metric                    | > 2       | 5 min (future)    | SNS (future) |

### 9.3 SQS Monitoring Metrics (佇列監控指標)

| Metric                                   | Purpose / 用途                                   |
| :---------------------------------------- | :----------------------------------------------- |
| `ApproximateNumberOfMessagesVisible`      | Queue depth — should trend to 0 after processing |
| `NumberOfMessagesSent`                    | Upload events received                           |
| `NumberOfMessagesDeleted`                 | Successfully processed messages                  |
| DLQ `ApproximateNumberOfMessagesVisible`  | Failed messages (triggers alarm)                 |

---

## 10. Traceability / 可追溯性

| SAD Section  | SRS Requirement ID | Feature Prompt Section         | Test Plan Reference |
| :----------- | :----------------- | :----------------------------- | :------------------ |
| §4.2 DataStack | F01 (SQS/DLQ)    | feature-prompt §1.2            | T01, T02            |
| §5.1 ERD     | F02 (DynamoDB)     | feature-prompt §3.3            | T03, T04            |
| §6.1 Message Contract | F03 (S3→SQS) | feature-prompt §2.1         | T05                 |
| §4.3 Sequence | F04, F05 (Lambda) | feature-prompt §4              | T06, T07, T08       |
| §8.1 IAM     | F06 (IAM)          | feature-prompt §4 (Permissions)| N01, N02            |
| §9.2 Alarms  | F07 (DLQ Alarm)    | feature-prompt §6 (Operational)| T09                 |
| §6.3 DDB Ops | F08 (Idempotency)  | feature-prompt §5 (Edge 1)     | N03                 |
