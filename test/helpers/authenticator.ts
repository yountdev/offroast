import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest();

/** A software passkey, just enough WebAuthn to register and sign in. */
export function authenticator(rpID: string, origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const id = randomBytes(32);
  const cose = Buffer.concat([
    Buffer.from("a5010203262001215820", "hex"),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from("225820", "hex"),
    Buffer.from(jwk.y!, "base64url"),
  ]);
  const client = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const data = (flags: number, rest = Buffer.alloc(0)) =>
    Buffer.concat([sha(rpID), Buffer.from([flags, 0, 0, 0, 0]), rest]);
  const base = { id: b64(id), rawId: b64(id), type: "public-key" as const, clientExtensionResults: {} };
  return {
    id: base.id,
    register(challenge: string): RegistrationResponseJSON {
      const auth = data(0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]));
      // { fmt: "none", attStmt: {}, authData: bytes }
      const attestation = Buffer.concat([
        Buffer.from("a363666d74646e6f6e656761747453746d74a068617574684461746158", "hex"),
        Buffer.from([auth.length]),
        auth,
      ]);
      return {
        ...base,
        response: {
          clientDataJSON: b64(client("webauthn.create", challenge)),
          attestationObject: b64(attestation),
          transports: ["internal"],
        },
      };
    },
    signIn(challenge: string): AuthenticationResponseJSON {
      const auth = data(0x05);
      const json = client("webauthn.get", challenge);
      return {
        ...base,
        response: {
          clientDataJSON: b64(json),
          authenticatorData: b64(auth),
          signature: b64(sign("sha256", Buffer.concat([auth, sha(json)]), privateKey)),
        },
      };
    },
  };
}
