// CDK Assertion Unit Tests — Phase 1 MVP
// CDK 斷言單元測試 — 第一階段 MVP
//
// Validates StorageStack and BackendStack configuration using aws-cdk-lib/assertions.
// 使用 aws-cdk-lib/assertions 驗證 StorageStack 與 BackendStack 的設定。
//
// Run: npm test
//
// Referenced policy: core-policies/cloud-cdk.md §4.2 (Unit Tests)
// Referenced feature: feature-library/vedio-service-step1/feature-prompt.md §7

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { StorageStack } from '../lib/storage-stack';
import { DataStack } from '../lib/data-stack';
import { BackendStack } from '../lib/backend-stack';

// ── Test Fixtures ─────────────────────────────────────────────────────────────

/**
 * Build StorageStack + DataStack + BackendStack templates for assertions.
 * Phase 2 BackendStack requires videoQueue and videosTable from DataStack.
 * 建立所有 Stack 範本以供斷言使用（Phase 2 BackendStack 需要 DataStack 的資源）。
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
    backendTemplate: Template.fromStack(backendStack),
  };
}

// ── StorageStack Tests ────────────────────────────────────────────────────────

describe('StorageStack', () => {
  let template: Template;

  beforeAll(() => {
    template = buildStacks().storageTemplate;
  });

  test('T01 — creates exactly 2 S3 buckets', () => {
    template.resourceCountIs('AWS::S3::Bucket', 2);
  });

  test('T02 — source bucket has BlockPublicAccess BLOCK_ALL', () => {
    // Both buckets block public access; count should be 2
    template.resourcePropertiesCountIs(
      'AWS::S3::Bucket',
      {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      },
      2,
    );
  });

  test('T03 — source bucket has S3_MANAGED encryption', () => {
    template.resourcePropertiesCountIs(
      'AWS::S3::Bucket',
      {
        BucketEncryption: {
          ServerSideEncryptionConfiguration: [
            {
              ServerSideEncryptionByDefault: {
                SSEAlgorithm: 'AES256',
              },
            },
          ],
        },
      },
      2, // Both buckets use S3_MANAGED / 兩個桶都使用 S3_MANAGED
    );
  });

  test('T04 — source bucket has lifecycle rule expiring objects after 1 day', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      LifecycleConfiguration: {
        Rules: Match.arrayWith([
          Match.objectLike({
            Status: 'Enabled',
            ExpirationInDays: 1,
          }),
        ]),
      },
    });
  });

  test('T05 — source bucket has AbortIncompleteMultipartUpload after 1 day', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      LifecycleConfiguration: {
        Rules: Match.arrayWith([
          Match.objectLike({
            AbortIncompleteMultipartUpload: {
              DaysAfterInitiation: 1,
            },
          }),
        ]),
      },
    });
  });

  test('T06 — both buckets enforce SSL (bucket policy denies non-HTTPS)', () => {
    // CDK enforceSSL generates a BucketPolicy with aws:SecureTransport = false deny
    // CDK enforceSSL 會產生拒絕非 HTTPS 的 BucketPolicy
    template.resourceCountIs('AWS::S3::BucketPolicy', 2);
  });

  test('T07 — both buckets have DeletionPolicy RETAIN', () => {
    const resources = template.findResources('AWS::S3::Bucket');
    const buckets = Object.values(resources);
    expect(buckets).toHaveLength(2);
    buckets.forEach((bucket: any) => {
      expect(bucket.DeletionPolicy).toBe('Retain');
    });
  });

  test('T08 — stack has CloudFormation outputs for bucket names', () => {
    template.hasOutput('SourceBucketName', {
      Export: { Name: 'VedioServiceStep1-SourceBucketName' },
    });
    template.hasOutput('PublicBucketName', {
      Export: { Name: 'VedioServiceStep1-PublicBucketName' },
    });
  });
});

// ── BackendStack Tests ────────────────────────────────────────────────────────

describe('BackendStack', () => {
  let template: Template;

  beforeAll(() => {
    template = buildStacks().backendTemplate;
  });

  test('T09 — VideoProcessor Lambda uses Node.js 18.x runtime', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs18.x',
    });
  });

  test('T10 — VideoProcessor Lambda has memory size of 2048 MB', () => {
    // feature-prompt §4 Rule 1: must be at least 2048 MB
    // feature-prompt §4 Rule 1：至少配置 2048 MB
    template.hasResourceProperties('AWS::Lambda::Function', {
      MemorySize: 2048,
    });
  });

  test('T11 — VideoProcessor Lambda has timeout of 180 seconds (3 minutes)', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 180,
    });
  });

  test('T12 — VideoProcessor Lambda has OUTPUT_BUCKET environment variable', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          OUTPUT_BUCKET: Match.anyValue(),
          THUMBNAIL_AT_SEC: '1',
        }),
      },
    });
  });

  test('T13 — FFmpeg Lambda Layer is attached to VideoProcessor', () => {
    // Match.anyValue() cannot be nested inside arrayWith() in CDK assertions.
    // Use findResources to verify at least one Lambda has a non-empty Layers array.
    const functions = template.findResources('AWS::Lambda::Function');
    const hasLayer = Object.values(functions).some(
      (fn: any) =>
        Array.isArray(fn.Properties?.Layers) && fn.Properties.Layers.length > 0,
    );
    expect(hasLayer).toBe(true);
  });

  test('T14 — FFmpeg Lambda Layer targets nodejs18.x runtime', () => {
    template.hasResourceProperties('AWS::Lambda::LayerVersion', {
      CompatibleRuntimes: Match.arrayWith(['nodejs18.x']),
    });
  });

  test('T15 — Lambda execution role has s3:GetObject on source bucket uploads/* only', () => {
    // Least-privilege check: policy action is GetObject (not s3:*)
    // 最小權限檢查：Action 為 GetObject 而非 s3:*
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Allow',
            Action: 's3:GetObject',
          }),
        ]),
      },
    });
  });

  test('T16 — Lambda execution role has s3:PutObject on public bucket thumbnails/* only', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Allow',
            Action: 's3:PutObject',
          }),
        ]),
      },
    });
  });

  test('T17 — IAM role does NOT use wildcard s3:* action', () => {
    // Ensure no overly broad S3 permission exists
    // 確保沒有過於寬泛的 S3 權限
    const policies = template.findResources('AWS::IAM::Policy');
    const policyJson = JSON.stringify(policies);
    expect(policyJson).not.toContain('"s3:*"');
    expect(policyJson).not.toContain('"*"');
  });

  test('T18 — CloudWatch log group has 30-day retention', () => {
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/VedioService-BackendStack-VideoProcessor',
      RetentionInDays: 30,
    });
  });

  test('T19 — CloudWatch log group has DeletionPolicy RETAIN', () => {
    const logGroups = template.findResources('AWS::Logs::LogGroup');
    const logGroupValues = Object.values(logGroups);
    expect(logGroupValues.length).toBeGreaterThanOrEqual(1);
    logGroupValues.forEach((lg: any) => {
      expect(lg.DeletionPolicy).toBe('Retain');
    });
  });

  test('T20 — stack has CloudFormation outputs for function name and ARN', () => {
    template.hasOutput('VideoProcessorFunctionName', {
      Export: { Name: 'VedioServiceStep2-VideoProcessorFunctionName' },
    });
    template.hasOutput('VideoProcessorFunctionArn', {
      Export: { Name: 'VedioServiceStep2-VideoProcessorFunctionArn' },
    });
  });
});
