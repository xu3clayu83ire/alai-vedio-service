// FrontendStack — Phase 3: Static Frontend Hosting + CloudFront CDN
// 第三階段前端層：靜態前端託管 + CloudFront CDN
//
// Resources created:
//   - S3 Bucket (frontendBucket): private; hosts the built Vue SPA
//   - CloudFront Distribution (OAC): serves Vue SPA via HTTPS globally
//   - BucketDeployment: syncs frontend/dist to frontendBucket on cdk deploy
//
// Deploy prerequisite:
//   Run `cd frontend && npm install && npm run build` before `cdk deploy`
//   cdk deploy 前需先在 frontend/ 目錄執行 npm install && npm run build
//
// Referenced policy: core-policies/cloud-cdk.md §3.1–3.3
// Referenced feature: feature-library/vedio-service-step3/feature-prompt.md §6

import * as cdk from 'aws-cdk-lib';
import {
  aws_s3 as s3,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_s3_deployment as s3deploy,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as path from 'path';

export interface FrontendStackProps extends cdk.StackProps {}

export class FrontendStack extends cdk.Stack {
  // Expose distribution for CORS wiring in StorageStack and BackendStack
  // 對外暴露 Distribution，供 StorageStack/BackendStack 設定 CORS
  public readonly frontendBucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props?: FrontendStackProps) {
    super(scope, id, props);

    // ── Frontend S3 Bucket ────────────────────────────────────────────────────
    // Private bucket; ALL access must go through CloudFront OAC.
    // 私有桶；所有存取必須透過 CloudFront OAC。
    // DESTROY + autoDeleteObjects: SPA is always rebuilt from source; no need to retain.
    // 使用 DESTROY 政策：SPA 始終從原始碼重建，不需要保留舊版本。
    this.frontendBucket = new s3.Bucket(this, 'FrontendBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // DESTROY acceptable for frontend static assets — easily redeployed
      // 前端靜態資產使用 DESTROY 政策 — 可輕易重新部署
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ── CloudFront Distribution (OAC) ─────────────────────────────────────────
    // S3BucketOrigin.withOriginAccessControl auto-creates the OAC resource and
    // wires the bucket policy — modern replacement for legacy OAI.
    // S3BucketOrigin.withOriginAccessControl 自動建立 OAC 資源並設定 Bucket Policy，
    // 為傳統 OAI 的現代替代方案。
    this.distribution = new cloudfront.Distribution(
      this,
      'FrontendDistribution',
      {
        defaultBehavior: {
          // OAC: CloudFront authenticates with S3 using sigv4 — no public S3 URL needed
          // OAC：CloudFront 使用 SigV4 向 S3 進行身份驗證，無需公開 S3 URL
          origin: origins.S3BucketOrigin.withOriginAccessControl(
            this.frontendBucket,
          ),
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          // CACHING_DISABLED for the SPA entry point; versioned assets use hashed URLs
          // SPA 入口點不快取；版本化靜態資源使用帶 hash 的 URL
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        },
        // Serve index.html for the root URL
        // 根路徑提供 index.html
        defaultRootObject: 'index.html',
        // SPA routing: redirect all 404s to index.html so Vue Router handles the path
        // SPA 路由：將所有 404 重導至 index.html，由 Vue Router 處理路徑
        errorResponses: [
          {
            httpStatus: 404,
            responseHttpStatus: 200,
            responsePagePath: '/index.html',
          },
        ],
      },
    );

    // ── BucketDeployment: sync frontend/dist → frontendBucket ─────────────────
    // Runs on every `cdk deploy`; invalidates CloudFront cache automatically.
    // 每次 cdk deploy 時執行；自動使 CloudFront 快取失效。
    // PREREQUISITE: `cd frontend && npm install && npm run build` must be run first.
    // 前置條件：必須先在 frontend/ 目錄執行 npm install && npm run build。
    new s3deploy.BucketDeployment(this, 'DeployFrontend', {
      sources: [
        s3deploy.Source.asset(path.join(__dirname, '../frontend/dist')),
      ],
      destinationBucket: this.frontendBucket,
      // Invalidate all CloudFront paths after deployment
      // 部署後使所有 CloudFront 路徑失效
      distribution: this.distribution,
      distributionPaths: ['/*'],
    });

    // ── CloudFormation Outputs ─────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'CloudFrontUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
      description: 'CloudFront URL — open in browser to access the Vue frontend',
      exportName: 'VedioServiceStep3-CloudFrontUrl',
    });

    new cdk.CfnOutput(this, 'FrontendBucketName', {
      value: this.frontendBucket.bucketName,
      description:
        'Frontend S3 bucket (hosts the Vue SPA build output from frontend/dist)',
      exportName: 'VedioServiceStep3-FrontendBucketName',
    });

    new cdk.CfnOutput(this, 'CloudFrontDistributionId', {
      value: this.distribution.distributionId,
      description: 'CloudFront Distribution ID — for manual cache invalidation',
      exportName: 'VedioServiceStep3-CloudFrontDistributionId',
    });
  }
}
