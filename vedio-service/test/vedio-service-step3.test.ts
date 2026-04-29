// vedio-service-step3.test.ts — Phase 3 CDK Assertion Tests
// 第三階段 CDK 斷言測試
//
// Tests verify:
//   T01–T03  FrontendStack S3 bucket (private, encrypted)
//   T04–T07  CloudFront distribution (rootObject, 404→200, https redirect)
//   T08      Source bucket CORS (POST method present)
//   T09–T10  API Gateway RestApi + /upload-url GET method
//   T11–T14  GetUploadUrl Lambda (runtime, memory, timeout, env var)
//   T15      GetUploadUrl Lambda IAM: s3:PutObject on uploads/*
//
// Referenced policy: core-policies/cloud-cdk.md §3.1–3.3
// Referenced feature: feature-library/vedio-service-step3/feature-prompt.md §4, §5, §6

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { StorageStack } from '../lib/storage-stack';
import { DataStack } from '../lib/data-stack';
import { BackendStack } from '../lib/backend-stack';
import { FrontendStack } from '../lib/frontend-stack';

// ── Build all stacks (same pattern as step1/step2 tests) ─────────────────────
function buildStacks() {
  const app = new cdk.App();

  const storageStack = new StorageStack(app, 'VedioService-StorageStack');
  const dataStack = new DataStack(app, 'VedioService-DataStack');
  storageStack.wireEventNotification(dataStack.videoQueue);

  const backendStack = new BackendStack(app, 'VedioService-BackendStack', {
    sourceBucket: storageStack.sourceBucket,
    publicBucket: storageStack.publicBucket,
    videoQueue: dataStack.videoQueue,
    videosTable: dataStack.videosTable,
    connectionsTable: dataStack.connectionsTable,
  });

  const frontendStack = new FrontendStack(app, 'VedioService-FrontendStack');

  return { storageStack, dataStack, backendStack, frontendStack };
}

// ── T01–T03: FrontendStack S3 Bucket ─────────────────────────────────────────
describe('FrontendStack — S3 Bucket', () => {
  let template: Template;

  beforeAll(() => {
    const { frontendStack } = buildStacks();
    template = Template.fromStack(frontendStack);
  });

  // T01: FrontendStack contains at least 1 S3 bucket
  // T01：FrontendStack 至少包含 1 個 S3 Bucket
  it('T01: has one S3 Bucket', () => {
    template.resourceCountIs('AWS::S3::Bucket', 1);
  });

  // T02: Frontend bucket blocks all public access
  // T02：前端 Bucket 封鎖所有公開存取
  it('T02: frontend bucket blocks all public access', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  // T03: Frontend bucket uses S3-managed encryption
  // T03：前端 Bucket 使用 S3 受管加密
  it('T03: frontend bucket uses S3-managed encryption', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: 'AES256',
            },
          },
        ],
      },
    });
  });
});

// ── T04–T07: CloudFront Distribution ─────────────────────────────────────────
describe('FrontendStack — CloudFront Distribution', () => {
  let template: Template;

  beforeAll(() => {
    const { frontendStack } = buildStacks();
    template = Template.fromStack(frontendStack);
  });

  // T04: Distribution exists
  // T04：Distribution 存在
  it('T04: has a CloudFront Distribution', () => {
    template.resourceCountIs('AWS::CloudFront::Distribution', 1);
  });

  // T05: defaultRootObject is index.html
  // T05：defaultRootObject 為 index.html
  it('T05: defaultRootObject is index.html', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        DefaultRootObject: 'index.html',
      },
    });
  });

  // T06: 404 errors respond with 200 + /index.html (SPA routing)
  // T06：404 錯誤回應 200 + /index.html（SPA 路由）
  it('T06: 404 error page → 200 /index.html', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        CustomErrorResponses: Match.arrayWith([
          Match.objectLike({
            ErrorCode: 404,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
          }),
        ]),
      },
    });
  });

  // T07: viewer protocol policy redirects HTTP → HTTPS
  // T07：檢視器協定政策將 HTTP 重導至 HTTPS
  it('T07: viewer protocol policy is redirect-to-https', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        DefaultCacheBehavior: {
          ViewerProtocolPolicy: 'redirect-to-https',
        },
      },
    });
  });
});

// ── T08: Source Bucket CORS ───────────────────────────────────────────────────
describe('StorageStack — Source Bucket CORS', () => {
  let template: Template;

  beforeAll(() => {
    const { storageStack } = buildStacks();
    template = Template.fromStack(storageStack);
  });

  // T08: Source bucket CORS rule allows POST method
  // T08：來源 Bucket CORS 規則允許 POST 方法
  it('T08: source bucket CORS allows POST', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      CorsConfiguration: {
        CorsRules: Match.arrayWith([
          Match.objectLike({
            AllowedMethods: Match.arrayWith(['POST']),
            AllowedOrigins: ['*'],
          }),
        ]),
      },
    });
  });
});

// ── T09–T10: API Gateway ──────────────────────────────────────────────────────
describe('BackendStack — API Gateway', () => {
  let template: Template;

  beforeAll(() => {
    const { backendStack } = buildStacks();
    template = Template.fromStack(backendStack);
  });

  // T09: REST API exists
  // T09：REST API 存在
  it('T09: has a RestApi', () => {
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
  });

  // T10: /upload-url resource with GET method exists
  // T10：/upload-url 資源的 GET 方法存在
  it('T10: /upload-url has a GET method', () => {
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'GET',
    });
  });
});

// ── T11–T15: GetUploadUrl Lambda ──────────────────────────────────────────────
describe('BackendStack — GetUploadUrl Lambda', () => {
  let template: Template;

  beforeAll(() => {
    const { backendStack } = buildStacks();
    template = Template.fromStack(backendStack);
  });

  // T11: GetUploadUrl Lambda uses nodejs18.x runtime
  // T11：GetUploadUrl Lambda 使用 nodejs18.x 執行環境
  it('T11: GetUploadUrl Lambda uses nodejs18.x', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs18.x',
      Description: Match.stringLikeRegexp('GetUploadUrl'),
    });
  });

  // T12: GetUploadUrl Lambda has 256 MB memory
  // T12：GetUploadUrl Lambda 記憶體為 256 MB
  it('T12: GetUploadUrl Lambda has 256 MB memory', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      MemorySize: 256,
      Description: Match.stringLikeRegexp('GetUploadUrl'),
    });
  });

  // T13: GetUploadUrl Lambda has 10-second timeout
  // T13：GetUploadUrl Lambda 逾時為 10 秒
  it('T13: GetUploadUrl Lambda has 10s timeout', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 10,
      Description: Match.stringLikeRegexp('GetUploadUrl'),
    });
  });

  // T14: GetUploadUrl Lambda has SOURCE_BUCKET env var
  // T14：GetUploadUrl Lambda 包含 SOURCE_BUCKET 環境變數
  it('T14: GetUploadUrl Lambda has SOURCE_BUCKET env var', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Description: Match.stringLikeRegexp('GetUploadUrl'),
      Environment: {
        Variables: Match.objectLike({
          SOURCE_BUCKET: Match.anyValue(),
        }),
      },
    });
  });

  // T15: GetUploadUrl Lambda IAM policy grants s3:PutObject on uploads/*
  // T15：GetUploadUrl Lambda IAM 政策授予 uploads/* 的 s3:PutObject 權限
  // CDK synthesises the ARN as Fn::Join: ["", [<bucketArn>, "/uploads/*"]]
  // CDK 將 ARN 合成為 Fn::Join: ["", [<bucketArn>, "/uploads/*"]]
  it('T15: GetUploadUrl Lambda role allows s3:PutObject on uploads/*', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 's3:PutObject',
            Effect: 'Allow',
            Sid: 'PresignUploadsPutObject',
            // Match the Fn::Join array; the inner array must contain "/uploads/*"
            // 匹配 Fn::Join 陣列；內層陣列必須包含 "/uploads/*"
            Resource: {
              'Fn::Join': Match.arrayWith([
                Match.arrayWith(['/uploads/*']),
              ]),
            },
          }),
        ]),
      },
    });
  });
});
