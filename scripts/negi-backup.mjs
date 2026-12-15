// Run from the installed checkout: node --import tsx scripts/negi-backup.mjs ...
import {backupSavedStorage,verifyBackupArchive,restoreBackupArchive,readRestoredSettings} from "../src/server/orchestration/storageBackupArchive.ts";
import {readArchiveConversations} from "../src/server/orchestration/storageArchiveHistory.ts";
import {readRestoredTask3Review} from "../src/server/orchestration/archivedTask3Review.ts";
const [action,...args]=process.argv.slice(2);
const usage=`使用方法:
  backup <停止済みsetupの絶対パス> <新しいbackupの絶対パス>
  verify <backupの絶対パス> <保存時に出力されたsha256>
  restore <backupの絶対パス> <保存時に出力されたsha256> <新しい復元先の絶対パス>
  settings <復元先の絶対パス> <保存時に出力されたsha256>
  conversations <復元先の絶対パス> <保存時に出力されたsha256> [表示開始位置] [欠損一覧の開始位置]
  task3 <復元先の絶対パス> <保存時に出力されたsha256> <Task3のID>
復元は履歴保存用です。通常起動・実行・反映・undoはまだ許可しません。
既存保存先は上書きしません。失敗時のpending保存は保持します。`;
try{
  let result;
  if(action==="backup"&&args.length===2)result=await backupSavedStorage(...args);
  else if(action==="verify"&&args.length===2)result=await verifyBackupArchive(...args);
  else if(action==="restore"&&args.length===3)result=await restoreBackupArchive(...args);
  else if(action==="settings"&&args.length===2)result=await readRestoredSettings(...args);
  else if(action==="conversations"&&args.length>=2&&args.length<=4)result=await readArchiveConversations(args[0],args[1],args[2]===undefined?0:Number(args[2]),3,args[3]===undefined?0:Number(args[3]));
  else if(action==="task3"&&args.length===3)result=await readRestoredTask3Review(...args);
  else throw Error(usage);
  console.log(JSON.stringify(result,null,2));
}catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
