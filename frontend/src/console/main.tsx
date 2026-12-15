import { createRoot } from "react-dom/client";
import { AuthGate } from "../auth/AuthProvider";
import { watchSession } from "../auth/http";
import { Console } from "./Console";
import "../theme.css";
import "./console.css";

watchSession();

createRoot(document.getElementById("root")!).render(
  <AuthGate
    badge="Console"
    noAccounts={
      <>
        La console n'a encore aucun gestionnaire. Le créer sur le serveur : <code>python -m app.console create-manager &lt;identifiant&gt;</code>
      </>
    }
  >
    <Console />
  </AuthGate>,
);
