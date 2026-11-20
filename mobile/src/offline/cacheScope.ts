/** 缓存作用域：服务器地址 + 用户名。 */
export interface MailCacheScope {
  serverUrl: string;
  username: string;
}

/** 作用域短哈希（双 FNV-1a → 16 位 hex）：不把用户名明文写进键名。 */
export function cacheScopeId(scope: MailCacheScope): string {
  const input = `${scope.serverUrl.trim().toLowerCase()}\u0000${scope.username.trim()}`;
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}
