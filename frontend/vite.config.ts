import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Le port de l'API est celui de uvicorn (voir README) ; l'interface ne le fige pas ici.
const api = process.env.GALADRIEL_API ?? "http://127.0.0.1:8000";

// Deux interfaces, deux builds séparés (docs/architecture.md) : Galadriel, exposé sur Internet, ne doit rien servir de la
// console. `--mode console` construit `console.html` dans `dist-console/`.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  server: { proxy: { "/api": api } },
  ...(mode === "console" && {
    cacheDir: "node_modules/.vite-console", // les deux serveurs de développement peuvent tourner ensemble
    build: { outDir: "dist-console", rollupOptions: { input: "console.html" } },
  }),
}));
