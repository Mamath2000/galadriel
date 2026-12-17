/** Client de l'API de la console (`app/console/app.py`). Connexion et sessions : `auth/api.ts`, mêmes adresses. */
import { coded } from "../auth/api";
import { call, json } from "../library/api";

export interface Owner {
  id: number;
  username: string;
  name: string | null;
  email: string | null;
  must_change_password: boolean;
  activated: boolean; // faux : invité, n'a pas encore choisi son mot de passe
  last_login_at: string | null;
}

export interface InstanceInfo {
  id: string;
  name: string;
  created_at: string;
  disabled: boolean;
  owners: Owner[];
  accounts: number;
  photos: number | null; // null : base de l'instance illisible
  size: number | null; // null : pas encore mesurée
  measured_at: string | null;
}

export interface Overview {
  instances: InstanceInfo[];
  disk: { total: number; free: number };
  measuring: boolean;
}

export interface NewInstance {
  id: string;
  name: string;
  owner: string;
  owner_name?: string;
  email?: string;
}

export interface Created {
  id: string;
  name: string;
  owner: Owner;
  temporary_password: string | null; // null : invité par e-mail
}

/** Un e-mail de la file, sans son contenu. */
export interface MailInfo {
  id: number;
  kind: string;
  status: "pending" | "sent" | "failed" | "cancelled";
  created_at: string;
  sent_at: string | null;
  next_at: string | null;
  recipient: string;
  instance_id: string | null;
  attempts: number;
  error: string | null;
}

export interface MailOverview {
  enabled: boolean;
  problems: string[]; // ce qui manque dans l'environnement du serveur
  settings: {
    host: string;
    port: number;
    security: string;
    user: string;
    password_set: boolean;
    sender: string;
    sender_name: string;
    public_url: string;
  };
  error: string | null; // panne en cours
  paused_until: string | null;
  mails: MailInfo[];
}

export interface ConsoleEvent {
  id: number;
  at: string;
  manager: string | null; // null : ligne de commande
  kind: string;
  instance_id: string | null;
  summary: string;
}

/** Rafraîchissement que personne n'a demandé : il ne prolonge pas la session. */
const BACKGROUND: RequestInit = { headers: { "X-Galadriel-Background": "1" } };

export const hosting = {
  overview: (background = false) => call<Overview>("/api/instances", background ? BACKGROUND : undefined),
  create: (body: NewInstance) => coded<Created>("/api/instances", json("POST", body)),
  update: (id: string, body: { name?: string; disabled?: boolean }) =>
    coded<{ id: string; name: string; disabled: boolean }>(`/api/instances/${id}`, json("PATCH", body)),
  updateOwner: (id: string, owner: number, body: { name?: string; email?: string }) =>
    coded<Owner & { invited: boolean }>(`/api/instances/${id}/owners/${owner}`, json("PATCH", body)),
  content: (id: string) => coded<{ files: number }>(`/api/instances/${id}/content`),
  remove: (id: string, confirm: string) => coded<{ moved_to: string }>(`/api/instances/${id}`, json("DELETE", { confirm })),
  sendLink: (id: string, owner: number) => coded<Owner>(`/api/instances/${id}/owners/${owner}/send-link`, { method: "POST" }),
  mails: (background = false) => call<MailOverview>("/api/mails", background ? BACKGROUND : undefined),
  testMail: () => coded<{ ok: true }>("/api/mails/test", { method: "POST" }),
  setEmail: (email: string) => coded<{ email: string | null }>("/api/account/email", json("PUT", { email })),
  journal: () => call<ConsoleEvent[]>("/api/journal"),
};
