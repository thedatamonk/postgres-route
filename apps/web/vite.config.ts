import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The browser only talks to this server; /api is passed on to the backend.
const proxy = {
  "/api": {
    target: process.env.API_URL ?? "http://127.0.0.1:4000",
    rewrite: (path: string) => path.replace(/^\/api/, ""),
  },
};
// The docs are copied to dist/docs (see Dockerfile). Without the last slash, vite would answer with the app.
const docsSlash: Plugin = {
  name: "docs-slash",
  configurePreviewServer: (server) => {
    server.middlewares.use((req, res, next) =>
      req.url === "/docs" ? void res.writeHead(302, { location: "/docs/" }).end() : next());
  },
};
export default defineConfig({
  plugins: [react(), docsSlash],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 5173, strictPort: true, host: "0.0.0.0", proxy },
});
