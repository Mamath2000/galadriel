import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Le port de l'API est celui de uvicorn (voir README) ; l'interface ne le fige pas ici.
const api = process.env.GALADRIEL_API ?? "http://127.0.0.1:8000";

// En développement, Vite sert `index.html` (Galadriel) pour toute page inconnue, racine comprise : la console répond à sa
// place, comme en production.
const consolePage: Plugin = {
  name: "console-page",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = req.url?.split("?")[0];
      if (path === "/" || path === "/index.html") req.url = "/console.html";
      next();
    });
  },
};

// Deux interfaces, deux builds séparés (docs/architecture.md) : Galadriel, exposé sur Internet, ne doit rien servir de la
// console. `--mode console` construit `console.html` dans `dist-console/`.
export default defineConfig(({ mode }) => ({
  plugins: [react(), mode === "console" && consolePage],
  server: { proxy: { "/api": api } },
  ...(mode === "console" && {
    cacheDir: "node_modules/.vite-console", // les deux serveurs de développement peuvent tourner ensemble
    build: { outDir: "dist-console", rollupOptions: { input: "console.html" } },
  }),
}));
