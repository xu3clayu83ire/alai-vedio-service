# FFmpeg in AWS Lambda — 踩雷紀錄

> 適用：Lambda Layer 部署 static FFmpeg binary，Node.js Runtime，`/tmp` 作為工作目錄。

---

## 1. Binary Path

FFmpeg Layer binary 掛載於 `/opt/bin/ffmpeg`。
每次部署 Lambda Layer 後，必須先用測試事件驗證路徑可存取，再接上正式流程。

```typescript
const FFMPEG_PATH = '/opt/bin/ffmpeg';
```

---

## 2. Multi-Output — 兩次獨立 Call，不要合併

當同一次 Lambda 需要產出「多解析度影片」＋「縮圖」，必須拆成兩次 FFmpeg 呼叫：

| Call | 用途 | 指令關鍵 |
|:-----|:-----|:---------|
| Call 1 | 多解析度影片 | `-filter_complex "[0:v]split=2[v1][v2];[v1]scale=-2:720[out1];[v2]scale=-2:480[out2]"` |
| Call 2 | 縮圖 | `-ss 1 -i input -vframes 1 -q:v 2 thumbnail.jpg` |

**原因**：`split` 消耗 `[0:v]` 後，若同一個 filter_complex 又試圖提取縮圖 stream，FFmpeg 會 stream 耗盡 → non-zero exit → Lambda 回傳 `FAILED`。

---

## 3. `-filter_complex` 與 `-vf` 不可混用

```bash
# ❌ 錯誤：-filter_complex 後面又加 -vf
ffmpeg -i input.mp4 -filter_complex "[0:v]split=2[v1][v2]" \
  -map "[v1]" -vf scale=-2:720 output_720.mp4   # 會報 "codec copy" error

# ✅ 正確：scale 寫進 filter_complex 字串內
ffmpeg -i input.mp4 \
  -filter_complex "[0:v]split=2[v1][v2];[v1]scale=-2:720[out1];[v2]scale=-2:480[out2]" \
  -map "[out1]" output_720.mp4 \
  -map "[out2]" output_480.mp4
```

加上 `-vf` 會觸發錯誤：
`Filter graph was defined for video output stream but codec copy was requested`

---

## 4. `scale=-2:height` 而非 `scale=W:H`

```bash
# ❌ 錯誤：固定 1280:720 → 直式影片被強制壓扁成橫式
scale=1280:720

# ✅ 正確：固定高度，寬度自動計算（保持原始比例，且自動取偶數）
scale=-2:720
scale=-2:480
```

`-2` 代表「讓 FFmpeg 自動計算，並對齊偶數」。直式 9:16 影片使用 `scale=-2:720` 後輸出為 405:720（仍是 9:16）。

---

## 5. `-ss` 放在 `-i` 前面（縮圖 seek 效能）

```bash
# ❌ 慢：-ss 放在 -i 後面 → 從頭解碼到第 1 秒
ffmpeg -i input.mp4 -ss 1 -vframes 1 thumbnail.jpg

# ✅ 快：-ss 放在 -i 前面 → 直接 keyframe seek
ffmpeg -ss 1 -i input.mp4 -vframes 1 -q:v 2 thumbnail.jpg
```

對大型影片（>100 MB），錯誤的 `-ss` 位置會使縮圖 Call 超時。

---

## 6. Lambda 資源配置

| 項目 | 建議值 | 原因 |
|:-----|:-------|:-----|
| `memorySize` | 2048 MB | FFmpeg 轉碼吃記憶體，低於 1024 易 OOM |
| `ephemeralStorageSize` | 2048 MB | 輸入 + 多個輸出檔案同時存在 `/tmp` |
| Timeout | 3 min | 長影片轉碼需要足夠的時間上限 |

---

## 7. 完整 Call 範例（TypeScript）

```typescript
import { spawnSync } from 'child_process';

const FFMPEG = '/opt/bin/ffmpeg';
const inputPath = '/tmp/input.mp4';
const out720 = '/tmp/output_720.mp4';
const out480 = '/tmp/output_480.mp4';
const thumb = '/tmp/thumbnail.jpg';

// Call 1: Multi-resolution
const r1 = spawnSync(FFMPEG, [
  '-i', inputPath,
  '-filter_complex', '[0:v]split=2[v1][v2];[v1]scale=-2:720[out1];[v2]scale=-2:480[out2]',
  '-map', '[out1]', out720,
  '-map', '[out2]', out480,
], { maxBuffer: 100 * 1024 * 1024 });

if (r1.status !== 0) throw new Error(r1.stderr?.toString());

// Call 2: Thumbnail
const r2 = spawnSync(FFMPEG, [
  '-ss', '1',
  '-i', inputPath,
  '-vframes', '1',
  '-q:v', '2',
  thumb,
], { maxBuffer: 10 * 1024 * 1024 });

if (r2.status !== 0) throw new Error(r2.stderr?.toString());
```
