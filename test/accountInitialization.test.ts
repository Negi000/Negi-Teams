import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertAccountInitialization, isPassiveInitializationNotice } from '../src/server/master/accountIdentityResponse.ts';

const descriptor='negi-isolated-app-server/3;tools=;metadata=current-selection-v1;account=backend-single-get-v1',home='E:\\owned\\home';
const valid=()=>({userAgent:descriptor,codexHome:home,platformFamily:'windows',platformOs:'windows'});
const notice=()=>({environmentId:null,installationId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',serverName:'fixture-host',status:'disabled'});
test('accepts only the frozen initialize descriptor, platform and admitted home',()=>{
  assertAccountInitialization(valid(),descriptor,home);assertAccountInitialization({...valid(),codexHome:home.toLowerCase()},descriptor,home);
  for(const field of ['userAgent','codexHome','platformFamily','platformOs'])assert.throws(()=>assertAccountInitialization({...valid(),[field]:'wrong'},descriptor,home),/Account initialization invalid/);
});
test('rejects extra, missing, symbol and nonobject initialization values',()=>{
  const symbol=Object.defineProperty(valid(),Symbol('extra'),{value:true});
  for(const raw of [null,[],{},symbol,{...valid(),endpoint:'https://invalid.test'},{userAgent:descriptor,codexHome:home,platformFamily:'windows'}])assert.throws(()=>assertAccountInitialization(raw,descriptor,home),/Account initialization invalid/);
});
test('accepts the one passive disabled status notification without creating evidence',()=>{
  assert.equal(isPassiveInitializationNotice('remoteControl/status/changed',notice()),true);
});
test('rejects active, malformed and unknown notifications',()=>{
  for(const [method,params] of [['account/identity/read',notice()],['remoteControl/status/changed',{...notice(),status:'enabled'}],['remoteControl/status/changed',{...notice(),environmentId:'some-id'}],['remoteControl/status/changed',{...notice(),installationId:'-'.repeat(36)}],['remoteControl/status/changed',{...notice(),serverName:'secret\nline'}],['remoteControl/status/changed',{...notice(),extra:true}],['remoteControl/status/changed',null]] as const)assert.equal(isPassiveInitializationNotice(method,params),false);
});
