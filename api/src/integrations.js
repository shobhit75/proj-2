import express from "express";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { askCentralAI } from "./ai.js";

function encryptionKey(masterSecret = process.env.APP_CONFIG_ENCRYPTION_KEY) {
  const value = String(masterSecret || "");
  if (value.length < 32) {
    const error = new Error("APP_CONFIG_ENCRYPTION_KEY must contain at least 32 characters.");
    error.status = 503;
    throw error;
  }
  return createHash("sha256").update(value, "utf8").digest();
}

export function encryptSecret(value, masterSecret = process.env.APP_CONFIG_ENCRYPTION_KEY) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(masterSecret), iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return { version: 1, iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), data: ciphertext.toString("base64url") };
}

export function decryptSecret(envelope, masterSecret = process.env.APP_CONFIG_ENCRYPTION_KEY) {
  if (!envelope || envelope.version !== 1) throw new Error("Stored integration secret has an unsupported format.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(masterSecret), Buffer.from(envelope.iv, "base64url"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64url")), decipher.final()]).toString("utf8");
}

export function validateEndpoint(value, production = process.env.NODE_ENV === "production") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length > 1000) throw Object.assign(new Error("Endpoint URL is too long."), { status: 422 });
  let url;
  try { url = new URL(raw); } catch { throw Object.assign(new Error("Enter a valid absolute endpoint URL."), { status: 422 }); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Object.assign(new Error("Use an HTTP(S) endpoint without embedded credentials, query parameters or fragments."), { status: 422 });
  }
  if (production && url.protocol !== "https:") throw Object.assign(new Error("Production integrations must use HTTPS."), { status: 422 });
  return url.toString().replace(/\/+$/, "");
}

function configuredValues(state, env = process.env) {
  const savedAI = state.integrations?.ai, savedMedia = state.integrations?.media;
  const aiApiKey = savedAI?.encryptedApiKey ? decryptSecret(savedAI.encryptedApiKey, env.APP_CONFIG_ENCRYPTION_KEY) : String(env.AI_APP_KEY || "");
  const mediaToken = savedMedia?.encryptedToken ? decryptSecret(savedMedia.encryptedToken, env.APP_CONFIG_ENCRYPTION_KEY) : String(env.MEDIA_ENGINE_TOKEN || "");
  return {
    ai: {
      baseUrl: savedAI ? String(savedAI.baseUrl || "") : String(env.AI_GATEWAY_URL || ""),
      apiKey: aiApiKey,
      model: savedAI ? String(savedAI.model || "openai/gpt-4o-mini") : String(env.AI_MODEL || "openai/gpt-4o-mini"),
      authMode: savedAI ? (savedAI.authMode === "bearer" ? "bearer" : "app-key") : (env.AI_AUTH_HEADER === "Authorization" ? "bearer" : "app-key")
    },
    media: {
      baseUrl: savedMedia ? String(savedMedia.baseUrl || "") : String(env.MEDIA_ENGINE_URL || ""),
      token: mediaToken
    }
  };
}

export function publicIntegrationStatus(state, env = process.env) {
  const values = configuredValues(state, env);
  return {
    ai: { baseUrl: values.ai.baseUrl, model: values.ai.model, authMode: values.ai.authMode, hasApiKey: Boolean(values.ai.apiKey), configured: Boolean(values.ai.baseUrl && values.ai.apiKey) },
    media: { baseUrl: values.media.baseUrl, hasToken: Boolean(values.media.token), configured: Boolean(values.media.baseUrl && values.media.token) }
  };
}

export async function restoreIntegrationEnvironment(store, env = process.env) {
  const state = await store.read(), values = configuredValues(state, env);
  if (state.integrations?.ai) {
    env.AI_GATEWAY_URL = values.ai.baseUrl;
    env.AI_APP_KEY = values.ai.apiKey;
    env.AI_MODEL = values.ai.model;
    env.AI_AUTH_HEADER = values.ai.authMode === "bearer" ? "Authorization" : "X-App-Key";
  }
  if (state.integrations?.media) {
    env.MEDIA_ENGINE_URL = values.media.baseUrl;
    env.MEDIA_ENGINE_TOKEN = values.media.token;
  }
  return values;
}

function integrationError(res, error) {
  const status = Number(error.status) || 500;
  return res.status(status).json({ error: status >= 500 ? (status === 503 ? error.message : "INTEGRATION_OPERATION_FAILED") : error.message });
}

export function createIntegrationsRouter({ store, requireAuth, requireRole, requireCsrf, audit }) {
  const router = express.Router();
  router.get("/", requireAuth, requireRole("administrator"), async (req, res) => {
    try { res.setHeader("Cache-Control", "no-store"); res.json(publicIntegrationStatus(await store.read())); }
    catch (error) { integrationError(res, error); }
  });

  router.put("/", requireAuth, requireRole("administrator"), requireCsrf, async (req, res) => {
    try {
      const currentState = await store.read(), current = configuredValues(currentState), body = req.body || {};
      const aiBaseUrl = validateEndpoint(body.aiBaseUrl ?? current.ai.baseUrl);
      const aiModel = String(body.aiModel ?? current.ai.model ?? "openai/gpt-4o-mini").trim();
      const aiAuthMode = body.aiAuthMode === "bearer" ? "bearer" : body.aiAuthMode === "app-key" ? "app-key" : current.ai.authMode;
      if (!aiModel || aiModel.length > 120) throw Object.assign(new Error("AI model name must be 1–120 characters."), { status: 422 });
      const aiApiKey = body.clearAiApiKey === true ? "" : (String(body.aiApiKey || "").trim() || current.ai.apiKey);
      if (aiApiKey.length > 2000) throw Object.assign(new Error("AI API key is too long."), { status: 422 });
      const mediaBaseUrl = validateEndpoint(body.mediaBaseUrl ?? current.media.baseUrl);
      const mediaToken = body.clearMediaToken === true ? "" : (String(body.mediaToken || "").trim() || current.media.token);
      if (mediaToken.length > 2000) throw Object.assign(new Error("Media engine token is too long."), { status: 422 });
      const record = {
        ai: { baseUrl: aiBaseUrl, model: aiModel, authMode: aiAuthMode, encryptedApiKey: aiApiKey ? encryptSecret(aiApiKey) : null },
        media: { baseUrl: mediaBaseUrl, encryptedToken: mediaToken ? encryptSecret(mediaToken) : null }
      };
      await store.update(state => {
        state.integrations = record;
        audit(state, req.auth.user.id, "admin.integrations.updated", "platform-integrations", { aiConfigured: Boolean(aiBaseUrl && aiApiKey), mediaConfigured: Boolean(mediaBaseUrl && mediaToken) });
      });
      await restoreIntegrationEnvironment(store);
      res.setHeader("Cache-Control", "no-store");
      res.json(publicIntegrationStatus(await store.read()));
    } catch (error) { integrationError(res, error); }
  });

  router.post("/test", requireAuth, requireRole("administrator"), requireCsrf, async (req, res) => {
    try {
      const target = req.body?.target, values = configuredValues(await store.read());
      if (target === "ai") {
        if (!values.ai.baseUrl || !values.ai.apiKey) return res.status(409).json({ error: "Save an AI endpoint and API key first." });
        await askCentralAI({
          task: "viewing", prompt: "Reply with exactly CONNECTION_OK.", context: {}, maxTokens: 16,
          env: { AI_GATEWAY_URL: values.ai.baseUrl, AI_APP_KEY: values.ai.apiKey, AI_MODEL: values.ai.model, AI_AUTH_HEADER: values.ai.authMode === "bearer" ? "Authorization" : "X-App-Key" }
        });
        return res.json({ ok: true, target: "ai", message: "AI endpoint responded successfully." });
      }
      if (target === "media") {
        if (!values.media.baseUrl || !values.media.token) return res.status(409).json({ error: "Save a media endpoint and its matching internal token first." });
        const response = await fetch(values.media.baseUrl + "/v1/recommendations", {
          method: "POST", headers: { "Content-Type": "application/json", "X-Internal-Token": values.media.token },
          body: JSON.stringify({ user_id: "streamsphere-connection-test", contents: [], progress: [], limit: 1 }),
          signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) return res.status(502).json({ error: "Media endpoint rejected the connection test (HTTP " + response.status + "). Check the URL and matching token." });
        return res.json({ ok: true, target: "media", message: "Media engine endpoint and token validated." });
      }
      return res.status(422).json({ error: "Choose ai or media as the connection-test target." });
    } catch (error) {
      return res.status(502).json({ error: error.status === 503 ? error.message : (req.body?.target === "ai" ? "AI connection test failed. Check endpoint, key and model." : "Media connection test failed. Check that the endpoint is running.") });
    }
  });
  return router;
}
