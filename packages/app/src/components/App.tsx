import { useEffect, useState } from 'preact/hooks';
import { config, currentBackend, dataUrl } from '../config.ts';
import { log, onLog } from '../log.ts';
import { EntityPage } from './EntityPage.tsx';
import { ListPage } from './ListPage.tsx';
import type { QueryParams } from './query-hash.ts';
import { parseQueryHash } from './query-hash.ts';
import { SearchBox } from './Search.tsx';

interface Manifest {
  snapshotStarted: string;
  snapshotFinished?: string;
  license: string[];
  tripleCount: number;
  entityCount: { items: number; properties: number; redirects: number };
  source: string;
}

type Route = { page: 'home' } | { page: 'entity'; id: string } | { page: 'list'; id: string } | { page: 'query'; params: QueryParams } |
  { page: 'orcid'; id?: string };

function parseRoute(hash: string): Route {
  const entity = /^#\/entity\/([PQL]\d+)$/u.exec(hash);
  if (entity) {
    return { page: 'entity', id: entity[1] };
  }
  const list = /^#\/list\/([\w-]+)$/u.exec(hash);
  if (list) {
    return { page: 'list', id: list[1] };
  }
  const orcid = /^#\/orcid(?:\/([^/?#]+))?$/u.exec(hash);
  if (orcid) {
    return { page: 'orcid', id: orcid[1] && decodeURIComponent(orcid[1]) };
  }
  const query = /^#\/query(?:\?(.*))?$/u.exec(hash);
  if (query) {
    return { page: 'query', params: parseQueryHash(query[1]) };
  }
  return { page: 'home' };
}

function useRoute(): Route {
  const [ route, setRoute ] = useState(parseRoute(location.hash));
  useEffect(() => {
    const onHash = (): void => setRoute(parseRoute(location.hash));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return route;
}

type QueryPageType = typeof import('./QueryPage.tsx').QueryPage;

/** The query page and its examples are only downloaded when it is opened. */
function LazyQueryPage(props: { params: QueryParams }) {
  const [ Page, setPage ] = useState<QueryPageType | undefined>();
  useEffect(() => {
    import('./QueryPage.tsx').then(m => setPage(() => m.QueryPage), () => undefined);
  }, []);
  return Page ? <Page params={props.params} /> : <main class="query" data-state="loading"><h1>Query the snapshot</h1><p class="muted">Loading…</p></main>;
}

type OrcidPageType = typeof import('./OrcidPage.tsx').OrcidPage;

function LazyOrcidPage(props: { id?: string }) {
  const [ Page, setPage ] = useState<OrcidPageType | undefined>();
  useEffect(() => {
    import('./OrcidPage.tsx').then(m => setPage(() => m.OrcidPage), () => undefined);
  }, []);
  return Page ? <Page id={props.id} /> : <main class="orcid" data-state="loading"><h1>Your publications on Wikidata, checked live</h1><p class="muted">Loading…</p></main>;
}

function RequestSummary() {
  const [ , setTick ] = useState(0);
  useEffect(() => onLog(() => setTick(t => t + 1)), []);
  const summary = window.__swr.summary();
  const parts = Object.entries(summary).map(([ source, s ]) =>
    `${source}: ${s.requests} request${s.requests === 1 ? '' : 's'}, ${(s.bytes / 1024).toFixed(1)} KB${s.cached ? `, ${s.cached} from cache` : ''}`);
  return <span class="request-summary" data-requests={log.requests.length}>{parts.length > 0 ? parts.join(' · ') : 'No data requests yet'}</span>;
}

function Home(props: { manifest?: Manifest }) {
  const m = props.manifest;
  return (
    <main class="home">
      <h1>{config.name}, read from static files</h1>
      <p>This is a read-only copy of <a href={config.siteUrl}>{config.siteUrl}</a> that runs entirely in your browser.
        Entity pages are read directly from static files on this host. The query page, the lists and the "From Wikidata" panel are SPARQL queries, executed in the page by <a href="https://comunica.dev/">Comunica</a> over the same files and joined live with <a href="https://www.wikidata.org/">Wikidata</a> where the two share identifiers.</p>
      {m ?
        <p class="muted">Snapshot of {m.snapshotFinished?.slice(0, 10) ?? m.snapshotStarted.slice(0, 10)}: {m.entityCount.items.toLocaleString('en')} items, {m.entityCount.properties} properties, {m.tripleCount.toLocaleString('en')} triples. License: <a href={m.license[0]}>CC0 1.0</a>.</p> :
        null}
      <h2>Start here</h2>
      <ul>
        <li><a href="#/query">Query the snapshot</a> with SPARQL, alone or together with Wikidata</li>
        <li><a href="#/orcid">Your publications on Wikidata</a>, an ORCID record checked live against both Wikidata graphs</li>
        <li><a href="#/entity/Q10">Wikibase site (Q10)</a>, the class of all listed Wikibases</li>
        <li><a href="#/entity/Q1">Wikidata (Q1)</a>, the largest item, with a "From Wikidata" panel</li>
        <li><a href="#/entity/P36">Wikidata entity identifier (P36)</a>, the property that links to Wikidata</li>
        {config.lists.map(l => <li key={l.id}><a href={`#/list/${l.id}`}>{l.title}</a>, a federated list query</li>)}
      </ul>
      <h2>Backends</h2>
      <p>Entity pages read one Turtle file per entity by default (<code>?backend=a</code>). With <code>?backend=b</code> they query one HDT file through HTTP range requests instead. Lists and "what links here" always use the HDT file, since they need patterns across entities.</p>
    </main>
  );
}

export function App() {
  const route = useRoute();
  const backend = currentBackend();
  const lang = config.languages[0];
  const [ manifest, setManifest ] = useState<Manifest | undefined>();
  useEffect(() => {
    fetch(dataUrl('manifest.json')).then(r => r.json()).then(setManifest, () => undefined);
  }, []);
  const navigate = (id: string): void => {
    location.hash = `#/entity/${id}`;
  };
  const otherBackend = backend === 'a' ? 'b' : 'a';
  const snapshotDate = manifest?.snapshotFinished ?? manifest?.snapshotStarted;
  return (
    <>
      <header class="site-header">
        <a class="brand" href="#/">{config.name} <span class="muted">static reader</span></a>
        <SearchBox navigate={navigate} />
        <a class="query-link" href="#/query">Query</a>
        <a class="orcid-link" href="#/orcid">Publications</a>
        <a class="backend" href={`?backend=${otherBackend}${location.hash}`} title="Switch the source of entity pages">
          backend {backend.toUpperCase()} <span class="muted">(switch to {otherBackend.toUpperCase()})</span>
        </a>
      </header>
      {route.page === 'entity' ? <EntityPage key={`${route.id} ${backend}`} id={route.id} backend={backend} lang={lang} snapshotDate={snapshotDate} /> : null}
      {route.page === 'list' ? <ListPage id={route.id} /> : null}
      {route.page === 'query' ? <LazyQueryPage params={route.params} /> : null}
      {route.page === 'orcid' ? <LazyOrcidPage key={route.id} id={route.id} /> : null}
      {route.page === 'home' ? <Home manifest={manifest} /> : null}
      <footer class="site-footer">
        <p>Data: <a href={config.siteUrl}>{config.name}</a>, snapshot of {snapshotDate?.slice(0, 10) ?? '…'}, <a href={config.license}>CC0 1.0</a>. Read-only; edit on the live wiki.</p>
        <p class="muted"><RequestSummary /></p>
      </footer>
    </>
  );
}
