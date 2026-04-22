# Software Architecture Design (SAD): Video Service — Phase 4 WebSocket Real-Time & Multi-Resolution

# 軟體架構設計書（SAD）：影片服務 — 第四階段 WebSocket 即時推送與多解析度轉碼

---

## 1. Document Overview / 文件總覽

### 1.1 Purpose & Scope (目的與範圍)

- **Purpose / 目的**: Describe architectural decisions and component design for Phase 4 — API Gateway WebSocket for real-time browser push notifications and FFmpeg `-filter_complex` dual-resolution transcoding.
  描述第四階段架構決策與元件設計：API Gateway WebSocket 即時推送通知與 FFmpeg `-filter_complex` 雙解析度轉碼。
- **Scope**: `WebSocketStack` (API GW WS + ConnectLambda + DisconnectLambda), DynamoDB `connections` table, VideoProcessor Lambda extension (PostToConnection + dual-output FFmpeg), Vue WebSocket client.
- **Audience**: Architect, Backend Engineer, Frontend Engineer, DevOps, QA.

### 1.2 References

| Type     | File                                                            |
| :------- | :-------------------------------------------------------------- |
| SRS      | `document/vedio-service-step4/SRS_vedio-service-step4.md`      |
| Feature  | `feature-library/vedio-service-step4/feature-prompt.md`        |
| Policy   | `core-policies/cloud-cdk.md`                                    |
| Phase 3  | `document/vedio-service-step3/SAD_vedio-service-step3.md`      |

### 1.3 Revision History

| Version | Date       | Author          | Summary         |
| :------ | :--------- | :-------------- | :-------------- |
| v0.1    | 2026-04-22 | Architect Prime | 初版草稿        |

---

## 2. Architecture Drivers / 架構驅動因子

### 2.1 Key Functional Drivers

- **Real-Time Push**: Browser must receive processing status without polling. WebSocket push eliminates the polling loop entirely.
- **Dual-Resolution**: Single Lambda invocation produces 720p + 480p via FFmpeg `-filter_complex` (avoids running FFmpeg twice, reducing cost and latency).
- **Stale Connection Tolerance**: Browser crashes, network drops — GoneException must be swallowed silently to prevent DLQ pollution.

### 2.2 Key Quality Attribute Drivers

- **Reliability**: GoneException caught; DLQ not triggered on stale connections.
- **Efficiency**: Single FFmpeg invocation for dual output; Lambda `/tmp` = 2048 MB to hold all outputs.
- **Operability**: DynamoDB TTL auto-cleans stale connection records after 24h.
- **Scalability**: API GW WebSocket scales connections transparently; `PostToConnection` loop handles N connections per video.

---

## 3. System Context Diagram / 系統情境圖

```mermaid
graph TB
    subgraph browser [Browser — User Device]
        VUE["Vue 3 App\n(WebSocket client + upload UI)"]
    end

    subgraph aws [AWS Cloud — Phase 4 additions]
        subgraph ws [WebSocketStack]
            WSAPI["API GW WebSocket\n$connect / $disconnect / $default"]
            CONN["ConnectLambda\n(DDB PutItem connections)"]
            DISC["DisconnectLambda\n(DDB DeleteItem connections)"]
            CONNDB["DynamoDB connections\n(PK: connectionId, TTL: 24h)"]
            WSAPI -- "$connect" --> CONN
            WSAPI -- "$disconnect" --> DISC
            CONN -- "PutItem" --> CONNDB
            DISC -- "DeleteItem" --> CONNDB
        end

        subgraph backend [BackendStack (Phase 4 extended)]
            VP["VideoProcessor Lambda\n+ PostToConnection\n+ dual-output FFmpeg\nephem: 2048 MB\nenv: WS_ENDPOINT"]
            MGMT["ApiGatewayManagementApi\n(PostToConnection)"]
            VP -- "PostToConnection" --> MGMT
            MGMT -- "push notification" --> WSAPI
            VP -- "reads connectionIds" --> CONNDB
        end

        DDB2["DynamoDB videos\n(Phase 2)"]
        SQS["SQS videoQueue\n(Phase 2)"]
        PUB["S3 Public Bucket\n{videoId}/720p.mp4\n{videoId}/480p.mp4"]
    end

    VUE -- "wss://{WS_ENDPOINT}/?videoId={uuid}" --> WSAPI
    SQS -- "SQS trigger" --> VP
    VP -- "UpdateItem" --> DDB2
    VP -- "PutObject ×2" --> PUB
    WSAPI -- "push { status, outputs }" --> VUE
```

---

## 4. Component Architecture / 元件架構

### 4.1 Component Diagram

```mermaid
graph LR
    subgraph WebSocketStack
        WSAPI["API GW WebSocket\nvideoWsApi\nstage: prod"]
        CONN["Lambda: ConnectLambda\nruntime: Node.js 18\nmemory: 256 MB\nenv: CONNECTIONS_TABLE"]
        DISC["Lambda: DisconnectLambda\nruntime: Node.js 18\nmemory: 256 MB\nenv: CONNECTIONS_TABLE"]
        CONNDB["DynamoDB: connections\nPK: connectionId String\nTTL attr: ttl\nPAY_PER_REQUEST\nRETAIN"]
        WSAPI -- "$connect → integration" --> CONN
        WSAPI -- "$disconnect → integration" --> DISC
        CONN -- "PutItem" --> CONNDB
        DISC -- "DeleteItem" --> CONNDB
    end

    subgraph BackendStack ["BackendStack (Phase 4 extension)"]
        VP["Lambda: VideoProcessor\nephem: 2048 MB\nenv: WS_ENDPOINT\nenv: CONNECTIONS_TABLE"]
        VP -- "Scan/Query by videoId" --> CONNDB
        VP -- "PostToConnection (loop)" --> MGMT["ApiGatewayManagementApi\n(AWS SDK v3)"]
    end
```

### 4.2 New CDK Stack: `WebSocketStack`

```typescript
// Illustrative CDK structure for WebSocketStack (Phase 4)
export class WebSocketStack extends Stack {
  public readonly webSocketApi: WebSocketApi;
  public readonly connectionsTable: Table;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    // DynamoDB connections table
    this.connectionsTable = new Table(this, 'ConnectionsTable', {
      partitionKey: { name: 'connectionId', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // GSI for videoId lookups
    this.connectionsTable.addGlobalSecondaryIndex({
      indexName: 'videoId-index',
      partitionKey: { name: 'videoId', type: AttributeType.STRING },
    });

    // Connect Lambda
    const connectFn = new NodejsFunction(this, 'ConnectFn', {
      runtime: Runtime.NODEJS_18_X,
      memorySize: 256,
      environment: { CONNECTIONS_TABLE: this.connectionsTable.tableName },
    });
    this.connectionsTable.grantWriteData(connectFn);

    // Disconnect Lambda
    const disconnectFn = new NodejsFunction(this, 'DisconnectFn', {
      runtime: Runtime.NODEJS_18_X,
      memorySize: 256,
      environment: { CONNECTIONS_TABLE: this.connectionsTable.tableName },
    });
    this.connectionsTable.grantWriteData(disconnectFn);

    // WebSocket API
    this.webSocketApi = new WebSocketApi(this, 'VideoWsApi', {
      connectRouteOptions: { integration: new WebSocketLambdaIntegration('ConnectIntegration', connectFn) },
      disconnectRouteOptions: { integration: new WebSocketLambdaIntegration('DisconnectIntegration', disconnectFn) },
      defaultRouteOptions: { integration: new WebSocketLambdaIntegration('DefaultIntegration', connectFn) },
    });

    new WebSocketStage(this, 'ProdStage', {
      webSocketApi: this.webSocketApi,
      stageName: 'prod',
      autoDeploy: true,
    });

    // Grant manage connections to VideoProcessor Lambda (passed via props)
    this.webSocketApi.grantManageConnections(props.videoProcessorFn);
  }
}
```

### 4.3 Sequence Diagram: Upload → Process → WebSocket Push

```mermaid
sequenceDiagram
    participant VUE as Vue 3 App (Browser)
    participant WSAPI as API GW WebSocket
    participant CONNL as ConnectLambda
    participant CONNDB as DynamoDB connections
    participant S3 as S3 Source Bucket
    participant SQS as SQS videoQueue
    participant VP as VideoProcessor Lambda
    participant MGMT as ApiGatewayManagementApi
    participant PUB as S3 Public Bucket
    participant VIDDB as DynamoDB videos

    VUE->>WSAPI: WSS CONNECT /?videoId={uuid}
    WSAPI->>CONNL: $connect event { connectionId, queryParams.videoId }
    CONNL->>CONNDB: PutItem { connectionId, videoId, ttl: now+86400 }
    CONNL-->>WSAPI: 200 OK

    Note over VUE: User uploads video (Phase 3 pre-signed URL)
    S3->>SQS: ObjectCreated
    SQS->>VP: SQS trigger { s3Key, bucket }

    VP->>VIDDB: PutItem { status: "PROCESSING" }
    VP->>S3: GetObject
    VP->>VP: exec ffmpeg -filter_complex → /tmp/720p.mp4, /tmp/480p.mp4
    VP->>PUB: PutObject {videoId}/720p.mp4
    VP->>PUB: PutObject {videoId}/480p.mp4
    VP->>VIDDB: UpdateItem { status: "COMPLETED", outputs: [...] }

    VP->>CONNDB: Query videoId-index WHERE videoId = {uuid}
    CONNDB-->>VP: [{ connectionId: "abc123" }]

    VP->>MGMT: PostToConnection { ConnectionId: "abc123", Data: { videoId, status, outputs } }
    MGMT->>WSAPI: deliver to "abc123"
    WSAPI->>VUE: WebSocket message { videoId, status: "COMPLETED", outputs }

    Note over VUE: Display "Processing complete! 720p + 480p ready"

    alt Browser was closed before notification
        VP->>MGMT: PostToConnection "abc123"
        MGMT-->>VP: GoneException (410)
        VP->>CONNDB: DeleteItem { connectionId: "abc123" }
        VP->>VP: log { event: "stale_connection_cleaned" }
        Note over VP: No Lambda error thrown — processing continues
    end
```

### 4.4 Architectural Decision Records (ADR)

| ADR ID  | Decision                                            | Rationale                                                           | Alternatives Rejected                     |
| :------ | :-------------------------------------------------- | :------------------------------------------------------------------ | :---------------------------------------- |
| ADR-001 | API GW WebSocket (not polling)                      | Push eliminates polling latency and eliminates the polling API cost | Polling GET /status every 5s (wasteful)   |
| ADR-002 | `connectionId` as PK in `connections` table         | One-to-one lookup for PostToConnection; GSI adds videoId dimension  | `videoId` as PK (multiple connections per video need complex sort key) |
| ADR-003 | TTL = 24h (not session-based)                       | Browser may not send $disconnect on crash; TTL provides auto-cleanup | Explicit cleanup only ($disconnect may not fire) |
| ADR-004 | Catch GoneException silently (not re-throw)         | Gone connection is expected behavior; should not trigger DLQ        | Re-throw (would pollute DLQ with connection errors) |
| ADR-005 | FFmpeg `-filter_complex` single invocation          | One FFmpeg process produces both outputs — saves Lambda execution time and S3 transfer for input | Two separate ffmpeg invocations (2× Lambda duration, 2× tmp space) |

---

## 5. Data Architecture / 資料架構

### 5.1 ERD — Phase 4 additions

```mermaid
erDiagram
    DDB_VIDEO_RECORD ||--o{ WS_CONNECTION : "notified via (1:N)"
    WS_CONNECTION {
        string connectionId PK
        string videoId FK
        number ttl
    }
    DDB_VIDEO_RECORD {
        string videoId PK
        string status
        string s3Key
        string output720pKey
        string output480pKey
        string errorMessage
        string createdAt
        string processedAt
    }
```

### 5.2 Access Patterns (存取模式)

| Pattern                           | Operation              | Table / Index                                 |
| :-------------------------------- | :--------------------- | :-------------------------------------------- |
| Store connection on `$connect`    | `PutItem`              | `connections` (PK: connectionId)              |
| Delete connection on `$disconnect`| `DeleteItem`           | `connections` (PK: connectionId)              |
| Find all connections for videoId  | `Query` on GSI         | `connections` (GSI: videoId-index)            |
| Delete stale connection (Gone)    | `DeleteItem`           | `connections` (PK: connectionId)              |
| Update video status to COMPLETED  | `UpdateItem`           | `videos` (PK: videoId) — Phase 2              |

---

## 6. Integration Architecture / 整合架構

### 6.1 WebSocket `$connect` Handler Interface

```typescript
// Input: APIGatewayProxyWebsocketEventV2
// Query: /?videoId={uuid}
export const handler = async (event: APIGatewayProxyWebsocketEventV2) => {
  const connectionId = event.requestContext.connectionId;
  const videoId = event.queryStringParameters?.videoId;
  if (!videoId) return { statusCode: 400, body: 'videoId required' };

  await ddbClient.send(new PutItemCommand({
    TableName: process.env.CONNECTIONS_TABLE!,
    Item: {
      connectionId: { S: connectionId },
      videoId: { S: videoId },
      ttl: { N: String(Math.floor(Date.now() / 1000) + 86400) }
    }
  }));
  return { statusCode: 200, body: 'Connected' };
};
```

### 6.2 GoneException Handling Pattern

```typescript
// In VideoProcessor: PostToConnection loop
for (const item of connections) {
  try {
    await mgmtApi.send(new PostToConnectionCommand({
      ConnectionId: item.connectionId.S!,
      Data: Buffer.from(JSON.stringify(notification)),
    }));
  } catch (err: any) {
    if (err.$metadata?.httpStatusCode === 410) {
      // GoneException — stale connection
      await ddbClient.send(new DeleteItemCommand({
        TableName: process.env.CONNECTIONS_TABLE!,
        Key: { connectionId: { S: item.connectionId.S! } },
      }));
      console.log(JSON.stringify({ event: 'stale_connection_cleaned', connectionId: item.connectionId.S }));
    } else {
      throw err; // Re-throw unexpected errors
    }
  }
}
```

### 6.3 Environment Variables (Phase 4 additions)

| Variable             | Used By             | Value Example                                                        |
| :------------------- | :------------------ | :------------------------------------------------------------------- |
| `WS_ENDPOINT`        | VideoProcessor Lambda | `https://{wsApiId}.execute-api.{region}.amazonaws.com/prod`        |
| `CONNECTIONS_TABLE`  | ConnectLambda, DisconnectLambda, VideoProcessor | `connections`           |
| `VITE_WS_URL`        | Vue 3 frontend      | `wss://{wsApiId}.execute-api.{region}.amazonaws.com/prod`           |

---

## 7. FFmpeg Architecture / FFmpeg 架構

### 7.1 Dual-Resolution Transcoding Design

```mermaid
graph LR
    INPUT["input.mp4\n(uploaded video)"]
    SPLIT["FFmpeg: split input\n-filter_complex"]
    OUT720["720p.mp4\n(1280×720)"]
    OUT480["480p.mp4\n(854×480)"]
    S3720["{videoId}/720p.mp4\nin S3 public bucket"]
    S3480["{videoId}/480p.mp4\nin S3 public bucket"]

    INPUT --> SPLIT
    SPLIT --> OUT720
    SPLIT --> OUT480
    OUT720 --> S3720
    OUT480 --> S3480
```

### 7.2 Lambda Configuration for Phase 4

| Parameter                 | Phase 1–3 Value | Phase 4 Value | Reason for Change                          |
| :------------------------ | :-------------- | :------------ | :----------------------------------------- |
| Memory                    | 2048 MB         | 2048 MB       | Unchanged                                  |
| Timeout                   | 3 min           | 3 min         | Unchanged (dual output not 2× slower due to parallel streams) |
| Ephemeral Storage (`/tmp`)| 512 MB (default)| **2048 MB**   | Input + 720p + 480p outputs require > 512 MB |
| `WS_ENDPOINT` env var     | N/A             | Required      | PostToConnection API endpoint              |

### 7.3 FFmpeg `-filter_complex` Command

```bash
ffmpeg -i /tmp/input.mp4 \
  -filter_complex "[0:v]split=2[v720][v480]; \
                   [v720]scale=1280:720[out720]; \
                   [v480]scale=854:480[out480]" \
  -map [out720] -map 0:a? \
  -c:v libx264 -crf 23 -preset fast \
  /tmp/output_720p.mp4 \
  -map [out480] -map 0:a? \
  -c:v libx264 -crf 24 -preset fast \
  /tmp/output_480p.mp4
```

- `split=2`: Splits input video stream into 2 copies.
- `scale=1280:720`: Scales to 720p preserving aspect ratio in pad mode.
- `-map 0:a?`: Conditionally maps audio if present (question mark = optional).
- `-preset fast`: Balances quality/speed for Lambda execution.

---

## 8. Frontend Architecture (Phase 4 Extension) / 前端架構擴充

### 8.1 Vue WebSocket Client

```typescript
// Illustrative: WebSocket client in Vue 3 composable
function connectWebSocket(videoId: string) {
  const ws = new WebSocket(`${import.meta.env.VITE_WS_URL}?videoId=${videoId}`);

  ws.onopen = () => { status.value = 'Connected. Waiting for processing...'; };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.status === 'COMPLETED') {
      status.value = `Done! Available: ${msg.outputs.join(', ')}`;
    } else if (msg.status === 'FAILED') {
      status.value = `Processing failed: ${msg.errorMessage}`;
    }
    ws.close();
  };

  ws.onerror = () => { status.value = 'WebSocket error. Please refresh.'; };
}
```

---

## 9. Security Architecture / 安全架構

### 9.1 IAM Additions for Phase 4

```json
{
  "Statement": [
    {
      "Sid": "DynamoDBConnectionsWrite",
      "Effect": "Allow",
      "Action": ["dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"],
      "Resource": [
        "arn:aws:dynamodb:{region}:{account}:table/connections",
        "arn:aws:dynamodb:{region}:{account}:table/connections/index/videoId-index"
      ]
    },
    {
      "Sid": "WebSocketManage",
      "Effect": "Allow",
      "Action": ["execute-api:ManageConnections"],
      "Resource": "arn:aws:execute-api:{region}:{account}:{wsApiId}/prod/@connections/*"
    }
  ]
}
```

### 9.2 Security Notes

- **connectionId is unguessable**: API GW generates connectionIds (not user-supplied) — prevents connection hijacking.
- **videoId in query string**: Passed by client on connect; validate that it's a UUID before storing.
- **No auth in Phase 4 MVP**: WebSocket connections have no auth. Phase 5+ would add Cognito authorizer.

---

## 10. Observability Architecture / 可觀測性架構

### 10.1 CloudWatch Logs Extension

```json
{
  "timestamp": "2026-04-22T10:10:00.000Z",
  "level": "INFO",
  "videoId": "550e8400-...",
  "status": "COMPLETED",
  "outputs": ["{videoId}/720p.mp4", "{videoId}/480p.mp4"],
  "connectionsNotified": 1,
  "staleConnectionsCleaned": 0,
  "durationMs": 45800
}
```

### 10.2 Metrics to Monitor

| Metric                              | Purpose                                          |
| :---------------------------------- | :----------------------------------------------- |
| Lambda `Errors` on VideoProcessor   | Dual FFmpeg failures                             |
| DLQ depth (Phase 2)                 | Remains valid sentinel for VideoProcessor errors |
| `connections` DDB item count        | Tracks active WebSocket connections              |
| API GW WS `ConnectCount`            | Number of WebSocket connections opened           |
| `stale_connection_cleaned` log count | GoneException frequency (not an error)          |

---

## 11. Deployment Architecture / 部署架構

### 11.1 CDK Stack Dependency Graph (Full System)

```
StorageStack (Phase 1)
    ↓
DataStack (Phase 2)
    ↓
BackendStack (Phase 1–4 extended)
    ↓
FrontendStack (Phase 3)
    ↓
ApiStack (Phase 3)
    ↓
WebSocketStack (Phase 4, new) ← outputs WS endpoint URL
    ↓
BackendStack update (Phase 4) ← receives WS_ENDPOINT env var
```

**Deploy order**: All stacks → `WebSocketStack` last (to get `WS_ENDPOINT`) → update BackendStack Lambda with `WS_ENDPOINT` → rebuild Vue with `VITE_WS_URL` → S3 sync.

---

## 12. Traceability / 可追溯性

| SAD Section        | SRS ID    | Feature Prompt Section           | Test Plan Reference |
| :----------------- | :-------- | :------------------------------- | :------------------ |
| §4.2 WebSocketStack| F01, F02  | feature-prompt §1.1, §1.2        | T01, T02, T03       |
| §5.1 ERD           | F03       | feature-prompt §3.3 (connections)| T04, CDK Assert     |
| §4.3 Sequence      | F04       | feature-prompt §2.1              | T05, T06            |
| §6.2 GoneException | F05       | feature-prompt §5 (GoneException)| N01                 |
| §7.3 FFmpeg cmd    | F06       | feature-prompt §2.2              | T07, T08            |
| §7.2 Lambda config | F07       | feature-prompt §4 Rule 2         | CDK Assert T09      |
| §6.3 Env Vars      | F08       | feature-prompt §4 (WS_ENDPOINT)  | T10                 |
| §8 Frontend        | F09       | feature-prompt §3.1              | T06                 |
| §5.2 GSI           | F10       | feature-prompt §3.3 (GSI)        | N03                 |
