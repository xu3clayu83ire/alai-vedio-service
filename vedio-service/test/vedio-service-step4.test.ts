// CDK Assertion Unit Tests — Phase 4: WebSocket + Multi-resolution
// CDK 斷言單元測試 — 第四階段：WebSocket + 多解析度轉檔
//
// Tests verify:
//   T01      connectionsTable exists in DataStack
//   T02      connectionsTable has TTL attribute
//   T03      connectionsTable has GSI VideoIdIndex on videoId
//   T04      WebSocket API exists (WEBSOCKET protocol)
//   T05      WebSocket stage with name "prod"
//   T06      $connect route exists
//   T07      $disconnect route exists
//   T08      ConnectLambda exists (Node.js 18.x)
//   T09      DisconnectLambda exists (Node.js 18.x)
//   T10      VideoProcessor Lambda has ephemeral storage 2048 MB
//   T11      VideoProcessor Lambda has CONNECTIONS_TABLE env var
//   T12      VideoProcessor Lambda has WS_ENDPOINT env var (from stage callbackUrl)
//   T13      ConnectLambda IAM has dynamodb:PutItem on connectionsTable
//   T14      DisconnectLambda IAM has dynamodb:DeleteItem on connectionsTable
//   T15      VideoProcessor IAM has execute-api:ManageConnections
//
// Referenced policy: core-policies/cloud-cdk.md §4.2 (Unit Tests)
// Referenced feature: feature-library/vedio-service-step4/feature-prompt.md §4, §6, §7

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { StorageStack } from '../lib/storage-stack';
import { DataStack } from '../lib/data-stack';
import { BackendStack } from '../lib/backend-stack';

// ── Build stacks for Phase 4 assertions ──────────────────────────────────────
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

    return {
        dataTemplate: Template.fromStack(dataStack),
        backendTemplate: Template.fromStack(backendStack),
    };
}

// ── T01–T03: DataStack — connections table ────────────────────────────────────
describe('DataStack — connections table', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().dataTemplate;
    });

    test('T01 — connectionsTable exists with connectionId as PK', () => {
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            KeySchema: Match.arrayWith([
                Match.objectLike({ AttributeName: 'connectionId', KeyType: 'HASH' }),
            ]),
        });
    });

    test('T02 — connectionsTable has TTL attribute set to "ttl"', () => {
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            TimeToLiveSpecification: {
                AttributeName: 'ttl',
                Enabled: true,
            },
        });
    });

    test('T03 — connectionsTable has GSI VideoIdIndex on videoId', () => {
        template.hasResourceProperties('AWS::DynamoDB::Table', {
            GlobalSecondaryIndexes: Match.arrayWith([
                Match.objectLike({
                    IndexName: 'VideoIdIndex',
                    KeySchema: Match.arrayWith([
                        Match.objectLike({ AttributeName: 'videoId', KeyType: 'HASH' }),
                    ]),
                }),
            ]),
        });
    });
});

// ── T04–T07: BackendStack — WebSocket API ─────────────────────────────────────
describe('BackendStack — WebSocket API', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().backendTemplate;
    });

    test('T04 — WebSocket API exists with WEBSOCKET protocol', () => {
        template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
            ProtocolType: 'WEBSOCKET',
        });
    });

    test('T05 — WebSocket stage has name "prod"', () => {
        template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
            StageName: 'prod',
        });
    });

    test('T06 — $connect route exists', () => {
        template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
            RouteKey: '$connect',
        });
    });

    test('T07 — $disconnect route exists', () => {
        template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
            RouteKey: '$disconnect',
        });
    });
});

// ── T08–T12: BackendStack — Lambda functions ──────────────────────────────────
describe('BackendStack — Connect/Disconnect/VideoProcessor Lambdas', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().backendTemplate;
    });

    test('T08 — ConnectLambda exists with Node.js 18.x runtime', () => {
        // ConnectLambda entry path contains "connect/index"
        template.hasResourceProperties('AWS::Lambda::Function', {
            Runtime: 'nodejs18.x',
            Description: Match.stringLikeRegexp('ConnectLambda'),
        });
    });

    test('T09 — DisconnectLambda exists with Node.js 18.x runtime', () => {
        template.hasResourceProperties('AWS::Lambda::Function', {
            Runtime: 'nodejs18.x',
            Description: Match.stringLikeRegexp('DisconnectLambda'),
        });
    });

    test('T10 — VideoProcessor Lambda has ephemeral storage 2048 MiB', () => {
        // 2048 MiB = 2048 * 1024 * 1024 = 2147483648 bytes
        // CDK Size.mebibytes(2048) sets EphemeralStorage.Size in MB (2048)
        template.hasResourceProperties('AWS::Lambda::Function', {
            Description: Match.stringLikeRegexp('VideoProcessor'),
            EphemeralStorage: {
                Size: 2048,
            },
        });
    });

    test('T11 — VideoProcessor Lambda has CONNECTIONS_TABLE env var', () => {
        template.hasResourceProperties('AWS::Lambda::Function', {
            Description: Match.stringLikeRegexp('VideoProcessor'),
            Environment: {
                Variables: Match.objectLike({
                    CONNECTIONS_TABLE: Match.anyValue(),
                }),
            },
        });
    });

    test('T12 — VideoProcessor Lambda has WS_ENDPOINT env var', () => {
        template.hasResourceProperties('AWS::Lambda::Function', {
            Description: Match.stringLikeRegexp('VideoProcessor'),
            Environment: {
                Variables: Match.objectLike({
                    WS_ENDPOINT: Match.anyValue(),
                }),
            },
        });
    });
});

// ── T13–T15: BackendStack — IAM permissions ───────────────────────────────────
describe('BackendStack — Phase 4 IAM permissions', () => {
    let template: Template;

    beforeAll(() => {
        template = buildStacks().backendTemplate;
    });

    test('T13 — ConnectLambda IAM allows dynamodb:PutItem', () => {
        template.hasResourceProperties('AWS::IAM::Policy', {
            PolicyDocument: {
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Effect: 'Allow',
                        Action: 'dynamodb:PutItem',
                    }),
                ]),
            },
        });
    });

    test('T14 — DisconnectLambda IAM allows dynamodb:DeleteItem', () => {
        template.hasResourceProperties('AWS::IAM::Policy', {
            PolicyDocument: {
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Effect: 'Allow',
                        Action: 'dynamodb:DeleteItem',
                    }),
                ]),
            },
        });
    });

    test('T15 — VideoProcessor IAM allows execute-api:ManageConnections', () => {
        template.hasResourceProperties('AWS::IAM::Policy', {
            PolicyDocument: {
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Effect: 'Allow',
                        Action: 'execute-api:ManageConnections',
                    }),
                ]),
            },
        });
    });
});
