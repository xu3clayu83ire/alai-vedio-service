// BackendStack — Phase 3: API Gateway + GetUploadUrl Lambda (extended from Phase 2)
// 第三階段後端層：API Gateway + GetUploadUrl Lambda（從第二階段擴充）
// Phase 1/2 resources retained: FFmpeg Lambda Layer + VideoProcessor Lambda + SQS + DynamoDB
// 保留第一/二階段資源：FFmpeg Lambda Layer + VideoProcessor Lambda + SQS + DynamoDB
// Referenced policy: core-policies/cloud-cdk.md §3.1, §3.2 (L2 constructs, IAM least-privilege)
// Referenced feature: feature-library/vedio-service-step3/feature-prompt.md §4, §5

import * as cdk from 'aws-cdk-lib';
import {
  aws_lambda as lambda,
  aws_iam as iam,
  aws_logs as logs,
  aws_s3 as s3,
  aws_sqs as sqs,
  aws_dynamodb as dynamodb,
  aws_apigateway as apigateway,
} from 'aws-cdk-lib';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';
import * as path from 'path';

export interface BackendStackProps extends cdk.StackProps {
  // Injected from StorageStack — avoid cross-stack string export fragility
  // 從 StorageStack 注入，避免跨 Stack 字串匯出的脆弱性
  sourceBucket: s3.IBucket;
  publicBucket: s3.IBucket;
  // Phase 2: injected from DataStack — SQS trigger + DynamoDB state persistence
  // 第二階段：從 DataStack 注入 — SQS 觸發器 + DynamoDB 狀態持久化
  videoQueue: sqs.IQueue;
  videosTable: dynamodb.ITable;
  tags?: Record<string, string>;
}

export class BackendStack extends cdk.Stack {
  // Expose Lambda for CDK assertions and future cross-stack references (Phase 2–4)
  // 對外暴露 Lambda，供 CDK 斷言及後續跨 Stack 參照（第二至四階段）
  public readonly videoProcessorFn: NodejsFunction;
  // Phase 3: GetUploadUrl Lambda — returns pre-signed S3 POST URL to the browser
  // 第三階段：GetUploadUrl Lambda — 回傳預簽名 S3 POST URL 給瀏覽器
  public readonly getUploadUrlFn: NodejsFunction;
  // Phase 3: REST API — GET /upload-url endpoint
  // 第三階段：REST API — GET /upload-url 端點
  public readonly restApi: apigateway.RestApi;

  constructor(scope: Construct, id: string, props: BackendStackProps) {
    super(scope, id, props);

    const { sourceBucket, publicBucket, videoQueue, videosTable } = props;

    // ── FFmpeg Lambda Layer ───────────────────────────────────────────────────
    // Provides the static FFmpeg binary at /opt/bin/ffmpeg inside Lambda.
    // 在 Lambda 內提供靜態 FFmpeg binary，路徑為 /opt/bin/ffmpeg。
    // The binary must be placed at: layers/ffmpeg/bin/ffmpeg
    // Binary 必須放置於：layers/ffmpeg/bin/ffmpeg
    // See: layers/ffmpeg/README.md for build instructions
    // 參見：layers/ffmpeg/README.md 了解建置步驟
    const ffmpegLayer = new lambda.LayerVersion(this, 'FfmpegLayer', {
      // Asset path: CDK packages layers/ffmpeg/ as a zip automatically
      // CDK 會自動將 layers/ffmpeg/ 打包成 zip
      code: lambda.Code.fromAsset(path.join(__dirname, '../layers/ffmpeg')),

      // Compatible with Node.js 18.x (x86_64 Amazon Linux 2)
      // 相容 Node.js 18.x (x86_64 Amazon Linux 2)
      compatibleRuntimes: [lambda.Runtime.NODEJS_18_X],
      compatibleArchitectures: [lambda.Architecture.X86_64],

      description: 'FFmpeg static binary for Amazon Linux 2 x86_64 — mounted at /opt/bin/ffmpeg',

      // RETAIN: re-deploying the layer creates a new version; old version kept
      // 保留：重新部署 Layer 時建立新版本，保留舊版本
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ── IAM Execution Role (Least Privilege) ─────────────────────────────────
    // cloud-cdk.md §3.2: Grant only minimum required permissions.
    // cloud-cdk.md §3.2：僅授予最低必要權限。
    const executionRole = new iam.Role(this, 'VideoProcessorRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description: 'Least-privilege execution role for VideoProcessor Lambda',
      managedPolicies: [
        // Allows Lambda to write logs to CloudWatch
        // 允許 Lambda 將日誌寫入 CloudWatch
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole',
        ),
      ],
    });

    // s3:GetObject + s3:ListBucket scoped to source bucket — feature-prompt §4 Permission Rules
    // s3:ListBucket is required by the S3 SDK to distinguish NoSuchKey from AccessDenied
    // s3:GetObject + s3:ListBucket 限定於來源桶 — SDK 需要 ListBucket 以區分 NoSuchKey 與 AccessDenied
    executionRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'ReadSourceVideo',
        effect: iam.Effect.ALLOW,
        actions: ['s3:GetObject'],
        resources: [`${sourceBucket.bucketArn}/uploads/*`],
      }),
    );

    // s3:ListBucket with prefix condition — bucket-level resource (no trailing /*)
    // s3:ListBucket 加前綴條件，resource 為 bucket ARN（不加 /*）
    executionRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'ListSourceBucketUploads',
        effect: iam.Effect.ALLOW,
        actions: ['s3:ListBucket'],
        resources: [sourceBucket.bucketArn],
        conditions: {
          StringLike: { 's3:prefix': ['uploads/*'] },
        },
      }),
    );

    // s3:PutObject scoped to public bucket thumbnails prefix
    // s3:PutObject 限定於公開桶縮圖前綴
    executionRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'WriteProcessedOutput',
        effect: iam.Effect.ALLOW,
        actions: ['s3:PutObject'],
        resources: [`${publicBucket.bucketArn}/thumbnails/*`],
      }),
    );

    // Phase 2: DynamoDB permissions — scoped to videos table ARN only
    // 第二階段：DynamoDB 權限 — 限定於 videos table ARN，cloud-cdk.md §3.2 最小權限
    // feature-prompt §4 Permission Rules: dynamodb:PutItem + dynamodb:UpdateItem
    executionRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'DynamoDBVideoState',
        effect: iam.Effect.ALLOW,
        actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem'],
        resources: [videosTable.tableArn],
      }),
    );

    // Phase 2: SQS permissions — scoped to videoQueue ARN only
    // 第二階段：SQS 權限 — 限定於 videoQueue ARN，cloud-cdk.md §3.2 最小權限
    // feature-prompt §4 Permission Rules: sqs:ReceiveMessage/DeleteMessage/GetQueueAttributes
    // Note: Lambda SqsEventSource also requires these; explicit grant here for clarity
    // 注意：Lambda SqsEventSource 也需要這些權限；此處明確授予以提高可讀性
    executionRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'SqsReceiveAndDelete',
        effect: iam.Effect.ALLOW,
        actions: [
          'sqs:ReceiveMessage',
          'sqs:DeleteMessage',
          'sqs:GetQueueAttributes',
        ],
        resources: [videoQueue.queueArn],
      }),
    );

    // ── CloudWatch Log Group ──────────────────────────────────────────────────
    // Explicit log group with 30-day retention per cloud-cdk.md §3 observability
    // 明確設定 30 天保留的日誌群組，依 cloud-cdk.md §3 可觀測性要求
    const logGroup = new logs.LogGroup(this, 'VideoProcessorLogGroup', {
      logGroupName: `/aws/lambda/${this.stackName}-VideoProcessor`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ── VideoProcessor Lambda ─────────────────────────────────────────────────
    // Runs FFmpeg to extract thumbnail from uploaded .mp4 files.
    // 執行 FFmpeg 從已上傳的 .mp4 影片中提取縮圖。
    // NodejsFunction uses esbuild to bundle TypeScript → JS automatically.
    // NodejsFunction 使用 esbuild 自動將 TypeScript 打包為 JS。
    this.videoProcessorFn = new NodejsFunction(this, 'VideoProcessorFn', {
      runtime: lambda.Runtime.NODEJS_18_X,
      architecture: lambda.Architecture.X86_64,

      // entry: absolute path to the TypeScript handler file
      // esbuild will compile and bundle it
      entry: path.join(__dirname, '../lambda/video-processor/index.ts'),
      handler: 'handler',

      // 2048 MB: CPU scales with memory; FFmpeg is CPU-intensive
      // feature-prompt §4 Rule 1: must be at least 2048 MB
      // 2048 MB：CPU 與記憶體成正比；FFmpeg 屬 CPU 密集型
      memorySize: 2048,

      // 3-minute timeout: handles videos up to ~400 MB safely
      // 3 分鐘逾時：可安全處理最大約 400 MB 的影片
      timeout: cdk.Duration.minutes(3),

      // Attach FFmpeg layer so binary is available at /opt/bin/ffmpeg
      // 掛載 FFmpeg Layer，使 binary 位於 /opt/bin/ffmpeg
      layers: [ffmpegLayer],

      // Least-privilege IAM role
      role: executionRole,

      // Environment variables — no hardcoded credentials per cloud-cdk.md §3.2
      // 環境變數 — 依 cloud-cdk.md §3.2 嚴禁硬編碼金鑰
      environment: {
        OUTPUT_BUCKET: publicBucket.bucketName,
        THUMBNAIL_AT_SEC: '1',
        // Phase 2: SQS queue URL and DynamoDB table name
        // 第二階段：SQS Queue URL 與 DynamoDB Table 名稱
        QUEUE_URL: videoQueue.queueUrl,
        TABLE_NAME: videosTable.tableName,
      },

      // Explicit log group association
      logGroup,

      description: 'VideoProcessor — extracts thumbnail via FFmpeg; Phase 2 SQS+DynamoDB',
    });

    // ── SQS Event Source Mapping ──────────────────────────────────────────────
    // Phase 2: SQS triggers VideoProcessor Lambda; batchSize = 1 per feature-prompt Rule 4
    // 第二階段：SQS 觸發 VideoProcessor Lambda；批次大小 = 1，依 feature-prompt Rule 4
    // batchSize = 1 simplifies error handling in Phase 2 (no partial batch failures)
    // 批次大小 1 簡化第二階段錯誤處理（無部分批次失敗問題）
    this.videoProcessorFn.addEventSource(
      new SqsEventSource(videoQueue, {
        batchSize: 1,
        // reportBatchItemFailures deferred to Phase 3+ when batchSize > 1
        // reportBatchItemFailures 延至第三階段以上 batchSize > 1 時再啟用
      }),
    );

    // ── CloudFormation Outputs ─────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'VideoProcessorFunctionName', {
      value: this.videoProcessorFn.functionName,
      description: 'VideoProcessor Lambda function name for test-invoke script',
      exportName: 'VedioServiceStep2-VideoProcessorFunctionName',
    });

    new cdk.CfnOutput(this, 'VideoProcessorFunctionArn', {
      value: this.videoProcessorFn.functionArn,
      description: 'VideoProcessor Lambda function ARN',
      exportName: 'VedioServiceStep2-VideoProcessorFunctionArn',
    });

    new cdk.CfnOutput(this, 'FfmpegLayerVersionArn', {
      value: ffmpegLayer.layerVersionArn,
      description: 'FFmpeg Lambda Layer ARN — verify /opt/bin/ffmpeg path after deploy',
      exportName: 'VedioServiceStep2-FfmpegLayerVersionArn',
    });

    // ── Phase 3: GetUploadUrl Lambda ─────────────────────────────────────────
    // Returns a pre-signed S3 POST URL so the browser can upload directly to S3.
    // 回傳預簽名 S3 POST URL，讓瀏覽器直接上傳至 S3。
    // Generates: { uploadUrl, fields, videoId } — feature-prompt §4, §5
    const getUploadUrlLogGroup = new logs.LogGroup(this, 'GetUploadUrlLogGroup', {
      logGroupName: `/aws/lambda/${this.stackName}-GetUploadUrl`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    this.getUploadUrlFn = new NodejsFunction(this, 'GetUploadUrlFn', {
      runtime: lambda.Runtime.NODEJS_18_X,
      architecture: lambda.Architecture.X86_64,
      entry: path.join(__dirname, '../lambda/get-upload-url/index.ts'),
      handler: 'handler',
      // 256 MB: lightweight presign operation — feature-prompt §4 Rule 1
      // 256 MB：輕量預簽名操作
      memorySize: 256,
      // 10s: network round-trip to STS for SigV4 is well under this
      // 10 秒：SigV4 STS 往返遠低於此上限
      timeout: cdk.Duration.seconds(10),
      environment: {
        SOURCE_BUCKET: sourceBucket.bucketName,
        PRESIGN_EXPIRY_SECONDS: '900',
      },
      logGroup: getUploadUrlLogGroup,
      description: 'GetUploadUrl — generates pre-signed S3 POST URL for direct browser upload; Phase 3',
    });

    // s3:PutObject scoped to uploads/ prefix only — OWASP: least privilege
    // s3:PutObject 限定於 uploads/ 前綴，最小授權原則
    this.getUploadUrlFn.addToRolePolicy(
      new iam.PolicyStatement({
        sid: 'PresignUploadsPutObject',
        effect: iam.Effect.ALLOW,
        actions: ['s3:PutObject'],
        resources: [`${sourceBucket.bucketArn}/uploads/*`],
      }),
    );

    // ── Phase 3: API Gateway REST API ────────────────────────────────────────
    // Exposes GET /upload-url to the Vue frontend.
    // 向 Vue 前端暴露 GET /upload-url 端點。
    // CORS: ALL_ORIGINS for Phase 3 dev — feature-prompt §3 Decision 1
    // CORS：Phase 3 開發環境使用 ALL_ORIGINS — feature-prompt §3 決策 1
    this.restApi = new apigateway.RestApi(this, 'VedioServiceApi', {
      restApiName: 'VedioServiceApi',
      description: 'Vedio Service API — Phase 3: GET /upload-url pre-signed POST',
      // Enable CORS for all origins (dev); tighten to CloudFront domain in production
      // 開發環境開放所有來源 CORS；生產環境請限制為 CloudFront 網域
      defaultCorsPreflightOptions: {
        allowOrigins: apigateway.Cors.ALL_ORIGINS,
        allowMethods: apigateway.Cors.ALL_METHODS,
        allowHeaders: ['Content-Type'],
      },
    });

    // /upload-url resource — GET method
    // /upload-url 資源 — GET 方法
    const uploadUrlResource = this.restApi.root.addResource('upload-url');
    uploadUrlResource.addMethod(
      'GET',
      new apigateway.LambdaIntegration(this.getUploadUrlFn, {
        // Proxy integration: Lambda controls status code + headers
        // Proxy 整合：Lambda 直接控制狀態碼與標頭
        proxy: true,
      }),
    );

    // ── Phase 3 CloudFormation Outputs ────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiGatewayUrl', {
      value: this.restApi.url,
      description: 'API Gateway URL — set as VITE_API_URL in frontend/.env',
      exportName: 'VedioServiceStep3-ApiGatewayUrl',
    });

    new cdk.CfnOutput(this, 'GetUploadUrlFunctionName', {
      value: this.getUploadUrlFn.functionName,
      description: 'GetUploadUrl Lambda function name',
      exportName: 'VedioServiceStep3-GetUploadUrlFunctionName',
    });
  }
}
