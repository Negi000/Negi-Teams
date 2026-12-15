/** Pure wire validation only. This function cannot create account/Task authority. */
export function parseAccountIdentityResponse(raw: unknown, expectedNonce: string): string {
  const required = ['version','nonce','accountId','backendVerified','credentialRefreshPerformed'];
  if (!/^[a-f0-9]{64}$/.test(expectedNonce) || raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw Error('Account identity response invalid');
  const keys=Reflect.ownKeys(raw);
  if (keys.length!==required.length || !keys.every(key=>typeof key==='string'&&required.includes(key)))
    throw Error('Account identity response invalid');
  const value=raw as Record<string,unknown>;
  if (value.version!==1 || value.nonce!==expectedNonce || value.backendVerified!==true || value.credentialRefreshPerformed!==false ||
      typeof value.accountId!=='string' || !/^[\x21-\x7e]{1,512}$/.test(value.accountId))
    throw Error('Account identity response invalid');
  return value.accountId;
}

/** Validates only the frozen initialize contract; it grants no live capability. */
export function assertAccountInitialization(raw:unknown,descriptor:string,home:string):void {
  const required=['userAgent','codexHome','platformFamily','platformOs'];
  if(raw===null||typeof raw!=='object'||Array.isArray(raw)||Reflect.ownKeys(raw).length!==4||
    !Reflect.ownKeys(raw).every(key=>typeof key==='string'&&required.includes(key)))throw Error('Account initialization invalid');
  const value=raw as Record<string,unknown>;
  if(value.userAgent!==descriptor||typeof value.codexHome!=='string'||value.codexHome.toLowerCase()!==home.toLowerCase()||value.platformFamily!=='windows'||value.platformOs!=='windows')
    throw Error('Account initialization invalid');
}

/** A fixed disabled-status notice is ignored; it is never account evidence. */
export function isPassiveInitializationNotice(method:string,params:unknown):boolean {
  const required=['environmentId','installationId','serverName','status'];
  if(method!=='remoteControl/status/changed'||params===null||typeof params!=='object'||Array.isArray(params)||Reflect.ownKeys(params).length!==4||
    !Reflect.ownKeys(params).every(key=>typeof key==='string'&&required.includes(key)))return false;
  const value=params as Record<string,unknown>;
  return value.status==='disabled'&&value.environmentId===null&&typeof value.serverName==='string'&&value.serverName.length<=256&&!/[\x00-\x1f\x7f]/.test(value.serverName)&&
    typeof value.installationId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.installationId);
}
