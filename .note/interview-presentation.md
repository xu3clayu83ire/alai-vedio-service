# 面試作品介紹文稿 — alai-vedio-service

> 使用方式：條列項目為投影片大綱，括號內為口說文字稿，「📸 貼圖區」為需要截圖的位置。

---

## 第一段：開場 — 專案一句話介紹

- 一個 **Serverless 影片處理服務**，使用者上傳手機影片，系統自動轉出 720p / 480p 兩種解析度並即時通知

（「這是我自己規劃並實作的一個雲端影片處理服務。使用者在網頁上傳影片後，後端會自動完成轉檔，並透過 WebSocket 即時推播結果給瀏覽器，整個流程都是 Serverless，不需要維護任何伺服器。」）

---

## 第二段：技術選型一覽

- **IaC**：AWS CDK v2 TypeScript
- **後端**：AWS Lambda (Node.js 22) + FFmpeg Lambda Layer
- **訊息佇列**：Amazon SQS + DLQ
- **資料庫**：Amazon DynamoDB
- **API**：API Gateway REST + API Gateway WebSocket v2
- **儲存**：Amazon S3（兩個 Bucket，都設 Block Public Access）
- **前端**：Vue 3 + Vite，部署至 S3 + CloudFront
- **建置工具**：esbuild（CDK NodejsFunction 自動呼叫）

（「技術選型完全圍繞 AWS Serverless 生態系。基礎設施用 CDK TypeScript 定義，和 Lambda 程式碼用同一個語言，開發體驗很一致。前端是 Vue 3，透過 CloudFront 派送靜態資源。」）

---

## 第三段：系統架構圖

📸 **貼圖區 1：系統架構流程圖**
> 建議截圖：自行繪製或用 draw.io / Mermaid 產出的架構圖，包含以下元件與箭頭方向

```
瀏覽器 ──GET /upload-url──► API Gateway (REST) ──► GetUploadUrl Lambda
       ◄── { uploadUrl, fields, videoId } ─────────────────────────────

瀏覽器 ──POST（直傳）──► S3 Source Bucket
                              │ ObjectCreated
                              ▼
                         SQS videoQueue ──► VideoProcessor Lambda
                                                    │
                                              FFmpeg Layer
                                                    │
                                    ┌───────────────┼───────────────┐
                                    ▼               ▼               ▼
                                720p.mp4        480p.mp4      thumbnail.jpg
                                    └───────────────┴───────────────┘
                                                    │
                                            S3 Public Bucket
                                                    │
                               ┌────────────────────┤
                               ▼                    ▼
                          DynamoDB            API Gateway
                       (COMPLETED)           (WebSocket)
                                                    │
                                                瀏覽器收到通知
```

（「整個上傳流程分三個階段。第一步，瀏覽器先向後端要一個 pre-signed POST URL，拿到 URL 後直接把影片傳到 S3，後端完全不處理 binary 資料。第二步，S3 ObjectCreated 事件觸發 SQS，再由 SQS 觸發 VideoProcessor Lambda，Lambda 用 FFmpeg 同時產出 720p、480p 和縮圖。第三步，Lambda 完成後透過 WebSocket 推播通知給瀏覽器，瀏覽器拿到 pre-signed GET URL 直接播放。」）

---

## 第四段：CDK 多 Stack 設計

- 分成 4 個獨立 Stack，各自有不同的部署頻率與資源生命週期
- **StorageStack**：S3 兩個 Bucket，資料層，RemovalPolicy RETAIN
- **DataStack**：SQS + DLQ + DynamoDB，訊息與狀態層
- **BackendStack**：Lambda + API Gateway，運算層，改動最頻繁
- **FrontendStack**：CloudFront + S3 SPA hosting，前端獨立部署

📸 **貼圖區 2：CDK Stack 依賴關係**
> 建議截圖：`npx cdk ls` 的輸出，或手繪 4 個 Stack 的依賴箭頭圖

（「我把資源分成四個 Stack，這樣做有幾個好處。第一，部署頻率不同的資源可以獨立更新，例如前端改版只需要部署 FrontendStack，不影響後端。第二，S3 Bucket 和 DynamoDB 這些有狀態的資源設定 RETAIN policy，就算不小心刪掉 Stack，資料也不會消失。第三，Stack 之間傳遞的是 L2 CDK 物件而不是字串 ARN，CDK 會自動管理跨 Stack 的依賴順序。」）

---

## 第五段：S3 直傳設計（Pre-signed POST URL）

- 瀏覽器不持有 AWS 憑證，Lambda 以 IAM Role 簽署 URL
- 檔案直接從瀏覽器傳到 S3，Lambda 不碰 binary data
- **雙層防護**：前端 `MAX_FILE_SIZE` 即時阻擋 + S3 `content-length-range` 條件強制限制
- Content-Type 條件：必須 `starts-with video/`

📸 **貼圖區 3：瀏覽器 DevTools Network 截圖**
> 建議截圖：Network tab 顯示兩個請求 — `GET /upload-url` 和 `POST` 到 S3（直接到 S3 endpoint）

（「上傳不走後端是刻意的設計。如果讓影片先上傳到 Lambda 再轉傳 S3，Lambda 有 6 MB payload 上限，而且每一個 byte 都要付 Lambda 計費。用 pre-signed URL 讓瀏覽器直傳 S3，後端只負責簽 URL 這個輕量操作，成本和效能都更好。另外 S3 那邊有寫 content-length-range 條件，30 MB 以上的檔案 S3 會直接拒絕，這是 server-side 的強制限制，和前端 check 無關。」）

---

## 第六段：SQS 解耦與 DLQ 設計

- S3 ObjectCreated → SQS（非同步，不直接觸發 Lambda）
- **visibilityTimeout 4 分鐘 > Lambda timeout 3 分鐘**，防止訊息重複派送
- DLQ：失敗 3 次後隔離，保留 14 天，搭配 CloudWatch Alarm 告警
- 冪等設計：DynamoDB `attribute_not_exists(videoId)` 條件寫入，重複事件靜默略過

（「SQS 在這裡扮演流量緩衝的角色。假設同時上傳 100 部影片，S3 會把 100 個事件丟進 SQS，SQS 可以控制同時觸發的 Lambda 數量，不會讓系統瞬間爆炸。另外 SQS 有 DLQ，失敗超過 3 次的訊息會被隔離起來，加上 CloudWatch Alarm，oncall 工程師可以即時知道有問題。冪等這塊，因為 SQS 保證 at-least-once delivery，同一個訊息可能被送兩次，所以 DynamoDB 寫入時用了 ConditionExpression，第二次收到同一個 videoId 直接略過。」）

---

## 第七段：WebSocket 即時通知

- API Gateway WebSocket v2：`$connect` / `$disconnect` / `$default` 三個 route
- `$connect` 時把 `connectionId ↔ videoId` 存入 DynamoDB connections table
- Lambda 處理完成後，查 DynamoDB 找到對應 connectionId，`PostToConnection` 推播
- **GoneException** 處理：瀏覽器已斷線時靜默略過，不觸發 SQS 重試

📸 **貼圖區 4：前端畫面截圖（上傳完成 → 等待中 → 轉檔完成）**
> 建議截圖：前端顯示 "Processing video on server…" 和之後顯示影片播放器的兩個狀態

（「WebSocket 是用來解決『Lambda 何時完成』這個問題。如果用 polling 每秒查 API，浪費請求也有延遲。用 WebSocket，Lambda 一完成就主動推播，瀏覽器立刻顯示結果。這裡有一個細節，就是 GoneException 的處理。當 Lambda 要推播時，如果瀏覽器已經離開頁面，API Gateway 會回傳 GoneException，必須 catch 掉並靜默略過，不然整個 Lambda 會拋出例外，導致 SQS 重試整個轉檔流程。」）

---

## 第八段：FFmpeg 轉檔設計

- FFmpeg static binary 打包成 Lambda Layer，掛載在 `/opt/bin/ffmpeg`
- 單次 `filter_complex split=2`：一次解碼、同時輸出 720p + 480p（節省 CPU）
- `scale=-2:720` 而非 `scale=1280:720`：保留原始長寬比，手機直式影片不會被拉橫
- `-ss` 放在 `-i` 之前：fast keyframe seek，縮圖提取更快
- 分兩次呼叫：video 輸出和縮圖分開，避免 stream graph 衝突

📸 **貼圖區 5：CloudWatch Logs 截圖（ffmpeg_start → ffmpeg_complete）**
> 建議截圖：Lambda 日誌顯示 ffmpeg_start、ffmpeg_video_complete、ffmpeg_complete 三筆 log

（「FFmpeg 在 Lambda 裡用 Lambda Layer 的方式提供，Layer 裡面放的是針對 Amazon Linux 2 靜態編譯的 binary。這裡有一個我在實作中踩到的坑：scale 不能寫死 1280:720，因為手機拍的影片是直式的，1080 寬 1920 高，強制縮成 1280:720 會讓比例錯誤，輸出變橫式。改成 scale=-2:720，讓 FFmpeg 固定高度、自動計算寬度，直式和橫式都能正確處理。」）

---

## 第九段：IAM 最小權限設計

- Lambda Execution Role：不用 `s3:*`，每條 PolicyStatement 都限定 prefix
- **踩坑**：Lambda 要產生有效的 pre-signed GET URL，Role 本身必須有 `s3:GetObject`
- **踩坑**：`s3:ListBucket` 的 resource 是 bucket ARN（不加 `/*`），加了會永遠 deny

📸 **貼圖區 6：IAM Role Policy 截圖（AWS Console）**
> 建議截圖：Lambda Role 的 Inline Policy 展開，顯示各條 PolicyStatement 的 Action 和 Resource

（「IAM 這塊我特別注意最小權限。每一條 Policy 都限定了具體的 prefix，比如說讀取來源影片只能讀 uploads/ 前綴，寫入輸出只能寫 outputs/ 前綴。這裡有一個我踩到的實際 bug：Lambda 要簽出有效的 pre-signed GET URL，簽署者的 Role 本身必須有 s3:GetObject 權限，沒有的話 S3 接受簽署、但使用者點連結時會收到 403 AccessDenied。另一個坑是 s3:ListBucket 的 resource 不能寫 bucket-arn/uploads/*，必須是 bucket-arn 加 condition，這是 S3 的 API 設計，ListBucket 是 bucket-level 操作。」）

---

## 第十段：可觀測性設計

- 結構化 JSON 日誌：每個步驟都有 `event` 欄位，方便 CloudWatch Logs Insights 查詢
- 所有 Lambda 的 Log Group 明確設定 **30 天保留**（預設 never expire 會持續產生費用）
- CloudWatch Alarm：DLQ 深度 > 0 自動觸發告警

（「可觀測性這塊我採用結構化日誌，每一筆 log 都是 JSON 物件，固定有 level、event、videoId 欄位。這樣在 CloudWatch Logs Insights 可以很快用 event 欄位過濾，例如查某個 videoId 的完整處理流程只需要一行 query。另外我也明確設定了 log retention，Lambda 預設不會自動刪舊日誌，如果不設定 retention，日誌會永久累積，費用不知不覺就升上去。」）

---

## 第十一段：踩過的坑與解法

| 問題 | 根本原因 | 解法 |
|------|---------|------|
| FFmpeg 報 "Simple and complex filtering cannot be used together" | `-vf` 和 `-filter_complex` 不能並用 | 所有 scale 移入 `filter_complex` |
| 手機影片轉出來是橫式 | `scale=1280:720` 強制覆蓋長寬比 | 改用 `scale=-2:720` |
| 播放影片回傳 403 | Lambda Role 缺少 `s3:GetObject` 才能簽有效 pre-signed GET URL | 新增 `ReadOutputVideosForPresign` policy |
| 同一個 pre-signed URL 瀏覽器播放 403 | AWS SDK v3 預設在簽名加入 checksum header，瀏覽器請求不帶此 header | S3Client 設定 `WHEN_REQUIRED` |
| 42 MB 影片前端沒阻擋 | S3 `content-length-range` 是 500 MB，前端 check 被繞過後無防線 | S3 條件改為 30 MB，`startUpload` 加二道防線 |
| VITE_WS_URL 填錯 | 誤用 REST API 的 ID 而非 WebSocket API 的 ID | 修正 `.env.local` |

（「這邊列出我在實作過程中踩過的幾個坑。這些不是理論上的問題，是我部署上去、實際測試、看 CloudWatch Logs 才發現的。每個問題我都能說清楚根本原因和解法，這些踩坑的過程對我來說比功能本身更有學習價值，因為它們都涉及到 AWS 服務的底層行為。」）

---

## 第十二段：收尾 — 若有更多時間的改進方向

- **生產環境 CORS** 應鎖定為 CloudFront domain，不使用 `*`
- **WebSocket 斷線 fallback**：補充 polling 定期查詢 DynamoDB 狀態
- **VideoId** 改用 UUID，不從檔名衍生（避免特殊字元與碰撞風險）
- **Pre-signed URL refresh**：1 小時後播放連結失效，需重新取 URL 的機制
- **Lambda Powertools**：加入 structured logging、X-Ray tracing、metrics

（「這個專案我自己認為還有幾個地方可以繼續改善。CORS 目前是開發模式的 `*`，生產環境一定要鎖定。另外 WebSocket 是 best-effort，沒有斷線重連的保底機制，嚴格來說應該補一個 polling fallback，確保就算 WebSocket 中途斷線，使用者還是能拿到結果。這些我都清楚，只是因為這是個人作品，把主要功能跑通後就先停在這，如果是生產環境我會繼續把這些補完。」）

---

## 附錄：預計問答（可準備的延伸回答）

**Q：為什麼選 CDK 而不是 Terraform？**
（「CDK 讓我用 TypeScript 寫 IaC，和 Lambda 程式碼共享型別定義，L2 Construct 也封裝了很多最佳實務，開發效率比較高。Terraform 的優勢是跨雲一致性和更成熟的 state management，如果是多雲專案我會考慮 Terraform。」）

**Q：SQS 和 EventBridge 的差異？什麼情況用哪個？**
（「SQS 是 point-to-point 佇列，一條訊息只有一個 consumer 處理。EventBridge 是 event bus，支援 fan-out，一個事件可以路由到多個 target。這個專案是一對一的觸發關係，所以用 SQS 就夠了。如果未來要同時觸發通知服務、分析服務等多個下游，我會改成 EventBridge。」）

**Q：如果轉檔時間超過 3 分鐘怎麼辦？**
（「Lambda 最長 15 分鐘，這個專案設定 3 分鐘是因為影片上限 30 MB，實測綽綽有餘。如果要支援更大的檔案，可以把 timeout 拉長並調整 SQS visibilityTimeout，或者改用 AWS Fargate / ECS 來跑 FFmpeg，那樣就沒有 15 分鐘的限制。」）

**Q：S3 Block Public Access 設定下 CloudFront 如何讀取？**
（「用 CloudFront OAC（Origin Access Control）。CloudFront 有一個專屬的 service principal，在 S3 Bucket Policy 授權這個 principal 有 s3:GetObject，就可以讓 CloudFront 存取私有 Bucket，瀏覽器不能直連 S3。這個專案的 FrontendStack 就是這樣設定的。」）
