// StorageStack — Phase 1 (extended in Phase 2)
// 第一階段儲存層（第二階段擴充）：S3 來源桶（生命週期 1 天）+ S3 公開輸出桶
// Referenced policy: core-policies/cloud-cdk.md §3.2 (encryption, least-privilege, removal policy)
// Referenced feature: feature-library/vedio-service-step1/feature-prompt.md §3.3, §4
// Phase 2 addition: wireEventNotification() wires S3 → SQS without creating a cross-stack cycle
// 第二階段新增：wireEventNotification() 連結 S3 → SQS，同時避免跨 Stack 循環依賴

import * as cdk from 'aws-cdk-lib';
import {
  aws_s3 as s3,
  aws_sqs as sqs,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';

export interface StorageStackProps extends cdk.StackProps {
  tags?: Record<string, string>;
}

export class StorageStack extends cdk.Stack {
  // Expose buckets for consumption by BackendStack
  // 對外暴露 Bucket 供 BackendStack 使用
  public readonly sourceBucket: s3.Bucket;
  public readonly publicBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props?: StorageStackProps) {
    super(scope, id, props);

    // ── S3 Source Bucket ─────────────────────────────────────────────────────
    // Stores original uploaded .mp4 files.
    // 儲存原始上傳的 .mp4 影片檔案。
    // Lifecycle rule: automatically expire objects after 1 day to control costs.
    // 生命週期規則：1 天後自動過期物件以控制儲存成本。
    this.sourceBucket = new s3.Bucket(this, 'SourceBucket', {
      // Prevent accidental public exposure — cloud-cdk.md §3.2
      // 防止意外公開暴露 — cloud-cdk.md §3.2
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,

      // Server-side encryption (S3 managed key) — cloud-cdk.md §3.2
      // 靜態加密（S3 受管金鑰）— cloud-cdk.md §3.2
      encryption: s3.BucketEncryption.S3_MANAGED,

      // Enforce HTTPS-only access — cloud-cdk.md §3.2 security
      // 強制僅 HTTPS 存取
      enforceSSL: true,

      // Phase 1: versioning disabled; source files are ephemeral
      // 第一階段：停用版本控制，來源檔案屬臨時性質
      versioned: false,

      // Lifecycle: expire source videos after 1 day per feature-prompt Rule 3
      // 生命週期：依功能規格 Rule 3，1 天後自動刪除來源影片
      lifecycleRules: [
        {
          id: 'expire-source-videos-after-1d',
          enabled: true,
          expiration: cdk.Duration.days(1),
          // Also clean up incomplete multipart uploads
          // 同時清理未完成的分段上傳
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],

      // RETAIN: prevent accidental data loss — cloud-cdk.md §3.3
      // 保留政策：防止誤刪 — cloud-cdk.md §3.3
      removalPolicy: cdk.RemovalPolicy.RETAIN,

      // Allow CloudFormation to delete objects on stack destruction in dev
      // 開發環境允許 CloudFormation 在刪除 Stack 時清空 Bucket
      // Override to RETAIN in production via CDK context
      autoDeleteObjects: false,

      // Phase 3: CORS for direct-to-S3 browser upload via pre-signed POST URL
      // 第三階段：支援瀏覽器透過預簽名 POST URL 直傳 S3 的 CORS 設定
      // feature-prompt Rule 3: Production MUST lock down allowedOrigins to CloudFront domain.
      // feature-prompt Rule 3：生產環境必須將 allowedOrigins 限制為 CloudFront 網域，不得使用萬用字元 `*`。
      cors: [
        {
          // Phase 3 dev: allow all origins; tighten to CloudFront domain in production
          // 第三階段開發環境：允許所有來源；生產環境請限制為 CloudFront 網域
          allowedOrigins: ['*'],
          allowedMethods: [
            s3.HttpMethods.POST,
            s3.HttpMethods.PUT,
            s3.HttpMethods.GET,
            s3.HttpMethods.HEAD,
          ],
          allowedHeaders: ['*'],
          // ETag required for multipart upload completion
          // ETag 是分段上傳完成所必需
          exposedHeaders: ['ETag'],
          maxAge: 3000,
        },
      ],
    });

    // ── S3 Public Bucket ──────────────────────────────────────────────────────
    // Stores processed thumbnails (Phase 1) and later video outputs (Phase 4).
    // 儲存已處理縮圖（第一階段）及後續影片輸出（第四階段）。
    this.publicBucket = new s3.Bucket(this, 'PublicBucket', {
      // Phase 1: block all public access; access via IAM / Lambda role only
      // 第一階段：封鎖所有公開存取，僅限 IAM/Lambda Role 存取
      // Phase 3 will add CloudFront OAC for public read
      // 第三階段將加入 CloudFront OAC 以實現公開讀取
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,

      // Encryption at rest — cloud-cdk.md §3.2
      // 靜態加密 — cloud-cdk.md §3.2
      encryption: s3.BucketEncryption.S3_MANAGED,

      // Enforce HTTPS-only access
      // 強制僅 HTTPS 存取
      enforceSSL: true,

      // Lifecycle: expire processed outputs after 1 day to control storage costs
      // 生命週期：1 天後自動刪除處理後的輸出，控制儲存費用
      lifecycleRules: [
        {
          id: 'expire-output-videos-after-1d',
          enabled: true,
          expiration: cdk.Duration.days(1),
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],

      // RETAIN to protect processed outputs — cloud-cdk.md §3.3
      // 保留以保護已處理的輸出 — cloud-cdk.md §3.3
      removalPolicy: cdk.RemovalPolicy.RETAIN,

      autoDeleteObjects: false,
    });

    // ── CloudFormation Outputs ─────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'SourceBucketName', {
      value: this.sourceBucket.bucketName,
      description: 'S3 Source Bucket — upload .mp4 files here for processing',
      exportName: 'VedioServiceStep1-SourceBucketName',
    });

    new cdk.CfnOutput(this, 'PublicBucketName', {
      value: this.publicBucket.bucketName,
      description: 'S3 Public Bucket — processed thumbnails and video outputs',
      exportName: 'VedioServiceStep1-PublicBucketName',
    });
  }

  // ── Phase 2: Wire S3 Event Notification → SQS ──────────────────────────────
  // Called from app.ts after DataStack is created.
  // Placing this in StorageStack avoids a CDK cross-stack circular dependency:
  //   DataStack (queue) → StorageStack (bucket) would be a cycle if DataStack also
  //   called addEventNotification on the bucket (which lives in StorageStack).
  //
  // 在 app.ts 中於 DataStack 建立後呼叫此方法。
  // 將通知連結放在 StorageStack 中可避免 CDK 跨 Stack 循環依賴：
  //   若 DataStack 直接呼叫 addEventNotification，
  //   會在 StorageStack 中產生對 DataStack Queue ARN 的引用，形成循環。
  //
  // feature-library/vedio-service-step2/feature-prompt.md §6
  public wireEventNotification(videoQueue: sqs.IQueue): void {
    // Use L1 escape hatch to write NotificationConfiguration directly on the bucket.
    // This prevents CDK from auto-creating a QueuePolicy in DataStack that references
    // the bucket ARN — which would create a DataStack→StorageStack cycle.
    // 使用 L1 escape hatch 直接將通知設定寫入 Bucket 的 CloudFormation 屬性，
    // 避免 CDK 在 DataStack 自動建立引用 bucket ARN 的 QueuePolicy（造成循環依賴）。
    const cfnBucket = this.sourceBucket.node.defaultChild as s3.CfnBucket;
    cfnBucket.addPropertyOverride('NotificationConfiguration', {
      QueueConfigurations: [
        {
          Event: 's3:ObjectCreated:*',
          Filter: {
            S3Key: {
              Rules: [{ Name: 'prefix', Value: 'uploads/' }],
            },
          },
          Queue: videoQueue.queueArn,
        },
      ],
    });
  }
}
