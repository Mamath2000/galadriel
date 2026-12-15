/** Client de l'API de la console (`app/console/app.py`). Connexion et sessions : `auth/api.ts`, mêmes adresses. */
import { coded } from "../auth/api";
import { call, json } from "../library/api";

export interface Owner {
  id: number;
  username: string;
  name: string | null;
  email: string | null;
  must_change_password: boolean;
  last_login_at: string | null;
}

export interface InstanceInfo {
  id: string;
  name: string;
  created_at: string;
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
  temporary_password: string;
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
  rename: (id: string, name: string) => coded<{ id: string; name: string }>(`/api/instances/${id}`, json("PATCH", { name })),
  resetOwner: (id: string, owner: number) =>
    coded<{ username: string; temporary_password: string }>(`/api/instances/${id}/owners/${owner}/reset-password`, { method: "POST" }),
  journal: () => call<ConsoleEvent[]>("/api/journal"),
};
