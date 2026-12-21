import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

function localVercelApiPlugin(): Plugin {
  return {
    name: "local-vercel-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlStr = req.url || "";
        if (!urlStr.startsWith("/api/") || urlStr.startsWith("/api/whatsapp-gateway")) {
          return next();
        }

        try {
          const parsedUrl = new URL(urlStr, "http://localhost");
          const pathname = parsedUrl.pathname;
          const query: Record<string, string> = {};
          parsedUrl.searchParams.forEach((v, k) => {
            query[k] = v;
          });

          let modulePath: string | null = null;
          if (pathname === "/api/db") modulePath = "/api/db.ts";
          else if (pathname === "/api/auth") modulePath = "/api/auth.ts";
          else if (pathname === "/api/rpc") modulePath = "/api/rpc.ts";
          else if (pathname === "/api/storage") modulePath = "/api/storage.ts";
          else if (pathname === "/api/health") modulePath = "/api/health.ts";
          else if (pathname === "/api/webhook-mercadopago") modulePath = "/api/webhook-mercadopago.ts";
          else if (pathname.startsWith("/api/functions/")) {
            modulePath = "/api/functions/[name].ts";
            query.name = decodeURIComponent(pathname.slice("/api/functions/".length));
          }

          if (!modulePath) return next();

          // Read raw body
          const chunks: Buffer[] = [];
          await new Promise<void>((resolve, reject) => {
            req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
            req.on("end", () => resolve());
            req.on("error", reject);
          });
          const rawBody = Buffer.concat(chunks).toString("utf8");
          let parsedBody: any = {};
          if (rawBody) {
            try {
              parsedBody = JSON.parse(rawBody);
            } catch {
              parsedBody = rawBody;
            }
          }

          const vercelReq: any = req;
          vercelReq.body = parsedBody;
          vercelReq.query = query;

          const vercelRes: any = res;
          vercelRes.status = (code: number) => {
            res.statusCode = code;
            return vercelRes;
          };
          vercelRes.json = (data: any) => {
            if (!res.headersSent) {
              res.setHeader("Content-Type", "application/json; charset=utf-8");
            }
            res.end(JSON.stringify(data));
            return vercelRes;
          };

          const mod = await server.ssrLoadModule(modulePath);
          const handler = mod.default;
          await handler(vercelReq, vercelRes);
        } catch (err: any) {
          console.error("[local-vercel-api] Error:", err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: { message: err?.message || "Erro interno local" } }));
          }
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  for (const [k, v] of Object.entries(env)) {
    if (process.env[k] === undefined) {
      process.env[k] = v;
    }
  }

  return {
    server: {
      host: "::",
      port: 8080,
      proxy: {
        "/api/whatsapp-gateway": {
          target: "http://localhost:3000",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/whatsapp-gateway/, ""),
        },
      },
    },
    plugins: [react(), localVercelApiPlugin()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-react": ["react", "react-dom", "react-router-dom"],
            "vendor-query": ["@tanstack/react-query"],
            "vendor-supabase": ["@supabase/supabase-js"],
            "vendor-ui": ["lucide-react", "clsx", "tailwind-merge"],
          },
        },
      },
    },
  };
});
