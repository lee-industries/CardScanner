import { useEffect, useState } from 'react';
import type { ConnectionReport, Settings, SettingsUpdate } from '../../shared/ipc';
import { listCameras } from './sources';

type Props = { settings: Settings; onSaved: (settings: Settings) => void; onClose: () => void };

const SECRET_FIELDS = [
  { key: 'databaseUrl', has: 'database', label: 'Database URL', env: 'DATABASE_URL', where: 'Vercel → your Cardfolio project → Storage → Neon → .env.local tab', placeholder: 'postgresql://…' },
  { key: 'blobToken', has: 'blob', label: 'Blob token', env: 'BLOB_READ_WRITE_TOKEN', where: 'Vercel → Storage → your Blob store → .env.local tab', placeholder: 'vercel_blob_rw_…' },
  { key: 'openaiKey', has: 'openai', label: 'OpenAI API key', env: 'OPENAI_API_KEY', where: 'platform.openai.com → API keys', placeholder: 'sk-…' },
] as const;

export function SettingsDialog({ settings, onSaved, onClose }: Props) {
  const [secrets, setSecrets] = useState({ databaseUrl: '', blobToken: '', openaiKey: '' });
  const [envText, setEnvText] = useState('');
  const [blobAccess, setBlobAccess] = useState(settings.blobAccess);
  const [cameraId, setCameraId] = useState(settings.cameraId);
  const [captureBack, setCaptureBack] = useState(settings.captureBack);
  const [source, setSource] = useState(settings.source);
  const [visionModel, setVisionModel] = useState(settings.visionModel);
  const [searchModel, setSearchModel] = useState(settings.searchModel);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [report, setReport] = useState<ConnectionReport | 'testing' | null>(null);
  const [current, setCurrent] = useState(settings);

  useEffect(() => { listCameras().then(setCameras).catch(() => setCameras([])); }, []);

  const update = (): SettingsUpdate => ({
    blobAccess, cameraId, captureBack, source: source.trim() || 'Scanner session',
    visionModel: visionModel.trim() || 'gpt-5-mini', searchModel: searchModel.trim() || 'gpt-5-mini',
    ...Object.fromEntries(Object.entries(secrets).filter(([, v]) => v.trim())),
  });

  async function save(): Promise<boolean> {
    setError('');
    try {
      const next = await window.scanner.saveSettings(update());
      setSecrets({ databaseUrl: '', blobToken: '', openaiKey: '' });
      setCurrent(next);
      onSaved(next);
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the settings.'); return false; }
  }

  async function importEnv() {
    setError(''); setNotice('');
    try {
      const next = await window.scanner.importEnv(envText);
      setEnvText('');
      setCurrent(next);
      setBlobAccess(next.blobAccess);
      onSaved(next);
      setNotice('Keys imported. Click Test connection to check them.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not read that text.'); }
  }

  async function test() {
    if (!(await save())) return;
    setReport('testing');
    setReport(await window.scanner.testConnection());
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={e => { e.preventDefault(); void save().then(ok => ok && onClose()); }}>
        <h2>Settings</h2>

        <h3>Vault data</h3>
        <p className="small muted">Card Scanner reads and writes the same database and photo store as your Cardfolio website. Keys are stored encrypted on this PC and never leave it except to talk to those services.</p>
        <label>Paste a .env block
          <textarea rows={4} value={envText} onChange={e => setEnvText(e.target.value)} spellCheck={false}
            placeholder={'DATABASE_URL=postgresql://…\nBLOB_READ_WRITE_TOKEN=vercel_blob_rw_…\nOPENAI_API_KEY=sk-…'} />
          <span className="hint">From Vercel (Settings → Environment Variables, or each Storage store's .env.local tab). Only the keys above are read; anything else is ignored.</span>
        </label>
        <div className="row"><button type="button" className="secondary" disabled={!envText.trim()} onClick={() => void importEnv()}>Import keys</button>{notice && <span className="ok-text small">{notice}</span>}</div>

        {SECRET_FIELDS.map(f => (
          <label key={f.key}>{f.label} <span className="hint">({f.env})</span>
            <input type="password" autoComplete="off" value={secrets[f.key]} onChange={e => setSecrets({ ...secrets, [f.key]: e.target.value })}
              placeholder={current.has[f.has] ? 'Saved. Type to replace' : f.placeholder} />
            <span className="hint">{f.where}</span>
          </label>
        ))}
        <label>Blob store access
          <select value={blobAccess} onChange={e => setBlobAccess(e.target.value as Settings['blobAccess'])}>
            <option value="private">Private (Cardfolio's default)</option>
            <option value="public">Public</option>
          </select>
        </label>
        <div className="row">
          <button type="button" className="secondary" onClick={() => void test()}>Save &amp; test connection</button>
          {report === 'testing' && <span className="muted">Testing…</span>}
        </div>
        {report && report !== 'testing' && (
          <ul className="report">
            <li className={report.database.ok ? 'ok-text' : 'error-text'}>Database: {report.database.ok ? `connected, ${report.database.cards} cards` : report.database.error}</li>
            <li className={report.blob.ok ? 'ok-text' : 'error-text'}>Photos (Blob): {report.blob.ok ? 'connected' : report.blob.error}</li>
            <li className={report.openai.ok ? 'ok-text' : 'error-text'}>OpenAI: {report.openai.ok ? 'key works' : report.openai.error}</li>
          </ul>
        )}

        <h3>Camera</h3>
        <label>Camera
          <select value={cameraId} onChange={e => setCameraId(e.target.value)}>
            <option value="">Default camera</option>
            {cameras.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}
          </select>
          <span className="hint">Camera names appear after the app has opened the camera once.</span>
        </label>
        <label className="check"><input type="checkbox" checked={captureBack} onChange={e => setCaptureBack(e.target.checked)} /> Scan the back too (flip each card and press Scan back)</label>

        <h3>Saving</h3>
        <label>Default purchase source
          <input value={source} maxLength={120} onChange={e => setSource(e.target.value)} />
          <span className="hint">Each saved batch becomes one purchase in the vault.</span>
        </label>

        <details>
          <summary className="small muted">AI models</summary>
          <div className="grid two">
            <label>Identify (vision)<input value={visionModel} onChange={e => setVisionModel(e.target.value)} /></label>
            <label>Sales search (web search)<input value={searchModel} onChange={e => setSearchModel(e.target.value)} /></label>
          </div>
        </details>

        {error && <p className="error-text">{error}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="submit">Save</button>
        </div>
      </form>
    </div>
  );
}
