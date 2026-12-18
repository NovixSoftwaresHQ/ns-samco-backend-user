import { hash, verify } from "@node-rs/argon2";

// Algorithm.Argon2id from @node-rs/argon2 (an ambient const enum, so referenced by value).
const ARGON2ID = 2;

// OWASP-recommended Argon2id baseline (19 MiB, 2 iterations, 1 lane).
const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Used to keep login timing similar when the e-mail does not exist.
let dummyHash: Promise<string> | undefined;
export function dummyVerify(password: string): Promise<boolean> {
  dummyHash ??= hashPassword("timing-equaliser-not-a-real-password");
  return dummyHash.then((h) => verifyPassword(h, password));
}
