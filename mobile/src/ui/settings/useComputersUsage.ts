// The Usage page's other computers, read when the page opens and on Refresh (remote/computersUsage.ts).
import { useEffect, useState } from 'react';
import type { Owned } from '../../remote/client';
import { readComputersUsage, type ComputerUsage } from '../../remote/computersUsage';

export function useComputersUsage(request: Owned, online: boolean, nonce: number) {
  const [computers, setComputers] = useState<ComputerUsage[] | null>(null);
  useEffect(() => {
    if (!online) return;
    return readComputersUsage(request, nonce > 0, setComputers);
  }, [request, online, nonce]);
  return computers;
}
