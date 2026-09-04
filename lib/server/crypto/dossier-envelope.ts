import {
  decryptIntakePiiJson,
  decryptIntakePiiText,
  encryptIntakePiiJson,
  encryptIntakePiiText,
  loadIntakePiiKeyring,
  type IntakePiiKeyring,
} from "@/lib/intake-pii-crypto";
import { canonicalJson, sha256Hex } from "./canonical";

export { canonicalJson, sha256Hex } from "./canonical";

export type DossierEnvelopeTarget = {
  dossierId: string;
  kind: string;
  id: string;
  version: number;
};

function safeSegment(value: string, name: string) {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(value)) {
    throw new TypeError(`${name} is not a safe envelope context segment.`);
  }
  return value;
}

export function dossierEnvelopeContext(target: DossierEnvelopeTarget) {
  if (!Number.isInteger(target.version) || target.version < 1) {
    throw new TypeError("version must be a positive integer.");
  }
  return [
    "dossier",
    safeSegment(target.dossierId, "dossierId"),
    safeSegment(target.kind, "kind"),
    safeSegment(target.id, "id"),
    `v${target.version}`,
  ].join(":");
}

export async function dossierKeyring() {
  return loadIntakePiiKeyring();
}

export async function encryptDossierText(
  value: string,
  target: DossierEnvelopeTarget,
  keyring?: IntakePiiKeyring,
) {
  return encryptIntakePiiText(value, dossierEnvelopeContext(target), keyring ?? await dossierKeyring());
}

export async function decryptDossierText(
  value: string,
  target: DossierEnvelopeTarget,
  keyring?: IntakePiiKeyring,
) {
  return decryptIntakePiiText(value, dossierEnvelopeContext(target), keyring ?? await dossierKeyring());
}

export async function encryptDossierJson(
  value: unknown,
  target: DossierEnvelopeTarget,
  keyring?: IntakePiiKeyring,
) {
  return encryptIntakePiiJson(value, dossierEnvelopeContext(target), keyring ?? await dossierKeyring());
}

export async function decryptDossierJson<T>(
  value: string,
  target: DossierEnvelopeTarget,
  keyring?: IntakePiiKeyring,
) {
  return decryptIntakePiiJson<T>(value, dossierEnvelopeContext(target), keyring ?? await dossierKeyring());
}

export function opaqueId(prefix: string) {
  safeSegment(prefix, "prefix");
  return `${prefix}_${crypto.randomUUID()}`;
}
