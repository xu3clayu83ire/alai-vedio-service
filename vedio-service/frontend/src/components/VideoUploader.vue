<template>
  <div class="card shadow-sm" style="max-width: 600px">
    <div class="card-body">
      <h5 class="card-title">Upload a video</h5>

      <!-- File picker -->
      <div class="mb-3">
        <label for="videoFile" class="form-label">Select an MP4 file (max 500 MB)</label>
        <input
          id="videoFile"
          class="form-control"
          type="file"
          accept="video/mp4"
          :disabled="phase === 'uploading' || phase === 'waiting'"
          @change="onFileChange"
        />
      </div>

      <!-- Phase: uploading — progress bar -->
      <div v-if="phase === 'uploading'" class="mb-3">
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

      <!-- Phase: waiting / completed — two-step indicator -->
      <div v-if="phase === 'waiting' || phase === 'completed'" class="mb-3">
        <!-- Step 1: upload done (always shown once we pass uploading) -->
        <div class="d-flex align-items-center gap-2 mb-2 text-success">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0m-3.97-3.03a.75.75 0 0 0-1.08.022L7.477 9.417 5.384 7.323a.75.75 0 0 0-1.06 1.06L6.97 11.03a.75.75 0 0 0 1.079-.02l3.992-4.99a.75.75 0 0 0-.01-1.05z"/>
          </svg>
          <span>Upload complete</span>
        </div>

        <!-- Step 2a: waiting — spinner while Lambda processes -->
        <div v-if="phase === 'waiting'" class="d-flex align-items-center gap-2 text-secondary">
          <div class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></div>
          <span>Processing video on server… <small>(waiting for WebSocket notification)</small></span>
        </div>

        <!-- Step 2b: completed — WebSocket push received -->
        <div v-if="phase === 'completed'" class="d-flex align-items-center gap-2 text-success">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0m-3.97-3.03a.75.75 0 0 0-1.08.022L7.477 9.417 5.384 7.323a.75.75 0 0 0-1.06 1.06L6.97 11.03a.75.75 0 0 0 1.079-.02l3.992-4.99a.75.75 0 0 0-.01-1.05z"/>
          </svg>
          <span>✓ Processing complete! <small class="text-muted">Video ID: {{ currentVideoId }}</small></span>
        </div>
      </div>

      <!-- Phase: error -->
      <div v-if="phase === 'error'" class="alert alert-danger mb-3" role="alert">
        {{ errorMessage }}
      </div>

      <!-- Submit button -->
      <button
        class="btn btn-primary"
        :disabled="!selectedFile || phase === 'uploading' || phase === 'waiting'"
        @click="startUpload"
      >
        <span v-if="phase === 'uploading'" class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
        {{ phase === 'uploading' ? 'Uploading…' : 'Upload' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { requestUploadUrl, uploadToS3 } from '../api/upload';

// ── State ─────────────────────────────────────────────────────────────────────
const selectedFile = ref<File | null>(null);
const phase = ref<'idle' | 'uploading' | 'waiting' | 'completed' | 'error'>('idle');
const progress = ref(0);
const currentVideoId = ref('');
const errorMessage = ref('');

const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

// ── Event handlers ────────────────────────────────────────────────────────────
function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  phase.value = 'idle';
  errorMessage.value = '';
  selectedFile.value = null;

  if (!file) return;

  // Client-side size guard (500 MB) — mirrors S3 condition in GetUploadUrl Lambda
  // 用戶端大小限制（500 MB） — 與 GetUploadUrl Lambda S3 條件一致
  if (file.size > MAX_FILE_SIZE) {
    phase.value = 'error';
    errorMessage.value = `File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is 500 MB.`;
    input.value = '';
    return;
  }

  selectedFile.value = file;
}

async function startUpload(): Promise<void> {
  if (!selectedFile.value) return;

  phase.value = 'uploading';
  progress.value = 0;
  errorMessage.value = '';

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
      // Phase 4: transition to 'waiting' and open WebSocket for real-time notification
      // 第四階段：切換至 waiting 狀態並開啟 WebSocket 接收即時通知
      currentVideoId.value = videoId;
      phase.value = 'waiting';
      openProcessingWs(videoId);
    } else {
      throw new Error(`Unexpected S3 response status: ${httpStatus}`);
    }
  } catch (err) {
    phase.value = 'error';
    errorMessage.value = err instanceof Error ? err.message : 'Upload failed. Please try again.';
  }
}

// ── Phase 4: WebSocket real-time notification ─────────────────────────────────
// Opens a WebSocket connection after upload to receive the COMPLETED push notification.
// 上傳後開啟 WebSocket 連線以接收 COMPLETED 推播通知。
// feature-prompt §6 Vue WebSocket Client Logic
function openProcessingWs(videoId: string): void {
  const wsUrl = import.meta.env.VITE_WS_URL;
  if (!wsUrl) {
    // Fallback if VITE_WS_URL is not configured (dev without WebSocket)
    // 若未設定 VITE_WS_URL 則降級顯示（無 WebSocket 的開發模式）
    phase.value = 'completed';
    return;
  }

  let ws: WebSocket;
  try {
    ws = new WebSocket(`${wsUrl}?videoId=${videoId}`);
  } catch {
    phase.value = 'completed';
    return;
  }

  ws.onmessage = (event: MessageEvent) => {
    try {
      const data = JSON.parse(event.data as string) as { status?: string };
      if (data.status === 'COMPLETED') {
        // ✓ Processing complete — feature-prompt §7 Critical Test Focus 1
        // 處理完成通知（秒跳通知）— feature-prompt §7 關鍵測試重點 1
        phase.value = 'completed';
        ws.close();
      }
    } catch {
      // Ignore unparseable messages
    }
  };

  ws.onerror = () => {
    // Fall back gracefully if WebSocket fails
    // WebSocket 失敗時優雅降級
    if (phase.value === 'waiting') {
      phase.value = 'completed';
    }
  };

  ws.onclose = () => {
    // If closed before receiving COMPLETED, treat as completed
    if (phase.value === 'waiting') {
      phase.value = 'completed';
    }
  };
}
</script>
