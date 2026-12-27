import type * as RDF from '@rdfjs/types';
import { useEffect, useRef, useState } from 'preact/hooks';
import { config, iri } from '../config.ts';
import { mark } from '../log.ts';
import type { QueryOutput, Running } from '../query.ts';
import type { QueryParams } from './query-hash.ts';
import { queryHash } from './query-hash.ts';
import { downloadFormats, examples, runQuery, serialize, snapshotMode, WIKIDATA_BUDGET } from '../query.ts';

const MAX_ROWS = 1000;

function TermView(props: { term: RDF.Term | undefined }) {
  const t = props.term;
  if (!t) {
    return null;
  }
  if (t.termType === 'NamedNode') {
    const id = iri.idOf(t.value);
    if (id) {
      return <a href={`#/entity/${id}`}>{id}</a>;
    }
    if (t.value.startsWith(config.wikidata.entityBase)) {
      return <a href={t.value.replace(config.wikidata.entityBase, config.wikidata.pageBase)}>wd:{t.value.slice(config.wikidata.entityBase.length)}</a>;
    }
    return <a href={t.value}>{t.value}</a>;
  }
  if (t.termType === 'Literal') {
    return <>{t.value}{t.language ? <span class="muted">@{t.language}</span> : null}</>;
  }
  return <span class="muted">{t.termType === 'BlankNode' ? `_:${t.value}` : t.value}</span>;
}

function Results(props: { output: QueryOutput }) {
  const o = props.output;
  if (o.type === 'boolean') {
    return <p class="ask-result">{String(o.value)}</p>;
  }
  if (o.type === 'void') {
    return <p class="muted">The query returned no results.</p>;
  }
  if (o.type === 'quads') {
    return (
      <table>
        <thead><tr><th>subject</th><th>predicate</th><th>object</th></tr></thead>
        <tbody>
          {o.quads.map((q, i) => (
            <tr key={i}><td><TermView term={q.subject} /></td><td><TermView term={q.predicate} /></td><td><TermView term={q.object} /></td></tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <table>
      <thead><tr>{o.variables.map(v => <th key={v}>{v}</th>)}</tr></thead>
      <tbody>
        {o.rows.map((row, i) => <tr key={i}>{o.variables.map(v => <td key={v}><TermView term={row[v]} /></td>)}</tr>)}
      </tbody>
    </table>
  );
}

function withSnapshot(mode: 'ranges' | undefined): string {
  const search = new URLSearchParams(location.search);
  if (mode) {
    search.set('snapshot', mode);
  } else {
    search.delete('snapshot');
  }
  const text = search.toString();
  return `${location.pathname}${text ? `?${text}` : ''}${location.hash}`;
}

function counts(): Record<string, number> {
  return Object.fromEntries(Object.entries(window.__swr.summary()).map(([ k, v ]) => [ k, v.requests ]));
}

export function QueryPage(props: { params: QueryParams }) {
  const initial = examples[0];
  const [ text, setText ] = useState(props.params.query ?? initial.query);
  const [ wikidata, setWikidata ] = useState(props.params.query ? props.params.wikidata : initial.wikidata);
  const [ exampleId, setExampleId ] = useState(examples.find(x => x.query === text)?.id ?? '');
  const [ state, setState ] = useState<'idle' | 'running' | 'ready' | 'error'>('idle');
  const [ output, setOutput ] = useState<QueryOutput | undefined>();
  const [ error, setError ] = useState<string | undefined>();
  const [ stats, setStats ] = useState<{ ms: number; requests: Record<string, number> } | undefined>();
  const [ downloading, setDownloading ] = useState<string | undefined>();
  const running = useRef<Running | undefined>(undefined);

  useEffect(() => () => running.current?.stop(), []);

  const run = (): void => {
    running.current?.stop();
    history.replaceState(null, '', queryHash({ query: text, wikidata }));
    setState('running');
    setOutput(undefined);
    setError(undefined);
    const before = counts();
    const start = performance.now();
    const current = runQuery(text, wikidata, MAX_ROWS);
    running.current = current;
    current.result.then(result => {
      if (running.current !== current) {
        return;
      }
      const after = counts();
      setStats({ ms: performance.now() - start, requests: Object.fromEntries(Object.entries(after).map(([ k, v ]) => [ k, v - (before[k] ?? 0) ])) });
      setOutput(result);
      setState('ready');
      mark('query:ready');
    }, (e: Error) => {
      if (running.current !== current) {
        return;
      }
      setError(e.message);
      setState('error');
      mark('query:error');
    });
  };

  const save = async(type: string, extension: string): Promise<void> => {
    setDownloading(type);
    try {
      const blob = await serialize(text, wikidata, type);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `query.${extension}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e: unknown) {
      setError(`Download failed: ${(e as Error).message}`);
    } finally {
      setDownloading(undefined);
    }
  };

  const formats = output && output.type !== 'void' ? downloadFormats[output.type] : [];
  const shown = output?.type === 'bindings' ? output.rows.length : output?.type === 'quads' ? output.quads.length : undefined;
  const cut = output && 'cut' in output ? output.cut : undefined;
  return (
    <main class="query" data-state={state} data-rows={shown ?? ''} data-ms={stats ? stats.ms.toFixed(1) : ''}>
      <h1>Query the snapshot</h1>
      <p>SPARQL over the whole snapshot of {config.name}, executed in your browser by <a href="https://comunica.dev/">Comunica</a>, with no query service involved.
        With Wikidata included, Comunica decides which patterns go to the Wikidata Query Service and joins its answers with the snapshot, without a <code>SERVICE</code> clause.</p>
      {snapshotMode() === 'ranges' ?
        <p class="muted">The snapshot is read with HTTP range requests, only the parts a query needs. <a href={withSnapshot(undefined)}>Download it once instead</a> (8.5 MB, about 4.7 MB compressed), after which queries need no requests.</p> :
        <p class="muted">The first query downloads the snapshot once (8.5 MB, about 4.7 MB compressed), after which queries need no requests. On a slow connection, <a href={withSnapshot('ranges')}>read it with range requests</a> instead.</p>}
      <div class="query-controls">
        <label>Example{' '}
          <select value={exampleId} onChange={e => {
            const example = examples.find(x => x.id === (e.target as HTMLSelectElement).value);
            setExampleId(example?.id ?? '');
            if (example) {
              setText(example.query);
              setWikidata(example.wikidata);
            }
          }}>
            <option value="">Choose an example…</option>
            {examples.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={wikidata} onChange={e => setWikidata((e.target as HTMLInputElement).checked)} /> Include Wikidata</label>
      </div>
      <textarea class="query-text" spellcheck={false} rows={14} value={text} onInput={e => {
        setText((e.target as HTMLTextAreaElement).value);
        setExampleId('');
      }} />
      <div class="query-controls">
        <button type="button" onClick={run} disabled={state === 'running'}>Run</button>
        {state === 'running' ? <button type="button" onClick={() => running.current?.stop()}>Stop</button> : null}
        {state === 'running' ? <span class="muted">Running…</span> : null}
        {formats.map(f => (
          <button key={f.type} type="button" disabled={downloading !== undefined} onClick={() => save(f.type, f.extension)}>
            {downloading === f.type ? 'Preparing…' : `Download ${f.label}`}
          </button>
        ))}
      </div>
      {wikidata ? <p class="muted">Requests to Wikidata that leave the subject of a pattern unbound are refused, and a query stops after {WIKIDATA_BUDGET} requests to Wikidata.</p> : null}
      {error ? <p class="notice">{error}</p> : null}
      {stats && output ?
        <p class="muted query-stats">
          {shown !== undefined ? `${shown}${cut === 'limit' ? ` (the first ${MAX_ROWS}; downloads have all)` : cut === 'stopped' ? ' (stopped before the end)' : ''} results` : 'Done'} in {(stats.ms / 1000).toFixed(2)} s.
          {' '}Requests: {Object.entries(stats.requests).filter(([ , n ]) => n > 0).map(([ k, n ]) => `${k} ${n}`).join(', ') || 'none'}.
        </p> :
        null}
      {output ? <Results output={output} /> : null}
    </main>
  );
}
