import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const templateRoot = new URL("../", import.meta.url);

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the Vector Invaders game shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Vector Invaders — Play in your browser<\/title>/i);
  assert.match(html, /Vector Invaders/);
  assert.match(html, /Browser edition/);
  assert.match(html, /WEB · v(?:<!-- -->)?1\.0\.1/);
  assert.match(html, /<canvas/i);
  assert.match(html, /aria-label="Game controls"/);
  assert.match(html, /Move left/);
  assert.match(html, /Fire/);
  assert.doesNotMatch(html, /CRT/i);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton|Your site is taking shape/i);
});

test("removes the disposable starter preview", async () => {
  const [page, layout, packageJson] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(page, /VectorInvadersGame/);
  assert.match(layout, /Vector Invaders/);
  assert.match(packageJson, /"name": "vector-invaders-web"/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  await assert.rejects(access(new URL("../app/_sites-preview", import.meta.url)));
  await access(new URL("../public/vector-invaders-icon.png", import.meta.url));
  await access(new URL("../public/og.png", import.meta.url));
  await access(new URL("../app/vector-invaders-game.tsx", import.meta.url));
  await access(new URL("../app/globals.css", import.meta.url));
  await access(new URL(".openai/hosting.json", templateRoot));
});
