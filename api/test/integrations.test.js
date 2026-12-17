import test from "node:test";
import assert from "node:assert/strict";
import { decryptSecret, encryptSecret, publicIntegrationStatus, validateEndpoint } from "../src/integrations.js";

const master = "streamsphere-test-encryption-key-2026-with-more-than-32-chars";

test("integration secrets encrypt and decrypt without storing plaintext", () => {
  const secret = "sk-test-super-secret", encrypted = encryptSecret(secret, master);
  assert.equal(JSON.stringify(encrypted).includes(secret), false);
  assert.equal(decryptSecret(encrypted, master), secret);
});

test("encrypted integration secret cannot be opened with another master key", () => {
  const encrypted = encryptSecret("private-token", master);
  assert.throws(() => decryptSecret(encrypted, "another-master-key-that-is-also-long-enough"));
});

test("production endpoint validation requires HTTPS and rejects embedded credentials", () => {
  assert.equal(validateEndpoint("https://ai.example.test/v1", true), "https://ai.example.test/v1");
  assert.throws(() => validateEndpoint("http://ai.example.test", true));
  assert.throws(() => validateEndpoint("https://user:pass@ai.example.test", true));
});

test("integration status exposes status but never secret values", () => {
  const state = { integrations: {
    ai: { baseUrl: "https://ai.example.test/v1", model: "test-model", authMode: "bearer", encryptedApiKey: encryptSecret("do-not-return-this", master) },
    media: { baseUrl: "https://media.example.test", encryptedToken: encryptSecret("media-secret", master) }
  }};
  const status = publicIntegrationStatus(state, { APP_CONFIG_ENCRYPTION_KEY: master });
  assert.equal(status.ai.configured, true);
  assert.equal(status.media.configured, true);
  assert.equal(JSON.stringify(status).includes("do-not-return-this"), false);
  assert.equal(JSON.stringify(status).includes("media-secret"), false);
});
