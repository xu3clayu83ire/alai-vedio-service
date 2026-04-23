// upload.ts — API helpers for the video upload flow
// Phase 3: request a pre-signed POST URL, then upload the file directly to S3.
//
// requestUploadUrl(filename)  →  GET ${VITE_API_URL}/upload-url?filename=...
//   Returns { uploadUrl: string; fields: Record<string,string>; videoId: string }
//
// uploadToS3(url, fields, file, onProgress)  →  FormData POST to S3 (XHR, progress events)
//   Returns the HTTP status (200 = success for S3 pre-signed POST)

export interface UploadUrlResponse {
  uploadUrl: string;
  fields: Record<string, string>;
  videoId: string;
}

/** GET /upload-url?filename=<filename> — fetch a pre-signed S3 POST URL */
export async function requestUploadUrl(
  filename: string,
): Promise<UploadUrlResponse> {
  const apiUrl = import.meta.env.VITE_API_URL;
  const url = `${apiUrl}/upload-url?filename=${encodeURIComponent(filename)}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to get upload URL (${res.status}): ${body}`);
  }

  return res.json() as Promise<UploadUrlResponse>;
}

/**
 * Upload a File directly to S3 using a pre-signed POST URL.
 *
 * @param uploadUrl  - The S3 POST endpoint URL returned from the API
 * @param fields     - Required form fields (credentials) returned from the API
 * @param file       - The File object to upload
 * @param onProgress - Optional callback receiving progress 0–100
 * @returns HTTP status code from S3 (204 = success)
 */
export function uploadToS3(
  uploadUrl: string,
  fields: Record<string, string>,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();

    // S3 pre-signed POST: all policy fields must appear BEFORE the file
    // S3 預簽名 POST：所有政策欄位必須出現在 file 欄位之前
    for (const [key, value] of Object.entries(fields)) {
      formData.append(key, value);
    }
    formData.append('Content-Type', file.type || 'video/mp4');
    // "file" must be the last field in the POST body
    // "file" 必須是 POST body 的最後一個欄位
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl, true);

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      });
    }

    xhr.addEventListener('load', () => resolve(xhr.status));
    xhr.addEventListener('error', () =>
      reject(new Error('Network error during S3 upload')),
    );
    xhr.addEventListener('abort', () =>
      reject(new Error('S3 upload was aborted')),
    );

    xhr.send(formData);
  });
}
