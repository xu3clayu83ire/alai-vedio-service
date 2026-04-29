# 面試作品知識點總結 — alai-vedio-service

> 此文件針對本專案的技術選型、架構決策與實作細節，整理出面試官最常考的知識點與參考回答方向。

---

## 1. 系統架構設計（System Design）

### 1.1 整體架構
```
瀏覽器 → API Gateway (REST) → GetUploadUrl Lambda → 回傳 pre-signed POST URL
瀏覽器 → S3 Source Bucket（直傳，不走後端）
S3 ObjectCreated → S3 Event Notification → SQS videoQueue
SQS → VideoProcessor Lambda → FFmpeg 轉檔 → S3 Public Bucket
Lambda → DynamoDB（狀態持久化）
Lambda → API Gateway (WebSocket) → 瀏覽器（即時通知）
```

### 1.2 為什麼用 SQS 解耦，不讓 S3 直接觸發 Lambda？

| 直接觸發 | SQS 解耦 |
|---------|---------|
| Lambda 同步執行，S3 等待回應 | 非同步，S3 不阻塞 |
| 無重試緩衝，失敗即丟 | DLQ 保留失敗訊息 14 天 |
| 高峰時 Lambda 可能大量 cold start | SQS 自然流量整形 |
| 無法控制並發速率 | SQS 可限制 Lambda 同時消費數 |

### 1.3 為什麼分成 4 個 CDK Stack？

- **StorageStack**：S3 資源，獨立於運算層，獨立保留策略
- **DataStack**：SQS + DynamoDB，資料層，跨 Stack 注入而非硬編碼 ARN
- **BackendStack**：Lambda + API Gateway，依賴 StorageStack + DataStack 的 L2 物件（非字串 ARN）
- **FrontendStack**：CloudFront + S3 hosting，無跨 Stack 依賴，可獨立部署

**避免循環依賴的關鍵**：S3 Event Notification 設定在 `StorageStack.wireEventNotification()` 中執行，
而非 DataStack，因為 `BucketNotification` 資源必須屬於 bucket 所在的 Stack。

---

## 2. AWS Lambda

### 2.1 NodejsFunction + esbuild

- CDK 的 `NodejsFunction` 會自動呼叫 esbuild 將 TypeScript 編譯並打包成單一 JS 檔
- `externalModules`：預設 `aws-sdk` 是 external（不打包），因 Lambda runtime 內建
- **本專案踩坑**：`@aws-sdk/s3-request-presigner` 必須打包進去，不能設為 external，否則 Lambda 找不到模組

### 2.2 Lambda Layer（FFmpeg）

- FFmpeg 靜態 binary 放在 `layers/ffmpeg/bin/ffmpeg`，CDK 自動打包成 zip
- Lambda 執行時掛載在 `/opt/bin/ffmpeg`（唯讀）
- Layer 設定 `removalPolicy: RETAIN`，確保更新時舊版本不被刪除（避免其他 Lambda 引用斷掉）

### 2.3 記憶體、CPU、逾時配置

- Lambda 的 CPU 與 vCPU 比例正比於 Memory，FFmpeg 屬 CPU 密集型 → 設定 `memorySize: 2048`
- Ephemeral storage (`/tmp`) 預設 512 MB → 本專案設定 2048 MB，因為 input + 720p + 480p 可達 600-800 MB
- `timeout: 3 minutes`：SQS `visibilityTimeout` 必須 > Lambda timeout（設為 4 分鐘），否則訊息會被重複派送

### 2.4 環境變數 vs 硬編碼憑證

面試常問：如何避免 Lambda 內出現 AccessKey？
- CDK `environment` 注入 bucket name、table name、WS endpoint，全部透過 IAM role 取得資源存取權限
- **嚴禁**在 Lambda 程式碼或 CDK 環境變數中放 `AWS_ACCESS_KEY_ID` / `SECRET_ACCESS_KEY`

---

## 3. Amazon SQS

### 3.1 Visibility Timeout vs Lambda Timeout

```
visibilityTimeout (4 min) > Lambda timeout (3 min)
```
原因：Lambda 處理中，訊息對其他 consumer 不可見。若 Lambda 超時失敗而訊息可見性已恢復，
SQS 會重新派送同一條訊息 → 重複處理。

### 3.2 Dead Letter Queue（DLQ）

- `maxReceiveCount: 3`：訊息被接收 3 次仍失敗 → 移入 DLQ
- DLQ 保留 14 天，供事後調查與重放（Replay）
- **本專案設定 CloudWatch Alarm**：DLQ depth > 0 → 觸發告警

### 3.3 At-Least-Once Delivery 與冪等設計

SQS 保證「至少一次」但不保證「恰好一次」，因此 DynamoDB 寫入使用：
```typescript
ConditionExpression: 'attribute_not_exists(videoId)'
```
第二次觸發時，`ConditionalCheckFailedException` → 靜默略過，不重複處理。

---

## 4. Amazon DynamoDB

### 4.1 狀態機設計

```
PROCESSING → COMPLETED
           → FAILED
```

- `PutItem` with `attribute_not_exists(videoId)` 寫入初始 PROCESSING 狀態（防重複）
- `UpdateItem` 在處理完成或失敗時更新 status + processedAt + 輸出鍵值

### 4.2 DynamoDB Document Client

`DynamoDBDocumentClient` 自動處理 AttributeValue 的 marshal / unmarshal（`{ S: "..." }` ↔ `"..."`），
不需手動轉型，是生產環境推薦用法。

### 4.3 Partition Key 設計

`videoId`（從 S3 key 去除路徑前綴與副檔名）作為 PK。
面試可問：為何不用 UUID？→ 本作品用檔名衍生 ID 以便 trace，生產環境應改用 UUID 避免碰撞。

---

## 5. Amazon S3

### 5.1 Pre-signed POST URL（上傳）

```
Browser → GET /upload-url → Lambda → createPresignedPost(S3, { Bucket, Key, Expires })
         ← { uploadUrl, fields, videoId }
Browser → POST uploadUrl  (multipart/form-data, fields + file)  直接到 S3
```

- Lambda 不處理 binary data，只簽 URL，大幅降低 payload 與成本
- `Expires: 900 秒`（15 分鐘），過期後 URL 失效

### 5.2 Pre-signed GET URL（播放）

```
Lambda → getSignedUrl(s3, GetObjectCommand({ Bucket, Key }), { expiresIn: 3600 })
```

**面試高頻考點**：為何 pre-signed GET URL 會回傳 403？

1. **IAM 問題（本專案實際踩坑）**：簽署 URL 的 Lambda Role 必須有 `s3:GetObject` 權限，
   S3 在 URL 存取時驗證的是「簽署者的權限」，而非 bucket ACL。
2. **Checksum 問題（本專案另一踩坑）**：AWS SDK v3 預設在請求中添加 `x-amz-checksum-mode: ENABLED`，
   瀏覽器發送的 GET 請求不帶此 header → SignatureDoesNotMatch 403。
   解法：建立 S3Client 時設定 `requestChecksumCalculation: 'WHEN_REQUIRED'`。

### 5.3 Block Public Access BLOCK_ALL + Pre-signed URL 模型

- 兩個 bucket 都設定 `BLOCK_ALL`，資料永不公開
- 所有存取都透過 pre-signed URL（有時效），或透過 Lambda role（IAM）
- 面試可問：這樣的架構 CloudFront 能直接存取嗎？→ 可以，透過 OAC（Origin Access Control）

### 5.4 S3 CORS 設定

Source Bucket 需要 CORS，因為瀏覽器直接 POST 到 S3（cross-origin）：
```typescript
allowedOrigins: ['*'],  // dev；production 應限制為 CloudFront domain
allowedMethods: [POST, PUT, GET, HEAD],
exposedHeaders: ['ETag'],  // multipart upload 所需
```

### 5.5 生命週期規則

Source Bucket：來源影片 1 天後自動過期（控制成本）+ 清理未完成 multipart upload。

---

## 6. IAM 最小權限設計

### 6.1 核心原則

- **不用 `*` resource**：每條 PolicyStatement 的 `resources` 都加前綴限制（`uploads/*`, `outputs/*`）
- **Action 細化**：ReadSourceVideo（`s3:GetObject`）、WriteOutputVideos（`s3:PutObject`）、
  分開宣告，不用 `s3:*`

### 6.2 s3:ListBucket 的 resource 寫法

```typescript
// 錯誤：s3:ListBucket 不能寫 /uploads/*
resources: [`${sourceBucket.bucketArn}/uploads/*`]  // ❌

// 正確：s3:ListBucket 的 resource 是 bucket ARN，用 condition 限制前綴
resources: [sourceBucket.bucketArn],
conditions: { StringLike: { 's3:prefix': ['uploads/*'] } }  // ✅
```

### 6.3 Pre-signed URL 簽署者的 IAM 要求

```
Lambda Role 需要 s3:GetObject on outputs/* 才能簽出有效的 pre-signed GET URL
沒有此權限 → S3 接受簽署請求但執行時返回 403 AccessDenied
```

---

## 7. API Gateway

### 7.1 REST API（Phase 3）

- `GET /upload-url` → Lambda proxy integration → 回傳 pre-signed POST URL
- CORS: 開發環境 `ALL_ORIGINS`，生產應限制為 CloudFront domain
- **proxy: true**：Lambda 直接控制 statusCode + headers，Gateway 不做轉換

### 7.2 WebSocket API v2（Phase 4）

```
$connect  → Connect Lambda → 將 connectionId + videoId 存入 DynamoDB connections table
$default  → （無路由，可做 ping/pong）
$disconnect → Disconnect Lambda → 從 connections table 刪除 connectionId
```

**Push 流程**（Lambda → 瀏覽器）：
```typescript
const wsClient = new ApiGatewayManagementApiClient({ endpoint: WS_ENDPOINT });
await wsClient.send(new PostToConnectionCommand({
  ConnectionId: connectionId,
  Data: Buffer.from(JSON.stringify(payload)),
}));
```

**GoneException** 處理：瀏覽器已斷線但 DynamoDB 中還有 connectionId → `GoneException`，
必須 catch 並靜默略過，不能讓 SQS 重試整個流程。

### 7.3 WebSocket vs SSE vs Long-polling

| 方案 | 雙向 | 連接數開銷 | 適用場景 |
|------|------|-----------|---------|
| WebSocket | ✓ | 低 | 即時通知、聊天 |
| SSE | 單向（server push） | 低 | server-only push |
| Long-polling | 模擬 | 高（每次建新連接） | 簡易場景 |

本專案選 WebSocket：需要從 Lambda push 到瀏覽器，且 API Gateway v2 原生支援。

---

## 8. FFmpeg 視訊處理

### 8.1 Lambda Layer 提供 Binary

- FFmpeg 靜態編譯版本放在 `layers/ffmpeg/bin/ffmpeg`（x86_64 Amazon Linux 2）
- Lambda 環境執行時位於 `/opt/bin/ffmpeg`（唯讀掛載）
- 面試可問：為何不用 `npm install ffmpeg`？→ FFmpeg 是原生 binary，不是 npm 套件，必須靜態編譯並以 Layer 方式提供

### 8.2 filter_complex vs -vf 的衝突

**踩坑**：同一條命令同時使用 `-filter_complex` 和 `-vf` → FFmpeg 報錯：
> "Simple and complex filtering cannot be used together"

**原因**：`-vf` 是 `-filter:v` 的縮寫，屬於 simple filter graph；`-filter_complex` 屬於 complex filter graph，兩者不能並用。

**解法**：所有 scale 操作都移入 `filter_complex`：
```
[0:v]split=2[v1][v2];[v1]scale=-2:720[out1];[v2]scale=-2:480[out2]
```

### 8.3 為何不能寫死 1280:720？（Aspect Ratio 保留）

- 手機拍攝的影片（9:16 直式）寬 1080、高 1920，強制縮到 1280:720 → 比例錯誤
- `scale=-2:720`：高度固定 720，寬度自動計算並取偶數（libx264 要求偶數）
- `-2` vs `-1`：`-1` 不保證偶數，libx264 會報錯；`-2` 自動取最近偶數

| 輸入 | `scale=1280:720`（舊） | `scale=-2:720`（新） |
|------|----------------------|---------------------|
| 1920×1080（橫式） | 1280×720 | 1280×720 |
| 1080×1920（直式） | 1280×720（比例錯誤！） | 405×720 |

### 8.4 縮圖的 -ss 最佳化

```bash
# 錯誤：-ss 在 -i 後面（slow seek，需解碼到指定時間）
ffmpeg -i input.mp4 -ss 1 -vframes 1 thumbnail.jpg

# 正確：-ss 在 -i 前面（fast keyframe seek，直接跳到最近 keyframe）
ffmpeg -ss 1 -i input.mp4 -vframes 1 thumbnail.jpg
```

### 8.5 Two-call vs One-call 設計

本專案 FFmpeg 分兩次呼叫，原因：
- `filter_complex split=2` 消耗所有 `[0:v]` stream
- 縮圖輸出無 `-map` 指令，找不到可用 stream → FFmpeg 報錯
- 解法：第一次出 720p+480p，第二次獨立出縮圖

---

## 9. 前端（Vue 3）

### 9.1 Upload 狀態機

```
idle → uploading（XHR to S3）→ waiting（WebSocket 連線中，等 Lambda push）
     → completed（收到 WebSocket 訊息）
     → error（任一步驟失敗）
```

### 9.2 直傳 S3 流程（不走後端）

```javascript
// 1. 取得 pre-signed POST URL
const { uploadUrl, fields, videoId } = await api.getUploadUrl(filename)

// 2. 建立 FormData（fields 放在 file 之前，S3 要求）
const form = new FormData()
Object.entries(fields).forEach(([k, v]) => form.append(k, v))
form.append('file', selectedFile)

// 3. XHR 直傳（for progress event）
const xhr = new XMLHttpRequest()
xhr.upload.onprogress = (e) => { progress = Math.round(e.loaded / e.total * 100) }
xhr.open('POST', uploadUrl)
xhr.send(form)
```

### 9.3 WebSocket 連線時序

```
上傳完成 → 建立 WebSocket 連線（ws://...?videoId=xxx）
         → $connect Lambda 記錄 connectionId
         → Lambda 處理完 → PostToConnection → 瀏覽器收到訊息
         → 瀏覽器顯示影片 → 關閉 WebSocket
```

### 9.4 VITE 環境變數

```
VITE_API_URL=https://{rest-api-id}.execute-api.us-east-1.amazonaws.com/prod/
VITE_WS_URL=wss://{ws-api-id}.execute-api.us-east-1.amazonaws.com/prod
```

**踩坑**：`VITE_WS_URL` 必須用 WebSocket API 的 ID，不能用 REST API 的 ID。

---

## 10. CDK IaC 最佳實務

### 10.1 L2 Constructs 優先

- L2 Construct（如 `s3.Bucket`、`sqs.Queue`）封裝常見最佳實務（預設加密、IAM helper）
- L1 Construct（`CfnBucket`）才需要完整 CloudFormation 屬性，一般不用

### 10.2 RemovalPolicy

| Policy | 說明 | 使用場景 |
|--------|------|---------|
| `RETAIN` | Stack 刪除時不刪除資源 | S3 bucket、DLQ、Log Group（防止誤刪資料）|
| `DESTROY` | Stack 刪除時刪除資源 | 測試環境暫存資源 |
| `SNAPSHOT` | RDS/DynamoDB 保留快照後刪除 | 資料庫需保留備份 |

### 10.3 避免跨 Stack 字串 ARN

```typescript
// 不好：String ARN 容易因為 Stack 更名而失效
new BackendStack(app, '...', {
  sourceBucketArn: storageStack.sourceBucket.bucketArn  // ❌ 字串
});

// 好：傳遞 L2 物件，CDK 自動管理依賴關係
new BackendStack(app, '...', {
  sourceBucket: storageStack.sourceBucket  // ✅ L2 物件
});
```

### 10.4 CfnOutput

讓部署後的資源 ARN/URL 輸出到 CloudFormation Outputs，方便 CI/CD 抓取：
```typescript
new cdk.CfnOutput(this, 'ApiGatewayUrl', {
  value: this.restApi.url,
  exportName: 'VedioServiceStep3-ApiGatewayUrl',
});
```

---

## 11. 安全性（Security / OWASP）

### 11.1 靜態加密 + 傳輸加密

- 兩個 S3 bucket：`BucketEncryption.S3_MANAGED` + `enforceSSL: true`
- SQS：`SQS_MANAGED` 加密
- DynamoDB：預設加密（AWS Owned Key）

### 11.2 無硬編碼憑證

- 所有 AWS 資源存取透過 Lambda Execution Role（Instance Profile 機制）
- 程式碼中無 `AWS_ACCESS_KEY_ID`，CDK 環境變數中無 secret

### 11.3 CORS 配置

- 開發環境：`allowedOrigins: ['*']`（方便本地測試）
- **生產環境必須**：限制為 CloudFront distribution domain，不得使用萬用字元

---

## 12. 可觀測性（Observability）

### 12.1 結構化日誌

```typescript
log({ level: 'INFO', event: 'record_start', videoId, s3Key, sourceBucket });
log({ level: 'ERROR', event: 'ffmpeg_missing', videoId, error: err });
```

- JSON 格式方便 CloudWatch Logs Insights 查詢
- 每個關鍵步驟都有對應的 `event` 欄位

### 12.2 Log Group 明確設定

```typescript
const logGroup = new logs.LogGroup(this, 'VideoProcessorLogGroup', {
  logGroupName: `/aws/lambda/${this.stackName}-VideoProcessor`,
  retention: logs.RetentionDays.ONE_MONTH,
  removalPolicy: cdk.RemovalPolicy.RETAIN,
});
```

- 明確設定 30 天保留（Lambda 預設 never expire → 成本浪費）

### 12.3 CloudWatch Alarm（DLQ 深度）

DLQ > 0 觸發 Alarm → SNS 告警，讓 oncall 工程師及時處理失敗訊息。

---

## 13. 常見面試問題參考回答

**Q: 為什麼選 CDK 而不是 Terraform？**
A: 同語言（TypeScript）、L2 Construct 封裝最佳實務、和 Lambda 程式碼共享型別定義。缺點是多雲支援弱；Terraform 跨雲一致性更強。

**Q: 如果影片上傳量突然暴增，架構會如何應對？**
A: SQS 天然緩衝流量，Lambda 依 SQS concurrency 設定自動橫向擴展。如需限流可設 `maxConcurrency` 在 `SqsEventSource`。

**Q: 如何保證 WebSocket 通知不會遺漏？**
A: 不保證。WebSocket 是 best-effort，若瀏覽器在 Lambda 處理期間斷線，`GoneException` 會被靜默略過。
生產環境應補充 polling fallback（定期查詢 DynamoDB 狀態）。

**Q: pre-signed URL 過期後怎麼處理？**
A: 目前設計無法自動更新（1 小時後播放連結失效）。生產環境可以：① 重新查詢 API 取新 URL；② 設定更長 TTL；③ 透過 CloudFront + OAC 直接存取（需調整架構）。

**Q: 為何 S3 BlockPublicAccess BLOCK_ALL 還能播放影片？**
A: 播放連結是 pre-signed GET URL，包含 SigV4 簽名，S3 驗證簽名（而非 bucket policy）。
BLOCK_ALL 只阻擋 public ACL 和 public bucket policy，不影響 pre-signed URL。

**Q: FFmpeg Layer 的 binary 是怎麼來的？**
A: 需要針對 Amazon Linux 2 / x86_64 靜態編譯。本專案使用 `scripts/BuildFFmpegLayer.ps1` 說明建置步驟，
也可以使用社群提供的預編譯版本（如 `https://github.com/nicholasgasior/gsftp`）。

**Q: 這個作品你覺得什麼地方最值得改進？**
- 生產環境 CORS 應鎖定 CloudFront domain
- WebSocket 斷線後應有 polling fallback
- VideoId 應改用 UUID，而非從檔名衍生
- 影片播放頁面應支援 pre-signed URL 自動 refresh
- 添加 Lambda Powertools（structured logging + tracing + metrics）
