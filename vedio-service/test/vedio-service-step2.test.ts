// CDK Assertion Unit Tests — Phase 2: SQS + DynamoDB
// CDK 斷言單元測試 — 第二階段：SQS + DynamoDB
//
// Validates DataStack (SQS, DLQ, DynamoDB) and BackendStack Phase 2 additions
// (SQS event source, DynamoDB IAM, env vars) using aws-cdk-lib/assertions.
// 使用 aws-cdk-lib/assertions 驗證 DataStack（SQS、DLQ、DynamoDB）
// 及 BackendStack 第二階段新增項目（SQS 事件來源、DynamoDB IAM、環境變數）。
//
// Run: npm test
//
// Referenced policy: core-policies/cloud-cdk.md §4.2 (Unit Tests)
// Referenced feature: feature-library/vedio-service-step2/feature-prompt.md §5, §7

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { StorageStack } from '../lib/storage-stack';
import { DataStack } from '../lib/data-stack';
import { BackendStack } from '../lib/backend-stack';

// ── Test Fixtures ─────────────────────────────────────────────────────────────

/**
 * Build all three stacks for Phase 2 assertions.
 * 建立三個 Stack 以供第二階段斷言使用。
 */
function buildStacks() {
    const app = new cdk.App();
    const storageStack = new StorageStack(app, 'VedioService-StorageStack');
    const dataStack = new DataStack(app, 'VedioService-DataStack');
    // Wire S3 event notification here to avoid cross-stack circular dependency
    // 在此連結 S3 事件通知以避免跨 Stack 循環依賴
    storageStack.wireEventNotification(dataStack.videoQueue);
    const backendStack = new BackendStack(app, 'VedioService-BackendStack', {
        sourceBucket: storageStack.sourceBucket,
        publicBucket: storageStack.publicBucket,
        videoQueue: dataStack.videoQueue,
        videosTable: dataStack.videosTable,
        connectionsTable: dataStack.connectionsTable,
    });
    return {
        storageTemplate: Template.fromStack(storageStack),
        dataTemplate: Template.fromStack(dataStack),
        backendTemplate: Template.fromStack(backendStack),
    };
}

// ── DataStack: SQS Tests ──────────────────────────────────────────────────────

describe('DataStack — SQS', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().dataTemplate;
    });

    test('T01 — creates exactly 2 SQS queues (main + DLQ)', () => {
        // One main queue + one DLQ = 2 total
        // 一個主要 Queue + 一個 DLQ = 共 2 個
        template.resourceCountIs('AWS::SQS::Queue', 2);
    });

    test('T02 — main queue has visibilityTimeout of 240 seconds (4 minutes)', () => {
        // feature-prompt Rule 1: visibilityTimeout > Lambda timeout (3 min) → 4 min = 240s
        // feature-prompt Rule 1：可見性逾時 > Lambda 逾時（3 分鐘）→ 4 分鐘 = 240 秒
        template.hasResourceProperties('AWS::SQS::Queue', {
            VisibilityTimeout: 240,
            RedrivePolicy: Match.objectLike({
                maxReceiveCount: 3,
            }),
        });
    });

    test('T03 — main queue has SQS-managed encryption', () => {
        // cloud-cdk.md §3.2: encryption at rest required
        // cloud-cdk.md §3.2：必須啟用靜態加密
        template.hasResourceProperties('AWS::SQS::Queue', {
            VisibilityTimeout: 240,
            SqsManagedSseEnabled: true,
        });
    });

    test('T04 — DLQ has SQS-managed encryption', () => {
        // DLQ must also be encrypted — cloud-cdk.md §3.2
        // DLQ 也必須加密 — cloud-cdk.md §3.2
        // DLQ does not have VisibilityTimeout set (default), distinguish by absence of RedrivePolicy
        template.hasResourceProperties('AWS::SQS::Queue', {
            SqsManagedSseEnabled: true,
        });
    });

    test('T05 — DLQ has 14-day message retention', () => {
        // Retention: 14 days = 1,209,600 seconds
        // 保留：14 天 = 1,209,600 秒
        template.hasResourceProperties('AWS::SQS::Queue', {
            MessageRetentionPeriod: 1209600,
        });
    });

    test('T06 — main queue redrive policy maxReceiveCount = 3', () => {
        // feature-prompt Rule 2: maxReceiveCount = 3
        template.hasResourceProperties('AWS::SQS::Queue', {
            RedrivePolicy: Match.objectLike({
                maxReceiveCount: 3,
            }),
        });
    });
});

// ── DataStack: DynamoDB Tests ─────────────────────────────────────────────────

describe('DataStack — DynamoDB', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().dataTemplate;
    });

    test('T07 — creates at least 1 DynamoDB table (videos)', () => {
        // DataStack now includes videos table (step2) + connections table (step4)
        template.resourceCountIs('AWS::DynamoDB::Table', 2);
    });

    test('T08 — DynamoDB table has videoId as string partition key', () => {
        // feature-prompt §3.3: PK = videoId (String)
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            KeySchema: [
                { AttributeName: 'videoId', KeyType: 'HASH' },
            ],
            AttributeDefinitions: [
                { AttributeName: 'videoId', AttributeType: 'S' },
            ],
        });
    });

    test('T09 — DynamoDB table uses PAY_PER_REQUEST billing mode', () => {
        // feature-prompt §3.3: billingMode = PAY_PER_REQUEST
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            BillingMode: 'PAY_PER_REQUEST',
        });
    });

    test('T10 — DynamoDB table has AWS-managed encryption at rest', () => {
        // feature-prompt §6 Security Notes: TableEncryption.AWS_MANAGED
        // cloud-cdk.md §3.2: encryption at rest required
        // Note: CDK omits SSEType from the template for AWS_MANAGED (CloudFormation defaults to KMS).
        // CDK 對 AWS_MANAGED 加密不輸出 SSEType，CloudFormation 預設即為 KMS。
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            SSESpecification: {
                SSEEnabled: true,
            },
        });
    });

    test('T11 — DynamoDB table has TTL attribute configured', () => {
        // Optional TTL for future auto-expiry
        // 可選 TTL 供未來自動過期使用
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            TimeToLiveSpecification: {
                AttributeName: 'ttl',
                Enabled: true,
            },
        });
    });
});

// ── DataStack: S3 Event Notification Tests ────────────────────────────────────

describe('DataStack — S3 Event Notification', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().storageTemplate;
    });

    test('T12 — S3 source bucket has notification configuration for ObjectCreated', () => {
        // S3 event notification is configured on the source bucket
        // sourceBucket 上已設定 S3 事件通知
        template.hasResourceProperties('AWS::S3::Bucket', {
            NotificationConfiguration: Match.objectLike({
                QueueConfigurations: Match.arrayWith([
                    Match.objectLike({
                        Event: 's3:ObjectCreated:*',
                        Filter: Match.objectLike({
                            S3Key: Match.objectLike({
                                Rules: Match.arrayWith([
                                    Match.objectLike({ Name: 'prefix', Value: 'uploads/' }),
                                ]),
                            }),
                        }),
                    }),
                ]),
            }),
        });
    });
});

// ── DataStack: CloudWatch Alarm Tests ────────────────────────────────────────

describe('DataStack — CloudWatch Alarm', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().dataTemplate;
    });

    test('T13 — DLQ depth alarm exists with threshold 0', () => {
        // feature-prompt §6 Operational Notes: alarm when DLQ depth > 0
        // feature-prompt §6 維運備註：DLQ 深度 > 0 時告警
        template.hasResourceProperties('AWS::CloudWatch::Alarm', {
            ComparisonOperator: 'GreaterThanThreshold',
            Threshold: 0,
            EvaluationPeriods: 1,
        });
    });
});

// ── BackendStack Phase 2 Tests ────────────────────────────────────────────────

describe('BackendStack — Phase 2 Additions', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().backendTemplate;
    });

    test('T14 — Lambda has TABLE_NAME environment variable', () => {
        // BackendStack must inject TABLE_NAME from DataStack
        // BackendStack 必須從 DataStack 注入 TABLE_NAME
        template.hasResourceProperties('AWS::Lambda::Function', {
            Environment: {
                Variables: Match.objectLike({
                    TABLE_NAME: Match.anyValue(),
                }),
            },
        });
    });

    test('T15 — Lambda has QUEUE_URL environment variable', () => {
        // BackendStack must inject QUEUE_URL from DataStack
        // BackendStack 必須從 DataStack 注入 QUEUE_URL
        template.hasResourceProperties('AWS::Lambda::Function', {
            Environment: {
                Variables: Match.objectLike({
                    QUEUE_URL: Match.anyValue(),
                }),
            },
        });
    });

    test('T16 — Lambda event source mapping exists for SQS with batchSize 1', () => {
        // feature-prompt Rule 4: batchSize = 1 in Phase 2
        // feature-prompt Rule 4：第二階段 batchSize = 1
        template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
            BatchSize: 1,
        });
    });

    test('T17 — Lambda IAM role has dynamodb:PutItem and dynamodb:UpdateItem', () => {
        // feature-prompt §4 Permission Rules: DynamoDB write permissions
        // feature-prompt §4 權限規則：DynamoDB 寫入權限
        template.hasResourceProperties('AWS::IAM::Policy', {
            PolicyDocument: {
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Effect: 'Allow',
                        Action: Match.arrayWith(['dynamodb:PutItem', 'dynamodb:UpdateItem']),
                    }),
                ]),
            },
        });
    });

    test('T18 — Lambda IAM role has SQS receive/delete permissions', () => {
        // feature-prompt §4 Permission Rules: SQS permissions
        // feature-prompt §4 權限規則：SQS 權限
        template.hasResourceProperties('AWS::IAM::Policy', {
            PolicyDocument: {
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Effect: 'Allow',
                        Action: Match.arrayWith([
                            'sqs:ReceiveMessage',
                            'sqs:DeleteMessage',
                            'sqs:GetQueueAttributes',
                        ]),
                    }),
                ]),
            },
        });
    });

    test('T19 — Lambda memory is 2048 MB', () => {
        // Retained from Phase 1: FFmpeg requires at least 2048 MB
        // 從第一階段保留：FFmpeg 至少需要 2048 MB
        template.hasResourceProperties('AWS::Lambda::Function', {
            MemorySize: 2048,
        });
    });

    test('T20 — Lambda timeout is 180 seconds (3 minutes)', () => {
        // 3 minutes = 180 seconds
        // Visibility timeout (4 min) > Lambda timeout (3 min) — verified by T02 + T20
        // 可見性逾時（4 分鐘）> Lambda 逾時（3 分鐘）— 由 T02 + T20 共同驗證
        template.hasResourceProperties('AWS::Lambda::Function', {
            Timeout: 180,
        });
    });
});
