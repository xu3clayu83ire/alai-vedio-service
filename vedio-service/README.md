# vedio-service

Step 4 版本 - 影片上傳與多解析度轉檔服務（AWS CDK v2 + TypeScript + Vue 3）

## 專案概覽

此專案已從初版 MVP 演進至 Step 4，支援以下完整流程：

1. 前端向 API Gateway 取得 S3 預簽名上傳 URL。
2. 瀏覽器直接將 MP4 上傳到 S3 Source Bucket。
3. S3 事件寫入 SQS，觸發 VideoProcessor Lambda 非同步處理。
4. VideoProcessor 使用 FFmpeg 輸出 720p、480p 與縮圖，寫入 S3 Public Bucket。
5. VideoProcessor 更新 DynamoDB 狀態，並透過 WebSocket 即時通知前端。

## 架構圖

```
Frontend (Vue)
   | 1) GET /upload-url
   v
API Gateway (REST) -> GetUploadUrl Lambda -> S3 Presigned POST
   |
   | 2) Browser direct upload
   v
S3 Source Bucket --(ObjectCreated uploads/*)--> SQS VideoQueue --> VideoProcessor Lambda
                                                                |-> FFmpeg Layer (/opt/bin/ffmpeg)
                                                                |-> DynamoDB videos / connections
                                                                |-> API Gateway (WebSocket) PostToConnection
                                                                v
                                                          S3 Public Bucket
                                                          (outputs/*, thumbnails/*)

CloudFront + S3 Frontend Bucket
  提供 Vue 靜態站點
```

## Stack 說明

| Stack | 主要資源 | 用途 |
|---|---|---|
| `VedioService-StorageStack` | S3 Source Bucket、S3 Public Bucket | 上傳來源與輸出儲存，含 lifecycle 與 CORS |
| `VedioService-DataStack` | SQS Queue + DLQ、DynamoDB `videos`、DynamoDB `connections` | 非同步解耦、狀態儲存、WebSocket 連線映射 |
| `VedioService-BackendStack` | VideoProcessor Lambda、GetUploadUrl Lambda、Connect/Disconnect Lambda、REST API、WebSocket API、FFmpeg Layer | 核心後端處理與通知 |
| `VedioService-FrontendStack` | S3 Frontend Bucket、CloudFront Distribution、BucketDeployment | 前端託管與 CDN 發佈 |

## 前置需求

- Node.js 20+
- AWS CDK v2（全域）
  - `npm install -g aws-cdk`
- AWS CLI 已登入並具備部署權限
- 已設定 AWS 憑證（`AWS_PROFILE` 或環境變數）
- FFmpeg binary 已放置於 `layers/ffmpeg/bin/ffmpeg`
  - 可用 `scripts/BuildFFmpegLayer.ps1` 協助下載

## 快速開始

### 1. 安裝依賴

```powershell
cd vedio-service
npm install
```

### 2. 建置 CDK TypeScript

```powershell
npm run build
```

### 3. 建置前端

```powershell
cd frontend
npm install
npm run build
cd ..
```

### 4. 首次環境初始化（每個帳號/區域一次）

```powershell
npx cdk bootstrap
```

### 5. 部署所有 Stack

```powershell
npx cdk deploy --all
```

### 6. 目前前端首頁網址

- 實際首頁網址：https://dk13suotr04o1.cloudfront.net/
- 此網址來源：CloudFormation `VedioService-FrontendStack` 的 Output `CloudFrontUrl`

## 前端環境變數

在 `frontend/.env.local` 設定：

```env
VITE_API_URL=https://<rest-api-id>.execute-api.<region>.amazonaws.com/prod
VITE_WS_URL=wss://<websocket-api-id>.execute-api.<region>.amazonaws.com/prod
```

說明：

- `VITE_API_URL` 對應 CloudFormation Output `ApiGatewayUrl`
- `VITE_WS_URL` 對應 CloudFormation Output `WebSocketUrl`
- 變更 `.env.local` 後需重新執行 `frontend` 的 build

## 主要限制與規格

- 僅允許 `.mp4`
- 檔案大小限制：30 MB（前後端一致）
- 預簽名上傳 URL 預設有效期：900 秒
- Lambda 暫存空間：2048 MB（Step 4）
- 輸出路徑：
  - `outputs/{videoId}/720p.mp4`
  - `outputs/{videoId}/480p.mp4`
  - `thumbnails/{videoId}.jpg`

## 測試

### 單元測試（CDK Assertions）

```powershell
npm test
```

目前測試涵蓋 Step 1 至 Step 4（含 WebSocket API、DynamoDB connections table、IAM 權限、Lambda 設定）。

### 手動驗證建議流程

1. 開啟 CloudFront 前端頁面。
2. 上傳小於 30 MB 的 MP4。
3. 觀察上傳進度後進入等待轉檔狀態。
4. 收到 WebSocket 完成通知後，頁面可切換 720p/480p 播放。
5. 確認 S3 Public Bucket 出現輸出檔案與縮圖。
6. 確認 DynamoDB `videos` 狀態為 `COMPLETED`。

## 常用命令

```powershell
# CDK
npx cdk diff
npx cdk synth
npx cdk deploy --all

# 測試
npm test

# 前端本機開發
cd frontend
npm run dev
```

## 目錄重點

```
bin/
  app.ts
lib/
  storage-stack.ts
  data-stack.ts
  backend-stack.ts
  frontend-stack.ts
lambda/
  get-upload-url/
  video-processor/
  connect/
  disconnect/
frontend/
  src/components/VideoUploader.vue
  src/api/upload.ts
layers/
  ffmpeg/bin/ffmpeg
scripts/
  BuildFFmpegLayer.ps1
test/
  vedio-service-step1.test.ts
  vedio-service-step2.test.ts
  vedio-service-step3.test.ts
  vedio-service-step4.test.ts
```

## 備註

- 生產環境請將 Source Bucket CORS、API CORS 收斂為 CloudFront 網域，避免使用萬用來源。
