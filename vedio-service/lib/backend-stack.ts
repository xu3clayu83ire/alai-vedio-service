// BackendStack — Phase 1 MVP
// 第一階段後端層：FFmpeg Lambda Layer + VideoProcessor Lambda
// Referenced policy: core-policies/cloud-cdk.md §3.1, §3.2 (L2 constructs, IAM least-privilege)
// Referenced feature: feature-library/vedio-service-step1/feature-prompt.md §4, §6

import * as cdk from 'aws-cdk-lib';
import {
  aws_lambda as lambda,
  aws_iam as iam,
  aws_logs as logs,
  aws_s3 as s3,
} from 'aws-cdk-lib';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';
import * as path from 'path';

export interface BackendStackProps extends cdk.StackProps {
  // Injected from StorageStack — avoid cross-stack string export fragility
  // 從 StorageStack 注入，避免跨 Stack 字串匯出的脆弱性
  sourceBucket: s3.IBucket;
  publicBucket: s3.IBucket;
  tags?: Record<string, string>;
}

export class BackendStack extends cdk.Stack {
  // Expose Lambda for CDK assertions and future cross-stack references (Phase 2–4)
  // 對外暴露 Lambda，供 CDK 斷言及後續跨 Stack 參照（第二至四階段）
  public readonly videoProcessorFn: NodejsFunction;

  constructor(scope: Construct, id: string, props: BackendStackProps) {
    super(scope, id, props);

    const { sourceBucket, publicBucket } = props;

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
        // Phase 2 will inject: QUEUE_URL, TABLE_NAME
      },

      // Explicit log group association
      logGroup,

      description: 'VideoProcessor — extracts thumbnail via FFmpeg; Phase 1 MVP',
    });

    // ── CloudFormation Outputs ─────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'VideoProcessorFunctionName', {
      value: this.videoProcessorFn.functionName,
      description: 'VideoProcessor Lambda function name for test-invoke script',
      exportName: 'VedioServiceStep1-VideoProcessorFunctionName',
    });

    new cdk.CfnOutput(this, 'VideoProcessorFunctionArn', {
      value: this.videoProcessorFn.functionArn,
      description: 'VideoProcessor Lambda function ARN',
      exportName: 'VedioServiceStep1-VideoProcessorFunctionArn',
    });

    new cdk.CfnOutput(this, 'FfmpegLayerVersionArn', {
      value: ffmpegLayer.layerVersionArn,
      description: 'FFmpeg Lambda Layer ARN — verify /opt/bin/ffmpeg path after deploy',
      exportName: 'VedioServiceStep1-FfmpegLayerVersionArn',
    });
  }
}
