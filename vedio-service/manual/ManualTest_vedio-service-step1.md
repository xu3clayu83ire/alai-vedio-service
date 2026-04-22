# Manual Integration Test Guide — vedio-service-step1

> **環境**: AWS Console (us-east-1)  
> **前置條件**: `cdk deploy --all` 已成功完成

---

## Step 1 — 確認 Lambda 函數名稱

1. 開啟 [AWS Console → Lambda](https://console.aws.amazon.com/lambda)
2. 搜尋 `VideoProcessor`
3. 找到函數，記下完整函數名稱（後續步驟會用到）

---

## Step 2 — 上傳測試影片到 Source Bucket (T04)

1. 開啟 [AWS Console → S3](https://console.aws.amazon.com/s3)
2. 找到名稱包含 `source` 的 bucket（由 `VedioStep1-StorageStack` 建立）
3. 點 **Create folder** → 輸入 `uploads` → 確認
4. 進入 `uploads/` → 點 **Upload** → 選擇測試影片 → 點 **Upload**

> 測試影片路徑：`C:\Amber\awtw-projects-github\alai-prompt-vedio-service\.source\test_10mb.mp4`

---

## Step 3 — 呼叫 Lambda：Happy Path (T04)

1. 回到 Lambda 函數頁面
2. 點上方 **Test** tab
3. 點 **Create new test event**
   - Event name: `HappyPath`
   - 貼上以下 payload（替換 `<source-bucket-name>`）：
     ```json
     {
       "s3Bucket": "<source-bucket-name>",
       "s3Key": "uploads/test_10mb.mp4"
     }
     ```
4. 點 **Save** → 點 **Test**

**預期結果**：
```json
{ "status": "OK", "thumbnailKey": "thumbnails/test_10mb.jpg" }
```

---

## Step 4 — 驗證縮圖是否產生 (T04)

1. 回到 S3 → 找到名稱包含 `public` 的 bucket
2. 進入 `thumbnails/` 資料夾
3. 確認 `test_10mb.jpg` 存在 ✅

---

## Step 5 — 驗證 Lambda 執行時間 < 30 秒 (T05)

1. Lambda 函數頁面 → **Monitor** tab
2. 查看 **Duration** 圖表
3. 確認最近一次執行 Duration < **30,000 ms** ✅

---

## Step 6 — 驗證 CloudWatch 結構化 Log (T09)

1. Lambda 函數頁面 → **Monitor** tab → 點 **View CloudWatch logs**
2. 點最新的 log stream
3. 確認每筆 log 包含以下 JSON 欄位：

```json
{
  "timestamp": "...",
  "level": "INFO",
  "event": "invocation_complete",
  "videoId": "...",
  "status": "OK",
  "durationMs": 1234
}
```

---

## Step 7 — 負向測試 N03：無效副檔名

1. Lambda **Test** tab → 建立新 event
   - Event name: `N03_InvalidExtension`
   - Payload：
     ```json
     {
       "s3Bucket": "dummy",
       "s3Key": "uploads/test.txt"
     }
     ```
2. 點 **Test**

**預期結果**：
```json
{ "status": "FAILED", "error": "Invalid input" }
```
Lambda **不應該 crash**，應正常回傳 FAILED ✅

---

## Step 8 — 安全驗證 (T07)：IAM 最小權限

### 8.1 Console 確認 IAM Role

1. 開啟 [AWS Console → IAM → Roles](https://console.aws.amazon.com/iam/home#/roles)
2. 搜尋 `VideoProcessorRole`
3. 查看 **Permissions** tab → 確認 inline policy 只有：
   - `s3:GetObject` 限制在 `{source-bucket}/uploads/*`
   - `s3:PutObject` 限制在 `{public-bucket}/thumbnails/*`
   - **沒有** `s3:*` 萬用字元 ✅

### 8.2 Console 確認 Bucket 公開存取封鎖

1. S3 → 選取 source bucket → **Permissions** tab
2. 確認 **Block all public access** = ON ✅
3. 對 public bucket 重複相同確認 ✅

---

## 驗收標準清單

| # | 標準 | 驗證方式 | 狀態 |
|---|------|----------|------|
| 1 | CDK 斷言測試 20/20 通過 | `npm test` | ✅ 已完成 |
| 2 | Deploy 成功 | `cdk deploy` | ✅ 已完成 |
| 3 | 兩個 S3 bucket 封鎖公開存取 | Step 8.2 | ✅ 已確認 |
| 4 | Source bucket 1-day lifecycle rule | CDK 斷言 T04 | ✅ 已完成 |
| 5 | FFmpeg Layer 可存取 `/opt/bin/ffmpeg` | Step 3 執行成功 | ✅ |
| 6 | `thumbnail.jpg` 出現在 public bucket | Step 4 | ✅ |
| 7 | Lambda 執行時間 < 30s (10 MB) | Step 5 CloudWatch Duration < 30,000 ms | ✅ 782 ms |
| 8 | 每次呼叫都有結構化 JSON log | Step 6 | ✅ 已確認 |
| 9 | 無效副檔名 → FAILED，不 crash | Step 7 | ✅ line 48 拒絕，無 S3 呼叫 |
| 10 | IAM 無萬用字元 s3:* | Step 8.1 | ✅ 已確認 |
