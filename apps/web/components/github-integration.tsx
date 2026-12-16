'use client';

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Github, RefreshCw } from 'lucide-react';
import { apiClient, GithubCodeFinding, GithubIntegrationRepository } from '@/lib/api-client';

export function GithubIntegration({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<GithubIntegrationRepository[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [findings, setFindings] = useState<GithubCodeFinding[]>([]);
  const [scanMeta, setScanMeta] = useState<{ scannedFiles: number; documentationFiles: string[] }>();
  const connected = useMemo(() => items.find((item) => item.connected), [items]);
  const selected = useMemo(() => items.find((item) => item.repository.id === selectedId), [items, selectedId]);

  async function load() {
    setLoading(true); setError('');
    const result = await apiClient.projects.githubRepositories(projectId);
    if (result.success && result.data) {
      setItems(result.data.repositories);
      if (result.data.errors?.length) setError(result.data.errors.join(' '));
      const current = result.data.repositories.find((item) => item.connected);
      setSelectedId(current?.repository.id || result.data.repositories[0]?.repository.id || '');
      if (current) {
        const latest = await apiClient.projects.latestGithubCodeScan(projectId);
        if (latest.success && latest.data?.findings.length) { setFindings(latest.data.findings); setScanMeta({ scannedFiles: latest.data.scannedFiles, documentationFiles: latest.data.documentationFiles }); }
      }
    } else setError(result.error?.message || 'GitHub App is not configured or no installation is available.');
    setLoading(false);
  }

  useEffect(() => { void load(); }, [projectId]);

  async function connect() {
    if (!selected) return;
    setBusy(true); setError(''); setMessage('');
    const result = await apiClient.projects.connectGithubRepository(projectId, selected.repository.id, selected.installation.id);
    if (!result.success) setError(result.error?.message || 'Could not connect repository.');
    else { setMessage(`${selected.repository.fullName} is now connected to this project.`); await load(); }
    setBusy(false);
  }

  async function installGithubApp() {
    setBusy(true); setError('');
    const result = await apiClient.projects.githubInstallUrl(projectId);
    if (!result.success || !result.data?.url) { setError(result.error?.message || 'Could not start GitHub App installation.'); setBusy(false); return; }
    window.location.assign(result.data.url);
  }

  async function scanCode() {
    setBusy(true); setError(''); setMessage('');
    const result = await apiClient.projects.scanGithubCode(projectId);
    if (!result.success || !result.data) { setError(result.error?.message || 'Could not scan repository code.'); setBusy(false); return; }
    const finish = (payload: typeof result.data) => { const scan = payload.result; if (payload.status === 'failed' || !scan) { setError(payload.error || 'The repository scan failed.'); return; } setFindings(scan.findings); setScanMeta({ scannedFiles: scan.scannedFiles, documentationFiles: scan.documentationFiles }); setMessage(`Found ${scan.findings.length} route declarations across ${scan.scannedFiles} source files.`); if (scan.errors.length) setError(scan.errors.slice(0, 3).join(' ')); };
    if (result.data.status === 'completed') finish(result.data); else { setMessage('Repository scan queued. You can keep using the page while it runs.'); for (let attempt = 0; attempt < 60; attempt++) { await new Promise((resolve) => setTimeout(resolve, 1000)); const status = await apiClient.projects.scanGithubCodeStatus(projectId, result.data.jobId); if (!status.success || !status.data) { setError(status.error?.message || 'Could not read scan status.'); break; } if (status.data.status === 'completed' || status.data.status === 'failed' || status.data.status === 'not_found') { finish(status.data); break; } } }
    setBusy(false);
  }

  return <div className="project-admin-page">
    <div className="page-heading"><div><p className="page-kicker">Integrations</p><h1>Connect a GitHub repository</h1><p>Map one repository to this project, then discover its API routes and service dependencies.</p></div><div className="github-actions"><button className="button button-primary" disabled={busy} onClick={() => void installGithubApp()}><Github size={15}/> {busy ? 'Opening GitHub…' : 'Install or update GitHub App'}</button><button className="button button-quiet" onClick={() => void load()}><RefreshCw size={15}/> Refresh</button></div></div>
    {error && <p className="inline-feedback" role="alert">{error}</p>}
    {message && <p className="data-success" role="status">{message}</p>}
    <section className="admin-card github-connection-card">
      <div className="admin-card-heading"><div><p className="page-kicker">Project source</p><h2>{connected ? 'Repository connected' : 'Choose one repository'}</h2></div>{connected && <span className="role-badge">Connected</span>}</div>
      {loading ? <p className="muted-copy">Loading GitHub installation access…</p> : connected ? <div className="github-connected-repo"><div><b>{connected.repository.fullName}</b><small>{connected.repository.isPrivate ? 'Private' : 'Public'} · {connected.repository.defaultBranch} · {connected.installation.githubAccountLogin}</small></div><div className="github-repo-actions"><button className="button button-primary" disabled={busy} onClick={() => void scanCode()}>{busy ? 'Scanning…' : 'Scan source code'}</button><a href={connected.repository.repositoryUrl} target="_blank" rel="noreferrer" aria-label={`Open ${connected.repository.fullName}`}><ExternalLink size={15}/></a></div></div> : !items.length ? <p className="muted-copy">No repositories are available yet. Install the GitHub App and grant it access to the repository you want to connect.</p> : <div className="github-single-select"><label htmlFor="github-repository">Repository to map to this project</label><select id="github-repository" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">Select a repository</option>{items.map((item) => <option key={`${item.installation.id}-${item.repository.id}`} value={item.repository.id}>{item.repository.fullName}{item.repository.isPrivate ? ' · Private' : ''}</option>)}</select><p className="muted-copy">The project accepts one repository. Source scanning discovers routes, documentation coverage, and service dependencies.</p><button className="button button-primary" disabled={busy || !selected} onClick={() => void connect()}>{busy ? 'Connecting…' : 'Connect this repository'}</button></div>}
    </section>
    {connected && <section className="admin-card github-code-scan"><div className="admin-card-heading"><div><p className="page-kicker">Third-party code scanner</p><h2>API routes found in source</h2><p className="muted-copy">Heuristic route discovery for review. Findings are evidence, not automatically registered APIs.</p></div>{scanMeta && <span className="role-badge">{scanMeta.scannedFiles} files scanned</span>}</div>{findings.length ? <div className="github-findings">{findings.map((finding) => <article key={`${finding.file}-${finding.line}-${finding.method}-${finding.path}`}><div><b><span className={`github-method github-method-${finding.method.toLowerCase()}`}>{finding.method}</span>{finding.path}</b><small>{finding.file}:{finding.line} · {finding.framework}</small></div><span className={`github-doc-status ${finding.documentationStatus}`}>{finding.documentationStatus.replace('-', ' ')}</span><code>{finding.evidence}</code></article>)}</div> : <p className="muted-copy">Run the source scanner to discover route declarations and documentation coverage.</p>}{scanMeta?.documentationFiles.length ? <small className="github-doc-summary">Documentation detected: {scanMeta.documentationFiles.slice(0, 5).join(', ')}</small> : null}</section>}
    <section className="admin-card"><p className="page-kicker">Repository source analysis</p><h2>How it works</h2><p className="muted-copy">VersionFlow scans the connected repository’s default branch for route declarations, documentation, outbound service calls, and dependency evidence. Re-running the scan skips unchanged results and preserves the discovered history.</p></section>
  </div>;
}
