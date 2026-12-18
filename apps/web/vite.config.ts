import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The browser only talks to this server; /api is passed on to the backend.
const proxy = {
  "/api": {
    target: process.env.API_URL ?? "http://127.0.0.1:4000",
    rewrite: (path: string) => path.replace(/^\/api/, ""),
  },
};
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 5173, strictPort: true, host: "0.0.0.0", proxy },
});
