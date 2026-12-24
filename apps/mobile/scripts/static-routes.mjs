import { copyFileSync } from "node:fs";

// Static hosts serve 404.html for unknown paths and need a bracket-free target for the /records/:id rewrite.
const dist = new URL("../dist/", import.meta.url);
copyFileSync(new URL("+not-found.html", dist), new URL("404.html", dist));
copyFileSync(new URL("records/%5Bid%5D.html", dist), new URL("record-detail.html", dist));
