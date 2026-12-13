const { mkdir, copyFile } = require("node:fs/promises");
const path = require("node:path");

const root = __dirname;
const output = path.join(root, "dist");
const files = [
  "index.html",
  "style.css",
  "verification.js",
  "manifest.json",
  "service-worker.js",
  "icon-192.png",
  "icon-512.png"
];

async function build() {
  await mkdir(output, { recursive: true });
  await Promise.all(files.map(file => copyFile(path.join(root, file), path.join(output, file))));
  console.log(`Copied ${files.length} app files to dist.`);
}

build().catch(error => {
  console.error("Could not build the static app:", error);
  process.exitCode = 1;
});
