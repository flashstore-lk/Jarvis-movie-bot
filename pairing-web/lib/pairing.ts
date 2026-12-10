import { createCipheriv, randomBytes } from "node:crypto";
import { randomUUID } from "node:crypto";
import { requireSupabase } from "./supabase";
import { dispatchWorkerWorkflow } from "./github";

function encryptionKey(): Buffer {
  const secret = (process.env.SESSION_SECRET || "").trim();
  if (!secret) throw new Error("SESSION_SECRET must be configured in Vercel for secure pairing-code storage.");
  const key = /^[a-f0-9]{64}$/i.test(secret) ? Buffer.from(secret, "hex") : Buffer.from(secret, "base64");
  if (key.length !== 32) throw new Error("SESSION_SECRET must be a 32-byte Base64 or 64-character hexadecimal key.");
  return key;
}

function encryptPhoneNumber(phoneNumber: string) {
  if (!phoneNumber) return { phone_ciphertext: null, phone_iv: null, phone_auth_tag: null };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(phoneNumber, "utf8"), cipher.final()]);
  return {
    phone_ciphertext: encrypted.toString("base64"),
    phone_iv: iv.toString("base64"),
    phone_auth_tag: cipher.getAuthTag().toString("base64"),
  };
}

export async function startPairing(phoneNumber = "") {
  const db = requireSupabase();
  const { data: current, error: readError } = await db.from("jarvis_pairing_state").select("status,updated_at").eq("id", 1).maybeSingle();
  if (readError) throw new Error(readError.message);
  const pairingStillActive = current && ["starting", "qr", "code"].includes(String(current.status)) && Date.now() - new Date(current.updated_at).getTime() < 60 * 60 * 1000;
  if (pairingStillActive) throw new Error("A WhatsApp pairing session is already active. Wait for it to finish before starting another.");

  const pairingId = randomUUID();
  const encryptedPhone = encryptPhoneNumber(phoneNumber);
  const { error: saveError } = await db.from("jarvis_pairing_state").upsert({
    id: 1,
    pairing_id: pairingId,
    status: "starting",
    phone_number: null,
    ...encryptedPhone,
    qr_data: null,
    pairing_code: null,
    account_jid: null,
    error_message: null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (saveError) throw new Error(saveError.message);
  try {
    await dispatchWorkerWorkflow({
      workflow: process.env.WORKER_PAIRING_WORKFLOW || "pair.yml",
      inputs: { pairing_id: pairingId },
    });
  } catch (error) {
    await db.from("jarvis_pairing_state").update({ status: "failed", phone_number: null, phone_ciphertext: null, phone_iv: null, phone_auth_tag: null, error_message: error instanceof Error ? error.message : "Pairing dispatch failed", updated_at: new Date().toISOString() }).eq("id", 1);
    throw error;
  }
  return pairingId;
}
