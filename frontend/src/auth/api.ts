import { call, json } from "../library/api";

/** Profil d'un compte dans une instance. */
export type Profile = "admin" | "viewer";

export interface Me {
  id: number;
  username: string;
  email: string | null;
  name: string | null;
  profile: Profile | "manager"; // gestionnaire : dans la console seulement
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
}

/** Un compte de l'instance, tel que le voit son administrateur. */
export type InstanceAccount = Me & { profile: Profile };

/** Périmètre de visibilité d'un viewer (homelab#417) : ses dossiers (sous-dossiers compris) et ses tags. */
export interface ScopeInfo {
  restricted: boolean;
  folders: { id: number; rel_path: string; name: string; count: number }[];
  tags: { id: number; name: string; category: string; count: number }[];
  visible: number; // photos qu'il voit
}

export interface AuthStatus {
  authenticated: boolean;
  user: Me | null;
  no_accounts: boolean;
  cookie_secure: boolean;
}

export interface SessionInfo {
  id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  current: boolean;
}

/** Erreur de l'API d'authentification : `code` est le `detail` renvoyé par le serveur ; `retryAfter` en secondes (429). */
export class AuthError extends Error {
  constructor(
    public code: string,
    public retryAfter?: number,
  ) {
    super(code);
  }
}

async function code(r: Response): Promise<AuthError> {
  const body = await r.json().catch(() => ({}));
  const retry = Number(r.headers.get("Retry-After"));
  return new AuthError(typeof body.detail === "string" ? body.detail : r.statusText, retry > 0 ? retry : undefined);
}

/** Comme `call`, mais l'erreur garde le code du serveur au lieu d'un texte. */
export async function coded<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw await code(r);
  return r.json();
}

export const auth = {
  status: () => call<AuthStatus>("/api/auth/status"),
  login: (username: string, password: string) => coded<Me>("/api/auth/login", json("POST", { username, password })),
  logout: () => coded<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  changePassword: (newPassword: string, currentPassword?: string) =>
    coded<{ ok: true }>("/api/account/password", json("POST", { new_password: newPassword, current_password: currentPassword })),
  sessions: () => call<SessionInfo[]>("/api/account/sessions"),
  closeSession: (id: string) => coded<{ ok: true }>(`/api/account/sessions/${id}`, { method: "DELETE" }),
  scope: {
    get: (userId: number) => call<ScopeInfo>(`/api/users/${userId}/scope`),
    put: (userId: number, folders: number[], tags: number[]) =>
      coded<ScopeInfo>(`/api/users/${userId}/scope`, json("PUT", { folders, tags })),
    mine: () => call<{ restricted: boolean; visible: number | null }>("/api/account/scope"),
  },
  users: {
    list: () => call<InstanceAccount[]>("/api/users"),
    create: (body: { username: string; name?: string; email?: string; profile: Profile }) =>
      coded<{ user: Me; temporary_password: string }>("/api/users", json("POST", body)),
    update: (id: number, body: { username?: string; name?: string; email?: string; profile?: Profile }) =>
      coded<Me>(`/api/users/${id}`, json("PATCH", body)),
    remove: (id: number) => coded<{ ok: true }>(`/api/users/${id}`, { method: "DELETE" }),
    resetPassword: (id: number) => coded<{ temporary_password: string }>(`/api/users/${id}/reset-password`, { method: "POST" }),
  },
};

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Identifiant ou mot de passe incorrect.",
  too_many_attempts: "Trop de tentatives.",
  password_too_short: "Le mot de passe doit faire au moins 12 caractères.",
  password_too_common: "Ce mot de passe figure dans une liste de mots de passe divulgués : choisissez-en un autre.",
  password_same_as_username: "Le mot de passe ne peut pas être l'identifiant.",
  username_taken: "Cet identifiant existe déjà.",
  email_taken: "Cette adresse e-mail est déjà utilisée par un compte.",
  invalid_email: "Adresse e-mail invalide.",
  invalid_username: "Identifiant invalide : 2 à 64 caractères, lettres minuscules, chiffres, . _ @ -",
  invalid_profile: "Profil invalide.",
  last_admin: "Il faut garder au moins un administrateur.",
  cannot_delete_self: "Vous ne pouvez pas supprimer votre propre compte.",
  user_not_found: "Compte introuvable.",
  session_not_found: "Session introuvable.",
  forbidden: "Action non autorisée pour votre profil.",
  unauthorized: "Session expirée : reconnectez-vous.",
  cross_site: "Requête refusée (autre site).",
};

/** Message lisible d'une erreur d'authentification ; pour 429, précise le délai. */
export function authMessage(e: unknown): string {
  if (e instanceof AuthError) {
    if (e.code === "too_many_attempts") return `Trop de tentatives : réessayez dans ${e.retryAfter ?? 60} s.`;
    return MESSAGES[e.code] ?? e.code;
  }
  return (e as Error).message;
}
