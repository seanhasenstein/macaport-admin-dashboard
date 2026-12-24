import React from 'react';
import styled from 'styled-components';

import HomeStats from '../components/home/HomeStats';
import WorkToDo, {
  workCount,
  WorkFilter,
  WorkKind,
} from '../components/home/WorkToDo';
import Layout from '../components/Layout';
import StoresTable from '../components/storesTable/StoresTable';
import TableLoadingSpinner from '../components/TableLoadingSpinner';
import TopPageNav from '../components/TopPageNav';

import useAllStoresStats from '../hooks/useAllStoresStats';
import useHomepageData from '../hooks/useHomepageData';
import useStoredState from '../hooks/useStoredState';
import { isRangePreset, RangeChoice, RangePreset } from '../utils/statsRange';

export default function Index() {
  const query = useHomepageData();
  const [stored, setStored, ready] = useStoredState<RangePreset>(
    'home-stats:range',
    'last30',
    // Still chosen on the next visit.
    'local'
  );
  const preset = isRangePreset(stored) ? stored : 'last30';
  // Dates picked by hand, or by clicking the chart. Not remembered: the
  // next visit starts on the period from the list again.
  const [custom, setCustom] = React.useState<RangeChoice | null>(null);
  const choice = React.useMemo<RangeChoice>(
    () => custom ?? { preset },
    [custom, preset]
  );
  const onChoice = (next: RangeChoice) => {
    if (next.preset === 'custom') {
      setCustom(next);
    } else {
      setCustom(null);
      setStored(next.preset);
    }
  };
  // Asked for here, alongside the stores, so the two arrive together and
  // the page appears once rather than in two steps. Not before the saved
  // period has been read, or the default one would be fetched and thrown
  // away. A failure does not hold the page back: after the first failed
  // try the page shows, and the section says so itself if the retries fail.
  const stats = useAllStoresStats(choice, ready);
  const loading =
    query.isLoading || !ready || (stats.isLoading && stats.failureCount === 0);
  // One kind of work picked above the table narrows it to the stores that
  // have some. Once those are dealt with, the whole table is back.
  const [picked, setPicked] = React.useState<WorkKind | null>(null);
  const all = query.data?.stores ?? [];
  const withWork = picked
    ? all.filter(store => workCount(store, picked) > 0)
    : [];
  const work = picked && withWork.length > 0 ? picked : null;
  // With the last of that work done the filter is over, not waiting to
  // come back when a store next has some.
  const spent = picked !== null && query.data !== undefined && !work;
  React.useEffect(() => {
    if (spent) setPicked(null);
  }, [spent]);

  return (
    <Layout loading={loading} requiresAuth={true} title="Dashboard home">
      <IndexStyles>
        {/* Only gate on isLoading (no data yet). Gating on isFetching too
            blanked the table on every background refetch. */}
        {loading && <TableLoadingSpinner />}
        {!loading && query.data && (
          <div className="container">
            <TopPageNav />
            <HomeStats choice={choice} preset={preset} onChoice={onChoice} />
            <WorkToDo stores={all} selected={work} onSelect={setPicked} />
            <StoresTable
              stores={work ? withWork : all}
              tableLabel="Open and unfinished stores"
              labelAction={
                <WorkFilter
                  kind={work}
                  shown={withWork.length}
                  of={all.length}
                  onClear={() => setPicked(null)}
                />
              }
            />
          </div>
        )}
      </IndexStyles>
    </Layout>
  );
}

const IndexStyles = styled.div`
  position: relative;

  .container {
    position: relative;
    margin: 0 auto;
    padding: 3rem 0 6rem;
    max-width: 74rem;
    width: 100%;

    /* The page nav: the sales figures sit closer under it than a page's
       heading does elsewhere. */
    > div:first-child {
      margin-bottom: 2rem;
    }
  }
`;
