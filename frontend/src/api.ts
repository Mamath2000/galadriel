export type Point = [number, number];
export type Mode = "auto" | "paper" | "slide";

export interface Photo {
  id: string;
  name: string;
  size: number;
  exported: { path: string; group: string } | null;
}

export interface Meta {
  date_taken?: string;
  description?: string;
  keywords: string[];
  latitude?: number;
  longitude?: number;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? r.statusText);
  return r.json();
}

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export interface BatchResult {
  results: { id: string; path?: string; error?: string }[];
  ok: number;
  failed: number;
}

export const api = {
  photos: () => call<Photo[]>("/api/photos"),
  info: (id: string) => call<{ source: "image" | "raw" | "raw-jxl" | "preview" }>(`/api/photos/${id}/info`),
  previewUrl: (id: string, rotate = 0) => `/api/photos/${id}/preview?rotate=${rotate}`,
  detect: (id: string, rotate = 0, mode: Mode = "auto") =>
    call<{ corners: Point[] | null }>(`/api/photos/${id}/detect?rotate=${rotate}&mode=${mode}`, { method: "POST" }),
  export: (id: string, corners: Point[] | null, group: string, metadata: Meta, rotate = 0) =>
    call<{ path: string }>(`/api/photos/${id}/export`, post({ corners, group, metadata, rotate })),
  batchExport: (ids: string[], group: string, metadata: Meta, autoCrop: boolean, rotate: number, mode: Mode) =>
    call<BatchResult>("/api/batch/export", post({ ids, group, metadata, auto_crop: autoCrop, rotate, mode })),
};
