import express from "express";
import path from "node:path";

const PORT = 3000;
const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

app.listen(PORT, () => {
  console.log(`Serveur démarré sur http://localhost:${PORT}`);
});
