// Offline: node --import ./scripts/ts-loader.mjs --experimental-strip-types scripts/test-x-meter.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runWithKeys } from "../src/lib/keyscope";
import { costOf, withMeter } from "../src/lib/meter";

const cwd = process.cwd(), tmp = mkdtempSync(path.join(tmpdir(), "devit-x-"));
const originalFetch = globalThis.fetch;
process.chdir(tmp);
process.env.TWITTERAPI_IO_KEY = "mock-server";
delete process.env.MODEL_PRICES;
try {
  const { readX, twitterApi } = await import("../src/lib/research");
  const calls: string[] = [];
  let reply = () => Response.json({ code: "service_discontinued" }, { status: 410 });
  globalThis.fetch = async (input, init) => {
    const host = new URL(String(input)).hostname;
    calls.push(host);
    if (host !== "api.twitterapi.io") return new Response(null, { status: 503 });
    return reply();
  };

  // Even the minimum per-request amount must not be added for a retired endpoint.
  assert.deepEqual(await withMeter(() => twitterApi("example")), { value: null, usd: 0 });
  assert.deepEqual(calls, ["api.twitterapi.io"]);

  mkdirSync("data/x", { recursive: true });
  const posts = [{ id: "cached" }];
  writeFileSync("data/x/example.json", JSON.stringify({ posts, at: 0 }));
  const stale = await withMeter(() => readX("example"));
  assert.deepEqual(stale.value?.posts, posts);
  assert.equal(stale.usd, 0);
  assert.deepEqual(calls.slice(1), ["api.twitterapi.io", "syndication.twitter.com"]);

  reply = () => Response.json({ tweets: [] });
  assert.equal((await withMeter(() => twitterApi("example"))).usd, 0.00015);
  const tweets = ["1", "2"].map(id => ({ id, text: "post", author: { userName: "example" } }));
  reply = () => Response.json({ data: { tweets } });
  const live = await withMeter(() => twitterApi("example"));
  assert.equal(live.value?.posts.length, 2);
  assert.equal(live.usd, costOf("twitterapi:tweet", 0, 2));
  const owner = await runWithKeys({ twitterapi: "mock-owner" }, () => withMeter(() => twitterApi("example")));
  assert.equal(owner.value?.posts.length, 2);
  assert.equal(owner.usd, 0);
  console.log("X meter checks passed");
} finally {
  globalThis.fetch = originalFetch;
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
}
