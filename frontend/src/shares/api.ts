import { auth } from "../auth/api";
import { call, json } from "../library/api";

/** Partages (homelab#426, #427) : des dossiers et / ou des tags ouverts en lecture seule à des comptes ou par un lien. */
export type ShareStatus = "active" | "expired" | "disabled";

export interface Share {
  id: number;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  status: ShareStatus;
  active: boolean;
  expires_on: string | null; // AAAA-MM-JJ, dernier jour de validité
  allow_download: boolean;
  hide_gps: boolean;
  photos: number;
  folders: { id: number; rel_path: string; name: string; count: number }[];
  tags: { id: number; name: string; category: string; count: number }[];
  people: { id: number; username: string; name: string | null }[];
  secret: { enabled: boolean; password: boolean; expires_on: string | null };
  last_access_at: string | null;
  access_count: number;
}

export interface ShareInput {
  name: string;
  description: string | null;
  folders: number[];
  tags: number[];
  users: number[];
  expires_on: string | null;
  active: boolean;
  allow_download: boolean;
  hide_gps: boolean;
}

export interface ScopePreview {
  photos: number;
  cover: string[];
  first_year: number | null;
  last_year: number | null;
  with_place: number;
  with_gps: number;
  undated: number;
}

export interface SecretInput {
  password?: string | null;
  expires_on?: string | null;
}

/** Erreur de l'API avec le texte du serveur (`detail`). */
async function coded<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(typeof body.detail === "string" ? body.detail : r.statusText);
  }
  return r.json();
}

export const shares = {
  list: () => call<Share[]>("/api/shares"),
  get: (id: number) => call<Share>(`/api/shares/${id}`),
  create: (body: ShareInput & { secret?: SecretInput | null }) =>
    coded<Share & { link_token: string | null }>("/api/shares", json("POST", body)),
  update: (id: number, body: Partial<ShareInput>) => coded<Share>(`/api/shares/${id}`, json("PATCH", body)),
  remove: (id: number) => coded<{ ok: true }>(`/api/shares/${id}`, { method: "DELETE" }),
  preview: (folders: number[], tags: number[]) => coded<ScopePreview>("/api/shares/preview", json("POST", { folders, tags })),
  rotateSecret: (id: number, body: SecretInput) =>
    coded<{ link_token: string; secret: Share["secret"] }>(`/api/shares/${id}/secret`, json("POST", body)),
  dropSecret: (id: number) => coded<{ ok: true }>(`/api/shares/${id}/secret`, { method: "DELETE" }),
  viewers: async () => (await auth.users.list()).filter((u) => u.profile === "viewer"),
};

/** Lien à donner : la partie après `#` n'est jamais envoyée au serveur, donc jamais journalisée. */
export const linkOf = (token: string) => `${location.origin}${location.pathname}#/partage/${token}`;

export const STATUS_LABEL: Record<ShareStatus, string> = { active: "Actif", expired: "Expiré", disabled: "Désactivé" };
