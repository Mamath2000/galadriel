import { createRoot } from "react-dom/client";
import App from "./App";
import { AuthGate } from "./auth/AuthProvider";
import { watchSession } from "./auth/http";
import "./theme.css";

watchSession();
createRoot(document.getElementById("root")!).render(
  <AuthGate>
    <App />
  </AuthGate>,
);
