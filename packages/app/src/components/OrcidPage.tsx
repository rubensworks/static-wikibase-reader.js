import { useEffect, useMemo, useState } from 'preact/hooks';
import { config } from '../config.ts';
import { log, onLog } from '../log.ts';
import type { Authored, Person, Work } from '../orcid.ts';
import { authoredQuery, check, EXAMPLE_ORCID, federatedQuery, graphEndpoints, recordUrl, validOrcid } from '../orcid.ts';

type Status = 'linked' | 'unlinked' | 'missing' | 'no-doi' | 'checking' | 'unknown';

const statusText: Record<Status, string> = {
  linked: 'On Wikidata, with you as author',
  unlinked: 'On Wikidata, without you as author',
  missing: 'Not on Wikidata',
  'no-doi': 'No DOI, not checked',
  checking: 'Checking…',
  unknown: 'Not checked, as Wikidata could not be reached',
};

// What needs an edit on Wikidata comes first.
const order: Status[] = [ 'unlinked', 'missing', 'checking', 'unknown', 'linked', 'no-doi' ];

/** Items per DOI, each with whether it has the person as author (P50). */
type Items = Map<string, Map<string, boolean>>;

interface State {
  phase: 'running' | 'done' | 'error';
  person?: Person;
  works?: Work[];
  items: Items;
  author?: string;
  authored?: Authored[];
  error?: string;
  wikidataError?: string;
  authoredError?: string;
  start: number;
  ms?: number;
}

function statusOf(work: Work, items: Items, outcome: 'running' | 'done' | 'failed'): Status {
  if (work.dois.length === 0) {
    return 'no-doi';
  }
  const found = work.dois.flatMap(doi => [ ...items.get(doi.id)?.values() ?? [] ]);
  if (found.some(Boolean)) {
    return 'linked';
  }
  if (found.length > 0) {
    return 'unlinked';
  }
  return outcome === 'running' ? 'checking' : outcome === 'done' ? 'missing' : 'unknown';
}

const qid = (iri: string): string => iri.slice(config.wikidata.entityBase.length);
const titleKey = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Works on Wikidata with the person as author that the record has neither by DOI nor by title. */
function notInRecord(authored: Authored[], works: Work[]): Authored[] {
  const dois = new Set(works.flatMap(work => work.dois.map(doi => doi.id)));
  const titles = new Set(works.flatMap(work => work.title ? [ titleKey(work.title) ] : []));
  return authored
    .filter(a => !a.dois.some(doi => dois.has(doi.toUpperCase())) && !(a.title && titles.has(titleKey(a.title))))
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));
}
const hosts: Record<string, string> = {
  'pub.orcid.org': 'ORCID record',
  'schema.org': 'JSON-LD context',
  [new URL(graphEndpoints.main).host]: 'Wikidata, main graph',
  [new URL(graphEndpoints.scholarly).host]: 'Wikidata, scholarly graph',
};

function Requests(props: { since: number }) {
  const [ , setTick ] = useState(0);
  useEffect(() => onLog(() => setTick(t => t + 1)), []);
  const counts = new Map<string, { requests: number; bytes: number }>();
  for (const r of log.requests) {
    const host = new URL(r.url).host;
    if (r.start >= props.since && !r.skipped && host in hosts) {
      const c = counts.get(host) ?? { requests: 0, bytes: 0 };
      c.requests++;
      c.bytes += r.bytes;
      counts.set(host, c);
    }
  }
  return (
    <table class="orcid-requests">
      <thead><tr><th>Source</th><th>Requests</th><th>Size</th></tr></thead>
      <tbody>
        {Object.entries(hosts).map(([ host, label ]) => (
          <tr key={host} data-host={host}>
            <td>{label} <span class="muted">({host})</span></td>
            <td>{counts.get(host)?.requests ?? 0}</td>
            <td>{((counts.get(host)?.bytes ?? 0) / 1024).toFixed(1)} KB</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Results(props: { state: State; filter: Status | 'all'; setFilter: (s: Status | 'all') => void }) {
  const { state, filter } = props;
  const done = state.phase !== 'running';
  const outcome = !done ? 'running' : state.wikidataError ? 'failed' : 'done';
  const rows = useMemo(() => (state.works ?? [])
    .map(work => ({ work, status: statusOf(work, state.items, outcome) }))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (a.work.title ?? '').localeCompare(b.work.title ?? '')),
  [ state.works, state.items, outcome ]);
  const count = (status: Status): number => rows.filter(r => r.status === status).length;
  const shown = filter === 'all' ? rows : rows.filter(r => r.status === filter);
  const author = state.author ?? state.authored?.[0]?.author;
  const authored = state.authored && state.works ? notInRecord(state.authored, state.works) : undefined;
  return (
    <>
      <p class="orcid-summary" data-works={rows.length}>
        {rows.length} works in the ORCID record, {rows.length - count('no-doi')} with a DOI.
        {done && !state.wikidataError ?
          <> On Wikidata: <strong>{count('linked') + count('unlinked')}</strong>, of which {count('linked')} with you as
            author (P50){author ? <> (<a href={config.wikidata.pageBase + qid(author)}>{qid(author)}</a>)</> : null} and {count('unlinked')} without.
            Not on Wikidata: <strong>{count('missing')}</strong>.</> :
          null}
        {authored ?
          <> Wikidata lists <strong>{state.authored!.length}</strong> works with you as author, of which <strong>{authored.length}</strong> are
            not in the ORCID record.</> :
          null}
      </p>
      <p class="orcid-filter">
        Show <select value={filter} onChange={e => props.setFilter((e.target as HTMLSelectElement).value as Status | 'all')}>
          <option value="all">all works ({rows.length})</option>
          {(Object.keys(statusText) as Status[]).filter(s => count(s) > 0).map(s =>
            <option key={s} value={s}>{statusText[s].toLowerCase()} ({count(s)})</option>)}
        </select>
      </p>
      <table class="orcid-works">
        <thead><tr><th>Work</th><th>DOI</th><th>Wikidata</th></tr></thead>
        <tbody>
          {shown.map(({ work, status }) => (
            <tr key={work.key} data-status={status}>
              <td>{work.title ?? <span class="muted">untitled</span>}</td>
              <td>{work.dois.map(doi => <div key={doi.id}><a href={`https://doi.org/${doi.value}`}>{doi.value}</a></div>)}</td>
              <td>
                <span class={`orcid-status orcid-${status}`}>{statusText[status]}</span>
                {work.dois.flatMap(doi => [ ...state.items.get(doi.id)?.keys() ?? [] ]).map(item =>
                  <div key={item}><a href={config.wikidata.pageBase + qid(item)}>{qid(item)}</a></div>)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {authored ? <AuthoredWorks works={authored} /> : null}
    </>
  );
}

function AuthoredWorks(props: { works: Authored[] }) {
  return (
    <>
      <h3>On Wikidata with you as author, but not in the ORCID record</h3>
      {props.works.length === 0 ?
        <p class="muted">None: the ORCID record has every work that Wikidata lists with you as author.</p> :
        <table class="orcid-authored">
          <thead><tr><th>Work</th><th>DOI</th><th>Wikidata</th></tr></thead>
          <tbody>
            {props.works.map(work => (
              <tr key={work.item} data-item={qid(work.item)}>
                <td>{work.title ?? <span class="muted">untitled</span>}</td>
                <td>{work.dois.map(doi => <div key={doi}><a href={`https://doi.org/${doi}`}>{doi}</a></div>)}</td>
                <td><a href={config.wikidata.pageBase + qid(work.item)}>{qid(work.item)}</a></td>
              </tr>
            ))}
          </tbody>
        </table>}
    </>
  );
}

export function OrcidPage(props: { id?: string }) {
  const [ input, setInput ] = useState(props.id ?? '');
  const [ state, setState ] = useState<State | undefined>();
  const [ filter, setFilter ] = useState<Status | 'all'>('all');
  const valid = props.id !== undefined && validOrcid(props.id);

  useEffect(() => {
    if (!valid) {
      return;
    }
    const items: Items = new Map();
    let author: string | undefined;
    let frame = 0;
    const start = performance.now();
    setState({ phase: 'running', items, start });
    const update = (patch: Partial<State>): void => setState(s => s && { ...s, ...patch });
    const running = check(props.id!, (doi, item, found) => {
      const perDoi = items.get(doi) ?? new Map<string, boolean>();
      perDoi.set(item, perDoi.get(item) === true || Boolean(found));
      items.set(doi, perDoi);
      author ??= found;
      // Results stream in; render at most once per frame.
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        update({ items: new Map(items), author });
      });
    });
    running.person.then(person => update({ person }), () => undefined);
    running.authored.then(authored => update({ authored }), (error: Error) => update({ authoredError: error.message }));
    running.works.then(works => update({ works }), (error: Error) => update({ phase: 'error', error: error.message }));
    running.wikidata.then(
      () => update({ items: new Map(items), author }),
      (error: Error) => update({ wikidataError: error.message }),
    ).finally(() => running.works.then(() => setState(s => s && s.phase === 'running' ?
      { ...s, phase: 'done', items: new Map(items), author, ms: performance.now() - start } :
      s), () => undefined));
    return () => {
      cancelAnimationFrame(frame);
      running.stop();
    };
  }, [ props.id ]);

  const submit = (e: Event): void => {
    e.preventDefault();
    location.hash = `#/orcid/${input.trim().replace(/^https?:\/\/orcid\.org\//u, '')}`;
  };
  const name = [ state?.person?.given, state?.person?.family ].filter(Boolean).join(' ');

  return (
    <main class="orcid" data-state={props.id === undefined ? 'idle' : valid ? state?.phase ?? 'running' : 'invalid'}>
      <h1>Your publications on Wikidata, checked live</h1>
      <p>Enter an ORCID iD. Your browser reads the public <a href="https://orcid.org/">ORCID</a> record and asks
        the two Wikidata query services, one for the main graph and one for the scholarly graph, which of its DOIs
        have a Wikidata item, and which of these items have you as author (P50). That is one SPARQL query over the
        three sources, executed in this page by <a href="https://comunica.dev/">Comunica</a>. A second query lists
        the works that Wikidata has with you as author but the record has not. The iD is only sent to ORCID and to
        Wikidata.</p>
      <form class="orcid-form" onSubmit={submit}>
        <input value={input} onInput={e => setInput((e.target as HTMLInputElement).value)}
          placeholder="0000-0000-0000-0000" aria-label="ORCID iD" spellcheck={false} />
        <button type="submit">Check</button>
        <a href={`#/orcid/${EXAMPLE_ORCID}`} onClick={() => setInput(EXAMPLE_ORCID)}>Example</a>
      </form>
      {props.id !== undefined && !valid ?
        <p class="notice">"{props.id}" is not a valid ORCID iD: it needs four groups of four digits, and a correct last
          check digit.</p> :
        null}
      {valid && state ?
        <>
          <h2>{name || props.id} <span class="muted"><a href={`https://orcid.org/${props.id}`}>{props.id}</a></span></h2>
          {state.error ?
            <p class="notice">The ORCID record could not be read: {state.error}</p> :
            null}
          {state.wikidataError && !state.error ?
            <p class="notice">Wikidata could not be checked: {state.wikidataError}</p> :
            null}
          {state.authoredError && !state.wikidataError ?
            <p class="notice">Your works on Wikidata could not be listed: {state.authoredError}</p> :
            null}
          {state.works ? <Results state={state} filter={filter} setFilter={setFilter} /> : <p class="muted">Reading the ORCID record…</p>}
          <h2>How this works</h2>
          <p>The page runs this query over the ORCID record (<a href={recordUrl(props.id!)}>{recordUrl(props.id!)}</a>,
            in JSON-LD) and the SPARQL endpoints <code>{graphEndpoints.main}</code> and <code>{graphEndpoints.scholarly}</code>.
            Comunica decides which patterns go to which source, and sends the DOIs to Wikidata in blocks, with VALUES.
            DOIs on Wikidata are in upper case by convention, so the query compares them in upper case.</p>
          <pre class="query-text">{federatedQuery(props.id!)}</pre>
          <p>This query, over the two endpoints only, lists the works that Wikidata has with you as author, with their
            DOIs and titles (P1476). The page compares them with the record, by DOI, or by title for those without a
            matching DOI. Two smaller queries over the record alone read the name and list the works.</p>
          <pre class="query-text">{authoredQuery(props.id!)}</pre>
          <Requests since={state.start} />
          {state.ms !== undefined ? <p class="muted">Done in {(state.ms / 1000).toFixed(1)} s.</p> : null}
        </> :
        null}
    </main>
  );
}
