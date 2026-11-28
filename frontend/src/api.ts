export type Point = [number, number];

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
  previewUrl: (id: string) => `/api/photos/${id}/preview`,
  detect: (id: string) => call<{ corners: Point[] | null }>(`/api/photos/${id}/detect`, { method: "POST" }),
  export: (id: string, corners: Point[] | null, group: string, metadata: Meta) =>
    call<{ path: string }>(`/api/photos/${id}/export`, post({ corners, group, metadata })),
  batchExport: (ids: string[], group: string, metadata: Meta, autoCrop: boolean) =>
    call<BatchResult>("/api/batch/export", post({ ids, group, metadata, auto_crop: autoCrop })),
};
