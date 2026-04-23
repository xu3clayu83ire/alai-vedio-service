<template>
  <div class="card shadow-sm" style="max-width: 600px">
    <div class="card-body">
      <h5 class="card-title">Upload a video</h5>

      <!-- File picker -->
      <div class="mb-3">
        <label for="videoFile" class="form-label">Select an MP4 file (max 500 MB)</label>
        <input
          id="videoFile"
          ref="fileInput"
          class="form-control"
          type="file"
          accept="video/mp4"
          :disabled="uploading"
          @change="onFileChange"
        />
      </div>

      <!-- Progress bar -->
      <div v-if="uploading" class="mb-3">
        <div class="progress">
          <div
            class="progress-bar progress-bar-striped progress-bar-animated"
            role="progressbar"
            :style="{ width: progress + '%' }"
            :aria-valuenow="progress"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            {{ progress }}%
          </div>
        </div>
      </div>

      <!-- Status / result -->
      <div v-if="status" :class="['alert', statusClass]" role="alert">
        {{ status }}
      </div>

      <!-- Submit button -->
      <button
        class="btn btn-primary"
        :disabled="!selectedFile || uploading"
        @click="startUpload"
      >
        <span v-if="uploading" class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
        {{ uploading ? 'Uploading…' : 'Upload' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { requestUploadUrl, uploadToS3 } from '../api/upload';

// ── State ─────────────────────────────────────────────────────────────────────
const selectedFile = ref<File | null>(null);
const uploading = ref(false);
const progress = ref(0);
const status = ref('');
const statusClass = ref('alert-info');

const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

// ── Event handlers ────────────────────────────────────────────────────────────
function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  status.value = '';
  selectedFile.value = null;

  if (!file) return;

  // Client-side size guard (500 MB) — mirrors S3 condition in GetUploadUrl Lambda
  // 用戶端大小限制（500 MB） — 與 GetUploadUrl Lambda S3 條件一致
  if (file.size > MAX_FILE_SIZE) {
    statusClass.value = 'alert-danger';
    status.value = `File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is 500 MB.`;
    input.value = '';
    return;
  }

  selectedFile.value = file;
}

async function startUpload(): Promise<void> {
  if (!selectedFile.value) return;

  uploading.value = true;
  progress.value = 0;
  status.value = '';

  try {
    // Step 1: Get pre-signed POST URL from API Gateway → GetUploadUrl Lambda
    // 步驟 1：從 API Gateway → GetUploadUrl Lambda 取得預簽名 POST URL
    const { uploadUrl, fields, videoId } = await requestUploadUrl(
      selectedFile.value.name,
    );

    // Step 2: POST directly to S3 (no credentials in browser; signed by Lambda)
    // 步驟 2：直接 POST 至 S3（瀏覽器不持有憑證；由 Lambda 簽名）
    const httpStatus = await uploadToS3(
      uploadUrl,
      fields,
      selectedFile.value,
      (pct) => {
        progress.value = pct;
      },
    );

    // S3 pre-signed POST returns 204 No Content on success
    // S3 預簽名 POST 成功時回傳 204 No Content
    if (httpStatus === 204 || httpStatus === 200) {
      statusClass.value = 'alert-success';
      status.value = `Upload complete! Video ID: ${videoId}`;
    } else {
      throw new Error(`Unexpected S3 response status: ${httpStatus}`);
    }
  } catch (err) {
    statusClass.value = 'alert-danger';
    status.value = err instanceof Error ? err.message : 'Upload failed. Please try again.';
  } finally {
    uploading.value = false;
  }
}
</script>
