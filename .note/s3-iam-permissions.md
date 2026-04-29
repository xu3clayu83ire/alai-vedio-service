# S3 IAM 權限觀念筆記

> 從這次 vedio-service Phase 4 的 403 bug 整理出來的核心觀念。

---

## 1. S3 存取的兩種控制層

S3 上的每次存取請求，AWS 會同時檢查兩層：

```
請求 → IAM Policy（身分層）→ Bucket Policy（資源層）→ 允許/拒絕
```

| 層 | 負責什麼 | 在哪裡設定 |
|----|---------|-----------|
| **IAM Policy** | 「這個身分（user/role）被允許做什麼」 | IAM Console / CDK `addToPolicy` |
| **Bucket Policy** | 「這個 bucket 允許誰做什麼」 | S3 Console / CDK `addToResourcePolicy` |

**兩層都必須允許，請求才會成功。** 任一層拒絕就是 403。

> 本專案只有 IAM Policy，沒有 Bucket Policy → 只要 IAM 正確就夠。

---

## 2. S3 Action 對照表

| Action | 說明 | 套用在哪個 Resource |
|--------|------|-------------------|
| `s3:GetObject` | 讀取（下載）物件 | `bucket-arn/prefix/*` |
| `s3:PutObject` | 寫入（上傳）物件 | `bucket-arn/prefix/*` |
| `s3:DeleteObject` | 刪除物件 | `bucket-arn/prefix/*` |
| `s3:ListBucket` | 列出 bucket 內容 | `bucket-arn`（不加 `/*`） |
| `s3:GetBucketLocation` | 取得 bucket 所在 region | `bucket-arn` |

> **重要**：`s3:ListBucket` 的 resource 是 **bucket ARN**，不帶 `/*`；其他物件操作的 resource 帶 `/*`。

---

## 3. Pre-signed URL 的 IAM 驗證邏輯（本次 bug 的核心）

Pre-signed URL 的機制：

```
Lambda                              S3
  │                                  │
  ├─ getSignedUrl(GetObjectCommand) ─┤  ← 用 Lambda role 的 credentials 簽章
  │                                  │
  │  產生帶有簽章的 URL               │
  │  (X-Amz-Credential 是 role ARN)  │
  │                                  │
瀏覽器                               │
  ├─ GET <signed-url> ──────────────▶│
  │                                  ├─ 驗證：簽發這個 URL 的 role
  │                                  │   是否有 s3:GetObject？
  │                                  │
  │                                  ├─ 有 → 200 OK
  │  ←────────────────────────────── ┤
  │                                  ├─ 沒有 → 403 AccessDenied
```

**結論**：即使是讓「別人」（瀏覽器）去使用的 URL，**簽發者本身必須有對應的 IAM 權限**。

### 本次 bug 復原

```typescript
// ❌ 錯誤：只有 PutObject，沒有 GetObject
executionRole.addToPolicy(new iam.PolicyStatement({
  actions: ['s3:PutObject'],
  resources: [`${publicBucket.bucketArn}/outputs/*`],
}));

// ✅ 修正後：加入 GetObject，pre-signed URL 才能有效
executionRole.addToPolicy(new iam.PolicyStatement({
  sid: 'ReadOutputVideosForPresign',
  actions: ['s3:GetObject'],
  resources: [
    `${publicBucket.bucketArn}/outputs/*`,
    `${publicBucket.bucketArn}/thumbnails/*`,
  ],
}));
```

---

## 4. Resource ARN 格式

```
arn:aws:s3:::<bucket-name>           ← bucket 本身（ListBucket 用）
arn:aws:s3:::<bucket-name>/*         ← bucket 內所有物件
arn:aws:s3:::<bucket-name>/prefix/*  ← 特定 prefix 下的物件（最小權限原則）
```

CDK 寫法：

```typescript
sourceBucket.bucketArn              // arn:aws:s3:::xxx
`${sourceBucket.bucketArn}/uploads/*`  // arn:aws:s3:::xxx/uploads/*
```

---

## 5. 常見 403 原因對照

| 錯誤訊息 | 原因 |
|---------|------|
| `AccessDenied` | IAM Policy 缺少對應的 action |
| `AccessDenied` | Bucket Policy 拒絕了請求 |
| `AccessDenied` | Block Public Access 封鎖了公開存取 |
| `SignatureDoesNotMatch` | Pre-signed URL 簽章中包含了必要 header（如 `x-amz-checksum-mode`），但請求時沒帶 |
| `NoSuchKey` | 物件不存在（但若 role 沒有 `s3:ListBucket`，AWS 會回傳 `AccessDenied` 而非 `NoSuchKey`，以避免資訊洩露） |

---

## 6. 最小權限設計原則（本專案 Phase 4）

| Lambda Role 需要 | 原因 |
|-----------------|------|
| `s3:GetObject` on `source-bucket/uploads/*` | 下載來源影片 |
| `s3:ListBucket` on `source-bucket` (prefix 條件) | 區分 NoSuchKey vs AccessDenied |
| `s3:PutObject` on `public-bucket/thumbnails/*` | 上傳縮圖 |
| `s3:PutObject` on `public-bucket/outputs/*` | 上傳轉檔影片 |
| `s3:GetObject` on `public-bucket/outputs/*` + `thumbnails/*` | **簽發 pre-signed GET URL 必需** |

> 不需要 `s3:DeleteObject`、`s3:ListBucket`（on public bucket）、`s3:*`。

---

## 7. x-amz-checksum-mode 與 Pre-signed URL 的衝突

AWS SDK v3 預設 `requestChecksumCalculation: 'WHEN_SUPPORTED'`，這會讓 `GetObjectCommand` 加上：

```
x-amz-checksum-mode: ENABLED
```

這個 header 會被 `getSignedUrl` 納入簽章（signed headers）。但瀏覽器的 `<video>` tag 發出的 GET 請求不會攜帶此自訂 header → 簽章不符 → `SignatureDoesNotMatch` 403。

**修正**：

```typescript
const s3 = new S3Client({
  requestChecksumCalculation: 'WHEN_REQUIRED',  // 只在必要時加 checksum header
  responseChecksumValidation: 'WHEN_REQUIRED',
});
```

這樣 `getSignedUrl` 產生的 URL 就不會包含 `x-amz-checksum-mode`，瀏覽器可以直接使用。
