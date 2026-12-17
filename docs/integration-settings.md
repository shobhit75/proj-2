# StreamSphere integration settings

The Administrator → Integrations page configures external services without placing credentials in browser code.

## AI provider

Enter an OpenAI-compatible chat-completions endpoint, model identifier and API key. Use **Bearer API key** for providers that expect `Authorization: Bearer …`; choose **AI Combined app key** for the central gateway, which expects `X-App-Key`. The endpoint may be the API base (for example, `https://provider.example/v1`) or a full `/v1/chat/completions` URL.

The API server sends the key to the provider. The browser receives only a configured/not-configured status. The Test AI button sends a small prompt and may incur provider usage charges.

## Media engine

Enter the deployed FastAPI media-engine base URL and the exact `MEDIA_ENGINE_TOKEN` configured in that service. The API sends the token as `X-Internal-Token`. Test media connection uses the authenticated recommendations endpoint to validate reachability and the token.

Entering a URL does not deploy or start the remote service. Deploy the media-engine service first, configure its token in its hosting environment, then copy that token into this page.

## Secret storage and deployment notes

Secrets are encrypted with AES-256-GCM before being written to the JSON state file. The encryption key is supplied through `APP_CONFIG_ENCRYPTION_KEY`; the Render Blueprint generates it. Never change or lose this key while retaining encrypted state, or saved credentials cannot be decrypted.

The JSON store is single-process and Render Free filesystem storage is ephemeral. Integration settings may be lost after a restart or redeploy on a Free service. Do not use this file-backed setup for production credentials until durable persistent storage and an appropriate secret-management backend are configured.
