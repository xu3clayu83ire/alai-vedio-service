# esbuild 知識點筆記

## 什麼是 esbuild？

esbuild 是一個極高速的 JavaScript / TypeScript **打包工具（bundler）**，用 **Go 語言**撰寫。
比 Webpack / Rollup 快 10–100 倍，常用於現代前端與 Lambda 部署流程。

---

## 核心功能

| 功能 | 說明 |
|------|------|
| **Transpile（轉譯）** | TypeScript / JSX → JavaScript，去除型別標注 |
| **Bundle（打包）** | 追蹤所有 `import`，合併成單一 JS 檔案 |
| **Minify（壓縮）** | 移除空白、縮短變數名，減少檔案大小 |
| **Tree-shaking** | 移除未使用的程式碼 |
| **External（排除）** | 指定套件不打包，執行時由 runtime 提供 |

> Transpile 只轉換語法；Bundle 是把所有 import 的程式碼**合併**進同一個檔案。

---

## 在這個專案中的位置

```
vedio-service/package.json
└── devDependencies
    └── "esbuild": "^0.28.0"   ← npm install 後在 node_modules/esbuild
```

### 誰呼叫 esbuild？

`aws-cdk-lib` 的 `NodejsFunction` construct 在 `cdk deploy` 時，自動在背景呼叫本機的 esbuild。

---

## 執行時機

```
你的電腦
│
├── npm install       → esbuild 安裝到 node_modules/
│
└── cdk deploy
    └── NodejsFunction 呼叫 esbuild
        ├── 讀取 lambda/video-processor/index.ts
        ├── Transpile TS → JS
        ├── Bundle：將 import 的套件合併（除了 external 的）
        └── 壓縮成 .zip → 上傳 AWS Lambda

AWS Lambda（執行期）
└── 只收到 index.js（已打包），不認識 esbuild
```

---

## `--external` 旗標（對應 `externalModules`）

告訴 esbuild「這個套件不要打包，執行時由 runtime 提供」。

```typescript
// backend-stack.ts
bundling: {
  externalModules: [
    '@aws-sdk/client-s3',          // Lambda runtime 已內建 → external
    '@aws-sdk/client-dynamodb',
    '@aws-sdk/lib-dynamodb',
    '@aws-sdk/client-apigatewaymanagementapi',
    // @aws-sdk/s3-request-presigner ← 不列入 → 會被打包進 ZIP
  ],
},
```

**重要：`externalModules` 是覆蓋（override），不是追加（append）。**
不寫時，預設 external 為 `['@aws-sdk/*']`（全部 AWS SDK 都不打包）。
一旦明確指定，預設清單**完全失效**，只有清單內的套件才是 external。

---

## esbuild 與 Vite 的關係

Vite 內部**使用** esbuild，但兩者分工不同：

| 情境 | 使用工具 |
|------|---------|
| Vite 開發時（`npm run dev`） | esbuild（超快 transpile + 依賴預打包） |
| Vite 正式建置（`npm run build`） | Rollup（產生最終 dist） |
| CDK Lambda 打包（`cdk deploy`） | esbuild（獨立呼叫，與 Vite 無關） |

這個專案中，前端的 esbuild（Vite 內部）與後端的 esbuild（NodejsFunction）是**完全獨立**的。

---

## esbuild vs webpack 簡比較

| | esbuild | webpack |
|---|---|---|
| 語言 | Go | JavaScript |
| 速度 | 極快（毫秒級） | 較慢（秒~分鐘級） |
| 設定複雜度 | 簡單 | 複雜 |
| 生態系 | 較新 | 非常成熟 |
| 適合場景 | Lambda 打包、Vite dev | 複雜 web 應用 |

---

## 相關檔案

- `vedio-service/package.json` — devDependency `"esbuild": "^0.28.0"`
- `vedio-service/lib/backend-stack.ts` — `bundling.externalModules` 設定
- `.note/lambda-nodejs-bundling.md` — Lambda externalModules 詳細說明
