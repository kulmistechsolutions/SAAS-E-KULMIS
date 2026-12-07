"use client";

import { api, API_URL } from "@/lib/api";

const PREFIX = "quiz-images/";

/** Where a question's picture is served from. */
export function quizImageUrl(key: string | null | undefined): string | null {
  if (!key || !key.startsWith(PREFIX)) return null;
  return `${API_URL}/api/quiz-images/${key.slice(PREFIX.length)}`;
}

/**
 * Upload a picture for a question.
 *
 * A phone photo is several megabytes; it is scaled to at most 1600 px in the
 * browser first, so the upload is quick on a school connection and the
 * student's paper loads fast. The server re-encodes it again either way.
 */
export async function uploadQuizImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose a picture (JPG or PNG).");
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("That picture could not be read.");
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("That picture could not be read.");
  const png = file.type === "image/png";
  if (!png) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const mimeType = png ? "image/png" : "image/jpeg";
  const dataUrl = canvas.toDataURL(mimeType, 0.88);
  const res = await api<{ imageKey: string }>("/quiz-images", {
    method: "POST",
    body: { file: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType },
  });
  return res.imageKey;
}
