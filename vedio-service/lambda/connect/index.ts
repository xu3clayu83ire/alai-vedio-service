// ConnectLambda — Phase 4: WebSocket $connect route handler
// WebSocket $connect 路由處理器 — 第四階段
//
// Purpose: Validate videoId query param (UUID), store { connectionId, videoId, ttl }
//          in the DynamoDB connections table so VideoProcessor can push notifications.
//
// 目的：驗證 videoId 查詢參數（UUID），將 { connectionId, videoId, ttl }
//      寫入 DynamoDB connections table，供 VideoProcessor 推送通知使用。
//
// Feature: feature-library/vedio-service-step4/feature-prompt.md §2.1c, §4 Rule 4
// Policy:  core-policies/cloud-cdk.md §3.2 (least-privilege)

import type { APIGatewayProxyWebsocketHandlerV2 } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

const ddbClient = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(ddbClient);

// Lambda environment variable injected by CDK BackendStack
// CDK BackendStack 注入的 Lambda 環境變數
const CONNECTIONS_TABLE = process.env.CONNECTIONS_TABLE!;

// UUID v1–v5 validation regex
// UUID v1–v5 驗證正規表達式
const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// TTL offset: 24 hours in seconds — feature-prompt §4 Rule 4
// TTL 偏移量：24 小時（秒）— feature-prompt §4 Rule 4
const TTL_OFFSET_SECONDS = 86400;

export const handler: APIGatewayProxyWebsocketHandlerV2 = async (event) => {
    const connectionId = event.requestContext.connectionId;
    const videoId = event.queryStringParameters?.videoId ?? '';

    // ── Validate videoId ──────────────────────────────────────────────────────
    // feature-prompt §4 Validation Rules: must be a non-empty UUID
    // 必須為非空 UUID — feature-prompt §4 驗證規則
    if (!videoId || !UUID_REGEX.test(videoId)) {
        console.log(
            JSON.stringify({
                level: 'WARN',
                event: 'connect_rejected',
                connectionId,
                reason: 'Missing or invalid videoId query parameter',
                videoId,
            }),
        );
        return { statusCode: 400, body: 'Missing or invalid videoId parameter' };
    }

    // ── Write connection record ───────────────────────────────────────────────
    // TTL = now + 24h to auto-purge stale connections — feature-prompt §4 Rule 4
    // TTL = 目前時間 + 24h 自動清除過期連線 — feature-prompt §4 Rule 4
    const ttl = Math.floor(Date.now() / 1000) + TTL_OFFSET_SECONDS;

    try {
        await ddb.send(
            new PutCommand({
                TableName: CONNECTIONS_TABLE,
                // Overwrites any previous connectionId for the same connectionId
                // (Edge Case 2: duplicate $connect is handled by overwrite)
                Item: { connectionId, videoId, ttl },
            }),
        );

        console.log(
            JSON.stringify({
                level: 'INFO',
                event: 'connect_stored',
                connectionId,
                videoId,
                ttl,
            }),
        );

        return { statusCode: 200, body: 'Connected' };
    } catch (err) {
        console.log(
            JSON.stringify({
                level: 'ERROR',
                event: 'connect_ddb_failed',
                connectionId,
                videoId,
                error: err instanceof Error ? err.message : String(err),
            }),
        );
        return { statusCode: 500, body: 'Internal error' };
    }
};
