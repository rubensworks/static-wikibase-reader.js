import instance from '../../../config/instance.json';

export interface ListConfig {
  id: string;
  query: string;
  title: string;
  description: string;
  instanceOfProperty?: string;
  class?: string;
  wikidataPredicate: string;
  order?: 'ASC' | 'DESC';
  valueHeading: string;
}

export type InstanceConfig = Omit<typeof instance, 'lists'> & { lists: ListConfig[] };

export const config = instance as unknown as InstanceConfig;

/** Base URL of the deployed app, so that the data folder resolves on any host and path. */
export const BASE = new URL('./', document.baseURI).href;

export const dataUrl = (path: string): string => new URL(`data/${path}`, BASE).href;

export type Backend = 'a' | 'b';

export function currentBackend(): Backend {
  const param = new URLSearchParams(location.search).get('backend');
  return param === 'b' ? 'b' : 'a';
}

export const iri = {
  entity: (id: string): string => config.rdf.entity + id,
  idOf: (value: string): string | undefined => {
    if (!value.startsWith(config.rdf.entity)) {
      return undefined;
    }
    const id = value.slice(config.rdf.entity.length);
    return /^[PQL]\d+$/u.test(id) ? id : undefined;
  },
};

export const ENTITY_ID = /^[PQL]\d+$/u;

export const livePage = (id: string): string =>
  `${(config.entityPages as Record<string, string> | undefined)?.[id[0]] ?? config.entityPageUrl}${id}`;
