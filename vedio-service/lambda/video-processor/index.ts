// VideoProcessor Lambda Handler — Phase 4: Multi-resolution + WebSocket Notification
// VideoProcessor Lambda 處理器 — 第四階段：多解析度轉檔 + WebSocket 即時通知
//
// Purpose: Consume SQS messages (each wrapping an S3 ObjectCreated event),
//          download the .mp4 from S3 source bucket, run FFmpeg in a single invocation
//          to produce 720p.mp4, 480p.mp4, and thumbnail.jpg, upload all outputs to S3
//          public bucket, persist status to DynamoDB, and push a WebSocket notification.
//
// 目的：消費 SQS 訊息（每則包含 S3 ObjectCreated 事件），從 S3 來源桶下載 .mp4，
//      以單次 FFmpeg 呼叫同時產出 720p.mp4、480p.mp4 與 thumbnail.jpg，
//      上傳所有輸出至 S3 公開桶，將狀態持久化至 DynamoDB，並推送 WebSocket 通知。
//
// FFmpeg binary: /opt/bin/ffmpeg (provided by FFmpeg Lambda Layer)
// FFmpeg binary：/opt/bin/ffmpeg（由 FFmpeg Lambda Layer 提供）
//
// Referenced feature: feature-library/vedio-service-step4/feature-prompt.md §3, §4, §5, §6

import type { SQSEvent, SQSRecord } from 'aws-lambda';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import { execFileSync } from 'child_process';
import { createWriteStream, readFileSync, createReadStream, unlinkSync, existsSync } from 'fs';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

const s3 = new S3Client({
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
const ddbClient = new DynamoDBClient({});
// DocumentClient marshals JS objects to/from DynamoDB AttributeValues automatically
// DocumentClient 自動轉換 JS 物件與 DynamoDB AttributeValues
const ddb = DynamoDBDocumentClient.from(ddbClient);

// Lambda environment variables — set by CDK BackendStack
// Lambda 環境變數，由 CDK BackendStack 設定
const OUTPUT_BUCKET = process.env.OUTPUT_BUCKET!;
const TABLE_NAME = process.env.TABLE_NAME!;
const THUMBNAIL_AT_SEC = parseInt(process.env.THUMBNAIL_AT_SEC ?? '1', 10);
// Phase 4: WebSocket callback URL and connections table
// 第四階段：WebSocket callback URL 與 connections table
const WS_ENDPOINT = process.env.WS_ENDPOINT;
const CONNECTIONS_TABLE = process.env.CONNECTIONS_TABLE;

// FFmpeg binary path from the Lambda Layer
// Lambda Layer 提供的 FFmpeg binary 路徑
const FFMPEG_PATH = '/opt/bin/ffmpeg';

// Temporary file paths within Lambda ephemeral storage (/tmp)
// Lambda 暫存儲存中的暫存檔案路徑（/tmp）
// Phase 4: ephemeral storage increased to 2048 MB to handle two output files
// 第四階段：暫存儲存增加至 2048 MB 以容納兩個輸出檔案
const TMP_INPUT = '/tmp/input.mp4';
const TMP_THUMB = '/tmp/thumbnail.jpg';
const TMP_720P = '/tmp/720p.mp4';
const TMP_480P = '/tmp/480p.mp4';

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
  output720pKey?: string; // Phase 4: 720p transcoded output key
  output480pKey?: string; // Phase 4: 480p transcoded output key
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

    // ── 6. Run FFmpeg: multi-resolution + thumbnail ──────────────────────────
    // feature-prompt §4 Rule 3: produce 720p, 480p, and thumbnail
    //
    // WHY TWO CALLS:
    // A single -filter_complex '[0:v]split=2[v1][v2]' consumes [0:v] entirely.
    // After mapping [v1] and [v2], there is no unmapped video stream left for the
    // thumbnail output (which has no -map directive) → FFmpeg exits non-zero.
    // Solution: separate call for thumbnail so each command has a clean stream graph.
    //
    // 為何分兩次呼叫：
    // 單一 filter_complex split=2 會消耗 [0:v]。[v1] 和 [v2] 映射後，
    // 縮圖輸出沒有可用的 video stream（無 -map 指令）→ FFmpeg 非零退出。
    // 拆成兩次呼叫確保每個命令都有獨立的 stream graph。

    log({ level: 'INFO', event: 'ffmpeg_start', videoId, thumbnailAtSec: THUMBNAIL_AT_SEC });

    // Call 1: multi-resolution video (single decode pass via filter_complex split)
    // scale=-2:720 / scale=-2:480: fix HEIGHT, auto-calculate WIDTH preserving aspect ratio.
    // -2 rounds width to nearest even number (required by libx264).
    // This correctly handles both portrait (9:16) and landscape (16:9) input.
    // scale=-2:720 / scale=-2:480：固定高度，寬度自動比例縮放，保留原始方向（直式/橫式）。
    execFileSync(FFMPEG_PATH, [
      '-i', TMP_INPUT,
      '-filter_complex', '[0:v]split=2[v1][v2];[v1]scale=-2:720[out1];[v2]scale=-2:480[out2]',
      '-map', '[out1]', '-c:v', 'libx264', '-crf', '23', '-an', '-y', TMP_720P,
      '-map', '[out2]', '-c:v', 'libx264', '-crf', '23', '-an', '-y', TMP_480P,
    ]);

    log({ level: 'INFO', event: 'ffmpeg_video_complete', videoId });

    // Call 2: thumbnail — use -ss as INPUT option for fast keyframe seek
    // 呼叫 2：縮圖 — 使用 -ss 作為輸入選項以快速關鍵幀定位
    execFileSync(FFMPEG_PATH, [
      '-ss', String(THUMBNAIL_AT_SEC), '-i', TMP_INPUT,
      '-vframes', '1', '-q:v', '2', '-y', TMP_THUMB,
    ]);

    log({ level: 'INFO', event: 'ffmpeg_complete', videoId });

    // ── 7. Upload outputs to S3 public bucket ────────────────────────────────
    // Use streams for video files to avoid loading large files into memory
    // 使用串流上傳影片檔案，避免將大型檔案完整載入記憶體
    const output720pKey = `outputs/${videoId}/720p.mp4`;
    const output480pKey = `outputs/${videoId}/480p.mp4`;
    thumbnailKey = `thumbnails/${videoId}.jpg`;

    await Promise.all([
      s3.send(
        new PutObjectCommand({
          Bucket: OUTPUT_BUCKET,
          Key: output720pKey,
          Body: createReadStream(TMP_720P),
          ContentType: 'video/mp4',
        }),
      ),
      s3.send(
        new PutObjectCommand({
          Bucket: OUTPUT_BUCKET,
          Key: output480pKey,
          Body: createReadStream(TMP_480P),
          ContentType: 'video/mp4',
        }),
      ),
      s3.send(
        new PutObjectCommand({
          Bucket: OUTPUT_BUCKET,
          Key: thumbnailKey,
          Body: readFileSync(TMP_THUMB),
          ContentType: 'image/jpeg',
        }),
      ),
    ]);

    log({ level: 'INFO', event: 'upload_complete', videoId, thumbnailKey, output720pKey, output480pKey });

    // ── 8. Write COMPLETED status to DynamoDB ────────────────────────────────
    await writeCompleted(videoId, thumbnailKey, output720pKey, output480pKey);

    // ── 9. Push WebSocket notification ───────────────────────────────────────
    // feature-prompt §4 Rule 1: catch GoneException silently — not an SQS retry error
    // 靜默處理 GoneException — 不觸發 SQS 重試 — feature-prompt §4 Rule 1
    if (WS_ENDPOINT && CONNECTIONS_TABLE) {
      const connectionId = await findConnectionId(videoId);
      if (connectionId) {
        // Generate pre-signed GET URLs (1 hour TTL) so the browser can play without
        // making the S3 bucket public. Block Public Access remains BLOCK_ALL.
        // 產生 pre-signed GET URL（1 小時有效期）讓瀏覽器直接播放，S3 桶保持私有。
        const [url720p, url480p, thumbnailUrl] = await Promise.all([
          getSignedUrl(s3, new GetObjectCommand({ Bucket: OUTPUT_BUCKET, Key: output720pKey }), { expiresIn: 3600 }),
          getSignedUrl(s3, new GetObjectCommand({ Bucket: OUTPUT_BUCKET, Key: output480pKey }), { expiresIn: 3600 }),
          getSignedUrl(s3, new GetObjectCommand({ Bucket: OUTPUT_BUCKET, Key: thumbnailKey! }), { expiresIn: 3600 }),
        ]);
        await pushWebSocketNotification(connectionId, {
          status: 'COMPLETED',
          thumbnailKey,
          thumbnailUrl,
          outputs: [output720pKey, output480pKey],
          url720p,
          url480p,
        });
      } else {
        log({ level: 'INFO', event: 'ws_no_connection', videoId, reason: 'No active WebSocket connection found' });
      }
    }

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
    cleanupTempFile(TMP_720P);
    cleanupTempFile(TMP_480P);
  }
}

// ── DynamoDB helpers ──────────────────────────────────────────────────────────

async function writeCompleted(
  videoId: string,
  thumbnailKey: string,
  output720pKey: string,
  output480pKey: string,
): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { videoId },
      UpdateExpression:
        'SET #s = :s, thumbnailKey = :tk, output720pKey = :o720, output480pKey = :o480, processedAt = :pa',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':s': 'COMPLETED' as VideoStatus,
        ':tk': thumbnailKey,
        ':o720': output720pKey,
        ':o480': output480pKey,
        ':pa': new Date().toISOString(),
      },
    }),
  );
  log({ level: 'INFO', event: 'ddb_completed_written', videoId, thumbnailKey, output720pKey, output480pKey });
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

// ── Phase 4: WebSocket helpers ────────────────────────────────────────────────

/**
 * Query the connections table GSI to find the connectionId for a given videoId.
 * 透過 connections table 的 GSI 查詢指定 videoId 對應的 connectionId。
 */
async function findConnectionId(videoId: string): Promise<string | undefined> {
  if (!CONNECTIONS_TABLE) return undefined;
  try {
    const result = await ddb.send(
      new QueryCommand({
        TableName: CONNECTIONS_TABLE,
        IndexName: 'VideoIdIndex',
        KeyConditionExpression: 'videoId = :vid',
        ExpressionAttributeValues: { ':vid': videoId },
        Limit: 1,
      }),
    );
    const item = result.Items?.[0] as { connectionId?: string } | undefined;
    return item?.connectionId;
  } catch (err) {
    log({
      level: 'WARN',
      event: 'connections_query_failed',
      videoId,
      error: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

/**
 * Push a WebSocket message via PostToConnection.
 * Silently ignores GoneException (client already disconnected).
 * 透過 PostToConnection 推送 WebSocket 訊息。
 * 靜默忽略 GoneException（客戶端已斷線）— feature-prompt §4 Rule 1。
 */
async function pushWebSocketNotification(
  connectionId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!WS_ENDPOINT) return;
  const wsClient = new ApiGatewayManagementApiClient({ endpoint: WS_ENDPOINT });
  try {
    await wsClient.send(
      new PostToConnectionCommand({
        ConnectionId: connectionId,
        Data: Buffer.from(JSON.stringify(payload)),
      }),
    );
    log({ level: 'INFO', event: 'ws_push_sent', connectionId });
  } catch (err) {
    const errName = err instanceof Error ? err.name : '';
    if (errName === 'GoneException') {
      // Client disconnected before processing completed — not an error
      // 客戶端在處理完成前斷線 — 不視為錯誤
      log({ level: 'INFO', event: 'ws_client_gone', connectionId });
    } else {
      // Log but do NOT rethrow — push failure must not trigger SQS retry
      // 記錄但不重新拋出 — 推送失敗不得觸發 SQS 重試
      log({
        level: 'WARN',
        event: 'ws_push_failed',
        connectionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
