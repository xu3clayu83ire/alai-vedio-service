// VideoProcessor Lambda Handler — Phase 2: SQS + DynamoDB
// VideoProcessor Lambda 處理器 — 第二階段：SQS + DynamoDB
//
// Purpose: Consume SQS messages (each wrapping an S3 ObjectCreated event),
//          download the .mp4 from S3 source bucket, extract thumbnail via FFmpeg,
//          upload thumbnail.jpg to S3 public bucket, and persist status to DynamoDB.
//
// 目的：消費 SQS 訊息（每則包含 S3 ObjectCreated 事件），從 S3 來源桶下載 .mp4，
//      透過 FFmpeg 提取縮圖，將 thumbnail.jpg 上傳至 S3 公開桶，並將狀態持久化至 DynamoDB。
//
// FFmpeg binary: /opt/bin/ffmpeg (provided by FFmpeg Lambda Layer)
// FFmpeg binary：/opt/bin/ffmpeg（由 FFmpeg Lambda Layer 提供）
//
// Referenced feature: feature-library/vedio-service-step2/feature-prompt.md §3, §4, §5, §6

import type { SQSEvent, SQSRecord } from 'aws-lambda';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { execFileSync } from 'child_process';
import { createWriteStream, readFileSync, unlinkSync, existsSync } from 'fs';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

const s3 = new S3Client({});
const ddbClient = new DynamoDBClient({});
// DocumentClient marshals JS objects to/from DynamoDB AttributeValues automatically
// DocumentClient 自動轉換 JS 物件與 DynamoDB AttributeValues
const ddb = DynamoDBDocumentClient.from(ddbClient);

// Lambda environment variables — set by CDK BackendStack
// Lambda 環境變數，由 CDK BackendStack 設定
const OUTPUT_BUCKET = process.env.OUTPUT_BUCKET!;
const TABLE_NAME = process.env.TABLE_NAME!;
const THUMBNAIL_AT_SEC = parseInt(process.env.THUMBNAIL_AT_SEC ?? '1', 10);

// FFmpeg binary path from the Lambda Layer
// Lambda Layer 提供的 FFmpeg binary 路徑
const FFMPEG_PATH = '/opt/bin/ffmpeg';

// Temporary file paths within Lambda ephemeral storage (/tmp)
// Lambda 暫存儲存中的暫存檔案路徑（/tmp）
const TMP_INPUT = '/tmp/input.mp4';
const TMP_THUMB = '/tmp/thumbnail.jpg';

// Maximum allowed input file size: 400 MB
// 最大允許輸入檔案大小：400 MB
const MAX_INPUT_SIZE_BYTES = 400 * 1024 * 1024;

// ── S3 Event Notification types (subset) ─────────────────────────────────────
// Inline types for the S3 event payload delivered via SQS
// SQS 訊息 body 中的 S3 事件通知格式（精簡定義）
interface S3EventRecord {
  s3: {
    bucket: { name: string };
    object: { key: string; size?: number; eTag?: string };
  };
}

interface S3EventNotification {
  Records: S3EventRecord[];
}

// ── DynamoDB VideoRecord schema ───────────────────────────────────────────────
// feature-prompt §6 DynamoDB Item Schema
type VideoStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED';

interface VideoRecord {
  videoId: string;        // PK — derived from S3 object key (strip path prefix + extension)
  status: VideoStatus;
  s3Key: string;          // original source key
  thumbnailKey?: string;  // output key on success
  errorMessage?: string;  // populated on FAILED
  createdAt: string;      // ISO 8601
  processedAt?: string;   // ISO 8601, on COMPLETED or FAILED
}

// ── Main SQS handler ──────────────────────────────────────────────────────────
// batchSize = 1 (Phase 2), so Records always has exactly one item.
// 批次大小 = 1（第二階段），因此 Records 始終恰好包含一筆記錄。
export const handler = async (event: SQSEvent): Promise<void> => {
  for (const record of event.Records) {
    await processRecord(record);
  }
};

// ── Per-record processor ──────────────────────────────────────────────────────
async function processRecord(record: SQSRecord): Promise<void> {
  const startMs = Date.now();

  // ── 1. Parse SQS message body ────────────────────────────────────────────
  // feature-prompt §4 Validation Rules: must parse as valid S3 Event Notification
  // feature-prompt §7 Negative Test 3: malformed body → log + acknowledge (no rethrow)
  // 負向測試 3：格式錯誤的訊息 → 記錄日誌後確認（不重新拋出，防止無限重試）
  let s3Notification: S3EventNotification;
  try {
    s3Notification = JSON.parse(record.body) as S3EventNotification;
  } catch (parseErr) {
    log({
      level: 'ERROR',
      event: 'parse_failed',
      messageId: record.messageId,
      error: 'SQS message body is not valid JSON — acknowledging to avoid infinite retry',
      rawBody: record.body.slice(0, 200),
    });
    // Intentionally return (not throw) — message will be deleted from SQS
    // 故意 return（不拋出）— 訊息將從 SQS 中刪除
    return;
  }

  // S3 test events (sent on bucket notification setup) have no Records array
  // S3 測試事件（桶通知設定時發送）不含 Records 陣列，直接略過
  if (!s3Notification.Records || s3Notification.Records.length === 0) {
    log({ level: 'INFO', event: 'skip_test_event', messageId: record.messageId });
    return;
  }

  const s3Record = s3Notification.Records[0];
  const sourceBucket = s3Record.s3.bucket.name;
  // S3 keys in event notifications are URL-encoded — decode them
  // S3 事件通知中的物件鍵為 URL 編碼，需解碼
  const s3Key = decodeURIComponent(s3Record.s3.object.key.replace(/\+/g, ' '));

  if (!s3Key || !sourceBucket) {
    log({
      level: 'ERROR',
      event: 'invalid_s3_event',
      messageId: record.messageId,
      error: 'Missing s3.bucket.name or s3.object.key in event record',
    });
    // Acknowledge — malformed data should not be retried indefinitely
    // 確認 — 格式錯誤的資料不應無限重試
    return;
  }

  // Derive videoId from S3 key: "uploads/video-001.mp4" → "video-001"
  // 從 S3 鍵名推導 videoId：去除路徑前綴與副檔名
  const filename = s3Key.split('/').pop() ?? s3Key;
  const videoId = filename.replace(/\.mp4$/i, '');

  log({
    level: 'INFO',
    event: 'record_start',
    messageId: record.messageId,
    videoId,
    s3Key,
    sourceBucket,
  });

  // ── 2. Validate file type ────────────────────────────────────────────────
  if (!s3Key.toLowerCase().endsWith('.mp4')) {
    log({
      level: 'WARN',
      event: 'skip_non_mp4',
      messageId: record.messageId,
      s3Key,
      reason: 'Only .mp4 files are supported; acknowledging non-mp4 event',
    });
    return;
  }

  // ── 3. Write PROCESSING status to DynamoDB ───────────────────────────────
  // Use ConditionExpression to prevent duplicate writes (S3 at-least-once delivery)
  // 使用條件表達式防止重複寫入（S3 至少一次傳遞機制）
  // feature-prompt §5 Edge Case 1: attribute_not_exists(videoId) prevents duplicates
  const createdAt = new Date().toISOString();
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: {
          videoId,
          status: 'PROCESSING' as VideoStatus,
          s3Key,
          createdAt,
        } satisfies Partial<VideoRecord>,
        ConditionExpression: 'attribute_not_exists(videoId)',
      }),
    );
    log({ level: 'INFO', event: 'ddb_processing_written', videoId });
  } catch (condErr: unknown) {
    // ConditionalCheckFailedException = duplicate event; safe to skip
    // ConditionalCheckFailedException = 重複事件，可安全略過
    const errName = condErr instanceof Error ? condErr.name : '';
    if (errName === 'ConditionalCheckFailedException') {
      log({ level: 'WARN', event: 'duplicate_event_skipped', videoId, messageId: record.messageId });
      return;
    }
    // Other DynamoDB errors — rethrow so SQS retries (feature-prompt §2.3 Failure Scenario 2)
    // 其他 DynamoDB 錯誤 — 重新拋出讓 SQS 重試
    log({
      level: 'ERROR',
      event: 'ddb_write_failed',
      videoId,
      error: condErr instanceof Error ? condErr.message : String(condErr),
    });
    throw condErr;
  }

  // ── 4. Verify FFmpeg binary ──────────────────────────────────────────────
  if (!existsSync(FFMPEG_PATH)) {
    const err = `FFmpeg binary not found at ${FFMPEG_PATH}. Check Layer ARN and path.`;
    log({ level: 'ERROR', event: 'ffmpeg_missing', videoId, error: err });
    await writeFailed(videoId, err);
    throw new Error(err);
  }

  let thumbnailKey: string | undefined;

  try {
    // ── 5. Download source .mp4 from S3 ─────────────────────────────────────
    log({ level: 'INFO', event: 'download_start', videoId, s3Key, sourceBucket });

    const getCmd = new GetObjectCommand({ Bucket: sourceBucket, Key: s3Key });
    const s3Response = await s3.send(getCmd);

    const contentLength = s3Response.ContentLength ?? 0;
    if (contentLength > MAX_INPUT_SIZE_BYTES) {
      throw new Error(
        `Input file too large: ${contentLength} bytes exceeds limit of ${MAX_INPUT_SIZE_BYTES} bytes`,
      );
    }

    const fileStream = createWriteStream(TMP_INPUT);
    await pipeline(s3Response.Body as Readable, fileStream);

    log({ level: 'INFO', event: 'download_complete', videoId, sizeBytes: contentLength });

    // ── 6. Extract thumbnail via FFmpeg ──────────────────────────────────────
    log({ level: 'INFO', event: 'ffmpeg_start', videoId, thumbnailAtSec: THUMBNAIL_AT_SEC });

    execFileSync(FFMPEG_PATH, [
      '-ss', String(THUMBNAIL_AT_SEC),
      '-i', TMP_INPUT,
      '-vframes', '1',
      '-q:v', '2',
      '-y',
      TMP_THUMB,
    ]);

    log({ level: 'INFO', event: 'ffmpeg_complete', videoId });

    // ── 7. Upload thumbnail.jpg to S3 public bucket ──────────────────────────
    thumbnailKey = `thumbnails/${videoId}.jpg`;
    const thumbData = readFileSync(TMP_THUMB);

    await s3.send(
      new PutObjectCommand({
        Bucket: OUTPUT_BUCKET,
        Key: thumbnailKey,
        Body: thumbData,
        ContentType: 'image/jpeg',
      }),
    );

    log({ level: 'INFO', event: 'upload_complete', videoId, thumbnailKey });

    // ── 8. Write COMPLETED status to DynamoDB ────────────────────────────────
    await writeCompleted(videoId, thumbnailKey);

    const durationMs = Date.now() - startMs;
    log({ level: 'INFO', event: 'record_complete', videoId, thumbnailKey, durationMs, status: 'COMPLETED' });

  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startMs;

    log({ level: 'ERROR', event: 'record_failed', videoId, error: errorMessage, durationMs, status: 'FAILED' });

    // Write FAILED status before rethrowing — feature-prompt Rule 3
    // 在重新拋出前寫入 FAILED 狀態 — feature-prompt Rule 3
    try {
      await writeFailed(videoId, errorMessage);
    } catch (ddbErr) {
      log({
        level: 'WARN',
        event: 'ddb_failed_status_write_error',
        videoId,
        error: ddbErr instanceof Error ? ddbErr.message : String(ddbErr),
      });
    }

    // Rethrow so SQS retries and eventually routes to DLQ
    // 重新拋出讓 SQS 重試，最終路由至 DLQ
    throw err;

  } finally {
    cleanupTempFile(TMP_INPUT);
    cleanupTempFile(TMP_THUMB);
  }
}

// ── DynamoDB helpers ──────────────────────────────────────────────────────────

async function writeCompleted(videoId: string, thumbnailKey: string): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { videoId },
      UpdateExpression: 'SET #s = :s, thumbnailKey = :tk, processedAt = :pa',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':s': 'COMPLETED' as VideoStatus,
        ':tk': thumbnailKey,
        ':pa': new Date().toISOString(),
      },
    }),
  );
  log({ level: 'INFO', event: 'ddb_completed_written', videoId, thumbnailKey });
}

async function writeFailed(videoId: string, errorMessage: string): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { videoId },
      UpdateExpression: 'SET #s = :s, errorMessage = :e, processedAt = :pa',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':s': 'FAILED' as VideoStatus,
        ':e': errorMessage,
        ':pa': new Date().toISOString(),
      },
    }),
  );
  log({ level: 'INFO', event: 'ddb_failed_written', videoId, errorMessage });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), ...fields }));
}

function cleanupTempFile(filePath: string): void {
  try {
    if (existsSync(filePath)) {
      unlinkSync(filePath);
    }
  } catch {
    log({ level: 'WARN', event: 'cleanup_failed', filePath });
  }
}
