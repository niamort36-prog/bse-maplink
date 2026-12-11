import { useSettings } from '../state/settings';

export function NightFilter() {
  const night = useSettings((s) => s.nightMode);
  return night ? <div className="night-filter" aria-hidden /> : null;
}
