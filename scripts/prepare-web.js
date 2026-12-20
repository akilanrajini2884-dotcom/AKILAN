const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");
const WWW_DIR = path.join(ROOT_DIR, "www");

// Allow-list of frontend assets ONLY (never copy server/, api/, .env, node_modules/, or android/)
const FRONTEND_FILES = ["index.html", "manifest.json", "sw.js"];
const FRONTEND_DIRS = ["css", "js", "assets"];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === ".DS_Store" || entry === "Thumbs.db") continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function main() {
  fs.rmSync(WWW_DIR, { recursive: true, force: true });
  fs.mkdirSync(WWW_DIR, { recursive: true });

  for (const file of FRONTEND_FILES) {
    const src = path.join(ROOT_DIR, file);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required frontend file: ${file}`);
    }
    copyRecursive(src, path.join(WWW_DIR, file));
  }

  for (const dir of FRONTEND_DIRS) {
    const src = path.join(ROOT_DIR, dir);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required frontend directory: ${dir}`);
    }
    copyRecursive(src, path.join(WWW_DIR, dir));
  }

  console.log("Prepared www/ with frontend assets only:", [...FRONTEND_FILES, ...FRONTEND_DIRS].join(", "));
}

main();
