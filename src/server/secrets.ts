import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, type Transaction } from "./db";
import { secretRefs } from "./db/schema";

function key() {
  const value = Buffer.from(process.env.BOTBOT_ENCRYPTION_KEY ?? "", "base64");
  if (value.length !== 32) throw new Error("BOTBOT_ENCRYPTION_KEY must be 32 base64-encoded bytes");
  return value;
}

export function seal(value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function unseal(value: string): unknown {
  const [version, iv, tag, body] = value.split(".");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Unsupported encrypted credential");
  const cipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  cipher.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([cipher.update(Buffer.from(body, "base64url")), cipher.final()]).toString("utf8"));
}

export async function saveSecret(tx: Transaction, value: unknown) {
  const [secret] = await tx.insert(secretRefs).values({ ciphertext: seal(value) }).returning({ id: secretRefs.id });
  return secret.id;
}

export async function readSecret(id: string, database: typeof db | Transaction = db) {
  const secret = await database.query.secretRefs.findFirst({ where: eq(secretRefs.id, id) });
  if (!secret) throw new Error("Credential reference missing");
  return unseal(secret.ciphertext);
}
