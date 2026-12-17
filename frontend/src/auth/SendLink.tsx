interface Props {
  account: { username: string; email: string | null; activated: boolean };
  /** Des e-mails peuvent partir (console réglée). */
  mail: boolean;
  busy: boolean;
  /** Précise le compte sur le bouton, quand il y en a plusieurs. */
  named?: boolean;
  onSend: () => void;
}

/** Redonner un accès à quelqu'un : un lien à usage unique par e-mail, pour choisir un mot de passe et se connecter. */
export function SendLink({ account, mail, busy, named, onSend }: Props) {
  const why = !mail ? "L'envoi des e-mails n'est pas réglé sur ce serveur." : !account.email ? "Aucune adresse e-mail enregistrée." : null;
  const label = account.activated ? "Envoyer un lien de connexion" : "Renvoyer l'invitation";
  return (
    <button type="button" className="btn small" disabled={busy || why !== null} onClick={onSend}
      title={why ?? `À ${account.email} : lien à usage unique pour choisir un mot de passe`}>
      {named ? `${label} (${account.username})` : label}
    </button>
  );
}
