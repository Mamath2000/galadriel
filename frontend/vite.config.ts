import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Le port de l'API est celui de uvicorn (voir README) ; l'interface ne le fige pas ici.
const api = process.env.GALADRIEL_API ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": api } },
});
