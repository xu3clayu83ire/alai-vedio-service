# CDK vs SDK — 一次搞清楚

---

## 一句話區分

| | 一句話 |
|--|--------|
| **AWS CDK** | 「蓋房子的設計圖」— 定義要建立哪些 AWS 資源 |
| **AWS SDK** | 「住進去之後打電話」— 程式執行時呼叫 AWS 服務的 API |

---

## 用蓋房子比喻

```
CDK（設計圖）                    SDK（電話）
─────────────────────────────    ─────────────────────────────
你在本機寫 TypeScript 描述：      Lambda 執行時，程式碼打電話：
  - 我要一個 S3 Bucket             - 「幫我把這個檔案存進 S3」
  - 我要一個 Lambda Function        - 「幫我查 DynamoDB 這筆資料」
  - 我要一個 SQS Queue              - 「幫我發 WebSocket 訊息」

執行 npx cdk deploy               程式跑起來才會執行
→ CDK 幫你生成 CloudFormation     → 每次 Lambda 被呼叫時執行
→ CloudFormation 在 AWS 建出資源
```

---

## 白話流程圖

```
開發者電腦                        AWS 雲端
─────────────────                ──────────────────────────────
你寫 CDK TypeScript               CloudFormation 按設計圖建出：
  storage-stack.ts     deploy →     S3 Bucket
  backend-stack.ts       →          Lambda Function
  data-stack.ts          →          SQS Queue
                                     DynamoDB Table

                                 Lambda 被觸發後執行：
                                   index.ts (裡面用 SDK)
                                     s3.send(GetObjectCommand)  → S3
                                     ddb.send(PutCommand)       → DynamoDB
                                     wsClient.send(PostToConn)  → WebSocket
```

---

## 本專案實際使用的套件

### CDK（定義資源，在開發時用）

```json
"aws-cdk-lib": "^2.176.0"   ← 寫在 lib/*.ts，定義 Stack、Bucket、Lambda...
"aws-cdk":     "^2.176.0"   ← CLI 工具，執行 npx cdk deploy
```

使用時機：`npx cdk deploy` 部署時，**開發者的電腦**上執行。

```typescript
// storage-stack.ts — CDK 語法
new s3.Bucket(this, 'SourceBucket', {
  blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
  encryption: s3.BucketEncryption.S3_MANAGED,
});
```

---

### SDK（呼叫 AWS API，在 Lambda 執行時用）

```json
"@aws-sdk/client-s3":          "^3.550.0"  ← 操作 S3
"@aws-sdk/client-dynamodb":    "^3.550.0"  ← 操作 DynamoDB
"@aws-sdk/lib-dynamodb":       "^3.550.0"  ← DynamoDB Document Client
"@aws-sdk/s3-presigned-post":  "^3.550.0"  ← 產生 pre-signed POST URL
"@aws-sdk/s3-request-presigner":"^3.1038.0" ← 產生 pre-signed GET URL
"@aws-sdk/client-apigatewaymanagementapi": "^3.1035.0" ← WebSocket 推播
```

使用時機：Lambda 被觸發執行時，**AWS 的 Lambda 環境**中執行。

```typescript
// lambda/video-processor/index.ts — SDK 語法
const s3 = new S3Client({});
const response = await s3.send(new GetObjectCommand({ Bucket: '...', Key: '...' }));
```

---

## 關鍵差異整理

| 比較項目 | CDK | SDK |
|---------|-----|-----|
| 全名 | Cloud Development Kit | Software Development Kit |
| 作用 | 定義 AWS 基礎設施（資源） | 在程式裡操作 AWS 服務 |
| 執行時機 | 部署時（你的電腦） | 執行時（Lambda / Server） |
| 輸出結果 | CloudFormation 模板 → AWS 資源 | API 呼叫結果（物件、資料） |
| 本專案版本 | **v2**（aws-cdk-lib 2.x） | **v3**（@aws-sdk/* 3.x） |
| 負責的檔案 | `lib/*.ts`、`bin/app.ts` | `lambda/**/*.ts` |
| 類比 | 建築設計圖 | 住進去後打給服務商的電話 |

---

## 常見誤解

**❌ 誤解**：「CDK v2 和 SDK v3 的版本號有關係」
**✅ 正確**：版本號完全獨立，CDK 和 SDK 是不同的產品線。

**❌ 誤解**：「用 CDK 就不需要 SDK」
**✅ 正確**：CDK 只管「建資源」，Lambda 程式碼裡要操作 S3/DynamoDB 還是需要 SDK。

**❌ 誤解**：「SDK v2 就是舊的 `aws-sdk` 套件」
**✅ 正確**：
  - AWS SDK for JavaScript **v2** = 舊的 `aws-sdk`（單一大套件，現在不推薦）
  - AWS SDK for JavaScript **v3** = `@aws-sdk/client-*`（模組化，本專案使用這個）
