# FFmpeg Lambda Layer — Build Instructions

## 目的 / Purpose

Place the FFmpeg static binary at `layers/ffmpeg/bin/ffmpeg`.
CDK will package this directory as a Lambda Layer ZIP automatically on `cdk deploy`.

The binary is mounted inside Lambda at: **`/opt/bin/ffmpeg`**

---

## 方法 A — 下載預編譯靜態 Binary / Option A: Pre-built Static Binary

> Recommended for CI/CD pipelines.

```bash
mkdir -p layers/ffmpeg/bin

# Download static build for Amazon Linux 2 x86_64
# Source: https://johnvansickle.com/ffmpeg/  — verify the SHA256 checksum
curl -L "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz" \
  -o /tmp/ffmpeg.tar.xz

# Extract only the ffmpeg binary
tar -xf /tmp/ffmpeg.tar.xz --wildcards --strip-components=1 \
  -C layers/ffmpeg/bin "*/ffmpeg"

chmod +x layers/ffmpeg/bin/ffmpeg

# Verify
layers/ffmpeg/bin/ffmpeg -version
```

---

## 方法 B — Docker 建置（精確匹配 Lambda 環境）/ Option B: Docker Build

```bash
mkdir -p layers/ffmpeg/bin

docker run --rm \
  -v "$(pwd)/layers/ffmpeg/bin:/output" \
  public.ecr.aws/lambda/nodejs:18 \
  bash -c "yum install -y ffmpeg && cp /usr/bin/ffmpeg /output/ffmpeg && chmod +x /output/ffmpeg"
```

---

## 驗證 / Verification

After deploying with `cdk deploy BackendStack`, invoke the Lambda with the
path-check event to verify the binary is accessible:

```bash
aws lambda invoke \
  --function-name $(aws cloudformation describe-stacks \
    --stack-name BackendStack \
    --query "Stacks[0].Outputs[?OutputKey=='VideoProcessorFunctionName'].OutputValue" \
    --output text) \
  --payload '{"s3Key":"__path_check__","s3Bucket":"__check__"}' \
  /tmp/response.json
cat /tmp/response.json
# Expected CloudWatch log: "event":"ffmpeg_missing" if binary absent,
# or "event":"validation_failed" (s3Key not .mp4) if binary present
```

---

## 重要注意事項 / Important Notes

- The binary **must** target `x86_64` (Amazon Linux 2). ARM binaries will fail.
- Do **not** commit the binary to Git. Add `layers/ffmpeg/bin/` to `.gitignore`.
- CDK packages the entire `layers/ffmpeg/` folder. Only `bin/ffmpeg` is needed inside it.
