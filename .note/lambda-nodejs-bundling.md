# Lambda NodejsFunction 打包行為筆記

## 核心概念：`externalModules` 覆蓋預設清單

### 預設行為（不寫 `bundling`）

`NodejsFunction` 預設將所有 `@aws-sdk/*` 標記為 **external**，
因為 Lambda Node.js runtime 已內建 AWS SDK v3 核心套件：

```
external (預設) = ['@aws-sdk/*']
```

esbuild 不會將這些套件打包進 ZIP，Lambda 執行時從 runtime 載入。

---

### Lambda Node.js Runtime 內建的 `@aws-sdk/*` 套件

以下套件在 Node.js 18 / 20 / 22 runtime **均已內建**，不需打包：

| 套件 | 說明 |
|------|------|
| `@aws-sdk/client-s3` | S3 操作 |
| `@aws-sdk/client-dynamodb` | DynamoDB 低階 API |
| `@aws-sdk/lib-dynamodb` | DynamoDB DocumentClient |
| `@aws-sdk/client-sqs` | SQS 操作 |
| `@aws-sdk/client-apigatewaymanagementapi` | WebSocket PostToConnection |
| `@aws-sdk/client-sts` | STS / 臨時憑證 |

> **注意**：以上清單以 AWS 官方文件為準，版本升級時請重新確認。

---

### `@aws-sdk/s3-request-presigner` — 必須打包

`@aws-sdk/s3-request-presigner` 是 **utility 套件**，在所有 runtime 版本中均**不預設內建**。

若不明確設定 `bundling.externalModules`，預設的 `@aws-sdk/*` wildcard 會將它排除在外，
導致 Lambda 執行時拋出：

```
Runtime.ImportModuleError: Cannot find module '@aws-sdk/s3-request-presigner'
```

---

### 解法：明確指定 `externalModules`

明確列出「真正內建」的套件，讓 `s3-request-presigner` 不在清單中，esbuild 就會將它打包：

```typescript
bundling: {
  externalModules: [
    '@aws-sdk/client-s3',
    '@aws-sdk/client-dynamodb',
    '@aws-sdk/lib-dynamodb',
    '@aws-sdk/client-apigatewaymanagementapi',
    // 注意：@aws-sdk/s3-request-presigner 不列入 → esbuild 會 bundle 它
  ],
},
```

**行為對照表：**

| 情境 | `s3-request-presigner` 結果 |
|------|----------------------------|
| 不寫 `bundling`（用預設） | ❌ 被排除，Lambda 找不到 |
| `externalModules: []`（空陣列） | ✅ 被打包 |
| `externalModules: [明確清單，不含它]` | ✅ 被打包 |
| `externalModules: ['@aws-sdk/s3-request-presigner']` | ❌ 明確排除，Lambda 找不到 |

---

### 關鍵原則

1. `externalModules` 是**覆蓋（override）**，不是追加（append）。
2. 只要你明確寫了 `externalModules`，預設的 `@aws-sdk/*` wildcard 就**完全失效**。
3. 需要打包的 utility 套件（如 `s3-request-presigner`）**不放進清單**即可。
4. 此行為適用於所有 Node.js runtime 版本（18 / 20 / 22）。

---

### 相關檔案

- `vedio-service/lib/backend-stack.ts` — VideoProcessorFn bundling 設定
- `vedio-service/lambda/video-processor/index.ts` — 使用 `getSignedUrl` 的 Lambda 程式碼
