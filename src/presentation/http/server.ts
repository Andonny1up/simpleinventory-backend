import { env } from "../../infrastructure/config/env";
import { createApp } from "./app";
import { autoSeedSystem } from "../../infrastructure/database/auto-seed";

const app = createApp();

const rawPort = process.env.PORT || env.PORT || 3000;
const isNamedPipeOrSocket = isNaN(Number(rawPort));

const onStart = () => {
  console.log(`📦 Entorno: ${env.NODE_ENV}`);
  autoSeedSystem().catch((err) => console.error("⚠️ Error en auto-seed:", err));
};

if (isNamedPipeOrSocket) {
  app.listen(rawPort, () => {
    console.log(`🚀 SimpleInventory SaaS API corriendo en socket: ${rawPort}`);
    onStart();
  });
} else {
  const port = Number(rawPort);
  app.listen(port, "0.0.0.0", () => {
    console.log(`🚀 SimpleInventory SaaS API corriendo en http://0.0.0.0:${port}`);
    onStart();
  });
}

