import {createHash, createHmac, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive = promisify(scrypt);
const parameters = {N:2 ** 17, r:8, p:1, maxmem:160 * 1024 * 1024};
const saltSize = 16;
const keySize = 32;
const hashPattern = /^scrypt-v1\$([a-f\d]{32})\$([a-f\d]{64})$/;

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const equal = (left, right) => timingSafeEqual(Buffer.from(sha256(left), 'hex'), Buffer.from(sha256(right), 'hex'));

export function authDigest(secret, purpose, value) {
  return createHmac('sha256', secret).update(purpose).update('\0').update(value).digest('hex');
}

export async function hashPassword(password) {
  const salt = randomBytes(saltSize);
  const hash = await derive(password, salt, keySize, parameters);
  return 'scrypt-v1$' + salt.toString('hex') + '$' + hash.toString('hex');
}

export async function checkPassword(password, stored) {
  const match = hashPattern.exec(stored ?? '');
  const salt = match ? Buffer.from(match[1], 'hex') : Buffer.alloc(saltSize);
  const hash = await derive(password, salt, keySize, parameters);
  return Boolean(match && timingSafeEqual(hash, Buffer.from(match[2], 'hex')));
}
