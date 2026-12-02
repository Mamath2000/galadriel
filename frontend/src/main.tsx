import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { AuthGate } from "./auth/AuthProvider";
import { watchSession } from "./auth/http";
import { NamedGallery } from "./gallery/NamedGallery";
import { linkToken } from "./gallery/routes";
import { ShareLinkGallery } from "./gallery/ShareLinkGallery";
import { useRoute } from "./router";
import "./theme.css";

watchSession();

/** Un lien secret (`#/partage/<jeton>`) ouvre sa galerie sans connexion ; le reste passe par la porte de l'application. */
function Root() {
  const [token, setToken] = useState(() => linkToken(location.hash));
  useEffect(() => {
    const on = () => setToken(linkToken(location.hash));
    addEventListener("hashchange", on);
    addEventListener("popstate", on);
    return () => {
      removeEventListener("hashchange", on);
      removeEventListener("popstate", on);
    };
  }, []);
  if (token) return <ShareLinkGallery key={token} token={token} />;
  return (
    <AuthGate>
      <Signed />
    </AuthGate>
  );
}

/** Connecté : la galerie d'un partage a sa propre coquille, sans rien de l'application. */
function Signed() {
  const route = useRoute();
  return route.name === "shared" ? <NamedGallery key={route.id} id={route.id} /> : <App />;
}

createRoot(document.getElementById("root")!).render(<Root />);
