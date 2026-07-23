import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";

const pagesOutput = new URL("../pages-dist/", import.meta.url);

test("builds a self-contained GitHub Pages site", async () => {
  const [html, assetFiles] = await Promise.all([
    readFile(new URL("index.html", pagesOutput), "utf8"),
    readdir(new URL("assets/", pagesOutput)),
  ]);

  assert.match(html, /<title>Vector Invaders — Play in your browser<\/title>/i);
  assert.match(html, /\/vector-invaders\/assets\//);
  assert.match(html, /https:\/\/mikequinlan\.github\.io\/vector-invaders\/og\.png/);
  assert.ok(assetFiles.some((name) => /^index-.*\.js$/.test(name)));
  assert.ok(assetFiles.some((name) => /^index-.*\.css$/.test(name)));
  await access(new URL("og.png", pagesOutput));
  await access(new URL("vector-invaders-icon.png", pagesOutput));
});

test("the static entry point reuses the production game component", async () => {
  const [entryPoint, gameSource, packageJson] = await Promise.all([
    readFile(new URL("../static-site/main.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/vector-invaders-game.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(entryPoint, /VectorInvadersGame/);
  assert.match(gameSource, /const VERSION = "1\.0\.2"/);
  assert.match(packageJson, /"build:pages"/);
});
