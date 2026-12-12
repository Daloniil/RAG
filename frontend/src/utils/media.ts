import { api } from "../api";
import { ChatAttachment } from "../types";

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Ошибка чтения файла"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export interface UploadPhotosResult {
  attachments: ChatAttachment[];
  warning: string | null;
}

export async function prepareAndUploadPhotos(
  fileList: FileList | File[],
  existingCount: number,
  maxPhotos = 10
): Promise<UploadPhotosResult> {
  const files = Array.from(fileList).filter((f) =>
    ["image/png", "image/jpeg", "image/webp"].includes(f.type)
  );
  if (files.length === 0) {
    throw new Error("Поддерживаются только изображения (PNG, JPEG, WEBP).");
  }
  const availableSlots = maxPhotos - existingCount;
  if (availableSlots <= 0) {
    throw new Error(`К одному сообщению можно прикрепить максимум ${maxPhotos} фото.`);
  }

  const selected = files.slice(0, availableSlots);
  const warning =
    files.length > availableSlots
      ? `Добавлены первые ${availableSlots} фото (лимит — ${maxPhotos} фото).`
      : null;

  const prepared = await Promise.all(
    selected.map(async (file) => {
      const buf = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buf);
      const dataUrl = await fileToDataUrl(file);
      return { sha256, dataUrl };
    })
  );

  const checkRes = await api.checkMediaHashes(prepared.map((p) => p.sha256));
  const newAttachments: ChatAttachment[] = [];

  for (const item of prepared) {
    const hit = checkRes.results[item.sha256];
    if (hit) {
      newAttachments.push({
        url: hit.url,
        contentType: hit.contentType,
        sha256: item.sha256,
        cached: true,
      });
    } else {
      const uploaded = await api.uploadMedia(item.dataUrl);
      newAttachments.push(uploaded);
    }
  }

  return { attachments: newAttachments, warning };
}
