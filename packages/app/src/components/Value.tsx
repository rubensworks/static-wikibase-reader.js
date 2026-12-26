import type * as RDF from '@rdfjs/types';
import { config, iri } from '../config.ts';
import type { EntityView, Snak } from '../model.ts';
import { pick } from '../model.ts';

const MONTHS = [ 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December' ];

export function formatTime(value: string, precision: number): string {
  const match = /^([+-]?\d+)-(\d\d)-(\d\d)/u.exec(value);
  if (!match) {
    return value;
  }
  const year = Number(match[1]);
  const era = year <= 0 ? ' BCE' : '';
  const absYear = year <= 0 ? 1 - year : year;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (precision >= 11 && month > 0 && day > 0) {
    return `${day} ${MONTHS[month - 1]} ${absYear}${era}`;
  }
  if (precision === 10 && month > 0) {
    return `${MONTHS[month - 1]} ${absYear}${era}`;
  }
  if (precision === 8) {
    return `${Math.floor(absYear / 10) * 10}s${era}`;
  }
  if (precision === 7) {
    return `${Math.ceil(absYear / 100)}. century${era}`;
  }
  if (precision === 6) {
    return `${Math.ceil(absYear / 1000)}. millennium${era}`;
  }
  return `${absYear}${era}`;
}

function formatAmount(value: string): string {
  return value.replace(/^\+/u, '');
}

function isSomeValue(term: RDF.Term): boolean {
  return term.termType === 'BlankNode' || term.value.includes('/.well-known/genid/');
}

export function EntityLink(props: { iri: string; view: Pick<EntityView, 'labelsOf'>; lang: string }) {
  const id = iri.idOf(props.iri);
  if (!id) {
    return <a href={props.iri}>{props.iri}</a>;
  }
  const label = pick(props.view.labelsOf.get(props.iri), props.lang);
  return (
    <a href={`#/entity/${id}`} class={label ? '' : 'no-label'}>
      {label ? label.value : id}
      {label && label.language !== props.lang ? <sup class="lang">{label.language}</sup> : null}
    </a>
  );
}

export function SnakValue(props: { snak: Snak; view: EntityView; lang: string; external: Map<string, string> }) {
  const { snak, view, lang, external } = props;
  if (snak.novalue || (!snak.value && !snak.valueNode)) {
    return <span class="special">no value</span>;
  }
  const value = snak.value!;
  if (isSomeValue(value)) {
    return <span class="special">unknown value</span>;
  }
  const node = snak.valueNode ? view.valueNodes.get(snak.valueNode) : undefined;
  switch (snak.datatype) {
    case 'WikibaseItem':
    case 'WikibaseProperty':
    case 'WikibaseLexeme':
    case 'WikibaseForm':
    case 'WikibaseSense':
      return <EntityLink iri={value.value} view={view} lang={lang} />;
    case 'Url':
      return <a href={value.value} rel="nofollow noopener">{value.value}</a>;
    case 'ExternalId': {
      const formatter = view.formatters.get(snak.property);
      const encoded = encodeURIComponent(value.value).replace(/%2F/gu, '/').replace(/%3A/gu, ':');
      return formatter ?
        <a class="external-id" href={formatter.replaceAll('$1', encoded)} rel="nofollow noopener">{value.value}</a> :
        <span class="external-id">{value.value}</span>;
    }
    case 'Time': {
      const precision = Number(node?.get('timePrecision')?.value ?? 11);
      const calendar = node?.get('timeCalendarModel')?.value;
      const julian = calendar?.endsWith('/Q1985786');
      return <span>{formatTime(node?.get('timeValue')?.value ?? value.value, precision)}{julian ? <sup>Julian</sup> : null}</span>;
    }
    case 'Quantity': {
      const amount = formatAmount(node?.get('quantityAmount')?.value ?? value.value);
      const upper = node?.get('quantityUpperBound')?.value;
      const lower = node?.get('quantityLowerBound')?.value;
      const unit = node?.get('quantityUnit')?.value;
      const bound = upper && lower ? Number(upper) - Number(amount) : undefined;
      let unitLabel: preact.ComponentChild = null;
      if (unit && unit !== config.rdf.unitless) {
        unitLabel = iri.idOf(unit) ?
          <> <EntityLink iri={unit} view={view} lang={lang} /></> :
          <> <a href={unit} data-federated={external.has(unit) ? 'labelled' : 'pending'}>{external.get(unit) ?? unit.split('/').pop()}</a></>;
      }
      return <span>{amount}{bound ? `±${bound}` : ''}{unitLabel}</span>;
    }
    case 'Monolingualtext':
      return <span>{value.value} <span class="lang">({(value as RDF.Literal).language})</span></span>;
    case 'GlobeCoordinate': {
      const lat = node?.get('geoLatitude')?.value;
      const lon = node?.get('geoLongitude')?.value;
      if (lat && lon) {
        return <a href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=10/${lat}/${lon}`}>{lat}, {lon}</a>;
      }
      return <span>{value.value}</span>;
    }
    case 'CommonsMedia': {
      const file = decodeURIComponent(value.value.split('/Special:FilePath/').pop() ?? value.value);
      return <a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`}>{file}</a>;
    }
    default:
      if (value.termType === 'NamedNode') {
        if (iri.idOf(value.value)) {
          return <EntityLink iri={value.value} view={view} lang={lang} />;
        }
        return <a href={value.value}>{external.get(value.value) ?? value.value}</a>;
      }
      return <span>{value.value}</span>;
  }
}
