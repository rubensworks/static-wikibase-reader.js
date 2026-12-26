import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import type { Backend } from '../config.ts';
import { config, iri, livePage } from '../config.ts';
import { mark } from '../log.ts';
import type { EntityView, LinkingEntity, Literal, Statement, WikidataPanel as Panel } from '../model.ts';
import { EntityLoadError, loadEntity, loadExternalLabels, loadWhatLinksHere, loadWikidataPanel, pick } from '../model.ts';
import { EntityLink, SnakValue } from './Value.tsx';

const RANK_ORDER = { preferred: 0, normal: 1, deprecated: 2 };

function propertyOrder(a: string, b: string): number {
  return Number(a.slice(1)) - Number(b.slice(1));
}

function groupByProperty(statements: Statement[]): [string, Statement[]][] {
  const groups = new Map<string, Statement[]>();
  for (const s of statements) {
    const list = groups.get(s.main.property) ?? [];
    list.push(s);
    groups.set(s.main.property, list);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || a.id.localeCompare(b.id));
  }
  return [ ...groups.entries() ].sort(([ a ], [ b ]) => propertyOrder(a, b));
}

function PropertyName(props: { id: string; view: EntityView; lang: string }) {
  return <EntityLink iri={iri.entity(props.id)} view={props.view} lang={props.lang} />;
}

function StatementView(props: { statement: Statement; view: EntityView; lang: string; external: Map<string, string> }) {
  const { statement, view, lang, external } = props;
  const qualifiers = new Map<string, typeof statement.qualifiers>();
  for (const q of statement.qualifiers) {
    qualifiers.set(q.property, [ ...(qualifiers.get(q.property) ?? []), q ]);
  }
  return (
    <div class={`statement rank-${statement.rank}`} data-statement={statement.id}>
      <div class="main-value">
        <span class="rank" title={`${statement.rank} rank`}>{statement.rank === 'normal' ? '' : statement.rank === 'preferred' ? '▲' : '▼'}</span>
        <SnakValue snak={statement.main} view={view} lang={lang} external={external} />
      </div>
      {qualifiers.size > 0 ?
        <ul class="qualifiers">
          {[ ...qualifiers.entries() ].sort(([ a ], [ b ]) => propertyOrder(a, b)).map(([ p, snaks ]) => (
            <li key={p} data-qualifier={p}>
              <PropertyName id={p} view={view} lang={lang} />
              <span class="values">
                {snaks.map((s, i) => <span key={i} class="qualifier-value"><SnakValue snak={s} view={view} lang={lang} external={external} /></span>)}
              </span>
            </li>
          ))}
        </ul> :
        null}
      {statement.references.length > 0 ?
        <details class="references">
          <summary>{statement.references.length} reference{statement.references.length > 1 ? 's' : ''}</summary>
          {statement.references.map(ref => (
            <ul class="reference" key={ref.id} data-reference={ref.id}>
              {ref.snaks.map((s, i) => (
                <li key={i}>
                  <PropertyName id={s.property} view={view} lang={lang} />
                  <SnakValue snak={s} view={view} lang={lang} external={external} />
                </li>
              ))}
            </ul>
          ))}
        </details> :
        null}
    </div>
  );
}

function StatementGroups(props: { title: string; groups: [string, Statement[]][]; view: EntityView; lang: string; external: Map<string, string> }) {
  if (props.groups.length === 0) {
    return null;
  }
  return (
    <section class="statements">
      <h2>{props.title}</h2>
      {props.groups.map(([ p, statements ]) => (
        <div class="statement-group" key={p} data-property={p}>
          <div class="property"><PropertyName id={p} view={props.view} lang={props.lang} /></div>
          <div class="group-statements">
            {statements.map(s => <StatementView key={s.id} statement={s} view={props.view} lang={props.lang} external={props.external} />)}
          </div>
        </div>
      ))}
    </section>
  );
}

function WikidataPanel(props: { id: string; backend: Backend; view: EntityView }) {
  const [ state, setState ] = useState<{ status: 'loading' | 'ready' | 'none' | 'error'; panel?: Panel; error?: string }>({ status: 'loading' });
  const hasLink = props.view.statements.some(s => s.main.property === config.wikidata.link.property && s.main.value);
  useEffect(() => {
    if (!hasLink) {
      setState({ status: 'none' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    loadWikidataPanel(props.id, props.backend).then(panel => {
      if (!cancelled) {
        setState(panel ? { status: 'ready', panel } : { status: 'none' });
        mark('wikidata:panel');
      }
    }, (error: Error) => {
      if (!cancelled) {
        setState({ status: 'error', error: error.message });
        mark('wikidata:error');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ props.id, props.backend, hasLink ]);
  if (state.status === 'none') {
    return <aside class="wikidata" data-wikidata="none" hidden />;
  }
  return (
    <aside class="wikidata" data-wikidata={state.status}>
      <h2>From Wikidata</h2>
      {state.status === 'loading' ? <p class="muted">Querying Wikidata…</p> : null}
      {state.status === 'error' ?
        <p class="notice">Wikidata could not be reached, so this panel is empty. The rest of the page comes from the snapshot and is complete. <span class="muted">({state.error})</span></p> :
        null}
      {state.panel ? <PanelBody panel={state.panel} /> : null}
    </aside>
  );
}

const PANEL_LABELS: Record<string, string> = {
  P31: 'instance of',
  P17: 'country',
  P571: 'inception',
  P856: 'official website',
  P18: 'image',
  P625: 'coordinates',
  P154: 'logo',
};

function PanelBody(props: { panel: Panel }) {
  const { panel } = props;
  const byProperty = new Map<string, Panel['facts']>();
  for (const f of panel.facts) {
    byProperty.set(f.property, [ ...(byProperty.get(f.property) ?? []), f ]);
  }
  const image = byProperty.get('P18')?.[0] ?? byProperty.get('P154')?.[0];
  return (
    <div>
      <p><a href={panel.counterpart.replace(config.wikidata.entityBase, config.wikidata.pageBase)}>{panel.counterpart.split('/').pop()}</a>
        {panel.description ? <> · {panel.description}</> : null}</p>
      {image ? <img class="wd-image" alt="" loading="lazy" src={`${image.value.value.replace(/^http:/u, 'https:')}?width=240`} /> : null}
      <dl>
        {config.wikidata.panelProperties.filter(p => byProperty.has(p) && p !== 'P18' && p !== 'P154').map(p => (
          <>
            <dt key={`t${p}`}>{PANEL_LABELS[p] ?? p}</dt>
            <dd key={`d${p}`}>{byProperty.get(p)!.map((f, i) => (
              <span key={i} class="wd-value">{f.value.termType === 'NamedNode' ?
                <a href={f.value.value}>{f.label ?? (f.value.value.startsWith(config.wikidata.entityBase) ? f.value.value.split('/').pop() : f.value.value)}</a> :
                p === 'P571' ? f.value.value.slice(0, 10) : f.value.value}</span>
            ))}</dd>
          </>
        ))}
      </dl>
    </div>
  );
}

function WhatLinksHere(props: { id: string; backend: Backend; lang: string }) {
  const [ open, setOpen ] = useState(props.backend === 'b');
  const [ data, setData ] = useState<{ links: LinkingEntity[]; labels: Map<string, Literal[]> } | 'error' | undefined>();
  useEffect(() => {
    setOpen(props.backend === 'b');
    setData(undefined);
  }, [ props.id, props.backend ]);
  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    loadWhatLinksHere(props.id).then(d => !cancelled && (setData(d), mark('links:ready')), () => !cancelled && setData('error'));
    return () => {
      cancelled = true;
    };
  }, [ open, props.id ]);
  return (
    <section class="links" data-links={data === undefined ? (open ? 'loading' : 'closed') : data === 'error' ? 'error' : 'ready'}>
      <h2>What links here</h2>
      {!open ? <button type="button" onClick={() => setOpen(true)}>Show (queries data.hdt with range requests)</button> : null}
      {open && data === undefined ? <p class="muted">Loading…</p> : null}
      {data === 'error' ? <p class="notice">Could not query data.hdt.</p> : null}
      {data && data !== 'error' ?
        data.links.length === 0 ? <p class="muted">No statements link here.</p> :
          <ul class="link-list">
            {data.links.map(l => (
              <li key={`${l.entity} ${l.property}`}>
                <EntityLink iri={l.entity} view={{ labelsOf: data.labels }} lang={props.lang} />
                <span class="muted"> via </span>
                <EntityLink iri={l.property} view={{ labelsOf: data.labels }} lang={props.lang} />
              </li>
            ))}
          </ul> :
        null}
    </section>
  );
}

export function EntityPage(props: { id: string; backend: Backend; lang: string; snapshotDate?: string }) {
  const { id, backend, lang } = props;
  const [ view, setView ] = useState<EntityView | undefined>();
  const [ error, setError ] = useState<{ message: string; missing: boolean } | undefined>();
  const [ external, setExternal ] = useState(new Map<string, string>());
  useEffect(() => {
    let cancelled = false;
    setView(undefined);
    setError(undefined);
    setExternal(new Map());
    mark(`entity:start:${id}`);
    loadEntity(id, backend).then(v => {
      if (cancelled) {
        return;
      }
      if (v.redirect) {
        location.replace(`#/entity/${v.redirect}`);
        return;
      }
      setView(v);
      if (v.externalIris.length > 0) {
        loadExternalLabels(v.externalIris, backend, id).then(labels => {
          if (!cancelled) {
            setExternal(labels);
            mark('wikidata:labels');
          }
        }, () => mark('wikidata:labels-error'));
      }
    }, (e: Error) => !cancelled && setError({ message: e.message, missing: e instanceof EntityLoadError && e.missing }));
    return () => {
      cancelled = true;
    };
  }, [ id, backend ]);
  // A layout effect runs before anything can observe the rendered DOM, so the mark never trails data-ready.
  useLayoutEffect(() => {
    if (view) {
      mark(`entity:rendered:${id}`);
    }
  }, [ view ]);

  if (error) {
    return (
      <main class="entity" data-entity={id} data-ready="error">
        <h1>{id}</h1>
        <p class="notice">{error.missing ? 'This entity is not in the snapshot.' : 'The entity could not be loaded. Reloading may help.'} ({error.message})</p>
      </main>
    );
  }
  if (!view) {
    return <main class="entity" data-entity={id} data-ready="loading"><h1>{id}</h1><p class="muted">Loading…</p></main>;
  }
  const label = pick(view.labels, lang);
  const description = pick(view.descriptions, lang);
  const aliases = view.aliases.filter(a => a.language === (label?.language ?? lang));
  const groups = groupByProperty(view.statements);
  const identifiers = groups.filter(([ , s ]) => s[0].main.datatype === 'ExternalId');
  const others = groups.filter(([ , s ]) => s[0].main.datatype !== 'ExternalId');
  return (
    <main class="entity" data-entity={id} data-ready="true" data-statements={view.statements.length}>
      <header class="entity-header">
        <h1>{label?.value ?? id} <span class="id">({id})</span></h1>
        {description ? <p class="description">{description.value}</p> : <p class="description muted">No description</p>}
        {aliases.length > 0 ? <p class="aliases">Also known as: {aliases.map(a => a.value).join(' | ')}</p> : null}
        {view.datatype ? <p class="datatype">Data type: <code>{view.datatype}</code></p> : null}
      </header>
      <div class="entity-body">
        <div class="entity-main">
          <StatementGroups title="Statements" groups={others} view={view} lang={lang} external={external} />
          <StatementGroups title="Identifiers" groups={identifiers} view={view} lang={lang} external={external} />
          <WhatLinksHere id={id} backend={backend} lang={lang} />
        </div>
        <WikidataPanel id={id} backend={backend} view={view} />
      </div>
      <p class="entity-footer muted">
        From the snapshot of {props.snapshotDate?.slice(0, 10) ?? 'unknown date'}. <a href={livePage(id)}>View the live entity</a>.
      </p>
    </main>
  );
}
