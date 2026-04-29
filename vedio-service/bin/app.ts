#!/usr/bin/env node
// Phase 4 CDK App Entry Point — WebSocket + Multi-resolution (extended from Phase 3)
// 第四階段 CDK 應用程式進入點 — WebSocket + 多解析度（從第三階段擴充）
// Referenced policy: core-policies/cloud-cdk.md
// Referenced feature: feature-library/vedio-service-step4/feature-prompt.md

import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { StorageStack } from '../lib/storage-stack';
import { DataStack } from '../lib/data-stack';
import { BackendStack } from '../lib/backend-stack';
import { FrontendStack } from '../lib/frontend-stack';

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
  Phase: 'step4',
  Owner: 'backend-team',
  Environment: app.node.tryGetContext('env') ?? 'dev',
};

// StorageStack: S3 Source Bucket + S3 Public Bucket (Phase 1, unchanged)
// StorageStack：S3 來源桶 + S3 公開桶（第一階段，未異動）
const storageStack = new StorageStack(app, 'VedioService-StorageStack', {
  env,
  description: 'Phase 1 — S3 source bucket (lifecycle 1d) and public output bucket',
  tags,
});

// DataStack: SQS Queue + DLQ + DynamoDB videos table + Phase 4 connections table
// DataStack：SQS Queue + DLQ + DynamoDB videos table + 第四階段 connections table
const dataStack = new DataStack(app, 'VedioService-DataStack', {
  env,
  description: 'Phase 2/4 — SQS video queue + DLQ + DynamoDB videos table + connections table',
  tags,
});

// Wire S3 event notification: sourceBucket ObjectCreated → SQS videoQueue
// Must be called after both StorageStack and DataStack are instantiated.
// Placed in StorageStack to keep the BucketNotification resource there
// and avoid a CDK cross-stack circular dependency.
// 必須在 StorageStack 與 DataStack 建立後呼叫。
storageStack.wireEventNotification(dataStack.videoQueue);

// BackendStack: VideoProcessor Lambda + FFmpeg Layer + SQS event source + DynamoDB IAM
// Phase 3 additions: GetUploadUrl Lambda + API Gateway REST API
// Phase 4 additions: WebSocket API + ConnectLambda + DisconnectLambda + multi-resolution VideoProcessor
// BackendStack：VideoProcessor Lambda + FFmpeg Layer + SQS 事件來源 + DynamoDB IAM
// 第三階段新增：GetUploadUrl Lambda + API Gateway REST API
// 第四階段新增：WebSocket API + ConnectLambda + DisconnectLambda + 多解析度 VideoProcessor
// Depends on StorageStack (buckets) and DataStack (queue + table + connectionsTable)
// 依賴 StorageStack（Bucket）與 DataStack（Queue + Table + connectionsTable）
const backendStack = new BackendStack(app, 'VedioService-BackendStack', {
  env,
  description: 'Phase 4 — VideoProcessor Lambda + WebSocket API + multi-resolution transcoding',
  tags,
  sourceBucket: storageStack.sourceBucket,
  publicBucket: storageStack.publicBucket,
  videoQueue: dataStack.videoQueue,
  videosTable: dataStack.videosTable,
  connectionsTable: dataStack.connectionsTable,
});

// Deployment order:
//   StorageStack has no dependencies.
//   DataStack has no dependencies (DataStack does NOT reference StorageStack resources;
//     the wiring direction is StorageStack→DataStack via wireEventNotification).
//   BackendStack depends on DataStack (queue + table) and StorageStack (buckets).
//   FrontendStack has no cross-stack resource references — deployed independently.
// 部署順序說明：
//   StorageStack 無依賴。
//   DataStack 無依賴（DataStack 不引用 StorageStack 資源；
//     事件通知連結方向為 StorageStack→DataStack，不可反向 addDependency）。
//   BackendStack 依賴 DataStack 與 StorageStack。
//   FrontendStack 無跨 Stack 資源引用，獨立部署。
backendStack.addDependency(dataStack);

// FrontendStack: S3 frontend bucket + CloudFront OAC distribution + BucketDeployment
// Phase 3: hosts Vue SPA built output; no cross-stack resource dependency
// FrontendStack：S3 前端桶 + CloudFront OAC + BucketDeployment
// 第三階段：託管 Vue SPA 建置輸出；無跨 Stack 資源依賴
new FrontendStack(app, 'VedioService-FrontendStack', {
  env,
  description: 'Phase 3 — CloudFront + S3 frontend hosting for Vue SPA',
  tags,
});

app.synth();
