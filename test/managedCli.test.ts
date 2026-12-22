import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { test } from "node:test";
import { managedCodex, managedEntry, stableVersion } from "../src/server/backends/managedCli.ts";
import { withoutControlPlaneEnv } from "../src/server/controlPlaneEnv.ts";

test("managed selection pins a versioned path, never a command or prerelease", async () => {
  const root = await mkdtemp(join(tmpdir(),"negi-versions-"));
  try {
    for (const invalid of ["../x","0.179.0-alpha.5.1","00.1.0","0.1.0\n","latest","1.2.3;run"]) {
      assert.equal(stableVersion(invalid),false);
      await writeFile(join(root,"codex.version"),invalid);
      await assert.rejects(managedCodex(root));
    }
    const path = managedEntry(root,"codex","0.179.0");
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,"");
    await writeFile(join(root,"codex.version"),"0.179.0");
    assert.deepEqual(await managedCodex(root),{executable:path,version:"0.179.0"});
    assert.deepEqual(withoutControlPlaneEnv({NEGI_CLI_UPDATE_ROOT:root}),{});
  } finally {await rm(root,{recursive:true,force:true});}
});
