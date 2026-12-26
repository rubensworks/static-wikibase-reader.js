import { useEffect, useRef, useState } from 'preact/hooks';
import type { Suggestion } from '../search.ts';
import { preloadSearch, suggest } from '../search.ts';

export function SearchBox(props: { navigate: (id: string) => void }) {
  const [ query, setQuery ] = useState('');
  const [ items, setItems ] = useState<Suggestion[]>([]);
  const [ active, setActive ] = useState(0);
  const [ open, setOpen ] = useState(false);
  const [ done, setDone ] = useState('');
  const latest = useRef('');
  useEffect(() => {
    latest.current = query;
    if (!query.trim()) {
      setItems([]);
      return;
    }
    suggest(query).then(found => {
      if (latest.current === query) {
        setDone(query);
        setItems(found);
        setActive(0);
        setOpen(true);
      }
    }, () => setItems([]));
  }, [ query ]);
  const go = (s?: Suggestion): void => {
    if (s) {
      props.navigate(s.id);
      setOpen(false);
      setQuery('');
    }
  };
  return (
    <div class="search" role="search" data-done={done}>
      <input
        type="search"
        placeholder="Search by label, alias or ID (Q1, P3)"
        aria-label="Search entities"
        value={query}
        onFocus={preloadSearch}
        onInput={e => setQuery((e.target as HTMLInputElement).value)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') {
            setActive(a => Math.min(a + 1, items.length - 1));
            e.preventDefault();
          } else if (e.key === 'ArrowUp') {
            setActive(a => Math.max(a - 1, 0));
            e.preventDefault();
          } else if (e.key === 'Enter') {
            go(items[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && items.length > 0 ?
        <ul class="suggestions" data-query={query}>
          {items.map((s, i) => (
            <li key={s.id} class={i === active ? 'active' : ''} data-id={s.id} onMouseDown={() => go(s)}>
              <span class="s-label">{s.label}</span> <span class="id">{s.direct ? '' : s.id}</span>
              {s.description ? <div class="s-desc">{s.description}</div> : null}
            </li>
          ))}
        </ul> :
        null}
    </div>
  );
}
