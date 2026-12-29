import { useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useCatalogWindow, type CatalogLoader } from '../../src/features/shared/useCatalogWindow';
import { readViewportAnchor } from '../../src/features/shared/viewportAnchor';

function Fixture() {
  const revision = useRef('v1');
  const failNext = useRef(false);
  const [anchor, setAnchor] = useState<number>();

  const load = useCallback<CatalogLoader<{ id: number }>>(async (seek) => {
    if (failNext.current) {
      failNext.current = false;

      throw { status: 503, message: 'Synthetic temporary read failure' };
    }

    if (
      (seek.cursor || seek.anchorId || seek.beforeId) &&
      seek.collectionVersion !== revision.current
    )
      throw { status: 409, code: 'paging_collection_changed' };

    const first = Number(seek.cursor ?? seek.anchorId ?? 1);

    return {
      items: Array.from({ length: 50 }, (_, offset) => ({ id: first + offset })),
      nextCursor: String(first + 50),
      collectionVersion: revision.current,
      totalCount: 1000,
      isAnchoredWindow: Boolean(seek.anchorId || seek.beforeId),
    };
  }, []);

  const catalog = useCatalogWindow(load);

  return (
    <main>
      <button onClick={() => void catalog.more()}>More boards</button>
      <button onClick={() => void catalog.refresh()}>Refresh boards</button>
      <button
        onClick={() => {
          revision.current = 'v2';
        }}
      >
        Change revision
      </button>
      <button
        onClick={() => {
          failNext.current = true;
        }}
      >
        Fail next read
      </button>
      <output data-testid="state">
        {JSON.stringify({
          count: catalog.state?.items.length,
          first: catalog.state?.items[0]?.id,
          loading: catalog.state?.loading,
          previous: catalog.state?.hasPrevious,
          stale: catalog.state?.refreshRequired,
          error: Boolean(catalog.state?.error),
          version: catalog.state?.collectionVersion,
        })}
      </output>
      <div
        data-testid="catalog"
        ref={catalog.setViewport}
        style={{ height: 120, overflowY: 'auto' }}
      >
        {catalog.state?.items.map((row) => (
          <div key={row.id} data-catalog-id={row.id} style={{ height: 24 }}>
            Board {row.id}
          </div>
        ))}
      </div>
      <div style={{ height: 120 }} />
      <button
        onClick={() =>
          setAnchor(
            readViewportAnchor(document.getElementById('self-scrolling'), 'data-row-id')?.id,
          )
        }
      >
        Read bookmark
      </button>
      <output data-testid="anchor">{anchor}</output>
      <div id="self-scrolling" style={{ height: 120, overflowY: 'auto' }}>
        {Array.from({ length: 20 }, (_, index) => (
          <div key={index} data-row-id={index + 1} style={{ height: 40 }}>
            Row {index + 1}
          </div>
        ))}
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
