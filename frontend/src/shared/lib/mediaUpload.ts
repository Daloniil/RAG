import { api } from "../api/client";
import { ChatAttachment } from "../types";

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Не удалось прочитать файл ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export async function uploadImagesWithS3Cache(
  files: File[],
  existingCount: number,
  maxCount: number
): Promise<ChatAttachment[]> {
  const remaining = Math.max(0, maxCount - existingCount);
  const selected = files
    .filter((f) => f.type.startsWith("image/"))
    .slice(0, remaining);

  if (selected.length === 0) return [];

  const prepared = await Promise.all(
    selected.map(async (file) => {
      const buf = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buf);
      return { file, sha256 };
    })
  );

  const checkResp = await api.checkMediaHashes(prepared.map((p) => p.sha256));
  const uploaded: ChatAttachment[] = [];

  for (const item of prepared) {
    const hit = checkResp.results?.[item.sha256];
    if (hit) {
      uploaded.push({
        url: hit.url,
        contentType: hit.contentType,
        sha256: item.sha256,
        cached: true,
      });
    } else {
      const dataUrl = await readFileAsDataUrl(item.file);
      const res = await api.uploadMedia(dataUrl);
      uploaded.push({
        url: res.url,
        contentType: res.contentType,
        sha256: res.sha256,
        cached: res.cached,
      });
    }
  }

  return uploaded;
}
