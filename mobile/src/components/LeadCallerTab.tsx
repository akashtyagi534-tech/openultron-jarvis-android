import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  Download,
  MessageCircle,
  Pause,
  PhoneCall,
  Play,
  PlugZap,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { CallsSms } from '../plugins/calls-sms';
import { onPhone } from '../lib/phone';
import {
  DEFAULT_PITCH_INSTRUCTION,
  DEFAULT_WHATSAPP_TEMPLATE,
  buildLeadWhatsAppUrl,
  createBackendLeadCampaign,
  deleteCallingPlugin,
  exportCampaignCsv,
  fetchBackendLeadCampaign,
  getLeadBackendUrl,
  listConfiguredLeadModels,
  loadCallingPlugins,
  loadLeadCampaigns,
  parseLeadsCsv,
  parseLeadsXlsx,
  pauseBackendLeadCampaign,
  saveCallingPlugin,
  saveLeadCampaigns,
  setLeadBackendUrl,
  startBackendLeadCampaign,
  summarizeCampaign,
  triggerWhatsAppFollowUp,
  type CallingPluginConfig,
  type CallingProvider,
  type ConfiguredLeadModelOption,
  type LeadCampaign,
  type LeadCampaignMode,
  type LeadRecord,
  type LeadStatus,
} from '../lib/leads/leadCaller';
import { Section, msg } from './superagent/ui';

const STATUS_LABELS: Record<LeadStatus, string> = {
  pending: 'Pending',
  calling: 'Calling',
  interested: 'Interested',
  call_again: 'Call Again',
  no_answer: 'No Answer',
  not_interested: 'Not Interested',
  failed: 'Failed',
};

const PROVIDER_LABELS: Record<CallingProvider, string> = {
  mcp: 'Custom MCP Calling Server',
  vapi: 'Vapi',
  retell: 'Retell',
  elevenlabs: 'ElevenLabs ConvAI',
  twilio: 'Twilio',
  exotel: 'Exotel',
  custom_webhook: 'Custom Calling Webhook',
  whatsapp_webhook: 'WhatsApp API / Webhook',
};

/**
 * Lead Auto-Caller & Campaign Report Hub:
 *  - CSV / XLSX upload or pasted numbers
 *  - Existing configured AI model selector (Gemini, Groq, DeepSeek, OpenRouter)
 *  - Custom MCP / Calling Server + WhatsApp webhook connector panel
 *  - Railway automated call loop OR fallback Android SIM Dialer Queue
 *  - Live consolidated report with status filters, wa.me follow-up, and CSV export
 */
export function LeadCallerTab() {
  const [models, setModels] = useState<ConfiguredLeadModelOption[]>([]);
  const [plugins, setPlugins] = useState<CallingPluginConfig[]>(loadCallingPlugins);
  const [campaigns, setCampaigns] = useState<LeadCampaign[]>(loadLeadCampaigns);
  const [activeId, setActiveId] = useState<string>(() => loadLeadCampaigns()[0]?.id || '');

  // Draft campaign builder
  const [campaignName, setCampaignName] = useState('Security Guard Outreach');
  const [pitch, setPitch] = useState(DEFAULT_PITCH_INSTRUCTION);
  const [selectedModel, setSelectedModel] = useState('gemini:gemini-3.8-flash');
  const [mode, setMode] = useState<LeadCampaignMode>('sim_queue');
  const [callingPluginId, setCallingPluginId] = useState('');
  const [whatsappPluginId, setWhatsappPluginId] = useState('');
  const [waTemplate, setWaTemplate] = useState(DEFAULT_WHATSAPP_TEMPLATE);
  const [pasteText, setPasteText] = useState('');
  const [parsedLeads, setParsedLeads] = useState<LeadRecord[]>([]);

  // Plugin connector form
  const [backendUrl, setBackendUrl] = useState(getLeadBackendUrl);
  const [plgName, setPlgName] = useState('');
  const [plgProvider, setPlgProvider] = useState<CallingProvider>('mcp');
  const [plgUrl, setPlgUrl] = useState('');
  const [plgKey, setPlgKey] = useState('');
  const [plgFrom, setPlgFrom] = useState('');
  const [plgAgentId, setPlgAgentId] = useState('');

  // Live report & SIM outcome inputs
  const [filterStatus, setFilterStatus] = useState<'all' | LeadStatus>('all');
  const [responseDraft, setResponseDraft] = useState('');
  const [followUpDraft, setFollowUpDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const activeCampaign = useMemo(
    () => campaigns.find((c) => c.id === activeId) ?? null,
    [campaigns, activeId],
  );
  const summary = useMemo(
    () => summarizeCampaign(activeCampaign?.leads ?? []),
    [activeCampaign],
  );
  const filteredLeads = useMemo(() => {
    const list = activeCampaign?.leads ?? [];
    if (filterStatus === 'all') return list;
    return list.filter((l) => l.status === filterStatus);
  }, [activeCampaign, filterStatus]);
  const nextPendingLead = useMemo(
    () => activeCampaign?.leads.find((l) => l.status === 'pending' || l.status === 'calling') ?? null,
    [activeCampaign],
  );
  const callingPlugins = useMemo(
    () => plugins.filter((p) => p.provider !== 'whatsapp_webhook'),
    [plugins],
  );
  const waPlugins = useMemo(
    () => plugins.filter((p) => p.provider === 'whatsapp_webhook'),
    [plugins],
  );

  useEffect(() => {
    void listConfiguredLeadModels().then((list) => {
      setModels(list);
      const ready = list.find((m) => m.configured) ?? list[0];
      if (ready) setSelectedModel(ready.id);
    });
  }, []);

  const persistCampaigns = (next: LeadCampaign[]) => {
    setCampaigns(next);
    saveLeadCampaigns(next);
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    try {
      const lower = file.name.toLowerCase();
      let leads: LeadRecord[] = [];
      if (lower.endsWith('.xlsx')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        leads = parseLeadsXlsx(buf);
      } else {
        const text = await file.text();
        leads = parseLeadsCsv(text);
      }
      setParsedLeads(leads);
      setNotice(
        leads.length > 0
          ? `Loaded ${leads.length} lead(s) from ${file.name}.`
          : `No valid phone numbers found in ${file.name}.`,
      );
    } catch (ex) {
      setErr(msg(ex));
    }
    e.target.value = '';
  };

  const handleParsePaste = () => {
    setErr('');
    const leads = parseLeadsCsv(pasteText);
    setParsedLeads(leads);
    setNotice(
      leads.length > 0
        ? `Parsed ${leads.length} unique lead(s).`
        : 'No valid phone numbers found. Paste 10-digit/E.164 numbers or CSV rows.',
    );
  };

  const handleSavePlugin = async () => {
    setErr('');
    setNotice('');
    if (!plgName.trim() || !plgUrl.trim()) {
      setErr('Plugin Name and Server URL are required.');
      return;
    }
    setBusy(true);
    try {
      setLeadBackendUrl(backendUrl);
      const saved = await saveCallingPlugin(
        {
          name: plgName,
          provider: plgProvider,
          serverUrl: plgUrl,
          apiKey: plgKey,
          fromNumber: plgFrom,
          agentId: plgAgentId,
          isDefault: plgProvider !== 'whatsapp_webhook' && callingPlugins.length === 0,
        },
        mode === 'mcp',
      );
      const refreshed = loadCallingPlugins();
      setPlugins(refreshed);
      if (saved.provider === 'whatsapp_webhook') setWhatsappPluginId(saved.id);
      else setCallingPluginId(saved.id);
      setPlgName('');
      setPlgUrl('');
      setPlgKey('');
      setPlgFrom('');
      setPlgAgentId('');
      setNotice(`Saved connector "${saved.name}". API key stored encrypted in Keystore.`);
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePlugin = async (id: string) => {
    await deleteCallingPlugin(id, mode === 'mcp');
    setPlugins(loadCallingPlugins());
    if (callingPluginId === id) setCallingPluginId('');
    if (whatsappPluginId === id) setWhatsappPluginId('');
    setNotice('Connector removed.');
  };

  const handleCreateCampaign = async () => {
    setErr('');
    setNotice('');
    const leadsToUse = parsedLeads.length > 0 ? parsedLeads : parseLeadsCsv(pasteText);
    if (leadsToUse.length === 0) {
      setErr('Upload a CSV/XLSX file or paste at least one valid phone number.');
      return;
    }
    if (!pitch.trim()) {
      setErr('Enter a campaign pitch instruction.');
      return;
    }
    if (mode === 'mcp' && !callingPluginId) {
      setErr('Add and select a Calling / MCP plugin first, or switch to Android SIM Dialer Queue.');
      return;
    }

    const now = Date.now();
    const draft: LeadCampaign = {
      id: `cmp_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: campaignName.trim() || 'Security Guard Outreach',
      pitchInstruction: pitch.trim(),
      aiModel: selectedModel,
      mode,
      callingPluginId,
      whatsappPluginId,
      whatsappTemplate: waTemplate.trim() || DEFAULT_WHATSAPP_TEMPLATE,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      leads: leadsToUse,
    };

    setBusy(true);
    try {
      let created = draft;
      if (mode === 'mcp') {
        setLeadBackendUrl(backendUrl);
        created = await createBackendLeadCampaign(draft);
      }
      persistCampaigns([created, ...campaigns.filter((c) => c.id !== created.id)]);
      setActiveId(created.id);
      setParsedLeads([]);
      setPasteText('');
      setNotice(
        mode === 'mcp'
          ? `Campaign "${created.name}" synced to Railway with ${created.leads.length} leads.`
          : `SIM Dialer Queue ready with ${created.leads.length} leads. Tap "Dial on SIM" per lead.`,
      );
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleStartPause = async (action: 'start' | 'pause') => {
    if (!activeCampaign) return;
    setErr('');
    if (activeCampaign.mode === 'sim_queue') {
      const nextStatus = action === 'start' ? 'running' : 'paused';
      const next = campaigns.map((c) =>
        c.id === activeCampaign.id ? { ...c, status: nextStatus as LeadCampaign['status'], updatedAt: Date.now() } : c,
      );
      persistCampaigns(next);
      return;
    }
    setBusy(true);
    try {
      const updated =
        action === 'start'
          ? await startBackendLeadCampaign(activeCampaign.id)
          : await pauseBackendLeadCampaign(activeCampaign.id);
      persistCampaigns(campaigns.map((c) => (c.id === updated.id ? updated : c)));
      setNotice(action === 'start' ? 'Railway call loop started.' : 'Railway call loop paused.');
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshActive = async () => {
    if (!activeCampaign || activeCampaign.mode !== 'mcp') return;
    try {
      const updated = await fetchBackendLeadCampaign(activeCampaign.id);
      persistCampaigns(campaigns.map((c) => (c.id === updated.id ? updated : c)));
      setNotice('Campaign report refreshed from Railway.');
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const handleDialSim = async (lead: LeadRecord) => {
    setErr('');
    if (onPhone()) {
      try {
        await CallsSms.dialOrCall({ number: lead.phone, direct: false });
      } catch (ex) {
        setErr(msg(ex));
      }
    } else if (typeof window !== 'undefined') {
      window.open(`tel:${lead.phone}`, '_self');
    }
    if (activeCampaign) {
      const next = campaigns.map((c) =>
        c.id !== activeCampaign.id
          ? c
          : {
              ...c,
              status: 'running' as const,
              updatedAt: Date.now(),
              leads: c.leads.map((l) =>
                l.id === lead.id ? { ...l, status: 'calling' as const, lastAttemptAt: Date.now() } : l,
              ),
            },
      );
      persistCampaigns(next);
    }
  };

  const handleMarkOutcome = async (lead: LeadRecord, status: LeadStatus) => {
    if (!activeCampaign) return;
    setErr('');
    let waSent = lead.whatsappSent;
    let waStatus = lead.whatsappStatus;
    if (status === 'interested' && !waSent) {
      const waPlugin = waPlugins.find((p) => p.id === activeCampaign.whatsappPluginId) ?? null;
      const res = await triggerWhatsAppFollowUp(lead, activeCampaign.whatsappTemplate, waPlugin);
      waSent = res.sent;
      waStatus = res.status;
      setNotice(
        res.sent
          ? `WhatsApp follow-up sent to ${lead.name}.`
          : `Marked Interested — tap WhatsApp button for ${lead.name}.`,
      );
    }
    const nextLeads = activeCampaign.leads.map((l) =>
      l.id === lead.id
        ? {
            ...l,
            status,
            response: responseDraft.trim() || l.response,
            followUpAt: followUpDraft.trim() || l.followUpAt,
            whatsappSent: waSent,
            whatsappStatus: waStatus,
            lastAttemptAt: Date.now(),
          }
        : l,
    );
    const done = nextLeads.every((l) => l.status !== 'pending' && l.status !== 'calling');
    const updatedCampaign: LeadCampaign = {
      ...activeCampaign,
      status: done ? 'completed' : activeCampaign.status,
      updatedAt: Date.now(),
      leads: nextLeads,
    };
    persistCampaigns(campaigns.map((c) => (c.id === updatedCampaign.id ? updatedCampaign : c)));
    setResponseDraft('');
    setFollowUpDraft('');
  };

  const handleExportCsv = () => {
    if (!activeCampaign) return;
    const csv = exportCampaignCsv(activeCampaign);
    try {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lead-report-${activeCampaign.id}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('CSV report exported.');
    } catch {
      setNotice('CSV generated (download unavailable in this environment).');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Section
        title="Lead Auto-Caller & Report System"
        hint="Upload CSV/XLSX or paste numbers, pick an already-configured model (Gemini, Groq, DeepSeek, OpenRouter — no ChatGPT required), and run via MCP/calling plugin or Android SIM Dialer Queue."
      >
        <div className="sa-card">
          <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`sa-btn sm ${mode === 'sim_queue' ? 'primary' : ''}`}
              style={{ flex: 1 }}
              onClick={() => setMode('sim_queue')}
            >
              <PhoneCall size={13} aria-hidden /> Android SIM Queue
            </button>
            <button
              type="button"
              className={`sa-btn sm ${mode === 'mcp' ? 'primary' : ''}`}
              style={{ flex: 1 }}
              onClick={() => setMode('mcp')}
            >
              <PlugZap size={13} aria-hidden /> Railway MCP / API
            </button>
          </div>

          <label className="sa-label">
            <span>Campaign Name</span>
            <input className="sa-in" value={campaignName} onChange={(e) => setCampaignName(e.target.value)} />
          </label>

          <label className="sa-label">
            <span>AI Model (Existing Configured Keys)</span>
            <select className="sa-select" value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)}>
              {models.length === 0 && <option value="gemini:gemini-3.8-flash">Gemini (gemini-3.8-flash)</option>}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} {m.configured ? '· Ready' : '· Add key in Settings'}
                </option>
              ))}
            </select>
          </label>

          <label className="sa-label">
            <span>Campaign Instruction / Call Pitch</span>
            <textarea
              className="sa-area"
              rows={3}
              value={pitch}
              onChange={(e) => setPitch(e.target.value)}
              placeholder={DEFAULT_PITCH_INSTRUCTION}
            />
          </label>

          <div className="sa-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="sa-btn sm" style={{ cursor: 'pointer' }}>
              <Upload size={13} aria-hidden /> Upload CSV / XLSX
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => void handleFileUpload(e)}
                style={{ display: 'none' }}
              />
            </label>
            <button type="button" className="sa-btn sm" onClick={handleParsePaste}>
              Parse Pasted List
            </button>
            <span className="sa-badge on">{parsedLeads.length} leads ready</span>
          </div>

          <label className="sa-label">
            <span>Or Paste Numbers / CSV (Name, Phone, Company/Notes)</span>
            <textarea
              className="sa-area"
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'Rajesh Sharma, 9876543210, Sector 62 Site\n9811122233'}
            />
          </label>

          {mode === 'mcp' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label className="sa-label">
                <span>Calling / MCP Plugin</span>
                <select className="sa-select" value={callingPluginId} onChange={(e) => setCallingPluginId(e.target.value)}>
                  <option value="">Select calling server…</option>
                  {callingPlugins.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.provider})
                    </option>
                  ))}
                </select>
              </label>
              <label className="sa-label">
                <span>WhatsApp Webhook (optional)</span>
                <select className="sa-select" value={whatsappPluginId} onChange={(e) => setWhatsappPluginId(e.target.value)}>
                  <option value="">Use 1-tap wa.me</option>
                  {waPlugins.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <label className="sa-label">
            <span>WhatsApp Follow-Up Template (Shree Balaji Security Services)</span>
            <textarea className="sa-area" rows={2} value={waTemplate} onChange={(e) => setWaTemplate(e.target.value)} />
          </label>

          <button type="button" className="sa-btn primary" disabled={busy} onClick={() => void handleCreateCampaign()}>
            <Plus size={14} aria-hidden /> Create Campaign
          </button>
        </div>
      </Section>

      {/* Plugins / Calling Server Panel */}
      <Section
        title="Plugins / Calling Server"
        hint="Connect any custom MCP calling server, Vapi, Retell, ElevenLabs ConvAI, Twilio, Exotel, or WhatsApp webhook. API keys are encrypted in Keystore and never shown again."
      >
        <div className="sa-card">
          <label className="sa-label">
            <span>Railway Backend URL</span>
            <input className="sa-in" value={backendUrl} onChange={(e) => setBackendUrl(e.target.value)} />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label className="sa-label">
              <span>Plugin Name</span>
              <input className="sa-in" value={plgName} onChange={(e) => setPlgName(e.target.value)} placeholder="My Exotel MCP" />
            </label>
            <label className="sa-label">
              <span>Provider</span>
              <select className="sa-select" value={plgProvider} onChange={(e) => setPlgProvider(e.target.value as CallingProvider)}>
                {Object.entries(PROVIDER_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="sa-label">
            <span>Server URL</span>
            <input className="sa-in" value={plgUrl} onChange={(e) => setPlgUrl(e.target.value)} placeholder="https://your-calling-mcp.example.com/call" />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label className="sa-label">
              <span>API Key (encrypted)</span>
              <input className="sa-in" type="password" value={plgKey} onChange={(e) => setPlgKey(e.target.value)} autoComplete="off" />
            </label>
            <label className="sa-label">
              <span>From Number (optional)</span>
              <input className="sa-in" value={plgFrom} onChange={(e) => setPlgFrom(e.target.value)} placeholder="+91…" />
            </label>
          </div>
          <label className="sa-label">
            <span>Voice Agent ID (optional)</span>
            <input className="sa-in" value={plgAgentId} onChange={(e) => setPlgAgentId(e.target.value)} placeholder="Vapi / Retell / ElevenLabs agent id" />
          </label>
          <button type="button" className="sa-btn sm primary" disabled={busy} onClick={() => void handleSavePlugin()}>
            <PlugZap size={13} aria-hidden /> Save Connector
          </button>

          {plugins.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
              {plugins.map((p) => (
                <div key={p.id} className="sa-row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span>
                    <b>{p.name}</b> · {p.provider} {p.apiKeyMasked ? `(${p.apiKeyMasked})` : ''}
                  </span>
                  <button
                    type="button"
                    className="sa-btn sm"
                    aria-label={`Delete ${p.name}`}
                    onClick={() => void handleDeletePlugin(p.id)}
                  >
                    <Trash2 size={12} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Section>

      {notice && <p className="sa-ok" role="status">{notice}</p>}
      {err && <p className="sa-err" role="alert">{err}</p>}

      {/* Active Campaign & Consolidated Report */}
      {activeCampaign && (
        <Section title={`Campaign Report: ${activeCampaign.name}`} hint={`Mode: ${activeCampaign.mode === 'sim_queue' ? 'Android SIM Queue' : 'Railway Calling Loop'} · Model: ${activeCampaign.aiModel}`}>
          <div className="sa-card">
            <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="sa-btn sm primary" onClick={() => void handleStartPause('start')}>
                <Play size={12} aria-hidden /> Start
              </button>
              <button type="button" className="sa-btn sm" onClick={() => void handleStartPause('pause')}>
                <Pause size={12} aria-hidden /> Pause
              </button>
              {activeCampaign.mode === 'mcp' && (
                <button type="button" className="sa-btn sm" onClick={() => void handleRefreshActive()}>
                  <RefreshCw size={12} aria-hidden /> Refresh
                </button>
              )}
              <button type="button" className="sa-btn sm" onClick={handleExportCsv}>
                <Download size={12} aria-hidden /> Export CSV
              </button>
            </div>

            {/* Summary KPI tiles */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
              {[
                { label: 'Total', value: summary.total },
                { label: 'Interested', value: summary.interested },
                { label: 'Call Again', value: summary.callAgain },
                { label: 'No Answer', value: summary.noAnswer },
                { label: 'Not Interested', value: summary.notInterested },
                { label: 'WA Sent', value: summary.whatsappSent },
              ].map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: '8px 6px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,.04)',
                    border: '1px solid rgba(255,255,255,.1)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 2,
                  }}
                >
                  <b style={{ fontSize: 16 }}>{stat.value}</b>
                  <span style={{ fontSize: 10.5, opacity: 0.75 }}>{stat.label}</span>
                </div>
              ))}
            </div>

            {/* SIM Dialer Next Lead Card */}
            {nextPendingLead && (
              <div style={{ padding: 10, borderRadius: 10, border: '1px solid rgba(34,230,255,.35)', background: 'rgba(34,230,255,.06)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="sa-row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <b style={{ fontSize: 13 }}>{nextPendingLead.name}</b>
                    <div style={{ fontSize: 11.5, opacity: 0.85 }}>
                      {nextPendingLead.phone} {nextPendingLead.company ? `· ${nextPendingLead.company}` : ''}
                    </div>
                  </div>
                  <button type="button" className="sa-btn sm primary" onClick={() => void handleDialSim(nextPendingLead)}>
                    <PhoneCall size={12} aria-hidden /> Dial on SIM
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input
                    placeholder="Lead response note…"
                    value={responseDraft}
                    onChange={(e) => setResponseDraft(e.target.value)}
                    style={{ fontSize: 12, padding: '6px 8px', borderRadius: 8 }}
                  />
                  <input
                    placeholder="Follow-up time (optional)"
                    value={followUpDraft}
                    onChange={(e) => setFollowUpDraft(e.target.value)}
                    style={{ fontSize: 12, padding: '6px 8px', borderRadius: 8 }}
                  />
                </div>
                <div className="sa-row" style={{ gap: 5, flexWrap: 'wrap' }}>
                  {(['interested', 'call_again', 'no_answer', 'not_interested'] as LeadStatus[]).map((st) => (
                    <button key={st} type="button" className="sa-btn sm" onClick={() => void handleMarkOutcome(nextPendingLead, st)}>
                      {STATUS_LABELS[st]}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Status Filter Chips */}
            <div className="sa-row" style={{ gap: 4, flexWrap: 'wrap' }}>
              {(['all', 'pending', 'calling', 'interested', 'call_again', 'no_answer', 'not_interested', 'failed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`sa-btn sm ${filterStatus === st ? 'primary' : ''}`}
                  style={{ fontSize: 10.5, padding: '4px 8px' }}
                  onClick={() => setFilterStatus(st)}
                >
                  {st === 'all' ? 'All' : STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            {/* Filterable Lead List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
              {filteredLeads.map((lead) => {
                const waUrl = lead.waMeUrl || buildLeadWhatsAppUrl(lead, activeCampaign.whatsappTemplate);
                return (
                  <div key={lead.id} style={{ padding: 8, borderRadius: 8, border: '1px solid rgba(255,255,255,.1)', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div className="sa-row" style={{ justifyContent: 'space-between', gap: 6 }}>
                      <b>{lead.name} · {lead.phone}</b>
                      <span className={`sa-badge ${lead.status === 'interested' ? 'on' : ''}`}>{STATUS_LABELS[lead.status]}</span>
                    </div>
                    {(lead.company || lead.notes) && (
                      <div style={{ opacity: 0.75, fontSize: 11 }}>{[lead.company, lead.notes].filter(Boolean).join(' — ')}</div>
                    )}
                    {lead.response && <div style={{ fontSize: 11.5 }}>{lead.response}</div>}
                    {lead.followUpAt && <div style={{ fontSize: 11, color: '#fde68a' }}>Follow-up: {lead.followUpAt}</div>}
                    <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <a href={waUrl} target="_blank" rel="noreferrer" className="sa-btn sm" style={{ textDecoration: 'none' }}>
                        <MessageCircle size={12} aria-hidden /> WhatsApp Details
                      </a>
                      {lead.status === 'interested' && lead.whatsappStatus && (
                        <span style={{ fontSize: 10.5, opacity: 0.8 }}>{lead.whatsappStatus}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Section>
      )}
    </div>
  );
}
