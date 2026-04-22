#!/usr/bin/env node
// Phase 1 MVP CDK App Entry Point
// 第一階段 MVP CDK 應用程式進入點
// Referenced policy: core-policies/cloud-cdk.md
// Referenced feature: feature-library/vedio-service-step1/feature-prompt.md

import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { StorageStack } from '../lib/storage-stack';
import { BackendStack } from '../lib/backend-stack';

const app = new cdk.App();

// Environment: allow override via CDK context or fall back to account/region from environment
// 環境設定：可透過 CDK context 覆寫，否則使用目前帳號/區域
const env: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? 'ap-northeast-1',
};

// Standard tags applied to all resources per cloud-cdk.md §4.1
// 依 cloud-cdk.md §4.1 標準化標籤
const tags: Record<string, string> = {
  Project: 'vedio-service',
  Phase: 'step1',
  Owner: 'backend-team',
  Environment: app.node.tryGetContext('env') ?? 'dev',
};

// StorageStack: S3 Source Bucket + S3 Public Bucket
// StorageStack：S3 來源桶 + S3 公開桶
const storageStack = new StorageStack(app, 'VedioService-StorageStack', {
  env,
  description: 'Phase 1 — S3 source bucket (lifecycle 1d) and public output bucket',
  tags,
});

// BackendStack: VideoProcessor Lambda + FFmpeg Lambda Layer
// BackendStack：VideoProcessor Lambda + FFmpeg Lambda Layer
// Depends on StorageStack for bucket references
// 依賴 StorageStack 的 Bucket 參照
const backendStack = new BackendStack(app, 'VedioService-BackendStack', {
  env,
  description: 'Phase 1 — VideoProcessor Lambda with FFmpeg Layer',
  tags,
  sourceBucket: storageStack.sourceBucket,
  publicBucket: storageStack.publicBucket,
});

// Declare explicit dependency so StorageStack deploys first
// 宣告明確相依性，確保 StorageStack 先部署
backendStack.addDependency(storageStack);

app.synth();
