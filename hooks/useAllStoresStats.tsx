import { useQuery } from 'react-query';
import { AllStoresStats } from '../utils/allStoresStats';
import { RangeChoice } from '../utils/statsRange';

async function fetchAllStoresStats(choice: RangeChoice) {
  const response = await fetch(
    choice.preset === 'custom'
      ? `/api/stores/stats?range=custom&from=${choice.from}&to=${choice.to}`
      : `/api/stores/stats?range=${choice.preset}`
  );
  if (!response.ok) {
    throw new Error('Failed to fetch the sales figures.');
  }
  const data: AllStoresStats = await response.json();
  return data;
}

// `enabled` false holds the request back, for a period not yet known.
export default function useAllStoresStats(choice: RangeChoice, enabled = true) {
  const key =
    choice.preset === 'custom'
      ? `custom:${choice.from}:${choice.to}`
      : choice.preset;
  return useQuery(['stores', 'stats', key], () => fetchAllStoresStats(choice), {
    staleTime: 1000 * 60 * 5,
    // The last period's figures stay up while the next one loads.
    keepPreviousData: true,
    enabled,
  });
}
