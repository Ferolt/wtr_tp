import express from "express";
import path from "node:path";
import { initDb } from "./db";
import { resumeDeliveries } from "./delivery";
import { initEventLog } from "./sse";
import { errorHandler } from "./errors";
import { api } from "./routes";

const PORT = 3000;
const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));
app.use("/api", api);
app.use(errorHandler);

async function main(): Promise<void> {
  await initDb();
  await initEventLog();
  await resumeDeliveries();
  app.listen(PORT, () => {
    console.log(`Serveur démarré sur http://localhost:${PORT}`);
  });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
