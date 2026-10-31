import { env } from "../../infrastructure/config/env";
import { createApp } from "./app";

const app = createApp();

// Hostinger inyecta process.env.PORT dinámicamente y exige enlazar a 0.0.0.0
const PORT = Number(process.env.PORT || env.PORT || 3000);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 SimpleInventory SaaS API corriendo en http://0.0.0.0:${PORT}`);
  console.log(`📦 Entorno: ${env.NODE_ENV}`);
});
