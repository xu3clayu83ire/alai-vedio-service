# 整體優化功能

說明:
目前根據.source\vedio_service_v1.md需求文件已經完成四個階段的開發項目，
用戶使用後提出以下六點可以改善的地方:

1. 顯示播放列表,不用上傳也可看到影片

2. 同時多個影片上傳,展示非同步+websocket設計

3. 指定lambda.Runtime 為最新

4. 讓 Stack 名稱加上專案名稱，確保唯一性

5. Lambda 執行環境只認 JS不認 TS,改用 CDK 的 NodejsFunction

6. 前端必須等後端產生部署後才能取得URL, 這塊可以改為後端URL產生後自動傳入參數給前端stack變數嗎?

我需要你評估以上優化項目,
首先，檢查以上項目要怎麼修改?如果是BUG,只要修改.github\prompts\feature-library的prompts也必須說明清楚。

然後，找出真正影響架構的功能，產出需求文件第二版:.source/vedio_service_v2.md。