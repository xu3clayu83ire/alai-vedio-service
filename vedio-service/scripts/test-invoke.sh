#!/usr/bin/env bash
# scripts/test-invoke.sh
# Manual test script for Phase 1 — VideoProcessor Lambda
# 第一階段手動測試腳本 — VideoProcessor Lambda
#
# Usage:
#   ./scripts/test-invoke.sh <s3-key> [source-bucket]
#
# Example:
#   ./scripts/test-invoke.sh uploads/test-video.mp4
#
# Prerequisites:
#   - AWS CLI configured with permissions to invoke Lambda and access S3
#   - Stack deployed: cdk deploy --all
#   - A .mp4 file already uploaded to the Source Bucket

set -euo pipefail

S3_KEY="${1:-}"
STACK_NAME="BackendStack"
STORAGE_STACK_NAME="StorageStack"

if [[ -z "$S3_KEY" ]]; then
  echo "Usage: $0 <s3-key> [source-bucket]"
  echo "Example: $0 uploads/test-video.mp4"
  exit 1
fi

# Resolve function name from CloudFormation output
# 從 CloudFormation output 解析函式名稱
FUNCTION_NAME=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" \
  --query "Stacks[0].Outputs[?OutputKey=='VideoProcessorFunctionName'].OutputValue" \
  --output text)

if [[ -z "$FUNCTION_NAME" ]]; then
  echo "ERROR: Could not resolve VideoProcessor function name from stack '$STACK_NAME'."
  echo "       Ensure 'cdk deploy BackendStack' has completed successfully."
  exit 1
fi

# Resolve source bucket name (optional override via second argument)
# 解析來源桶名稱（可透過第二個引數覆蓋）
SOURCE_BUCKET="${2:-}"
if [[ -z "$SOURCE_BUCKET" ]]; then
  SOURCE_BUCKET=$(aws cloudformation describe-stacks \
    --stack-name "$STORAGE_STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='SourceBucketName'].OutputValue" \
    --output text)
fi

if [[ -z "$SOURCE_BUCKET" ]]; then
  echo "ERROR: Could not resolve source bucket from stack '$STORAGE_STACK_NAME'."
  exit 1
fi

PAYLOAD=$(printf '{"s3Key":"%s","s3Bucket":"%s"}' "$S3_KEY" "$SOURCE_BUCKET")
RESPONSE_FILE="/tmp/lambda-response-$(date +%s).json"

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  VideoProcessor Lambda — Phase 1 Test Invoke"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Function : $FUNCTION_NAME"
echo "  Bucket   : $SOURCE_BUCKET"
echo "  S3 Key   : $S3_KEY"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# Invoke Lambda synchronously (RequestResponse)
# 同步呼叫 Lambda（RequestResponse）
aws lambda invoke \
  --function-name "$FUNCTION_NAME" \
  --invocation-type RequestResponse \
  --payload "$PAYLOAD" \
  --cli-binary-format raw-in-base64-out \
  "$RESPONSE_FILE"

echo ""
echo "Response:"
cat "$RESPONSE_FILE"
echo ""

# Check for FunctionError in response
# 檢查回應中是否有 FunctionError
if grep -q '"errorMessage"' "$RESPONSE_FILE"; then
  echo "❌  Lambda returned an error. Check CloudWatch logs:"
  echo "   aws logs tail /aws/lambda/VideoProcessor --follow"
  exit 1
else
  echo "✅  Invocation succeeded."
  echo ""

  # Resolve public bucket and confirm thumbnail exists
  # 解析公開桶並確認縮圖存在
  PUBLIC_BUCKET=$(aws cloudformation describe-stacks \
    --stack-name "$STORAGE_STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='PublicBucketName'].OutputValue" \
    --output text)

  VIDEO_ID=$(basename "$S3_KEY" .mp4)
  THUMB_KEY="thumbnails/${VIDEO_ID}.jpg"

  echo "Verifying thumbnail in public bucket..."
  if aws s3api head-object --bucket "$PUBLIC_BUCKET" --key "$THUMB_KEY" > /dev/null 2>&1; then
    echo "✅  Thumbnail found: s3://$PUBLIC_BUCKET/$THUMB_KEY"
  else
    echo "⚠️  Thumbnail NOT found at s3://$PUBLIC_BUCKET/$THUMB_KEY"
    echo "   Check CloudWatch logs for details."
  fi
fi

echo ""
echo "CloudWatch logs:"
echo "  aws logs tail /aws/lambda/VideoProcessor --follow"
