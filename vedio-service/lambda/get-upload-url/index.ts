// GetUploadUrl Lambda — Phase 3: Generate Pre-signed S3 POST URL
// 第三階段 GetUploadUrl Lambda：產生 S3 預簽名 POST 上傳 URL
//
// Endpoint: GET /upload-url?filename=my-video.mp4
// Returns:  { uploadUrl, fields, videoId }
//
// Flow:
//   1. Validate filename (no path traversal, .mp4 only, alphanumeric)
//   2. Generate UUID v4 as videoId — used as DynamoDB PK in Phase 2 pipeline
//   3. Build S3 key: uploads/{videoId}.mp4
//   4. Call S3 createPresignedPost with content-length and Content-Type conditions
//   5. Return { uploadUrl, fields, videoId }
//
// Security:
//   - No AWS credentials in the response (handled by SDK SigV4 signing)
//   - Max file size enforced via S3 POST conditions: 500 MB
//   - Content-Type must start with "video/" (S3 condition)
//   - Cache-Control: no-cache prevents stale pre-signed URLs
//
// Referenced feature: feature-library/vedio-service-step3/feature-prompt.md §4, §5

import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { randomUUID } from 'crypto';

// ── Configuration ─────────────────────────────────────────────────────────────
const s3Client = new S3Client({});
const SOURCE_BUCKET = process.env.SOURCE_BUCKET!;
// 15 minutes — feature-prompt Rule 2
// 15 分鐘 — feature-prompt Rule 2
const PRESIGN_EXPIRY_SECONDS = parseInt(
  process.env.PRESIGN_EXPIRY_SECONDS ?? '900',
  10,
);
// 30 MB S3 condition limit — must match frontend MAX_FILE_SIZE in VideoUploader.vue
// 30 MB S3 條件限制 — 必須與前端 VideoUploader.vue 的 MAX_FILE_SIZE 保持一致
// This is the authoritative server-side enforcement; frontend check is UX-only.
// 此為權威的伺服器端限制；前端 check 僅提供 UX 快速反饋。
const MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024;

// ── Validation ─────────────────────────────────────────────────────────────────
// feature-prompt §4 Validation Rules:
//   - Reject path traversal (../, ./)
//   - Accept only .mp4 extension
//   - Accept only alphanumeric, hyphens, underscores, dots
//   - Max 255 chars
// feature-prompt §4 驗證規則：禁止路徑穿越、僅接受 .mp4、僅英數字元加連字號底線點、最長 255 字元
function isValidFilename(filename: string): boolean {
  if (!filename) return false;
  if (filename.includes('../') || filename.includes('./')) return false;
  if (!filename.toLowerCase().endsWith('.mp4')) return false;
  if (filename.length > 255) return false;
  // Alphanumeric, hyphens, underscores, dots only
  if (!/^[a-zA-Z0-9_\-.]+$/.test(filename)) return false;
  return true;
}

// ── CORS + Cache Headers ──────────────────────────────────────────────────────
// Cache-Control: no-cache — Edge Case 2: prevent CloudFront from caching pre-signed URLs
// Cache-Control: no-cache — 邊界情境 2：防止 CloudFront 快取預簽名 URL
function buildHeaders(origin: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

// ── Handler ────────────────────────────────────────────────────────────────────
export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> => {
  const origin = event.headers?.Origin ?? event.headers?.origin ?? '*';
  const filename = event.queryStringParameters?.filename ?? '';

  // Validate filename — reject path traversal and non-mp4 files
  // 驗證檔名 — 拒絕路徑穿越及非 mp4 檔案
  if (!isValidFilename(filename)) {
    return {
      statusCode: 400,
      headers: buildHeaders(origin),
      body: JSON.stringify({
        error:
          'Invalid filename. Requirements: .mp4 extension only, alphanumeric ' +
          'characters (hyphens/underscores/dots allowed), max 255 chars, no path traversal.',
      }),
    };
  }

  // Generate unique videoId (UUID v4) — used as DynamoDB PK in Phase 2 pipeline
  // 產生唯一 videoId（UUID v4）— 作為第二階段 DynamoDB 主鍵
  const videoId = randomUUID();

  // S3 key: uploads/{videoId}.mp4
  // The Phase 2 event notification triggers on the "uploads/" prefix
  // 第二階段事件通知在 "uploads/" 前綴觸發
  const key = `uploads/${videoId}.mp4`;

  // Generate pre-signed POST URL — expires in PRESIGN_EXPIRY_SECONDS (default: 15 min)
  // 產生預簽名 POST URL，有效期 PRESIGN_EXPIRY_SECONDS 秒（預設 15 分鐘）
  const { url: uploadUrl, fields } = await createPresignedPost(s3Client, {
    Bucket: SOURCE_BUCKET,
    Key: key,
    Conditions: [
      // Enforce file size: 1 byte to 500 MB
      // 強制檔案大小：1 byte 至 500 MB
      ['content-length-range', 1, MAX_FILE_SIZE_BYTES],
      // Enforce Content-Type must start with "video/"
      // 強制 Content-Type 必須以 "video/" 開頭
      ['starts-with', '$Content-Type', 'video/'],
    ],
    Expires: PRESIGN_EXPIRY_SECONDS,
  });

  return {
    statusCode: 200,
    headers: buildHeaders(origin),
    body: JSON.stringify({ uploadUrl, fields, videoId }),
  };
};
