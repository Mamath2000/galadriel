interface Props {
  account: { username: string; email: string | null; activated: boolean };
  /** Des e-mails peuvent partir (console réglée). */
  mail: boolean;
  busy: boolean;
  onLink: () => void;
  onTemporary: () => void;
  onCancel: () => void;
}

/** Redonner un accès à quelqu'un : un lien par e-mail (son mot de passe actuel reste valable), ou un mot de passe
 * temporaire à lui transmettre (ses sessions sont fermées tout de suite). */
export function ResetChoice({ account, mail, busy, onLink, onTemporary, onCancel }: Props) {
  const byMail = mail && !!account.email;
  return (
    <>
      <span className="hint">
        {byMail
          ? `Accès de ${account.username} : un lien à ${account.email}, ou un mot de passe temporaire (ferme ses sessions).`
          : `Nouveau mot de passe temporaire pour ${account.username} ? Ses sessions seront fermées.`}
      </span>
      {byMail && (
        <button className="btn small primary" disabled={busy} onClick={onLink}>
          {account.activated ? "Envoyer un lien" : "Renvoyer l'invitation"}
        </button>
      )}
      <button className="btn small danger" disabled={busy} onClick={onTemporary}>{byMail ? "Mot de passe temporaire" : "Oui"}</button>
      <button className="btn small" onClick={onCancel}>{byMail ? "Annuler" : "Non"}</button>
    </>
  );
}
