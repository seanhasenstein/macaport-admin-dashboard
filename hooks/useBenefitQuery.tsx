import { useQuery } from 'react-query';
import { MemberBenefit } from '../core/memberBenefits/types';

export function benefitQueryKey(storeId: string | undefined) {
  return ['benefit', storeId];
}

// The store's current benefit, or, given `benefitId`, that benefit: the one
// an order drew on, which the store may have replaced since.
export function useBenefitQuery(
  storeId: string | undefined,
  enabled = true,
  benefitId?: string
) {
  return useQuery<MemberBenefit | null>(
    benefitId
      ? [...benefitQueryKey(storeId), benefitId]
      : benefitQueryKey(storeId),
    async () => {
      const response = await fetch(
        `/api/stores/${storeId}/benefit${
          benefitId ? `?benefitId=${encodeURIComponent(benefitId)}` : ''
        }`
      );
      if (!response.ok) {
        throw new Error('Failed to fetch the member benefit.');
      }
      const data: { benefit: MemberBenefit | null } = await response.json();
      return data.benefit;
    },
    {
      enabled: Boolean(storeId) && enabled,
      staleTime: 1000 * 60,
    }
  );
}
