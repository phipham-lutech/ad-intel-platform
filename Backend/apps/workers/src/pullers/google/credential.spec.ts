import { SecretUnreadableError } from "@adintel/platform-clients";

import { readGoogleAccess } from "./credential";
import { GoogleCredentialError } from "./errors";
import { credentialRecord } from "./testing/fake-google";

const SECRET = {
  client_email: "reader@example-project.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
  token_uri: "https://oauth2.example.test/token",
};

function readerOf(plain: unknown): { decrypt: (stored: string) => string } {
  return { decrypt: () => (typeof plain === "string" ? plain : JSON.stringify(plain)) };
}

describe("readGoogleAccess", () => {
  it("reads the service account key from the decrypted secret", () => {
    const access = readGoogleAccess(credentialRecord(), readerOf(SECRET));
    expect(access).toEqual({
      key: { clientEmail: SECRET.client_email, privateKey: SECRET.private_key, tokenUri: SECRET.token_uri },
      loginCustomerId: null,
      developerToken: null,
    });
  });

  it("reads the layout the API stores: the key file as text next to the MCC id and developer token", () => {
    const stored = {
      service_account_json: JSON.stringify(SECRET),
      login_customer_id: "783-784-3880",
      developer_token: "dev-secret",
    };
    expect(readGoogleAccess(credentialRecord(), readerOf(stored))).toEqual({
      key: { clientEmail: SECRET.client_email, privateKey: SECRET.private_key, tokenUri: SECRET.token_uri },
      loginCustomerId: "7837843880",
      developerToken: "dev-secret",
    });
  });

  it("falls back to the Google token endpoint when the key names none", () => {
    const access = readGoogleAccess(credentialRecord(), readerOf({ ...SECRET, token_uri: undefined }));
    expect(access.key.tokenUri).toBe("https://oauth2.googleapis.com/token");
  });

  it("takes the MCC id and developer token from the secret first and from meta otherwise", () => {
    const fromMeta = readGoogleAccess(
      credentialRecord({ meta: { login_customer_id: "783-784-3880", developer_token: "dev-meta" } }),
      readerOf(SECRET),
    );
    expect(fromMeta).toMatchObject({ loginCustomerId: "7837843880", developerToken: "dev-meta" });
    const fromSecret = readGoogleAccess(
      credentialRecord({ meta: { login_customer_id: "1112223330" } }),
      readerOf({ ...SECRET, login_customer_id: 7837843880, developer_token: "dev-secret" }),
    );
    expect(fromSecret).toMatchObject({ loginCustomerId: "7837843880", developerToken: "dev-secret" });
  });

  it("reports an unreadable ciphertext, bad JSON, a missing field and a bad MCC id as credential errors", () => {
    const unreadable = {
      decrypt: () => {
        throw new SecretUnreadableError();
      },
    };
    expect(() => readGoogleAccess(credentialRecord(), unreadable)).toThrow(GoogleCredentialError);
    expect(() => readGoogleAccess(credentialRecord(), unreadable)).toThrow(/SECRET_UNREADABLE/);
    const badSecrets = [
      "{oops",
      { service_account_json: "{oops" },
      { service_account_json: "[]" },
      { client_email: "x@y.z" },
      { ...SECRET, login_customer_id: "12" },
    ];
    for (const bad of badSecrets) {
      expect(() => readGoogleAccess(credentialRecord(), readerOf(bad))).toThrow(/GOOGLE_KEY_INVALID/);
    }
  });

  it("lets an unexpected decryption failure surface instead of blaming the credential", () => {
    const broken = {
      decrypt: () => {
        throw new Error("disk on fire");
      },
    };
    expect(() => readGoogleAccess(credentialRecord(), broken)).toThrow("disk on fire");
  });
});
