import { useState, useEffect, useRef, type FormEvent } from 'react';
import { useEscapeKey } from '../lib/useEscapeKey';
import { useNeuro } from '../context/NeuroContext';
import {
  ModelRuntime,
  ModelProvider,
  MODEL_PROVIDERS,
  isAgentGatewayProvider,
  isCodexCliProvider,
  isClaudeCodeProvider,
  isLocalAgentProvider,
  validateModelConnection,
  validateModelEndpoint,
  type EndpointProbeResult,
} from '../lib/modelConnection';
import {
  Plug,
  X,
  CheckCircle2,
  Activity,
  Laptop,
  Save,
  KeyRound,
  AlertCircle,
  Loader2,
} from 'lucide-react';

const PROVIDER_DEFAULTS: Record<ModelProvider, { runtime: ModelRuntime; baseUrl: string; modelId?: string }> = {
  'Codex CLI': { runtime: 'Local Workstation', baseUrl: '', modelId: 'default' },
  'Claude Code': { runtime: 'Local Workstation', baseUrl: '', modelId: 'default' },
  'Local model': { runtime: 'Local Workstation', baseUrl: '' },
  Hermes: { runtime: 'Self-Hosted Server', baseUrl: 'http://127.0.0.1:8642/v1', modelId: 'hermes-agent' },
  OpenClaw: { runtime: 'Self-Hosted Server', baseUrl: 'http://127.0.0.1:18789/v1', modelId: 'openclaw/default' },
  Ollama: { runtime: 'Local Workstation', baseUrl: 'http://localhost:11434' },
  vLLM: { runtime: 'Self-Hosted vLLM', baseUrl: 'http://localhost:8000/v1' },
  Gemini: { runtime: 'Cloud API', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  Anthropic: { runtime: 'Cloud API', baseUrl: 'https://api.anthropic.com/v1' },
  // xAI's API is OpenAI-compatible; keys come from console.x.ai.
  Grok: { runtime: 'Cloud API', baseUrl: 'https://api.x.ai/v1', modelId: 'grok-4' },
  DeepSeek: { runtime: 'Cloud API', baseUrl: 'https://api.deepseek.com/v1' },
  'OpenAI-Compatible': { runtime: 'Cloud API', baseUrl: 'https://api.openai.com/v1' },
};

export function ConnectModelModal() {
  const {
    isConnectModalOpen,
    setIsConnectModalOpen,
    editingModel,
    setEditingModel,
    probeEndpoint,
    connectModel,
    updateModelConnection,
  } = useNeuro();

  const [name, setName] = useState('');
  const [provider, setProvider] = useState<ModelProvider>('Ollama');
  const [runtime, setRuntime] = useState<ModelRuntime>('Local Workstation');
  const [modelId, setModelId] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [category, setCategory] = useState('Engineering');
  const [description, setDescription] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pingResult, setPingResult] = useState<EndpointProbeResult | null>(null);
  const [isPinging, setIsPinging] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const probeVersion = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const isCodexCli = isCodexCliProvider(provider);
  const isClaude = isClaudeCodeProvider(provider);
  const isLocal = isLocalAgentProvider(provider);

  const clearProbe = () => {
    probeVersion.current++;
    setPingResult(null);
    setIsPinging(false);
  };

  useEffect(() => {
    if (!isConnectModalOpen) return;
    setErrors({});
    clearProbe();
    setAuthToken('');

    if (editingModel) {
      setName(editingModel.name);
      setProvider(editingModel.provider || 'OpenAI-Compatible');
      setRuntime(editingModel.runtime || PROVIDER_DEFAULTS[editingModel.provider || 'OpenAI-Compatible']?.runtime || 'Self-Hosted Server');
      setModelId(editingModel.model);
      setEndpointUrl(editingModel.endpointUrl || '');
      setCategory(editingModel.category || 'Engineering');
      setDescription(editingModel.description || '');
    } else {
      setName('');
      setProvider('Ollama');
      setRuntime(PROVIDER_DEFAULTS.Ollama.runtime);
      setModelId('');
      setEndpointUrl('');
      setCategory('Engineering');
      setDescription('');
    }
  }, [isConnectModalOpen, editingModel]);

  useEffect(() => {
    if (!isConnectModalOpen) return;
    const previous = document.activeElement;
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [isConnectModalOpen]);

  const handleClose = () => {
    clearProbe();
    setIsConnectModalOpen(false);
    setEditingModel(null);
  };
  useEscapeKey(isConnectModalOpen && !isSaving, handleClose);
  if (!isConnectModalOpen) return null;

  const handleSelectProvider = (nextProvider: ModelProvider) => {
    if (nextProvider === provider) return;
    clearProbe();
    setProvider(nextProvider);
    setAuthToken('');
    const preset = PROVIDER_DEFAULTS[nextProvider];
    if (!editingModel) {
      setRuntime(preset.runtime);
      if (!endpointUrl || endpointUrl === PROVIDER_DEFAULTS[provider].baseUrl) {
        setEndpointUrl(preset.runtime === 'Cloud API' ? preset.baseUrl : '');
      }
      if (!modelId || modelId === PROVIDER_DEFAULTS[provider].modelId) setModelId(preset.modelId ?? '');
    }
  };

  const handleTestPing = async () => {
    const endpointError = validateModelEndpoint(endpointUrl.trim(), provider);
    if (endpointError) {
      setErrors({ endpointUrl: endpointError });
      return;
    }

    setErrors({});
    setIsPinging(true);
    setPingResult(null);
    const version = ++probeVersion.current;
    try {
      const probe = await probeEndpoint({
        endpointUrl,
        provider,
        authToken: authToken || undefined,
        savedModelId: editingModel?.id,
      });
      if (version !== probeVersion.current) return;
      setPingResult(probe);
    } catch {
      if (version === probeVersion.current) {
        setPingResult({ reachable: false, latencyMs: 0, message: 'Could not contact the AgentHub server.' });
      }
    } finally {
      if (version === probeVersion.current) setIsPinging(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSaving) return;
    const payload = {
      name,
      modelId,
      endpointUrl,
      runtime,
      provider,
      category,
      description,
      authToken,
    };

    const validation = validateModelConnection(payload);
    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setIsSaving(true);
    try {
      if (editingModel) await updateModelConnection(editingModel.id, payload);
      else await connectModel(payload);
      handleClose();
    } catch (error) {
      setErrors({ request: error instanceof Error ? error.message : 'Could not save the model connection.' });
    } finally {
      setIsSaving(false);
    }
  };

  const fieldLabel = 'block text-sm font-medium text-ink';
  const fieldInput = 'workspace-input w-full min-h-10 aria-invalid:border-[#ba344b]';
  const title = editingModel ? 'Edit agent connection' : 'Connect an API agent';
  const modelLabel = isCodexCli ? 'Codex model' : isClaude ? 'Claude model' : isLocal ? 'Local model name' : isAgentGatewayProvider(provider) ? 'Agent ID' : 'Model ID';
  const modelOptions = pingResult?.modelIds ?? (isClaude ? ['default', 'sonnet', 'opus', 'haiku'] : []);
  const endpointHelp = provider === 'Hermes'
    ? 'Enter the Hermes API server URL and its API key.'
    : provider === 'OpenClaw'
      ? 'Enable Chat Completions on your gateway and enter its base URL and bearer token.'
      : 'Use a base URL the AgentHub server can reach. Localhost refers to the server running AgentHub.';
  const ProviderIcon = isLocal ? Laptop : Plug;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="connect-model-modal-title" className="fixed inset-0 z-50 grid place-items-center bg-rail/45 p-3 backdrop-blur-sm sm:p-5">
      <div className="flex max-h-[92dvh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-line bg-white text-ink shadow-2xl">
        <header className="flex shrink-0 items-start gap-3 border-b border-line px-4 py-4 sm:px-6 sm:py-5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-lavender text-accent"><ProviderIcon aria-hidden="true" className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 ref={heading} id="connect-model-modal-title" tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">{title}</h2>
            <p className="mt-1 text-sm text-muted">
              {editingModel ? (isLocal ? editingModel.name : 'Update the connection settings and credentials.') : 'Add a model or agent endpoint to your workspace.'}
            </p>
          </div>
          <button type="button" onClick={handleClose} disabled={isSaving} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-lavender hover:text-accent disabled:opacity-50">
            <X aria-hidden="true" className="size-4" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
          <fieldset disabled={isSaving} className="min-h-0 min-w-0 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
            {isLocal ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-line bg-[#f8f9fd] p-3 text-sm text-muted">
                <Laptop aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
                <p><strong className="font-semibold text-ink">{provider}</strong> runs on the computer selected in Connections.</p>
              </div>
            ) : (
              <div className="space-y-2" role="group" aria-labelledby="model-conn-provider">
                <p id="model-conn-provider" className={fieldLabel}>Provider</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {MODEL_PROVIDERS.filter(p => !isLocalAgentProvider(p)).map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => handleSelectProvider(p)}
                      aria-pressed={provider === p}
                      className={`min-h-9 rounded-lg border px-2.5 py-1.5 text-center text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                        provider === p
                          ? 'border-[#a696f0] bg-lavender text-accent-strong'
                          : 'border-line bg-white text-muted hover:border-[#cfc3fb] hover:bg-[#f8f6ff]'
                      }`}
                    >
                      {p === 'OpenAI-Compatible' ? 'OpenAI / Compatible' : p === 'Grok' ? 'Grok (xAI)' : p}
                    </button>
                  ))}
                </div>
                {!editingModel && <p className="text-xs text-muted">To add Codex CLI or Claude Code, use the computer section in Connections.</p>}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="model-conn-name" className={fieldLabel}>Display name</label>
                <input id="model-conn-name" type="text" value={name} onChange={e => setName(e.target.value)}
                  placeholder="Name this agent" className={fieldInput}
                  aria-required="true" aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'model-conn-name-error' : undefined} />
                {errors.name && <p id="model-conn-name-error" role="alert" className="text-xs text-[#a4273d]">{errors.name}</p>}
              </div>
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="model-conn-category" className={fieldLabel}>Category</label>
                <select id="model-conn-category" value={category} onChange={e => setCategory(e.target.value)} className={fieldInput}>
                  <option value="Engineering">Engineering</option>
                  <option value="Communication">Communication</option>
                  <option value="Design">Design</option>
                  <option value="Search">Search</option>
                </select>
              </div>
            </div>

            <div className={`grid gap-3 ${isLocal ? '' : 'sm:grid-cols-2'}`}>
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="model-conn-id" className={fieldLabel}>{modelLabel}</label>
                <input id="model-conn-id" type="text" value={modelId} onChange={e => setModelId(e.target.value)}
                  placeholder={PROVIDER_DEFAULTS[provider].modelId ?? 'ID from your provider'} list="available-model-ids"
                  className={`${fieldInput} font-mono`} aria-required="true" aria-invalid={Boolean(errors.modelId)}
                  aria-describedby={errors.modelId ? 'model-conn-id-error' : isCodexCli || isClaude ? 'model-conn-id-help' : undefined} />
                {isCodexCli && <p id="model-conn-id-help" className="text-xs text-muted">Use “default” or a model available on your ChatGPT plan.</p>}
                {isClaude && <p id="model-conn-id-help" className="text-xs text-muted">Use “default”, “sonnet”, “opus”, “haiku”, or a model ID available on your Claude plan.</p>}
                <datalist id="available-model-ids">{modelOptions.map(id => <option key={id} value={id} />)}</datalist>
                {errors.modelId && <p id="model-conn-id-error" role="alert" className="text-xs text-[#a4273d]">{errors.modelId}</p>}
              </div>
              {!isLocal && (
                <div className="min-w-0 space-y-1.5">
                  <label htmlFor="model-conn-runtime" className={fieldLabel}>Hosting runtime</label>
                  <select id="model-conn-runtime" value={runtime} onChange={e => setRuntime(e.target.value as ModelRuntime)} className={fieldInput}>
                    <option value="Local Workstation">Local Workstation</option>
                    <option value="Self-Hosted vLLM">Self-Hosted vLLM</option>
                    <option value="Self-Hosted Server">Self-Hosted Server</option>
                    <option value="Cloud API">Cloud API</option>
                    <option value="Kubernetes Cluster">Kubernetes Cluster</option>
                  </select>
                </div>
              )}
            </div>

            {!isLocal && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="model-conn-url" className={fieldLabel}>Endpoint base URL</label>
                  <div className="flex gap-2">
                    <input id="model-conn-url" type="text" inputMode="url" value={endpointUrl} onChange={e => { clearProbe(); setEndpointUrl(e.target.value); }}
                      placeholder={PROVIDER_DEFAULTS[provider].baseUrl} className={`${fieldInput} min-w-0 flex-1 font-mono`}
                      aria-required="true" aria-invalid={Boolean(errors.endpointUrl)} aria-describedby={errors.endpointUrl ? 'model-conn-url-error' : 'model-conn-url-help'} />
                    <button type="button" onClick={handleTestPing} disabled={isPinging} className="workspace-button shrink-0">
                      {isPinging ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Activity aria-hidden="true" className="size-4" />} {isPinging ? 'Checking…' : 'Find IDs'}
                    </button>
                  </div>
                  <p id="model-conn-url-help" className="text-xs text-muted">{endpointHelp}</p>
                  {errors.endpointUrl && <p id="model-conn-url-error" role="alert" className="text-xs text-[#a4273d]">{errors.endpointUrl}</p>}
                </div>

                {pingResult && (
                  <div role="status" className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-sm ${pingResult.reachable ? 'border-[#c5eadc] bg-positive-soft text-positive' : 'border-[#f1dda9] bg-[#fff5dd] text-[#815806]'}`}>
                    <span className="flex min-w-0 items-start gap-2">
                      {pingResult.reachable ? <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                      <span>{pingResult.message} {pingResult.modelIds?.length ? `Choose an ID in the ${modelLabel.toLowerCase()} field.` : ''}</span>
                    </span>
                    {pingResult.latencyMs > 0 && <span className="shrink-0 text-xs tabular-nums">{pingResult.latencyMs} ms</span>}
                  </div>
                )}

                <div className="space-y-1.5 rounded-xl border border-line bg-[#f8f9fd] p-3.5">
                  <label htmlFor="model-conn-key" className={`${fieldLabel} flex items-center gap-1.5`}><KeyRound aria-hidden="true" className="size-3.5 text-accent" /> API key or bearer token</label>
                  <input id="model-conn-key" type="password" autoComplete="new-password" value={authToken} onChange={e => { clearProbe(); setAuthToken(e.target.value); }}
                    placeholder={editingModel ? 'Leave blank to keep the saved key' : 'Enter a key if required'} className={`${fieldInput} font-mono`}
                    aria-invalid={Boolean(errors.authToken)} aria-describedby={errors.authToken ? 'model-conn-key-error' : 'model-conn-key-help'} />
                  <p id="model-conn-key-help" className="text-xs text-muted">AgentHub encrypts saved keys on the server.</p>
                  {errors.authToken && <p id="model-conn-key-error" role="alert" className="text-xs text-[#a4273d]">{errors.authToken}</p>}
                </div>
              </>
            )}

            {isLocal && errors.endpointUrl && <p role="alert" className="text-sm text-[#a4273d]">{errors.endpointUrl}</p>}
            <div className="space-y-1.5">
              <label htmlFor="model-conn-desc" className={fieldLabel}>Notes <span className="font-normal text-muted">(optional)</span></label>
              <textarea id="model-conn-desc" rows={2} value={description} onChange={e => setDescription(e.target.value)}
                placeholder="What is this agent used for?" className={`${fieldInput} block resize-y py-2.5`} />
            </div>
          </fieldset>

          <footer className="shrink-0 border-t border-line px-4 py-3.5 sm:px-6">
            {errors.request && <p role="alert" className="mb-3 break-words rounded-lg bg-[#fff0f2] px-3 py-2 text-sm text-[#a4273d]">{errors.request}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={handleClose} disabled={isSaving} className="workspace-button">Cancel</button>
              <button type="submit" disabled={isSaving} className="workspace-primary">
                {isSaving ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : editingModel ? <Save aria-hidden="true" className="size-4" /> : <Plug aria-hidden="true" className="size-4" />}
                {isSaving ? 'Saving…' : editingModel ? 'Save changes' : 'Connect agent'}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
