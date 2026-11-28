import { call, json, type TagRef } from "../library/api";

export type Point = [number, number];
export type PhotoState = "todo" | "checked" | "discarded";
export type DetectMode = "auto" | "paper" | "slide";

export interface InboxLot {
  id: string;
  name: string | null; // null : fichiers posés à la racine de la boîte d'arrivée
  photos: number;
  files: number;
  pending: { name: string; reason: string }[];
  unsupported: string[];
  subfolders: string[];
  error: string | null;
}

export interface OpenResult {
  lot: string;
  merged: boolean;
  moved: number;
  photos: number;
  renamed: Record<string, string>;
  pending: { name: string; reason: string }[];
  unsupported: string[];
  subfolders: string[];
}

export interface LotSummary {
  id: string;
  name: string;
  total: number;
  checked: number;
  discarded: number;
  todo: number;
  grouped: number;
  next: number | null; // rang de la première photo à vérifier
  errors: number;
  cover: string[];
}

export interface AtelierPhoto {
  id: string;
  lot: string;
  name: string;
  files: string[];
  has_raw: boolean;
  has_jpeg: boolean;
  state: PhotoState;
  corners: Point[] | null; // repère de l'original, HG HD BD BG ; null = image entière
  rotate: number; // horaire, appliquée après le recadrage
  detect_mode: DetectMode;
  bw: boolean;
  source: "jpeg" | "raw" | null;
  tags: TagRef[];
  description: string | null;
  date: string | null;
  place: string | null;
  group: { id: string; name: string; date: string; place: string | null } | null;
  error: string | null; // JSON illisible
}

export type PhotoPatch = Partial<
  Pick<AtelierPhoto, "state" | "corners" | "rotate" | "detect_mode" | "bw" | "source" | "tags" | "description" | "date" | "place">
>;

export interface AtelierTag extends TagRef {
  count: number;
}

const base = "/api/atelier";

export const atelier = {
  inbox: () => call<InboxLot[]>(`${base}/inbox`),
  open: (id: string) => call<OpenResult>(`${base}/inbox/${id}/open`, { method: "POST" }),
  lots: () => call<{ lots: LotSummary[]; plan_error: string | null }>(`${base}/lots`),
  lot: (id: string) =>
    call<{ lot: LotSummary; photos: AtelierPhoto[]; plan_error: string | null }>(`${base}/lots/${id}`),
  patch: (id: string, patch: PhotoPatch) => call<AtelierPhoto>(`${base}/photos/${id}`, json("PATCH", patch)),
  detect: (id: string, mode?: DetectMode) =>
    call<{ corners: Point[] | null }>(`${base}/photos/${id}/detect${mode ? `?mode=${mode}` : ""}`, { method: "POST" }),
  tags: () => call<AtelierTag[]>(`${base}/tags`),
  thumb: (id: string) => `${base}/photos/${id}/thumb`,
  image: (id: string) => `${base}/photos/${id}/image`,
};

export const STATE_LABEL: Record<PhotoState, string> = {
  todo: "À vérifier",
  checked: "Vérifiée",
  discarded: "Écartée",
};
