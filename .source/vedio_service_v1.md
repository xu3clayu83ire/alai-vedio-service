# AWS 專案開發計畫書：非同步影片處理系統

## 1. 情境描述 (Scenario)
建立一個高彈性、低成本的影片處理平台。使用者上傳影片後，系統會自動在背景進行轉檔（720p/480p）與縮圖擷取。為了優化使用者體驗，系統不採用傳統的輪詢（Polling），而是透過 WebSocket 即時通知處理進度，並嚴格控制轉檔成本。

## 2. 系統架構圖 (Architecture Diagram)
### 資料流向 (Data Flow)
```mermaid
graph LR
    User[使用者/Vue] -- 1. Get Pre-signed URL --> APIGW[API Gateway]
    User -- 2. Multipart Upload --> S3_Src[S3 Source Bucket]
    S3_Src -- 3. Event --> SQS[SQS Queue]
    SQS -- 4. Trigger --> Lambda[Video Processor Lambda]
    Lambda -- 5. Process FFmpeg --> S3_Pub[S3 Public Bucket]
    Lambda -- 6. Update Status --> DDB[DynamoDB]
    Lambda -- 7. Notify --> WS[API GW WebSocket]
    WS -- 8. Push Done --> User
```

---

## 3. 分階段開發計畫 (Roadmap)

### 第一階段：核心存取與手動轉檔測試 (MVP - Storage & Compute)
**目標：** 確保 FFmpeg 在 Lambda 環境運作正常，且 S3 權限配置正確。
* **CDK 任務：** * 建立 `StorageStack`：僅包含 `S3 Source Bucket`。
    * 建立 `BackendStack`：包含 `VideoProcessor Lambda` 與 `FFmpeg Layer`。
* **實作細節：** * 手動上傳一個 `.mp4` 到 S3。
    * 寫一個測試 Script 觸發 Lambda，讀取該影片並輸出一個 `thumbnail.jpg` 回 S3。
* **驗證點：** Lambda 能否在 30 秒內處理完 10MB 影片？FFmpeg Layer 是否有 Path 問題？

### 第二階段：非同步解耦與資料持久化 (Decoupling & State)
**目標：** 引入 SQS 削峰填谷，並將影片資訊紀錄至資料庫。
* **CDK 任務：**
    * 建立 `SQS Queue` 與 `DLQ`。
    * 建立 `DynamoDB Table` (PK: `videoId`)。
* **實作細節：**
    * 設定 S3 Event Notification 傳送至 SQS。
    * Lambda 改由 SQS 觸發，處理完後在 DynamoDB 寫入 `status: "COMPLETED"`。
* **驗證點：** 上傳 5 個檔案，SQS 是否能正確排隊？若 Lambda 刻意噴錯，訊息是否進入 DLQ？

### 第三階段：前端對接與安全上傳 (API & Frontend)
**目標：** 實作 Pre-signed URL，讓前端 Vue 應用能安全上傳檔案。
* **CDK 任務：**
    * 建立 `API Gateway (REST)`。
    * 建立 `FrontendStack`：S3 Website + CloudFront。
* **實作細節：**
    * 撰寫 `GetUploadUrl Lambda`，返回分段上傳所需之 URL。
    * Vue 使用 Bootstrap 5 製作上傳按鈕與進度條（模擬）。
* **驗證點：** 前端是否會遇到 CORS Error？Pre-signed URL 是否有時效限制？

### 第四階段：即時通訊與轉檔優化 (Real-time & Production Ready)
**目標：** 實作 WebSocket 通知與多解析度轉檔。
* **CDK 任務：**
    * 建立 `API Gateway (WebSocket)`。
* **實作細節：**
    * 實作 `$connect` 與 `$disconnect` 儲存 `connectionId` 到 DynamoDB。
    * Video Lambda 處理完後，查找 ID 並調用 `PostToConnection` 接口。
    * 擴充 FFmpeg 指令，同時產出 720p 與 480p。
* **驗證點：**
    * 手機開啟網頁，上傳完畢後是否能「秒跳」通知？
    * 通知收到後，前端是否顯示影片播放器，並可切換 720p / 480p 解析度播放？
    * S3 public bucket 是否保持私有（BLOCK_ALL），影片透過 pre-signed GET URL 播放？

---

## 4. AWS 服務使用說明與成本取捨

| 服務 | 用途 | 成本取捨 (Trade-off) |
| :--- | :--- | :--- |
| **S3** | 儲存原始碼與成品 | 使用 Lifecycle Policy (1天後刪除 source)，降低存儲費。 |
| **Lambda** | 執行 FFmpeg 轉檔 | **記憶體配置**：建議給予 2GB 以上，因為 FFmpeg 是 CPU 密集型，Lambda 記憶體與 CPU 成正比。 |
| **SQS** | 緩衝突發流量 | 避免 Lambda 同時啟動過多導致併發限制 (Concurrency Limit)。 |
| **API GW WS** | 即時通知 | 相較於 AppSync，WebSocket 在簡單通知場景下更便宜且符合開發直覺。 |


---

## 5. CDK 專案結構建議

```text
/lib
  ├── storage-stack.ts    # S3, DynamoDB
  ├── backend-stack.ts    # Lambda, SQS, API Gateway (REST/WS)
  ├── frontend-stack.ts   # CloudFront, S3 Website
/lambda
  ├── video-processor/    # FFmpeg 邏輯
  ├── auth/               # Pre-signed URL 生成
  ├── websocket/          # Connect/Disconnect/Push
/layers
  └── ffmpeg/             # ffmpeg binary
```

這份計畫書可以作為你接下來開發的藍圖。
先從 **第一階段：實作 VideoProcessor Lambda 與 FFmpeg Layer** 開始撰寫prompt放在/feature-library/vedio-service-step1/