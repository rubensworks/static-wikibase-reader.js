import { useEffect, useState } from 'preact/hooks';
import { config, iri } from '../config.ts';
import { log, mark } from '../log.ts';
import type { ListRow } from '../model.ts';
import { loadList } from '../model.ts';

export function ListPage(props: { id: string }) {
  const list = config.lists.find(l => l.id === props.id);
  const [ rows, setRows ] = useState<ListRow[] | undefined>();
  const [ error, setError ] = useState<string | undefined>();
  const [ ms, setMs ] = useState(0);
  useEffect(() => {
    const start = performance.now();
    setRows(undefined);
    setError(undefined);
    loadList(props.id).then(r => {
      setRows(r);
      setMs(performance.now() - start);
      mark('list:ready');
    }, (e: Error) => {
      setError(e.message);
      mark('list:error');
    });
  }, [ props.id ]);
  if (!list) {
    return <main><h1>Unknown list</h1></main>;
  }
  const summary = (window.__swr as typeof log & { summary: () => Record<string, { requests: number; bytes: number }> }).summary();
  return (
    <main class="list" data-list={props.id} data-ready={rows ? 'true' : error ? 'error' : 'loading'}>
      <h1>{list.title}</h1>
      <p>{list.description}</p>
      <p class="muted">One SPARQL query over two sources (the snapshot's <code>data.hdt</code> and the Wikidata endpoint), with no <code>SERVICE</code> clause. Comunica decides which pattern goes where.</p>
      {error ? <p class="notice">The query failed, probably because Wikidata could not be reached: {error}</p> : null}
      {!rows && !error ? <p class="muted">Running the federated query…</p> : null}
      {rows ?
        <>
          <p class="muted">{rows.length} rows in {(ms / 1000).toFixed(1)} s. Requests so far: {Object.entries(summary).map(([ k, v ]) => `${k} ${v.requests}`).join(', ')}.</p>
          <table>
            <thead><tr><th>{list.valueHeading}</th><th>Item (snapshot)</th><th>Counterpart</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={`${r.item} ${r.value.value}`}>
                  <td>{r.value.termType === 'NamedNode' ?
                    <a href={r.value.value.replace(config.wikidata.entityBase, config.wikidata.pageBase)}>{r.valueLabel ?? r.value.value.split('/').pop()}</a> :
                    r.value.termType === 'Literal' && r.value.datatype?.value.endsWith('#dateTime') ? r.value.value.slice(0, 10) : r.value.value}</td>
                  <td><a href={`#/entity/${iri.idOf(r.item)}`}>{r.label ?? iri.idOf(r.item)}</a></td>
                  <td><a href={r.counterpart.replace(config.wikidata.entityBase, config.wikidata.pageBase)}>{r.counterpart.split('/').pop()}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </> :
        null}
    </main>
  );
}
