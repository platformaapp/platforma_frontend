import { useEffect, useState } from 'react';

import { getTutorProfile } from '@/lib/api/tutor';

export function useTutorCommissionRate(enabled = true) {
  const [rate, setRate] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void getTutorProfile().then(profile => {
      if (active) setRate(profile.consultationCommissionRate ?? null);
    }).catch(() => {});
    return () => { active = false; };
  }, [enabled]);

  return enabled ? rate : null;
}
