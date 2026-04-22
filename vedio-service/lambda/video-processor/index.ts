// VideoProcessor Lambda Handler — Phase 1 MVP
// VideoProcessor Lambda 處理器 — 第一階段 MVP
//
// Purpose: Download .mp4 from S3 source bucket, extract thumbnail via FFmpeg,
//          upload thumbnail.jpg to S3 public bucket.
// 目的：從 S3 來源桶下載 .mp4，透過 FFmpeg 提取縮圖，
//      將 thumbnail.jpg 上傳至 S3 公開桶。
//
// FFmpeg binary: /opt/bin/ffmpeg (provided by FFmpeg Lambda Layer)
// FFmpeg binary：/opt/bin/ffmpeg（由 FFmpeg Lambda Layer 提供）
//
// Referenced feature: feature-library/vedio-service-step1/feature-prompt.md §3, §4, §5

import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { execFileSync } from 'child_process';
import { createWriteStream, readFileSync, unlinkSync, existsSync } from 'fs';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

const s3 = new S3Client({});

// Lambda environment variables — set by CDK BackendStack
// Lambda 環境變數，由 CDK BackendStack 設定
const OUTPUT_BUCKET = process.env.OUTPUT_BUCKET!;
const THUMBNAIL_AT_SEC = parseInt(process.env.THUMBNAIL_AT_SEC ?? '1', 10);

// FFmpeg binary path from the Lambda Layer
// Lambda Layer 提供的 FFmpeg binary 路徑
const FFMPEG_PATH = '/opt/bin/ffmpeg';

// Temporary file paths within Lambda ephemeral storage (/tmp, 512 MB in Phase 1)
// Lambda 暫存儲存中的暫存檔案路徑（/tmp，第一階段 512 MB）
const TMP_INPUT = '/tmp/input.mp4';
const TMP_THUMB = '/tmp/thumbnail.jpg';

// Maximum allowed input file size: 400 MB (feature-prompt §5 Edge Case 2)
// 最大允許輸入檔案大小：400 MB（feature-prompt §5 Edge Case 2）
const MAX_INPUT_SIZE_BYTES = 400 * 1024 * 1024;

// ── Event interface ───────────────────────────────────────────────────────────
// Phase 1: direct invocation with s3Key.
// Phase 2 will pass S3ObjectCreated events via SQS — schema is already aligned.
// 第一階段：直接以 s3Key 呼叫。
// 第二階段將透過 SQS 傳入 S3ObjectCreated event，格式已對齊。
export interface VideoProcessorEvent {
  // S3 object key of the source .mp4 file (e.g. "uploads/video-001.mp4")
  // 來源 .mp4 檔案的 S3 物件鍵（例如 "uploads/video-001.mp4"）
  s3Key: string;
  // S3 bucket name of the source file — defaults to SOURCE_BUCKET env var
  // 來源檔案的 S3 桶名稱，預設使用 SOURCE_BUCKET 環境變數
  s3Bucket?: string;
}

// ── Main handler ──────────────────────────────────────────────────────────────
export const handler = async (event: VideoProcessorEvent): Promise<object> => {
  const startMs = Date.now();

  // ── 1. Validate input ───────────────────────────────────────────────────────
  // feature-prompt §4 Validation Rules: s3Key must end with .mp4
  const { s3Key, s3Bucket } = event;

  if (!s3Key || typeof s3Key !== 'string' || s3Key.trim() === '') {
    const error = 'Missing required field: s3Key';
    log({ level: 'ERROR', event: 'validation_failed', error });
    throw new Error(error);
  }

  if (!s3Key.toLowerCase().endsWith('.mp4')) {
    const error = `Invalid s3Key: must end with .mp4, got "${s3Key}"`;
    log({ level: 'ERROR', event: 'validation_failed', error, s3Key });
    throw new Error(error);
  }

  const sourceBucket = s3Bucket ?? process.env.SOURCE_BUCKET;
  if (!sourceBucket) {
    const error = 'Missing source bucket: provide s3Bucket in event or set SOURCE_BUCKET env var';
    log({ level: 'ERROR', event: 'validation_failed', error });
    throw new Error(error);
  }

  if (!OUTPUT_BUCKET) {
    const error = 'Missing OUTPUT_BUCKET environment variable';
    log({ level: 'ERROR', event: 'validation_failed', error });
    throw new Error(error);
  }

  // Derive videoId from the key (e.g. "uploads/video-001.mp4" → "video-001")
  // 從鍵名推導 videoId（例如 "uploads/video-001.mp4" → "video-001"）
  const filename = s3Key.split('/').pop() ?? s3Key;
  const videoId = filename.replace(/\.mp4$/i, '');

  log({ level: 'INFO', event: 'invocation_start', videoId, s3Key, sourceBucket });

  // ── 2. Verify FFmpeg binary is available ────────────────────────────────────
  // feature-prompt §5 Risk 1: FFmpeg Layer path mismatch is the most common failure
  // feature-prompt §5 Risk 1：FFmpeg Layer 路徑不符是最常見的失敗點
  if (!existsSync(FFMPEG_PATH)) {
    const error = `FFmpeg binary not found at ${FFMPEG_PATH}. Check Layer ARN and path.`;
    log({ level: 'ERROR', event: 'ffmpeg_missing', error });
    throw new Error(error);
  }

  let thumbnailKey: string;

  try {
    // ── 3. Download source .mp4 from S3 ──────────────────────────────────────
    log({ level: 'INFO', event: 'download_start', s3Key, sourceBucket });

    const getCmd = new GetObjectCommand({ Bucket: sourceBucket, Key: s3Key });
    const s3Response = await s3.send(getCmd);

    // Guard: reject files larger than 400 MB (feature-prompt §5 Edge Case 2)
    // 防護：拒絕大於 400 MB 的檔案（feature-prompt §5 Edge Case 2）
    const contentLength = s3Response.ContentLength ?? 0;
    if (contentLength > MAX_INPUT_SIZE_BYTES) {
      throw new Error(
        `Input file too large: ${contentLength} bytes exceeds limit of ${MAX_INPUT_SIZE_BYTES} bytes (400 MB)`,
      );
    }

    // Stream S3 body to /tmp/input.mp4
    // 將 S3 Body 串流寫入 /tmp/input.mp4
    const fileStream = createWriteStream(TMP_INPUT);
    await pipeline(s3Response.Body as Readable, fileStream);

    log({ level: 'INFO', event: 'download_complete', videoId, sizeBytes: contentLength });

    // ── 4. Extract thumbnail via FFmpeg ───────────────────────────────────────
    // Command: ffmpeg -ss {sec} -i /tmp/input.mp4 -vframes 1 -q:v 2 /tmp/thumbnail.jpg
    // -ss before -i for fast seek; -q:v 2 for high-quality JPEG
    // -ss 放在 -i 前以使用快速定位；-q:v 2 輸出高品質 JPEG
    log({ level: 'INFO', event: 'ffmpeg_start', videoId, thumbnailAtSec: THUMBNAIL_AT_SEC });

    execFileSync(FFMPEG_PATH, [
      '-ss', String(THUMBNAIL_AT_SEC),
      '-i', TMP_INPUT,
      '-vframes', '1',
      '-q:v', '2',
      '-y',             // Overwrite output without prompting
      TMP_THUMB,
    ]);

    log({ level: 'INFO', event: 'ffmpeg_complete', videoId });

    // ── 5. Upload thumbnail.jpg to S3 public bucket ───────────────────────────
    // Key pattern: thumbnails/{videoId}.jpg
    // 鍵名格式：thumbnails/{videoId}.jpg
    thumbnailKey = `thumbnails/${videoId}.jpg`;
    const thumbData = readFileSync(TMP_THUMB);

    const putCmd = new PutObjectCommand({
      Bucket: OUTPUT_BUCKET,
      Key: thumbnailKey,
      Body: thumbData,
      ContentType: 'image/jpeg',
      // Server-side encryption inherited from bucket default
      // 桶預設已啟用靜態加密，此處無需重複指定
    });
    await s3.send(putCmd);

    const durationMs = Date.now() - startMs;
    log({
      level: 'INFO',
      event: 'invocation_complete',
      videoId,
      thumbnailKey,
      durationMs,
      status: 'OK',
    });

    return { status: 'OK', videoId, thumbnailKey, durationMs };

  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startMs;

    // feature-prompt §5 Edge Case 1: FFmpeg non-zero exit — log and rethrow
    // Rethrowing allows Phase 2 SQS/DLQ retry logic to work correctly
    // feature-prompt §5 Edge Case 1：FFmpeg 非零退出 — 記錄日誌後重新拋出
    // 重新拋出讓第二階段 SQS/DLQ 重試邏輯能正常運作
    log({
      level: 'ERROR',
      event: 'invocation_failed',
      videoId: videoId ?? 'unknown',
      error: errorMessage,
      durationMs,
      status: 'FAILED',
    });

    throw err;

  } finally {
    // ── 6. Clean up /tmp to free ephemeral storage ────────────────────────────
    // 清理 /tmp 以釋放暫存儲存空間
    cleanupTempFile(TMP_INPUT);
    cleanupTempFile(TMP_THUMB);
  }
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Structured JSON logger — every invocation must produce a structured log
 * per feature-prompt §3.2 and cloud-cdk.md §3 observability.
 * 結構化 JSON 日誌記錄器 — 每次呼叫須產生結構化日誌。
 */
function log(fields: Record<string, unknown>): void {
  console.log(
    JSON.stringify({ timestamp: new Date().toISOString(), ...fields }),
  );
}

/**
 * Safely remove a temp file if it exists.
 * 安全刪除暫存檔案（若存在）。
 */
function cleanupTempFile(filePath: string): void {
  try {
    if (existsSync(filePath)) {
      unlinkSync(filePath);
    }
  } catch {
    // Non-fatal: log at debug level but do not fail the function
    // 非致命錯誤：不影響函式結果
    log({ level: 'WARN', event: 'cleanup_failed', filePath });
  }
}
