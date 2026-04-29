<template>
  <div class="app-root">
    <!-- ── Hero ── -->
    <header class="hero">
      <div class="hero-inner">
        <div class="hero-label">Portfolio Project · AWS Serverless</div>
        <h1 class="hero-title">短影音<span class="gradient-text">上傳處理</span>平台</h1>
        <p class="hero-sub">上傳手機影片，全自動雲端轉檔輸出 720p / 480p，WebSocket 即時通知</p>

        <!-- Tech pills -->
        <div class="pill-row">
          <span class="pill">AWS CDK v2</span>
          <span class="pill">Lambda Node.js 22</span>
          <span class="pill">SQS + DLQ</span>
          <span class="pill">DynamoDB</span>
          <span class="pill">WebSocket API</span>
          <span class="pill">FFmpeg Layer</span>
          <span class="pill">CloudFront + S3</span>
          <span class="pill">Vue 3 + Vite</span>
        </div>
      </div>
    </header>

    <!-- ── Highlights ── -->
    <section class="highlights">
      <div class="highlights-inner">
        <div class="hl-card hl-card--clickable" @click="showEventDrivenModal = true">
          <div class="hl-icon">⚡</div>
          <div class="hl-title">Event-driven 架構</div>
          <div class="hl-desc">S3 → SQS → Lambda，完全無伺服器，自動削峰填谷與 DLQ 容錯</div>
          <div class="hl-more">了解更多 →</div>
        </div>
        <div class="hl-card hl-card--clickable" @click="showS3Modal = true">
          <div class="hl-icon">📤</div>
          <div class="hl-title">S3 直傳上傳</div>
          <div class="hl-desc">Pre-signed POST URL，瀏覽器直傳 S3，後端零 Binary 流量，節省成本</div>
          <div class="hl-more">了解更多 →</div>
        </div>
        <div class="hl-card hl-card--clickable" @click="showFfmpegModal = true">
          <div class="hl-icon">🎬</div>
          <div class="hl-title">FFmpeg 多解析度</div>
          <div class="hl-desc">單次解碼同時輸出 720p + 480p，scale=-2:720 保留直式長寬比</div>
          <div class="hl-more">了解更多 →</div>
        </div>
        <div class="hl-card hl-card--clickable" @click="showWsModal = true">
          <div class="hl-icon">🔔</div>
          <div class="hl-title">WebSocket 即時推播</div>
          <div class="hl-desc">API Gateway WebSocket v2，轉檔完成後 Lambda 主動推播瀏覽器</div>
          <div class="hl-more">了解更多 →</div>
        </div>
        <div class="hl-card hl-card--clickable" @click="showIamModal = true">
          <div class="hl-icon">🔒</div>
          <div class="hl-title">IAM 最小權限</div>
          <div class="hl-desc">S3 BLOCK_ALL + Pre-signed GET URL 播放，每條 Policy 限定 prefix</div>
          <div class="hl-more">了解更多 →</div>
        </div>
        <div class="hl-card hl-card--clickable" @click="showCdkModal = true">
          <div class="hl-icon">🏗️</div>
          <div class="hl-title">CDK 四層 Stack</div>
          <div class="hl-desc">Storage / Data / Backend / Frontend 獨立部署，各自 RemovalPolicy</div>
          <div class="hl-more">了解更多 →</div>
        </div>
      </div>
    </section>

    <!-- ── Upload area ── -->
    <main class="main-content">
      <VideoUploader />
    </main>

    <!-- ── Event-driven Modal ── -->
    <Teleport to="body">
      <div v-if="showEventDrivenModal" class="modal-backdrop" @click.self="showEventDrivenModal = false">
        <div class="modal-box" role="dialog" aria-modal="true">
          <button class="modal-close" @click="showEventDrivenModal = false" aria-label="關閉">✕</button>
          <div class="modal-header">
            <div class="modal-header-title">
              <span class="modal-icon">⚡</span>
              <h2 class="modal-title">Event-driven 架構</h2>
            </div>
            <p class="modal-subtitle">S3 → SQS → Lambda</p>
          </div>
          <div class="modal-body">
            <div class="modal-section">
              <h3>完全無伺服器</h3>
              <p>S3、SQS、Lambda 三個服務皆由 AWS 全託管，<strong>不需要管理任何主機、執行緒或程序</strong>。無流量時零費用，有流量時自動擴展，不需預留容量。</p>
            </div>
            <div class="modal-section">
              <h3>自動削峰填谷（SQS 緩衝）</h3>
              <p>100 個使用者同時上傳時，S3 事件會全部排進 SQS Queue。Lambda 依 BatchSize 設定平滑消化，<strong>不會瞬間啟動 100 個 FFmpeg 導致記憶體爆炸或費用爆衝</strong>。SQS 扮演緩衝水壩，把突發流量轉換成穩定的處理速率。</p>
            </div>
            <div class="modal-section">
              <h3>DLQ 容錯（失敗不丟失）</h3>
              <p>Lambda 處理失敗後，SQS 自動重試 N 次；超過次數的訊息移入 <strong>Dead Letter Queue（DLQ）</strong> 隔離保存。工程師可事後查看失敗原因、修復程式後重新投入，<strong>確保每一筆任務都有跡可查，不會靜默消失</strong>。</p>
            </div>
            <div class="modal-benefits">
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>高可用</strong>：任一元件異常不影響其他層，訊息在 Queue 中等待重試</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>高併發</strong>：Lambda 可水平擴展，SQS 控制並發上限避免下游過載</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>低成本</strong>：無流量時不產生計算費用，按實際呼叫次數計費</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>可觀測</strong>：DLQ 訊息數量是天然的錯誤率警報指標</span></div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ── S3 直傳上傳 Modal ── -->
    <Teleport to="body">
      <div v-if="showS3Modal" class="modal-backdrop" @click.self="showS3Modal = false">
        <div class="modal-box" role="dialog" aria-modal="true">
          <button class="modal-close" @click="showS3Modal = false" aria-label="關閉">✕</button>
          <div class="modal-header">
            <div class="modal-header-title">
              <span class="modal-icon">📤</span>
              <h2 class="modal-title">S3 直傳上傳</h2>
            </div>
            <p class="modal-subtitle">Pre-signed POST URL · 瀏覽器直傳</p>
          </div>
          <div class="modal-body">
            <div class="modal-section">
              <h3>後端零 Binary 流量</h3>
              <p>Lambda 不需要接收、緩衝或轉發任何影片二進位資料。Pre-signed URL 由後端簽發後，瀏覽器<strong>直接對 S3 上傳</strong>，整個傳輸路徑不經過應用伺服器，大幅降低後端記憶體與網路費用。</p>
            </div>
            <div class="modal-section">
              <h3>安全可控的上傳權限</h3>
              <p>每個 Pre-signed URL 有<strong>有效期限與條件限制</strong>（檔案大小、Content-Type），過期後自動失效，即使 URL 外洩也無法被濫用。S3 Bucket 本身維持 Block Public Access，不對外開放。</p>
            </div>
            <div class="modal-section">
              <h3>無限水平擴展</h3>
              <p>S3 可承受任意並發量的上傳，<strong>無需預留容量</strong>，千人同時上傳與單人上傳的架構成本幾乎相同。Lambda 只負責簽發 URL，不參與資料傳輸，完全無狀態。</p>
            </div>
            <div class="modal-benefits">
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>低成本</strong>：後端無二進位流量，節省運算與頻寬費用</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>高安全</strong>：URL 時效控管，Bucket 全封鎖不公開</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>高擴展</strong>：S3 原生支援高並發，無需額外擴展配置</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>無伺服器</strong>：上傳路徑不經過任何自管主機</span></div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ── FFmpeg 多解析度 Modal ── -->
    <Teleport to="body">
      <div v-if="showFfmpegModal" class="modal-backdrop" @click.self="showFfmpegModal = false">
        <div class="modal-box" role="dialog" aria-modal="true">
          <button class="modal-close" @click="showFfmpegModal = false" aria-label="關閉">✕</button>
          <div class="modal-header">
            <div class="modal-header-title">
              <span class="modal-icon">🎬</span>
              <h2 class="modal-title">FFmpeg 多解析度</h2>
            </div>
            <p class="modal-subtitle">單次解碼 → 720p + 480p</p>
          </div>
          <div class="modal-body">
            <div class="modal-section">
              <h3>單次解碼多路輸出</h3>
              <p>使用 <code>-filter_complex</code> 一次解碼原始影片，<strong>同時輸出 720p 與 480p</strong> 兩個串流，比分開執行兩次 FFmpeg 節省約 40% CPU 時間，也減少 Lambda 計費時長。</p>
            </div>
            <div class="modal-section">
              <h3>保留直式長寬比</h3>
              <p>採用 <code>scale=-2:720</code>（寬度自動計算為 2 的倍數），<strong>直式影片（手機豎拍）不會被強制裁切</strong>，輸出尺寸自動符合原始比例，橫式影片同樣適用。</p>
            </div>
            <div class="modal-section">
              <h3>縮圖快速擷取</h3>
              <p>使用 <code>-ss</code> 放在 <code>-i</code> 之前（fast seek），直接跳到指定時間點截圖，<strong>不需要解碼整段影片</strong>，縮圖任務在毫秒級完成，不佔用轉檔時間。</p>
            </div>
            <div class="modal-benefits">
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>高效率</strong>：單次解碼輸出多解析度，節省 CPU 計算</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>節省成本</strong>：Lambda 執行時間縮短，直接減少費用</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>比例正確</strong>：自動適應橫式與直式影片</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>快速縮圖</strong>：Fast seek 避免解碼整支影片</span></div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ── WebSocket Modal ── -->
    <Teleport to="body">
      <div v-if="showWsModal" class="modal-backdrop" @click.self="showWsModal = false">
        <div class="modal-box" role="dialog" aria-modal="true">
          <button class="modal-close" @click="showWsModal = false" aria-label="關閉">✕</button>
          <div class="modal-header">
            <div class="modal-header-title">
              <span class="modal-icon">🔔</span>
              <h2 class="modal-title">WebSocket 即時推播</h2>
            </div>
            <p class="modal-subtitle">API Gateway WebSocket v2</p>
          </div>
          <div class="modal-body">
            <div class="modal-section">
              <h3>無需輪詢</h3>
              <p>傳統 HTTP 輪詢每隔數秒發一次請求，持續消耗伺服器與頻寬。WebSocket <strong>建立一次連線後保持雙向通道</strong>，Lambda 轉檔完成後主動推播，瀏覽器立即收到，完全無需輪詢。</p>
            </div>
            <div class="modal-section">
              <h3>Lambda 主動推送</h3>
              <p>轉檔 Lambda 完成後，呼叫 <code>@connections/{connectionId}</code> API 直接推訊息給指定連線，<strong>後端主動通知前端</strong>，不依賴前端頻繁詢問狀態，延遲降至毫秒級。</p>
            </div>
            <div class="modal-section">
              <h3>連線管理與清理</h3>
              <p>connect / disconnect 各自觸發 Lambda，連線 ID 存入 DynamoDB，<strong>斷線自動清理</strong>，不會堆積無效連線，整個生命週期完全由事件驅動管理。</p>
            </div>
            <div class="modal-benefits">
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>即時通知</strong>：轉檔完成毫秒內推送到瀏覽器</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>低延遲</strong>：持久連線，無需請求往返開銷</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>低流量</strong>：不輪詢，僅在有事件時傳輸資料</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>雙向通訊</strong>：前後端皆可主動傳送訊息</span></div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ── IAM 最小權限 Modal ── -->
    <Teleport to="body">
      <div v-if="showIamModal" class="modal-backdrop" @click.self="showIamModal = false">
        <div class="modal-box" role="dialog" aria-modal="true">
          <button class="modal-close" @click="showIamModal = false" aria-label="關閉">✕</button>
          <div class="modal-header">
            <div class="modal-header-title">
              <span class="modal-icon">🔒</span>
              <h2 class="modal-title">IAM 最小權限</h2>
            </div>
            <p class="modal-subtitle">Zero Trust · Least Privilege</p>
          </div>
          <div class="modal-body">
            <div class="modal-section">
              <h3>S3 全封鎖預設</h3>
              <p>Bucket 啟用 <code>BLOCK_ALL</code> 公開存取，影片<strong>永不對網際網路直接開放</strong>。所有讀取皆透過帶有有效期的 Pre-signed GET URL，URL 過期後自動失效，無需手動撤銷。</p>
            </div>
            <div class="modal-section">
              <h3>Policy 限定 Prefix</h3>
              <p>每條 IAM Policy 僅授權特定 prefix（<code>uploads/*</code>、<code>outputs/*</code>），Lambda 無法存取 Bucket 其他資料夾。即使 Lambda 被入侵，<strong>爆炸半徑（Blast Radius）被限制在最小範圍</strong>。</p>
            </div>
            <div class="modal-section">
              <h3>角色隔離</h3>
              <p>每個 Lambda Function 擁有各自獨立的 IAM Role，轉檔 Lambda 無法呼叫 WebSocket API，上傳簽發 Lambda 無法讀取轉檔輸出。<strong>功能邊界即權限邊界</strong>，互不干擾。</p>
            </div>
            <div class="modal-benefits">
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>零信任</strong>：預設拒絕，只有明確授權的操作才被允許</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>最小爆炸半徑</strong>：單一 Lambda 入侵不影響整體系統</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>可稽核</strong>：CloudTrail 記錄所有 IAM 操作，完整可追蹤</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>合規</strong>：符合 AWS Well-Architected Security Pillar</span></div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ── CDK 四層 Stack Modal ── -->
    <Teleport to="body">
      <div v-if="showCdkModal" class="modal-backdrop" @click.self="showCdkModal = false">
        <div class="modal-box" role="dialog" aria-modal="true">
          <button class="modal-close" @click="showCdkModal = false" aria-label="關閉">✕</button>
          <div class="modal-header">
            <div class="modal-header-title">
              <span class="modal-icon">🏗️</span>
              <h2 class="modal-title">CDK 四層 Stack</h2>
            </div>
            <p class="modal-subtitle">Storage / Data / Backend / Frontend</p>
          </div>
          <div class="modal-body">
            <div class="modal-section">
              <h3>獨立部署、獨立回滾</h3>
              <p>四個 Stack 可以<strong>單獨 deploy</strong>，修改 Lambda 邏輯只需重新部署 BackendStack，不會觸碰 StorageStack（S3/SQS）或 FrontendStack（CloudFront），大幅縮短部署時間並降低風險。</p>
            </div>
            <div class="modal-section">
              <h3>各自 RemovalPolicy</h3>
              <p>StorageStack 的 S3 設定 <code>RETAIN</code>（避免誤刪資料），BackendStack 的 Lambda 設定 <code>DESTROY</code>（允許清除測試資源），<strong>每層依照資料重要性配置不同的保護等級</strong>。</p>
            </div>
            <div class="modal-section">
              <h3>跨 Stack 輸出與引用</h3>
              <p>BackendStack 透過 <code>CfnOutput</code> 輸出 API URL，FrontendStack 在建置時注入為環境變數，<strong>Stack 間依賴清晰可追蹤</strong>，不使用硬編碼字串，環境切換只需改參數。</p>
            </div>
            <div class="modal-benefits">
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>快速部署</strong>：只部署變更的 Stack，節省 CI/CD 時間</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>安全回滾</strong>：每層獨立回滾，不影響其他層資源</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>清晰邊界</strong>：資源按職責分層，易於理解與維護</span></div>
              <div class="benefit-item"><span class="benefit-dot"></span><span><strong>易維護</strong>：每個 Stack 職責單一，修改範圍明確</span></div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <footer class="app-footer">
      Built with AWS CDK v2 · TypeScript · Vue 3
    </footer>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import VideoUploader from './components/VideoUploader.vue';

const showEventDrivenModal = ref(false);
const showS3Modal = ref(false);
const showFfmpegModal = ref(false);
const showWsModal = ref(false);
const showIamModal = ref(false);
const showCdkModal = ref(false);
</script>

<style scoped>
/* ── Root ── */
.app-root {
  min-height: 100vh;
  background: #fafafa;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

/* ── Hero ── */
.hero {
  background: #fff;
  border-bottom: 1px solid #f0f0f0;
  padding: 64px 24px 48px;
  text-align: center;
}
.hero-inner {
  max-width: 720px;
  margin: 0 auto;
}
.hero-label {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #f97316;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 999px;
  padding: 4px 14px;
  margin-bottom: 20px;
}
.hero-title {
  font-size: clamp(28px, 5vw, 48px);
  font-weight: 800;
  letter-spacing: -0.03em;
  color: #111;
  margin: 0 0 16px;
  line-height: 1.15;
}
.gradient-text {
  background: linear-gradient(135deg, #f97316, #ec4899);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}
.hero-sub {
  font-size: 17px;
  color: #555;
  margin: 0 0 28px;
  line-height: 1.6;
}
.pill-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
}
.pill {
  font-size: 12px;
  font-weight: 500;
  color: #444;
  background: #f5f5f5;
  border: 1px solid #e5e5e5;
  border-radius: 999px;
  padding: 4px 12px;
}

/* ── Highlights ── */
.highlights {
  padding: 48px 24px;
  background: #fafafa;
}
.highlights-inner {
  max-width: 960px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
}
.hl-card {
  background: #fff;
  border: 1px solid #efefef;
  border-radius: 16px;
  padding: 24px;
  transition: box-shadow 0.2s, transform 0.2s;
}
.hl-card:hover {
  box-shadow: 0 8px 32px rgba(0,0,0,0.08);
  transform: translateY(-2px);
}
.hl-icon {
  font-size: 28px;
  margin-bottom: 12px;
}
.hl-title {
  font-size: 15px;
  font-weight: 700;
  color: #111;
  margin-bottom: 6px;
}
.hl-desc {
  font-size: 13px;
  color: #666;
  line-height: 1.6;
}

/* ── Main upload area ── */
.main-content {
  display: flex;
  justify-content: center;
  padding: 48px 24px 64px;
}

/* ── Clickable card ── */
.hl-card--clickable {
  cursor: pointer;
}
.hl-more {
  margin-top: 10px;
  font-size: 12px;
  font-weight: 600;
  color: #f97316;
}

/* ── Modal ── */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 24px;
}
.modal-box {
  background: #fff;
  border-radius: 20px;
  max-width: 520px;
  width: 100%;
  max-height: 90vh;
  overflow-y: auto;
  padding: 36px 32px 32px;
  position: relative;
  box-shadow: 0 24px 64px rgba(0,0,0,0.18);
}
.modal-close {
  position: absolute;
  top: 16px;
  right: 16px;
  background: #f5f5f5;
  border: none;
  border-radius: 50%;
  width: 32px;
  height: 32px;
  font-size: 14px;
  cursor: pointer;
  color: #555;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
}
.modal-close:hover { background: #eee; }
.modal-header {
  display: block;
  margin-bottom: 28px;
}
.modal-header-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.modal-icon { font-size: 32px; }
.modal-title {
  font-size: 22px;
  font-weight: 800;
  color: #111;
  margin: 0;
}
.modal-subtitle {
  font-size: 13px;
  color: #999;
  margin: 0;
}
.modal-section {
  margin-bottom: 20px;
}
.modal-section h3 {
  font-size: 14px;
  font-weight: 700;
  color: #f97316;
  margin: 0 0 6px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.modal-section p {
  font-size: 14px;
  color: #444;
  line-height: 1.7;
  margin: 0;
}
.modal-benefits {
  background: #fafafa;
  border: 1px solid #f0f0f0;
  border-radius: 12px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 24px;
}
.benefit-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 13px;
  color: #444;
  line-height: 1.6;
}
.benefit-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: linear-gradient(135deg, #f97316, #ec4899);
  flex-shrink: 0;
  margin-top: 5px;
}

/* ── Footer ── */
.app-footer {
  text-align: center;
  padding: 20px;
  font-size: 12px;
  color: #aaa;
  border-top: 1px solid #f0f0f0;
  background: #fff;
}
</style>
