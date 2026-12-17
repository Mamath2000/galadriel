import { AuthError, coded } from "../auth/api";
import { json } from "../library/api";

/** Synchro du téléphone (homelab#471) : la console applique ce qui est demandé ici, et accepte les partages créés sur le
 *  téléphone. */
export interface SyncFolderInfo { id: number; label: string; lot: string; removed: boolean }
export interface SyncDeviceInfo { device_id: string; name: string; user: string; added_at: string; error: string | null; folders: SyncFolderInfo[] }
interface SyncState {
  available: boolean;
  server_device_id: string | null;
  enabled: boolean;
  pending: number;
  devices: SyncDeviceInfo[];
}
/** Vue d'un compte : son téléphone (un au plus) et l'association en cours. */
export interface MySync extends SyncState { pairing: { code: string; expires_at: string; error: string | null } | null }
/** Vue du propriétaire : tous les téléphones de l'instance. */
export interface InstanceSync extends SyncState { applied_at: string | null; error: string | null }

export const sync = {
  mine: () => coded<MySync>("/api/sync"),
  pair: (code: string) => coded<MySync>("/api/sync/pairing", json("POST", { code })),
  cancel: () => coded<MySync>("/api/sync/pairing", { method: "DELETE" }),
  removeDevice: (id: string) => coded<MySync>(`/api/sync/devices/${id}`, { method: "DELETE" }),
  removeFolder: (id: number) => coded<MySync>(`/api/sync/folders/${id}`, { method: "DELETE" }),
  acceptFolder: (id: number) => coded<MySync>(`/api/sync/folders/${id}/accept`, { method: "POST" }),
  instance: () => coded<InstanceSync>("/api/settings/sync"),
  enable: (enabled: boolean) => coded<InstanceSync>("/api/settings/sync", json("PUT", { enabled })),
};

const MESSAGES: Record<string, string> = {
  sync_unavailable: "La synchro n'est pas encore réglée sur ce serveur : voyez avec la personne qui le gère.",
  sync_disabled: "La synchro n'est pas activée pour cette photothèque : c'est au propriétaire de le faire.",
  invalid_pairing_code: "Donnez les 4 premiers caractères de l'identifiant du téléphone (lettres et chiffres).",
  pairing_ambiguous: "Plusieurs téléphones commencent ainsi : donnez les 7 premiers caractères.",
  phone_already_linked: "Un téléphone est déjà associé à votre compte : retirez-le d'abord.",
  device_taken: "Ce téléphone est déjà associé à un autre compte.",
  too_many_devices: "Trop de téléphones pour cette photothèque.",
  too_many_folders: "Trop de partages pour ce téléphone.",
  sync_too_many_requests: "Trop de changements en une heure : réessayez plus tard.",
  backup_in_progress: "Sauvegarde en cours : réessayez dans quelques minutes.",
};
export const syncText = (code: string) => MESSAGES[code] ?? code;
export const syncMessage = (e: unknown) => (e instanceof AuthError ? syncText(e.code) : (e as Error).message);
