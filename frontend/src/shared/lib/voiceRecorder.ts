import { api } from "../api/client";

export interface ActiveVoiceRecorder {
  stopAndTranscribe: () => Promise<string>;
  cancel: () => void;
}

export async function startWhisperVoiceRecorder(): Promise<ActiveVoiceRecorder> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Запись аудио не поддерживается в этом браузере.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";

  const recorderOptions: MediaRecorderOptions = { audioBitsPerSecond: 64000 };
  if (mimeType) {
    recorderOptions.mimeType = mimeType;
  }
  const recorder = new MediaRecorder(stream, recorderOptions);
  const chunks: Blob[] = [];

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  recorder.start(250);

  function cleanupStream() {
    stream.getTracks().forEach((t) => t.stop());
  }

  return {
    stopAndTranscribe: () =>
      new Promise<string>((resolve, reject) => {
        recorder.onstop = async () => {
          cleanupStream();
          try {
            const actualType = recorder.mimeType || "audio/webm";
            const blob = new Blob(chunks, { type: actualType });
            if (blob.size < 256) {
              resolve("");
              return;
            }
            const dataUrl = await new Promise<string>((res, rej) => {
              const reader = new FileReader();
              reader.onload = () => res(String(reader.result));
              reader.onerror = () => rej(new Error("Ошибка чтения аудио"));
              reader.readAsDataURL(blob);
            });
            const resp = await api.transcribeAudio(dataUrl, actualType.split(";")[0], "ru");
            resolve(resp.text || "");
          } catch (err) {
            reject(err);
          }
        };
        if (recorder.state !== "inactive") {
          recorder.stop();
        } else {
          cleanupStream();
          resolve("");
        }
      }),
    cancel: () => {
      recorder.onstop = () => cleanupStream();
      if (recorder.state !== "inactive") {
        recorder.stop();
      } else {
        cleanupStream();
      }
    },
  };
}
