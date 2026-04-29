// DisconnectLambda — Phase 4: WebSocket $disconnect route handler
// WebSocket $disconnect 路由處理器 — 第四階段
//
// Purpose: Remove connectionId from DynamoDB connections table when client disconnects.
//          VideoProcessor will find no connection and skip PostToConnection gracefully.
//
// 目的：客戶端斷線時從 DynamoDB connections table 刪除 connectionId。
//      VideoProcessor 將找不到連線並優雅地跳過 PostToConnection。
//
// Feature: feature-library/vedio-service-step4/feature-prompt.md §2.2 Alt 1
// Policy:  core-policies/cloud-cdk.md §3.2 (least-privilege)

import type { APIGatewayProxyWebsocketHandlerV2 } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, DeleteCommand } from '@aws-sdk/lib-dynamodb';

const ddbClient = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(ddbClient);

// Lambda environment variable injected by CDK BackendStack
// CDK BackendStack 注入的 Lambda 環境變數
const CONNECTIONS_TABLE = process.env.CONNECTIONS_TABLE!;

export const handler: APIGatewayProxyWebsocketHandlerV2 = async (event) => {
    const connectionId = event.requestContext.connectionId;

    try {
        await ddb.send(
            new DeleteCommand({
                TableName: CONNECTIONS_TABLE,
                Key: { connectionId },
            }),
        );

        console.log(
            JSON.stringify({
                level: 'INFO',
                event: 'disconnect_removed',
                connectionId,
            }),
        );

        return { statusCode: 200, body: 'Disconnected' };
    } catch (err) {
        console.log(
            JSON.stringify({
                level: 'ERROR',
                event: 'disconnect_ddb_failed',
                connectionId,
                error: err instanceof Error ? err.message : String(err),
            }),
        );
        // Return 200 even on error — API Gateway ignores $disconnect response body
        // 即使出錯也回傳 200 — API Gateway 忽略 $disconnect 回應
        return { statusCode: 200, body: 'Disconnected' };
    }
};
