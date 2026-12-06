"use client";

import { useEffect, useState } from "react";
import { apiFetchStudentPhotoBlob } from "./api";

export type PhotoSize = "thumb" | "view";

/** Keyed by "studentId|size". */
const blobCache = new Map<string, string>();
/**
 * Bumped when this browser changes a photo, and sent with the request, so the
 * browser's own HTTP cache cannot hand back the face that was just replaced.
 */
const versions = new Map<string, number>();

function isHttpUrl(url: string | null | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url);
}

/** Fetch a student photo via the authenticated API and return a blob URL. */
export async function fetchStudentPhotoUrl(
  studentId: string,
  size: PhotoSize = "thumb",
): Promise<string | null> {
  const key = `${studentId}|${size}`;
  const cached = blobCache.get(key);
  if (cached) return cached;

  try {
    const blob = await apiFetchStudentPhotoBlob(studentId, size, versions.get(studentId));
    const url = URL.createObjectURL(blob);
    blobCache.set(key, url);
    return url;
  } catch (err) {
    console.error(`[students] photo fetch failed for ${studentId}:`, err);
    return null;
  }
}

export function invalidateStudentPhoto(studentId: string): void {
  for (const size of ["thumb", "view"] as const) {
    const key = `${studentId}|${size}`;
    const existing = blobCache.get(key);
    if (existing) {
      URL.revokeObjectURL(existing);
      blobCache.delete(key);
    }
  }
  versions.set(studentId, Date.now());
}

/**
 * Resolve the display URL for a student photo.
 * Prefer the API-provided Supabase public/signed URL; fall back to the
 * authenticated proxy when only hasPhoto is set (local/MinIO backends).
 */
export function useStudentPhoto(
  studentId: string | undefined,
  hasPhoto: boolean | undefined,
  photoUrl?: string | null,
  /** Local preview (blob/data URL) takes precedence over stored photos. */
  previewUrl?: string | null,
  /** A small avatar needs the thumbnail, not the photo off the phone. */
  size: PhotoSize = "thumb",
): string | null {
  // Anything we can show without waiting on the network.
  const immediate = previewUrl ?? (isHttpUrl(photoUrl) ? photoUrl : null);

  // Kept with the id it was fetched for. In a list React reuses the same
  // component instance as the rows change, so holding a bare URL in state
  // left the previous student's face on the next student's row until the
  // new fetch came back — which is how photos appeared shuffled.
  const [fetched, setFetched] = useState<{ id: string; url: string } | null>(
    null,
  );

  useEffect(() => {
    if (immediate || !studentId || !hasPhoto) return;
    let active = true;
    void fetchStudentPhotoUrl(studentId, size).then((next) => {
      if (active && next) setFetched({ id: studentId, url: next });
    });
    return () => {
      active = false;
    };
  }, [studentId, hasPhoto, immediate, size]);

  if (immediate) return immediate;
  // Never hand back a photo that belongs to somebody else.
  return fetched && fetched.id === studentId ? fetched.url : null;
}
