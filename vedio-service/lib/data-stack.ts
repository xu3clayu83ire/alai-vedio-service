// DataStack — Phase 2: Async Decoupling & State Persistence (Phase 4 extended)
// 第二/四階段資料層：非同步解耦、資料持久化 + WebSocket connections table
//
// Resources created:
//   - SQS Dead Letter Queue (DLQ): captures messages after 3 failed retries
//   - SQS Standard Queue (videoQueue): buffers S3 ObjectCreated events
//   - DynamoDB Table (videos): persists video processing lifecycle state
//   - CloudWatch Alarm: fires when DLQ depth > 0
//
// Note: S3 Event Notification is wired by StorageStack.wireEventNotification()
//   to avoid a CDK cross-stack circular dependency.
//   StorageStack owns the bucket, so the BucketNotification resource must live there.
// 注意：S3 事件通知由 StorageStack.wireEventNotification() 連接，
//   以避免 CDK 跨 Stack 循環相依。
//
// Referenced policy: core-policies/cloud-cdk.md §3.1–3.3 (L2 constructs, encryption, removal policy)
// Referenced feature: feature-library/vedio-service-step2/feature-prompt.md §3.3, §4, §6

import * as cdk from 'aws-cdk-lib';
import {
    aws_sqs as sqs,
    aws_dynamodb as dynamodb,
    aws_cloudwatch as cloudwatch,
    aws_cloudwatch_actions as cwActions,
    aws_sns as sns,
    aws_iam as iam,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';

export interface DataStackProps extends cdk.StackProps {
    tags?: Record<string, string>;
}

export class DataStack extends cdk.Stack {
    // Expose SQS Queue and DLQ for BackendStack wiring
    // 對外暴露 SQS Queue 與 DLQ，供 BackendStack 連接
    public readonly videoQueue: sqs.Queue;
    public readonly dlq: sqs.Queue;

    // Expose DynamoDB table for BackendStack IAM grants and environment injection
    // 對外暴露 DynamoDB Table，供 BackendStack IAM 授權及環境變數注入
    public readonly videosTable: dynamodb.Table;

    // Phase 4: connections table for WebSocket push routing
    // 第四階段：WebSocket 推送路由的 connections table
    public readonly connectionsTable: dynamodb.Table;

    constructor(scope: Construct, id: string, props?: DataStackProps) {
        super(scope, id, props);

        // ── SQS Dead Letter Queue ─────────────────────────────────────────────────
        // Captures messages that failed processing after maxReceiveCount retries.
        // 儲存超過最大重試次數後仍失敗的訊息。
        // feature-prompt Rule 2: maxReceiveCount = 3
        // Retention: 14 days to allow investigation and replay
        // 保留 14 天以供調查與重放
        this.dlq = new sqs.Queue(this, 'VideoProcessorDLQ', {
            // SQS-managed encryption — cloud-cdk.md §3.2
            // SQS 受管加密 — cloud-cdk.md §3.2
            encryption: sqs.QueueEncryption.SQS_MANAGED,

            // Retain DLQ for forensic analysis even after stack deletion
            // 即使 Stack 被刪除也保留 DLQ 以供事後分析 — cloud-cdk.md §3.3
            retentionPeriod: cdk.Duration.days(14),
            removalPolicy: cdk.RemovalPolicy.RETAIN,
        });

        // ── SQS Standard Queue ────────────────────────────────────────────────────
        // Buffers S3 upload events; decouples S3 from Lambda execution.
        // 緩衝 S3 上傳事件，解耦 S3 與 Lambda 執行。
        //
        // feature-prompt Rule 1: visibilityTimeout > Lambda timeout
        //   Lambda timeout = 3 min → visibilityTimeout = 4 min
        // feature-prompt Rule 1：可見性逾時必須大於 Lambda 逾時
        //   Lambda 逾時 3 分鐘 → 可見性逾時 4 分鐘
        this.videoQueue = new sqs.Queue(this, 'VideoQueue', {
            // 4 minutes — must exceed Lambda timeout (3 min) to prevent duplicate delivery
            // 4 分鐘 — 必須超過 Lambda 逾時（3 分鐘）以防止重複派送
            visibilityTimeout: cdk.Duration.minutes(4),

            // DLQ config: maxReceiveCount = 3 per feature-prompt Rule 2
            // DLQ 設定：最大重試次數 3 次，依 feature-prompt Rule 2
            deadLetterQueue: {
                queue: this.dlq,
                maxReceiveCount: 3,
            },

            // SQS-managed encryption — cloud-cdk.md §3.2
            encryption: sqs.QueueEncryption.SQS_MANAGED,

            // RETAIN to prevent message loss on stack updates — cloud-cdk.md §3.3
            // 保留以防止 Stack 更新時訊息遺失 — cloud-cdk.md §3.3
            removalPolicy: cdk.RemovalPolicy.RETAIN,
        });

        // ── SQS Queue Policy: allow S3 to send messages ───────────────────────────
        // Manually add QueuePolicy so S3 can publish ObjectCreated events.
        // Using aws:SourceAccount condition only (NOT bucket ARN) to avoid
        // creating a DataStack→StorageStack cross-stack reference that would cycle.
        // 手動加入 QueuePolicy 允許 S3 發送訊息。
        // 僅使用 aws:SourceAccount 條件（不使用 bucket ARN），
        // 避免 DataStack 引用 StorageStack 資源而產生循環依賴。
        this.videoQueue.addToResourcePolicy(
            new iam.PolicyStatement({
                sid: 'AllowS3SendMessage',
                effect: iam.Effect.ALLOW,
                principals: [new iam.ServicePrincipal('s3.amazonaws.com')],
                actions: ['sqs:SendMessage'],
                resources: [this.videoQueue.queueArn],
                conditions: {
                    StringEquals: { 'aws:SourceAccount': this.account },
                },
            }),
        );

        // ── DynamoDB Table: videos ────────────────────────────────────────────────
        // Stores video processing lifecycle state (PROCESSING | COMPLETED | FAILED).
        // 儲存影片處理生命週期狀態（PROCESSING | COMPLETED | FAILED）。
        // PK: videoId (String) — derived from S3 object key
        // Phase 4 extension: connectionId attribute will be added for WebSocket push
        // 第四階段擴充：將新增 connectionId 屬性供 WebSocket 推送使用
        this.videosTable = new dynamodb.Table(this, 'VideosTable', {
            // PK: videoId — feature-prompt §3.3
            partitionKey: { name: 'videoId', type: dynamodb.AttributeType.STRING },

            // On-demand billing: cost-effective for Phase 2 test scale (< 100 videos)
            // 按需計費：適合第二階段測試規模（< 100 部影片）
            billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,

            // AWS-managed encryption at rest — cloud-cdk.md §3.2, feature-prompt §6 Security Notes
            // AWS 受管靜態加密 — cloud-cdk.md §3.2, feature-prompt §6 安全備註
            encryption: dynamodb.TableEncryption.AWS_MANAGED,

            // RETAIN: protect processing records from accidental deletion — cloud-cdk.md §3.3
            // 保留：防止意外刪除處理記錄 — cloud-cdk.md §3.3
            removalPolicy: cdk.RemovalPolicy.RETAIN,

            // Optional: TTL attribute for future auto-expiry (not enforced in Phase 2)
            // 可選：TTL 屬性供未來自動過期使用（第二階段不強制執行）
            timeToLiveAttribute: 'ttl',
        });

        // ── Phase 4: DynamoDB Table: connections ──────────────────────────────────
        // Maps connectionId ↔ videoId for WebSocket push routing.
        // 映射 connectionId ↔ videoId，供 WebSocket 推送路由使用。
        // PK: connectionId (String) — set by API Gateway on $connect
        // GSI: VideoIdIndex on videoId — allows VideoProcessor to query by videoId
        // TTL: ttl (epoch seconds) — auto-purge stale connections after 24h
        // feature-prompt §4 Rule 4, §3.3
        this.connectionsTable = new dynamodb.Table(this, 'ConnectionsTable', {
            partitionKey: { name: 'connectionId', type: dynamodb.AttributeType.STRING },
            billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
            timeToLiveAttribute: 'ttl',
            // Connection data is ephemeral — DESTROY is safe here
            // 連線資料具短暫性，DESTROY 安全
            removalPolicy: cdk.RemovalPolicy.DESTROY,
        });

        // GSI: VideoIdIndex — allows VideoProcessor to query connectionId by videoId
        // GSI：VideoIdIndex — 允許 VideoProcessor 透過 videoId 查詢 connectionId
        this.connectionsTable.addGlobalSecondaryIndex({
            indexName: 'VideoIdIndex',
            partitionKey: { name: 'videoId', type: dynamodb.AttributeType.STRING },
            projectionType: dynamodb.ProjectionType.ALL,
        });

        // ── CloudWatch Alarm: DLQ Depth > 0 ──────────────────────────────────────        // feature-prompt §6 Operational Notes: fire alarm when DLQ has messages.
        // feature-prompt §6 維運備註：當 DLQ 有訊息時觸發告警。
        const dlqAlarmTopic = new sns.Topic(this, 'DlqAlarmTopic', {
            displayName: 'VideoProcessor DLQ Alert',
        });

        const dlqDepthAlarm = new cloudwatch.Alarm(this, 'DlqDepthAlarm', {
            alarmName: `${this.stackName}-DLQ-Depth-NonZero`,
            alarmDescription:
                'VideoProcessor DLQ has unprocessed messages — investigate Lambda failures',
            metric: this.dlq.metricApproximateNumberOfMessagesVisible({
                period: cdk.Duration.minutes(1),
                statistic: 'Sum',
            }),
            threshold: 0,
            comparisonOperator:
                cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
            evaluationPeriods: 1,
            treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        });

        dlqDepthAlarm.addAlarmAction(new cwActions.SnsAction(dlqAlarmTopic));

        // ── CloudFormation Outputs ─────────────────────────────────────────────────
        new cdk.CfnOutput(this, 'VideoQueueUrl', {
            value: this.videoQueue.queueUrl,
            description: 'SQS Video Queue URL',
            exportName: 'VedioServiceStep2-VideoQueueUrl',
        });

        new cdk.CfnOutput(this, 'VideoQueueArn', {
            value: this.videoQueue.queueArn,
            description: 'SQS Video Queue ARN',
            exportName: 'VedioServiceStep2-VideoQueueArn',
        });

        new cdk.CfnOutput(this, 'DlqUrl', {
            value: this.dlq.queueUrl,
            description: 'SQS Dead Letter Queue URL — monitor for processing failures',
            exportName: 'VedioServiceStep2-DlqUrl',
        });

        new cdk.CfnOutput(this, 'VideosTableName', {
            value: this.videosTable.tableName,
            description: 'DynamoDB videos table name',
            exportName: 'VedioServiceStep2-VideosTableName',
        });

        new cdk.CfnOutput(this, 'VideosTableArn', {
            value: this.videosTable.tableArn,
            description: 'DynamoDB videos table ARN',
            exportName: 'VedioServiceStep2-VideosTableArn',
        });

        // Phase 4: connections table outputs
        // 第四階段：connections table 輸出
        new cdk.CfnOutput(this, 'ConnectionsTableName', {
            value: this.connectionsTable.tableName,
            description: 'DynamoDB connections table name — Phase 4 WebSocket push routing',
            exportName: 'VedioServiceStep4-ConnectionsTableName',
        });
    }
}
