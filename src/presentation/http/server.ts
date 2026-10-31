import { env } from "../../infrastructure/config/env";
import { createApp } from "./app";

const app = createApp();

const rawPort = process.env.PORT || env.PORT || 3000;
const isNamedPipeOrSocket = isNaN(Number(rawPort));

if (isNamedPipeOrSocket) {
  app.listen(rawPort, () => {
    console.log(`🚀 SimpleInventory SaaS API corriendo en socket: ${rawPort}`);
    console.log(`📦 Entorno: ${env.NODE_ENV}`);
  });
} else {
  const port = Number(rawPort);
  app.listen(port, "0.0.0.0", () => {
    console.log(`🚀 SimpleInventory SaaS API corriendo en http://0.0.0.0:${port}`);
    console.log(`📦 Entorno: ${env.NODE_ENV}`);
  });
}
