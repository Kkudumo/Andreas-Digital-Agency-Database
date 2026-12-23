'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { projectDocumentPreview, type ProjectDocumentVersion } from '@/app/(irm)/documents/actions';

const Workspace = dynamic(() => import('./workspace'), {
  ssr: false, loading: () => <p role="status" className="muted">Loading the document viewer…</p>,
});

export type ProjectDocumentCard = { document: string; title: string; type: string | null; status: string | null; classification: string | null };
type Preview = { id: string; title: string; versions: ProjectDocumentVersion[] };

// The cards only contain the already-authorized Project 360 metadata. Opening a card fetches the
// actual version through the existing signed-link, audited document viewer. No background bulk file reads.
export default function ProjectDocumentBrowser({ projectId, documents }: { projectId: string; documents: ProjectDocumentCard[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const active = documents.findIndex((d) => d.document === selected);
  const current = active < 0 ? null : documents[active];

  useEffect(() => {
    if (!current) { setPreview(null); setError(null); setLoading(false); return; }
    let live = true;
    setPreview(null); setError(null); setLoading(true);
    (async () => {
      try {
        const result = await projectDocumentPreview(projectId, current.document);
        if (!live) return;
        if (result.ok) setPreview({ id: result.id, title: result.title, versions: result.versions });
        else setError(result.error);
      } catch { if (live) setError('The document could not be opened. Try again.'); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [projectId, current?.document]);

  function choose(index: number) {
    const item = documents[index];
    if (!item) return;
    setSelected(item.document);
    strip.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
  }

  if (!documents.length) return <div className="document-shelf-empty"><p>No documents are linked to this project that you can view.</p><p className="muted small">Attach an original document to this project to open it here.</p></div>;

  return <div className="project-document-browser" data-testid="project-document-browser">
    <div className="document-shelf-header">
      <div><strong>Project document library</strong><p className="muted small">Choose a file to view its actual stored document below. Files open only when selected.</p></div>
      <div className="document-shelf-controls" aria-label="Document navigation">
        <button type="button" className="office-btn" onClick={() => choose(active - 1)} disabled={active <= 0} aria-label="Previous document">←</button>
        <span aria-live="polite" className="small">{active < 0 ? 'Select a file' : `${active + 1} / ${documents.length}`}</span>
        <button type="button" className="office-btn" onClick={() => choose(active + 1)} disabled={active >= documents.length - 1} aria-label="Next document">→</button>
      </div>
    </div>
    <div className="document-shelf" ref={strip} role="group" aria-label="Project documents">
      {documents.map((d, i) => <button type="button" key={d.document} onClick={() => choose(i)} aria-pressed={d.document === selected} data-selected={d.document === selected} className="office-document-card">
        <span aria-hidden="true" className="document-card-mark"><i /><i /><i /></span>
        <span className="document-card-kind">{d.type?.replaceAll('_', ' ') || 'Document'}{d.classification === 'restricted' || d.classification === 'confidential' ? ' · Protected' : ''}</span>
        <strong>{d.title}</strong><span className="document-card-meta">{d.document} · {d.status ?? '—'}</span>
      </button>)}
    </div>
    {selected && <div className="document-preview" aria-busy={loading}>
      <div className="document-preview-header"><div><span className="document-card-kind">Original file viewer</span><h3>{current?.title}</h3></div>
        <div className="document-shelf-controls">{preview && <Link href={`/documents/${preview.id}`}>Open full workspace ↗</Link>}<button className="office-btn" type="button" onClick={() => setSelected(null)}>Close preview</button></div>
      </div>
      {loading && <p role="status" className="muted">Opening from the secure document store…</p>}
      {error && <div className="flash error" role="alert">{error} <span className="small">No file contents were loaded.</span></div>}
      {preview && <Workspace key={preview.id} doc={preview.id} title={preview.title} versions={preview.versions} canEdit={false} />}
    </div>}
  </div>;
}
