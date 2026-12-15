import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCoreLaunchArguments } from "../src/server/coreLaunchArguments.ts";

test("launch argument parsing preserves local, mobile and default entrypoints", () => {
  assert.deepEqual(parseCoreLaunchArguments([]), {});
  for (const flag of ["--state-root", "--profile"] as const) {
    const selection = { kind: flag === "--profile" ? "profile" : "state-root", path: "D:/Existing data" };
    assert.deepEqual(parseCoreLaunchArguments([flag, selection.path]), { selection });
    for (const port of [80, 8787, 65535]) {
      const mobileOrigin = "http://127.0.0.1:" + port;
      assert.deepEqual(parseCoreLaunchArguments(["--mobile-core", mobileOrigin]), { mobileOrigin });
      assert.deepEqual(parseCoreLaunchArguments(["--mobile-core", mobileOrigin, flag, selection.path]), { mobileOrigin, selection });
    }
  }
});

test("only explicit profile launches accept a phase and parsing never mutates the arguments", () => {
  for (const phase of ["storage-maintenance", "task3"] as const) {
    for (const prefix of [[], ["--mobile-core", "http://127.0.0.1:8788"]]) {
      const args = [...prefix, "--profile", "D:/Existing data/launch.json", "--phase", phase], copy = [...args];
      const value = parseCoreLaunchArguments(Object.freeze(args));
      assert.deepEqual(args, copy); assert.equal(value.phase, phase);
      assert.equal(value.selection?.kind, "profile");
      assert.equal(Object.isFrozen(value), true); assert.equal(Object.isFrozen(value.selection), true);
    }
  }
});

test("malformed and ambiguous launches are rejected before selecting storage", () => {
  for (const args of [
    ["--phase", "task3"], ["--state-root", "D:/state", "--phase", "task3"],
    ["--mobile-core", "http://127.0.0.1:8787", "--phase", "task3"],
    ["--profile", "D:/launch.json", "--phase", "automatic"],
    ["--profile", "D:/launch.json", "--phase", "task3", "--phase", "task3"],
    ["--phase", "task3", "--profile", "D:/launch.json"], ["--profile", "--phase", "task3"],
    ["--profile"], ["--state-root", ""], ["--profile", "D:/a", "--state-root", "D:/b"],
    ["--mobile-core", "https://127.0.0.1:8787"], ["--mobile-core", "http://localhost:8787"],
    ["--mobile-core", "http://127.0.0.1:0"], ["--mobile-core", "http://127.0.0.1:65536"],
    ["--mobile-core", "http://127.0.0.1:8787/path"], ["--unknown", "D:/path"],
  ]) assert.throws(() => parseCoreLaunchArguments(args), undefined, JSON.stringify(args));
});
