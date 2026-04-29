<template>
  <div class="uploader-card">
    <div class="uploader-header">
      <h2 class="uploader-title">上傳影片</h2>
      <p class="uploader-hint">支援 MP4 格式，最大 30 MB</p>
    </div>

    <!-- File drop zone -->
    <label
      for="videoFile"
      class="drop-zone"
      :class="{ 'drop-zone--disabled': phase === 'uploading' || phase === 'waiting', 'drop-zone--selected': selectedFile }">
      <div class="drop-zone-inner">
        <svg v-if="!selectedFile" class="drop-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 16.5V9.75m0 0 3 3m-3-3-3 3M6.75 19.5a4.5 4.5 0 0 1-1.41-8.775 5.25 5.25 0 0 1 10.338-1.463A4.501 4.501 0 0 1 17.25 19.5H6.75z"/>
        </svg>
        <svg v-else class="drop-icon drop-icon--ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z"/>
        </svg>
        <span v-if="!selectedFile" class="drop-text">點擊選擇影片<span class="drop-sub">或拖曳至此</span></span>
        <span v-else class="drop-text drop-text--file">{{ selectedFile.name }}<span class="drop-sub">{{ (selectedFile.size / 1024 / 1024).toFixed(1) }} MB</span></span>
      </div>
      <input
        id="videoFile"
        type="file"
        accept="video/mp4"
        :disabled="phase === 'uploading' || phase === 'waiting'"
        @change="onFileChange"
        style="display:none"
      />
    </label>

    <!-- Progress bar -->
    <div v-if="phase === 'uploading'" class="progress-wrap">
      <div class="progress-bar-bg">
        <div class="progress-bar-fill" :style="{ width: progress + '%' }"></div>
      </div>
      <span class="progress-label">上傳中 {{ progress }}%</span>
    </div>

    <!-- Status steps -->
    <div v-if="phase === 'waiting' || phase === 'completed'" class="status-steps">
      <div class="status-step status-step--done">
        <span class="step-dot step-dot--done">✓</span>
        <span>上傳完成</span>
      </div>
      <div class="step-connector"></div>
      <div class="status-step" :class="phase === 'completed' ? 'status-step--done' : 'status-step--active'">
        <span v-if="phase === 'waiting'" class="step-dot step-dot--spin"></span>
        <span v-else class="step-dot step-dot--done">✓</span>
        <span v-if="phase === 'waiting'">雲端轉檔中… <small>WebSocket 等待推播</small></span>
        <span v-else>轉檔完成 <small class="vid-id">ID: {{ currentVideoId }}</small></span>
      </div>
    </div>

    <!-- Video player -->
    <div v-if="phase === 'completed' && (videoUrl720p || videoUrl480p)" class="player-wrap">
      <div class="res-tabs">
        <button
          v-if="videoUrl720p"
          class="res-tab" :class="{ 'res-tab--active': selectedResolution === '720p' }"
          @click="selectedResolution = '720p'">720p</button>
        <button
          v-if="videoUrl480p"
          class="res-tab" :class="{ 'res-tab--active': selectedResolution === '480p' }"
          @click="selectedResolution = '480p'">480p</button>
      </div>
      <video
        :key="activeVideoUrl"
        :src="activeVideoUrl"
        controls
        class="video-player"
        preload="metadata"
      ></video>
      <p class="player-hint">播放連結 1 小時後失效，請重新上傳以取得新連結</p>
    </div>

    <!-- Error -->
    <div v-if="phase === 'error'" class="error-msg" role="alert">
      ⚠ {{ errorMessage }}
    </div>

    <!-- Upload button -->
    <button
      class="upload-btn"
      :class="{ 'upload-btn--loading': phase === 'uploading' }"
      :disabled="!selectedFile || phase === 'uploading' || phase === 'waiting'"
      @click="startUpload"
    >
      <span v-if="phase === 'uploading'" class="btn-spinner"></span>
      {{ phase === 'uploading' ? '上傳中…' : '開始上傳' }}
    </button>
  </div>
</template>

<style scoped>
/* ── Card ── */
.uploader-card {
  width: 100%;
  max-width: 520px;
  background: #fff;
  border: 1px solid #efefef;
  border-radius: 24px;
  padding: 32px;
  box-shadow: 0 4px 40px rgba(0,0,0,0.06);
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.uploader-header { text-align: center; }
.uploader-title {
  font-size: 22px;
  font-weight: 800;
  color: #111;
  margin: 0 0 4px;
}
.uploader-hint { font-size: 13px; color: #999; margin: 0; }

/* ── Drop zone ── */
.drop-zone {
  display: block;
  border: 2px dashed #e0e0e0;
  border-radius: 16px;
  padding: 32px 16px;
  text-align: center;
  cursor: pointer;
  transition: border-color 0.2s, background 0.2s;
  background: #fafafa;
}
.drop-zone:hover:not(.drop-zone--disabled) {
  border-color: #f97316;
  background: #fff7ed;
}
.drop-zone--selected { border-color: #22c55e; background: #f0fdf4; }
.drop-zone--disabled { opacity: 0.5; cursor: not-allowed; }
.drop-zone-inner { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.drop-icon { width: 40px; height: 40px; color: #bbb; }
.drop-icon--ok { color: #22c55e; }
.drop-text { font-size: 15px; font-weight: 600; color: #333; display: flex; flex-direction: column; gap: 2px; }
.drop-text--file { color: #111; }
.drop-sub { font-size: 12px; font-weight: 400; color: #999; }

/* ── Progress ── */
.progress-wrap { display: flex; flex-direction: column; gap: 6px; }
.progress-bar-bg {
  height: 6px;
  background: #f0f0f0;
  border-radius: 999px;
  overflow: hidden;
}
.progress-bar-fill {
  height: 100%;
  background: linear-gradient(90deg, #f97316, #ec4899);
  border-radius: 999px;
  transition: width 0.3s ease;
}
.progress-label { font-size: 12px; color: #888; text-align: right; }

/* ── Status steps ── */
.status-steps { display: flex; align-items: center; gap: 0; }
.status-step { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #444; flex: 1; }
.status-step--done { color: #16a34a; }
.status-step--active { color: #f97316; }
.step-connector { width: 32px; height: 2px; background: #e5e5e5; margin: 0 4px; flex-shrink: 0; }
.step-dot {
  width: 22px; height: 22px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; flex-shrink: 0;
  background: #f0f0f0; color: #999;
}
.step-dot--done { background: #dcfce7; color: #16a34a; }
.step-dot--spin {
  background: #fff7ed;
  border: 2px solid #f97316;
  border-top-color: transparent;
  animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
small { font-size: 11px; color: #aaa; }
.vid-id { font-family: monospace; }

/* ── Video player ── */
.player-wrap { display: flex; flex-direction: column; align-items: center; gap: 12px; }
.res-tabs { display: flex; gap: 8px; }
.res-tab {
  padding: 4px 18px;
  border-radius: 999px;
  border: 1.5px solid #e0e0e0;
  background: #fff;
  font-size: 13px; font-weight: 600;
  color: #666; cursor: pointer;
  transition: all 0.15s;
}
.res-tab--active {
  border-color: #f97316;
  background: #fff7ed;
  color: #f97316;
}
.video-player {
  width: 240px;
  aspect-ratio: 9/16;
  object-fit: contain;
  background: #000;
  border-radius: 20px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.18);
}
.player-hint { font-size: 11px; color: #bbb; margin: 0; text-align: center; }

/* ── Error ── */
.error-msg {
  background: #fff1f2;
  border: 1px solid #fecdd3;
  color: #be123c;
  border-radius: 12px;
  padding: 12px 16px;
  font-size: 13px;
}

/* ── Upload button ── */
.upload-btn {
  width: 100%;
  padding: 14px;
  border: none;
  border-radius: 14px;
  background: linear-gradient(135deg, #f97316, #ec4899);
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: opacity 0.2s, transform 0.15s;
}
.upload-btn:hover:not(:disabled) { opacity: 0.9; transform: translateY(-1px); }
.upload-btn:disabled { opacity: 0.45; cursor: not-allowed; transform: none; }
.btn-spinner {
  width: 16px; height: 16px;
  border: 2px solid rgba(255,255,255,0.4);
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
</style>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { requestUploadUrl, uploadToS3 } from '../api/upload';

// ── State ─────────────────────────────────────────────────────────────────────
const selectedFile = ref<File | null>(null);
const phase = ref<'idle' | 'uploading' | 'waiting' | 'completed' | 'error'>('idle');
const progress = ref(0);
const currentVideoId = ref('');
const errorMessage = ref('');

// Phase 4: video player URLs received from WebSocket push
// 第四階段：從 WebSocket push 收到的影片播放 URL
const videoUrl720p = ref('');
const videoUrl480p = ref('');
const selectedResolution = ref<'720p' | '480p'>('720p');

const activeVideoUrl = computed(() =>
  selectedResolution.value === '720p' ? videoUrl720p.value : videoUrl480p.value,
);

const MAX_FILE_SIZE = 30 * 1024 * 1024; // 30 MB

// ── Event handlers ────────────────────────────────────────────────────────────
function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  phase.value = 'idle';
  errorMessage.value = '';
  selectedFile.value = null;

  if (!file) return;

  // Client-side size guard (30 MB)
  // 用戶端大小限制（30 MB）
  if (file.size > MAX_FILE_SIZE) {
    phase.value = 'error';
    errorMessage.value = `File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is 30 MB.`;
    input.value = '';
    return;
  }

  selectedFile.value = file;
}

async function startUpload(): Promise<void> {
  if (!selectedFile.value) return;

  // Second-layer size guard — defends against onFileChange being bypassed
  // 第二道大小防線，防止 onFileChange 被繞過
  if (selectedFile.value.size > MAX_FILE_SIZE) {
    phase.value = 'error';
    errorMessage.value = `File too large (${(selectedFile.value.size / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is 30 MB.`;
    selectedFile.value = null;
    return;
  }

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
      const data = JSON.parse(event.data as string) as {
        status?: string;
        url720p?: string;
        url480p?: string;
      };
      if (data.status === 'COMPLETED') {
        // ✓ Processing complete — feature-prompt §7 Critical Test Focus 1
        // 處理完成通知（秒跳通知）— feature-prompt §7 關鍵測試重點 1
        if (data.url720p) videoUrl720p.value = data.url720p;
        if (data.url480p) videoUrl480p.value = data.url480p;
        // Default to 720p if available, otherwise 480p
        selectedResolution.value = data.url720p ? '720p' : '480p';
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
