import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readBridgeContract, TransferService } from "./orchestration/fileBridge.ts";
import { checkApprovedDrivePlan, checkApprovedMuseHandoff, previewDriveSingleMarkdown, previewDriveTransfer, provisionApprovedDriveExchange,
  publishApprovedDrivePlan, publishApprovedDriveSingleMarkdown, publishApprovedDriveTransfer,
  readDriveTransferReceipts, previewDriveMuseReturn, provisionApprovedDriveMuseReturn, pullApprovedDriveMuseReturn,
  pullApprovedDriveMuseReturnPlan, waitForApprovedDriveMuseReturnPlan } from "./orchestration/fileBridgeDrive.ts";
import { authorizeDriveDesktop, readDriveDesktopClient, type DriveDesktopClient } from "./orchestration/fileBridgeDriveOAuth.ts";
import { FileBridgeDotsReview, previewDotsReviewScope } from "./orchestration/fileBridgeDotsReview.ts";
import { FileBridgeMuseResults, museHandoffFromDriveReceipt, museManifestHash, MuseResultInputError } from "./orchestration/fileBridgeMuse.ts";
import { isMuseReadProbe, museProbeSample } from "./orchestration/fileBridgeMuseProbe.ts";
import { localTask3DotsSource, previewTask3DotsReview } from "./orchestration/task3DotsReview.ts";

function desktopDriveSession(loadClient: () => Promise<DriveDesktopClient>, timeoutMs?: number) {
  let session: ReturnType<typeof authorizeDriveDesktop> | undefined;
  return {
    async getAccessToken() {
      session ??= loadClient().then(client => authorizeDriveDesktop(client, url => {
        console.error("Googleの認証URLをシステムブラウザで開いてください。");
        console.error(url.href);
      }, { timeoutMs }));
      return (await session)();
    },
  };
}

async function main([command, ...args]: string[]) {
  if (command === "sample" && args.length === 1) {
    const root = resolve(args[0]!), source = join(root, "source"), workspace = join(root, "bridge");
    await mkdir(root);
    await mkdir(source);
    await mkdir(workspace);
    const { task, files } = museProbeSample();
    for (const file of files) await writeFile(join(source, file.path), file.text, { flag: "wx" });
    await writeFile(join(root, "task.json"), JSON.stringify(task, null, 2) + "\n", { flag: "wx" });
    return new TransferService(workspace).prepare(task, source);
  }
  if (command === "prepare" && args.length === 3) {
    const [contract, source, workspace] = args as [string, string, string];
    return new TransferService(workspace).prepare(await readBridgeContract(contract), source);
  }
  if ((command === "local-plan" && args.length >= 7) ||
    (command === "local-save" && args.length >= 9 && args[0] === "--approve-local" && /^[a-f0-9]{64}$/.test(args[1]!))) {
    const [taskId, projectId, sourceVersion, source, workspace, objective, ...files] =
      (command === "local-save" ? args.slice(2) : args) as [string, string, string, string, string, string, ...string[]];
    const service = new TransferService(workspace), selection = { taskId, projectId, sourceVersion, objective, files };
    return command === "local-plan" ? service.planLocal(selection, source) : service.saveLocal(selection, source, args[1]!);
  }
  if ((command === "status" || command === "resume") && args.length === 2) {
    const [id, workspace] = args as [string, string];
    const service = new TransferService(workspace);
    const value = await (command === "status" ? service.status(id) : service.resume(id));
    if (!value) throw new Error("File Bridge: task package not found");
    return value;
  }
  if (command === "drive-plan" && args.length >= 4) {
    const includeMuseReturn = args[0] === "--with-muse-return";
    const [id, workspace, folderId, ...permissionIds] = (includeMuseReturn ? args.slice(1) : args) as [string, string, string, ...string[]];
    return previewDriveTransfer(workspace, id, { folderId, permissionIds }, includeMuseReturn);
  }
  if (command === "drive-single-markdown-plan" && args.length === 3) {
    const [id, workspace, exchangeWorkspace] = args as [string, string, string];
    return previewDriveSingleMarkdown(workspace, id, exchangeWorkspace);
  }
  if (command === "drive-single-markdown-publish" && args.length === 6 && args[4] === "--approve-scope" && /^[a-f0-9]{64}$/.test(args[5]!)) {
    const [id, workspace, exchangeWorkspace, clientFile, , approved] = args as [string, string, string, string, string, string];
    const client = await readDriveDesktopClient(clientFile);
    return publishApprovedDriveSingleMarkdown(workspace, id, exchangeWorkspace, client.clientId, approved,
      desktopDriveSession(async () => client, 15 * 60_000));
  }
  if ((command === "drive-check-plan" || command === "muse-handoff-check") &&
    args.length === 5 && args[3] === "--approve-read" && /^[a-f0-9]{64}$/.test(args[4]!)) {
    const [plan, workspace, clientFile, , approved] = args as [string, string, string, string, string];
    const check = command === "drive-check-plan" ? checkApprovedDrivePlan : checkApprovedMuseHandoff;
    return check(workspace, plan, approved, desktopDriveSession(() => readDriveDesktopClient(clientFile)));
  }
  if (command === "drive-publish" && args.length >= 7 && args[4] === "--approve-scope" && /^[a-f0-9]{64}$/.test(args[5]!)) {
    const [id, workspace, folderId, clientFile, , approved, ...permissionIds] = args as [string, string, string, string, string, string, ...string[]];
    return publishApprovedDriveTransfer(workspace, id, { folderId, permissionIds }, approved,
      desktopDriveSession(() => readDriveDesktopClient(clientFile)));
  }
  if (command === "drive-publish-plan" && args.length === 5 && args[3] === "--approve-scope" && /^[a-f0-9]{64}$/.test(args[4]!)) {
    const [plan, workspace, clientFile, , approved] = args as [string, string, string, string, string];
    return publishApprovedDrivePlan(workspace, plan, approved, desktopDriveSession(() => readDriveDesktopClient(clientFile)));
  }
  if (command === "drive-create-exchange" && args.length === 3 && args[2] === "--approve-create-private") {
    const [workspace, clientFile] = args as [string, string, string];
    const client = await readDriveDesktopClient(clientFile);
    return provisionApprovedDriveExchange(workspace, client.clientId, desktopDriveSession(async () => client));
  }
  if (command === "dots-review-plan" && args.length === 2) return previewDotsReviewScope(args[1]!, args[0]!);
  if (command === "muse-return-plan" && args.length === 3) return previewDriveMuseReturn(args[1]!, args[0]!, args[2]!);
  if (command === "muse-return-pull-plan" && args[3] === "--approve-read-return" && /^[a-f0-9]{64}$/.test(args[4]!) &&
    (args.length === 5 || args.length === 7 && args[5] === "--wait-minutes" && /^(?:[1-9]|10)$/.test(args[6]!))) {
    const [plan, workspace, clientFile, , approved] = args as [string, string, string, string, string];
    const session = desktopDriveSession(() => readDriveDesktopClient(clientFile));
    return args.length === 5 ? pullApprovedDriveMuseReturnPlan(workspace, plan, approved, session) :
      waitForApprovedDriveMuseReturnPlan(workspace, plan, approved, session, Number(args[6]) * 60_000);
  }
  if ((command === "muse-return-create" && args[4] === "--approve-create-return" ||
    command === "muse-return-pull" && args[4] === "--approve-read-return") && args.length === 6 && /^[a-f0-9]{64}$/.test(args[5]!)) {
    const [id, workspace, folderId, clientFile, , approved] = args as [string, string, string, string, string, string];
    const drive = desktopDriveSession(() => readDriveDesktopClient(clientFile));
    return command === "muse-return-create" ? provisionApprovedDriveMuseReturn(workspace, id, folderId, approved, drive) :
      pullApprovedDriveMuseReturn(workspace, id, folderId, approved, drive);
  }
  if ((command === "muse-handoff" && args.length === 3) || (command === "muse-probe-status" && args.length === 2)) {
    const [id, workspace, folderId] = args as [string, string, string?];
    const saved = await new TransferService(workspace).status(id);
    if (!saved) throw new Error("File Bridge: task package not found");
    const { manifest } = saved;
    if (command === "muse-handoff") {
      const receipts = await readDriveTransferReceipts(workspace, manifest);
      const receipt = receipts.entries.find(entry => entry.mode === "google-drive" && entry.folderId === folderId);
      const handoff = receipt && museHandoffFromDriveReceipt(manifest, receipt);
      if (!handoff) throw new Error("File Bridge: verified Google Drive task folder not found");
      return handoff;
    }
    if (!isMuseReadProbe(manifest)) throw new Error("File Bridge: task is not the Muse read probe");
    const results = await new FileBridgeMuseResults(workspace).list(manifest);
    return { state: "MUSE_PROBE_READBACK", task_id: id, manifest_sha256: museManifestHash(manifest), needs_check: results.needsCheck,
      observations: results.entries.map(({ id, origin, recordedAt, probe, driveObservations }) => ({ result_id: id, origin, recorded_at: recordedAt,
        instructions: probe?.instructions ?? "unavailable", json: probe?.json ?? "unavailable", producer_verified: false,
        ...(driveObservations ? { drive_observations: driveObservations.map(row => ({ origin: row.origin, recorded_at: row.recordedAt, ...row.drive })) } : {}) })) };
  }
  if (command === "muse-result-import" && args.length === 4 && /^[a-f0-9]{64}$/.test(args[3]!)) {
    const [id, workspace, file, manifestSha256] = args as [string, string, string, string];
    const record = await new FileBridgeMuseResults(workspace).importFile(id, manifestSha256, file);
    return { state: "MUSE_RESULT_RECORDED", task_id: id, result_id: record.id, manifest_sha256: record.manifestSha256,
      origin: record.origin, recorded_at: record.recordedAt, producer_verified: false };
  }
  if (command === "dots-task3-review-plan" && args.length === 5) {
    const [id, setupRoot, root, turnRoot, schedulerPath] = args as [string, string, string, string, string];
    return previewTask3DotsReview(localTask3DotsSource(setupRoot, { root, turnRoot, schedulerPath }), id);
  }
  const reviewPreview = command === "dots-review-package", reviewRequest = command === "dots-request-review";
  if (reviewPreview || reviewRequest) {
    const [id, workspace, scope, ...rest] = args;
    const packageSha256 = reviewRequest ? rest.shift() : undefined;
    if (id && workspace && scope && (!reviewRequest || packageSha256) && (rest.length === 0 || rest.length === 4)) {
      const [setupRoot, root, turnRoot, schedulerPath] = rest;
      const task3 = setupRoot && root && turnRoot && schedulerPath ? localTask3DotsSource(setupRoot, { root, turnRoot, schedulerPath }) : undefined;
      if (rest.length && !task3) throw new Error("File Bridge: Task3 review registration paths are incomplete");
      const review = new FileBridgeDotsReview(workspace, scope, task3);
      return packageSha256 ? review.requestReview(id, packageSha256) : review.package(id);
    }
  }
  throw new Error("Usage: negi-file-bridge sample NEW_DIR | prepare TASK_JSON SOURCE_DIR BRIDGE_DIR | (local-plan | local-save --approve-local SHA256) TASK_ID PROJECT_ID SOURCE_VERSION SOURCE_DIR BRIDGE_DIR OBJECTIVE FILE... | (status|resume|dots-review-plan|muse-probe-status) TASK_ID BRIDGE_DIR | muse-handoff TASK_ID BRIDGE_DIR TASK_DRIVE_FOLDER_ID | muse-result-import TASK_ID BRIDGE_DIR RESULT_JSON MANIFEST_SHA256 | muse-return-plan TASK_ID BRIDGE_DIR TASK_DRIVE_FOLDER_ID | muse-return-create TASK_ID BRIDGE_DIR TASK_DRIVE_FOLDER_ID CLIENT_JSON --approve-create-return SHA256 | muse-return-pull TASK_ID BRIDGE_DIR TASK_DRIVE_FOLDER_ID CLIENT_JSON --approve-read-return SHA256 | muse-return-pull-plan PLAN_JSON BRIDGE_DIR CLIENT_JSON --approve-read-return SHA256 [--wait-minutes 1-10] | dots-task3-review-plan TASK_ID SETUP_ROOT CONVERSATIONS_ROOT TURN_ROOT SCHEDULER_PATH | dots-review-package TASK_ID BRIDGE_DIR SCOPE_JSON [SETUP_ROOT CONVERSATIONS_ROOT TURN_ROOT SCHEDULER_PATH] | dots-request-review TASK_ID BRIDGE_DIR SCOPE_JSON PACKAGE_SHA256 [SETUP_ROOT CONVERSATIONS_ROOT TURN_ROOT SCHEDULER_PATH] | drive-plan [--with-muse-return] TASK_ID BRIDGE_DIR FOLDER_ID PERMISSION_ID... | (drive-check-plan | muse-handoff-check) PLAN_JSON BRIDGE_DIR CLIENT_JSON --approve-read SHA256 | drive-single-markdown-plan TASK_ID BRIDGE_DIR EXCHANGE_BRIDGE_DIR | drive-single-markdown-publish TASK_ID BRIDGE_DIR EXCHANGE_BRIDGE_DIR CLIENT_JSON --approve-scope SHA256 | drive-create-exchange BRIDGE_DIR CLIENT_JSON --approve-create-private | drive-publish TASK_ID BRIDGE_DIR FOLDER_ID CLIENT_JSON --approve-scope SHA256 PERMISSION_ID... | drive-publish-plan PLAN_JSON BRIDGE_DIR CLIENT_JSON --approve-scope SHA256");
}

try { console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2)); }
catch (error) {
  const message = error instanceof MuseResultInputError ? `File Bridge: ${error.message}` :
    error instanceof Error && /^(File Bridge: |Usage: )/.test(error.message) ? error.message : "File Bridge: file or workspace unavailable";
  console.error(message);
  process.exitCode = 1;
}
