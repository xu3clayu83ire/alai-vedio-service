# 問題紀錄
1. Lambda 執行環境只認 JS，不認 TS。
> 解法: 改用 CDK 的 NodejsFunction，它會用 esbuild 自動打包 TypeScript。

2.資源名稱與既有的stack服務發生衝突
> 解法：讓 Stack 名稱加上專案名稱，例如:VedioService-StorageStack，確保唯一性。

3. DependencyCycle（循環依賴）
> 解法：在prompt中增加限制條件

4. 前端stack需要後端stack部署後的URL
> 解法：手動在前端env貼上VITE_API_URL,VITE_WS_URL再部署前端

5. 非同步完成的訊息,透過websocket通知,但是畫面上與進度表的完成訊息重疊,看不出非同步上傳的效果
> 解法：增加第五階段，修改需求面設計: 改成多個影片同步上傳,可以同時看到多個websocket通知

6. "Pre-signed URL 有效期 1 小時，到期後重新上傳即可獲得新連結" 這一點我該註明在哪裡? 才能讓使用這個功能的人知道
> 解法: 前端 UI，播放器下方加一行小字

7. 前端畫面上沒有顯示播放器,無法讓使用者選擇要看720P或是480P的影片
> 解法: 這是隱性需求，需求書沒有寫到的部分。重新再第四階段的驗收條件註明:處理完成後，前端是否顯示播放器，並可切換 720p / 480p 解析度播放？

8. lambda.Runtime 需要指定為最新
> 解法: Node.js 22.x

9. Lambda 內建的 AWS SDK v3 僅包含核心 client 套件, 其他的必須自行安裝打包
> 解法: 在externalModules[]排除預設的,其他的會被打包到ZIP

10. FFmpeg參數錯誤: -filter_complex 和 -vf 不能同時用在同一個 stream。
> 解法: 修正lambda程式,並根據FFmpeg 的在這個專案中用到的知識點寫成文件,放在.note資料夾

11. DynamoDB videoId 與前端websocket URL 不是同一個 videoId → $connect 從未被觸發過，Lambda 根本沒被呼叫到。
> 解法: VITE_WS_URL 用的是 REST API 的 ID uza2byf6bk，但 WebSocket API 的 ID 是 emfvykcvn2。

12. 播放器有出現了, 但是點擊播放出現403，S3有影片但是還是403。
> 解法: . IAM 權限問題，新增 ReadOutputVideosForPresign policy statement，授予 outputs/* 和 thumbnails/* 的 s3:GetObject

13. checksum 設定,AWS SDK v3 預設 WHEN_SUPPORTED 會對 GetObjectCommand 加上 x-amz-checksum-mode: ENABLED header。getSignedUrl 在簽章時會把這個 header 納入 signed headers 清單，變成瀏覽器請求時必須攜帶的 header。但 <video> tag 不會自動加自訂 header → 簽章不符 → 403 SignatureDoesNotMatch。

14. 將撥放器改為直式手機尺寸（9:16）

15. 我要限制為30MB, 超過前端需顯示提示訊息
> 解法: S3 的 content-length-range上限是 500 MB改為 30 MB。

16. 我剛剛上傳一個手機格式的影片, 我發現經過lambda處理的影片反而變成橫式, 只有撥放器畫面是手機直式樣式
> 解法: 修正：改用 scale=-2:720（高度固定 720，寬度自動計算保留原比例）

17. 前端沒有阻擋, 進度條跑完後才出現錯誤訊息:Unexpected S3 response status: 400, 這樣對嗎?

18. 我在這個專案裡有設定s3的生命週期嗎? 超過24小時就刪掉, 避免AWS費用, 先答問題就好不要改程式
> Source Bucket（上傳原檔）1 天後自動刪除
> Public Bucket（轉檔輸出 720p/480p + 縮圖）1 天後自動刪除

19. 這個UI沒有設計感不吸引人, 你有什麼建議?
> 方向 B — 簡潔現代白（偏設計師風格
>

20. 我們之前有完成了以下項目的修改, 你幫我根據這些修改更新個階段的prompts: .github\prompts\feature-library

21. 我這次開發vedio-service專案, 我發現有很多關於AWS CDK和SDK的開發原則可以提煉, 你閱讀.github\prompts\feature-library的所有prompt, 找出開發原則更新到.github\prompts\core-policies\cloud-cdk.md, 讓我開發下個功能的時候避免相同的錯誤