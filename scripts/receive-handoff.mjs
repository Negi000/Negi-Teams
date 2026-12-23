// Local agent. Config and approved digest are provisioned outside the transfer.
import {readFile} from "node:fs/promises";
import {receiveTransfer} from "../src/server/orchestration/task3Transfer.ts";
if(process.argv.length!==3)throw Error("receive-handoff LOCAL.json");
const config=JSON.parse(await readFile(process.argv[2],"utf8"));
console.log(JSON.stringify(await receiveTransfer(config)));
