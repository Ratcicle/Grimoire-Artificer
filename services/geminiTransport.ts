import { GoogleGenAI, GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import { AccessMode, hasHostRuntimeCredential } from './accessPolicy';

export { hasHostRuntimeCredential };

export function createGeminiClient(onRequest?: (attempted?: boolean) => void, accessMode?: AccessMode) {
  if (typeof window === 'undefined') {
    const client = new GoogleGenAI({ apiKey: typeof process !== 'undefined' ? process.env.API_KEY : undefined });
    return {
      models: {
        generateContent: (request: GenerateContentParameters) => {
          onRequest?.();
          return client.models.generateContent(request);
        }
      }
    };
  }

  return {
    models: {
      generateContent: async (request: GenerateContentParameters): Promise<GenerateContentResponse> => {
        // An AbortSignal cannot cross the wire. It only ends this browser's wait.
        const { abortSignal, ...config } = request.config ?? {};
        const payload = {
          ...request,
          ...(request.config ? { config } : {}),
          accessMode: accessMode || 'unknown'
        };
        const body = JSON.stringify(payload);
        // A lost HTTP response cannot prove the server skipped the paid operation.
        // Keep one attempt with unknown usage unless the server confirms rejection.
        onRequest?.();
        const response = await fetch('/api/gemini/generate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-grimoire-access-mode': accessMode || 'unknown'
          },
          body,
          ...(abortSignal ? { signal: abortSignal } : {})
        });
        let data: any;
        try {
          data = await response.json();
        } catch (parseError) {
          if (!response.ok) {
            const rawText = await response.text().catch(() => '');
            onRequest?.(false);
            throw Object.assign(new Error(
              response.status === 403 ? 'Origem ou permissão rejeitada pelo servidor.' :
              response.status === 502 || response.status === 503 || response.status === 504 ? 'Servidor Gemini indisponível no momento. Tente novamente.' :
              `Gemini server request failed with status ${response.status}.`
            ), {
              status: response.status,
              rawResponseText: rawText.slice(0, 500)
            });
          }
          throw parseError;
        }
        if (data.apiAttempted === false) onRequest?.(false);
        if (!response.ok) {
          throw Object.assign(new Error(data.detail ? `${data.error} ${data.detail}` : data.error || 'Gemini server request failed.'), {
            usageMetadata: data.usageMetadata,
            status: response.status
          });
        }
        // SDK .text is a getter; the server transports it explicitly.
        return data;
      }
    }
  };
}
