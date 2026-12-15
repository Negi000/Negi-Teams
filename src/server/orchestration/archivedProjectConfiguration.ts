import { join } from "node:path";
import { openArchivedTaskProofs } from "./archivedTaskProofs.ts";
import { readProjectConfigurationEvidence, readSignedSetupPublication,
  type ConfigurationPublication, type SignedSetupPublication } from "./savedProjectConfigurationEvidence.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";

/** Interpret original signed settings through one pinned archive session.
 * Logical paths remain unchanged. No live root, key, writer or admission is used. */
export async function readArchivedProjectConfigurationEvidence(snapshot:ReadOnlyArchive) {
  snapshot.assertActive();
  const setup=snapshot.units[0];
  if(setup?.id!=="setup")throw Error("Archived settings setup unit missing");
  const root=setup.logicalRoot, revisions=join(root,"configuration-revisions");
  if((await snapshot.stat(revisions))?.kind!=="directory")throw Error("Archived configuration history missing");
  // Retain the native setup reader's auxiliary storage/key checks. This does
  // not interpret initialization receipts or grant a Vault writer authority.
  if((await snapshot.stat(join(root,"vault-initializations")))?.kind!=="directory")throw Error("Archived Vault initialization storage missing");
  await openArchivedTaskProofs(snapshot,join(root,"vault-initialization-approvals"),160_000);
  // Both native settings stores use the standard 24KB human receipt bound.
  const initial=await openArchivedTaskProofs(snapshot,join(root,"profile-approvals"));
  const proofs=await openArchivedTaskProofs(snapshot,join(root,"configuration-approvals"));
  async function json<T>(path:string,limit:number):Promise<T> {
    const info=await snapshot.stat(path);
    if(info?.kind!=="file"||info.size===null||info.size>limit)throw Error("Archived settings record invalid or exceeds bound");
    return JSON.parse((await snapshot.readFile(path,limit)).toString("utf8")) as T;
  }
  return readProjectConfigurationEvidence({
    async first(){
      const path=join(root,"setup.json");
      if(await snapshot.stat(path)===null)return null;
      const saved=await readSignedSetupPublication(await json<SignedSetupPublication>(path,24_000),id=>initial.read(id));
      return saved.preview;
    },
    names:()=>snapshot.names(revisions),
    publication:version=>json<ConfigurationPublication>(join(revisions,String(version).padStart(5,"0")+".json"),500_000),
    proofNames:()=>snapshot.names(proofs.root),
    readProof:id=>proofs.read(id),
  });
}
export async function readArchivedProjectConfiguration(snapshot:ReadOnlyArchive) {
  return (await readArchivedProjectConfigurationEvidence(snapshot)).history;
}
