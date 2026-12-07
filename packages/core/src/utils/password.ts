import crypto from 'node:crypto';

/**
 * Used to create a long salt for each individual user
 * @returns a 256 byte / 512 character hex string
 */
export function generateSalt(): Promise<string> {
  return new Promise((resolve) => {
    crypto.randomBytes(256, function (ex, salt) {
      resolve(salt.toString('hex'));
    });
  });
}

/**
 * Hashes passwords through sha512 1000 times
 * returns a 512 byte / 1024 character hex string
 * @param password
 * @param salt
 * @param iterations
 * @returns
 */
export function hashPassword(
  password: string,
  salt: string,
  iterations: number
): Promise<string> {
  return new Promise((resolve) => {
    crypto.pbkdf2(
      password,
      salt,
      iterations,
      512,
      'sha512',
      function (err, hash) {
        resolve(hash.toString('hex'));
      }
    );
  });
}
