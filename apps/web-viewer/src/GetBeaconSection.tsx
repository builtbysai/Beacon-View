import { AppDownloads } from './AppDownloads';

/** "Get Beacon" on the landing page (ADR 0083, ADR 0118). The downloads come from the self-hosted manifest, so
 * only builds that were actually published are offered. */
export function GetBeaconSection({ onOpenWeb }: { onOpenWeb: () => void }) {
  return (
    <section className="section get-beacon" id="download">
      <div className="wrap">
        <div className="section-head">
          <h2>Downloads</h2>
          <p className="sub">Choose an app or open Beacon in your browser.</p>
        </div>
        <AppDownloads onOpenWeb={onOpenWeb} variant="landing" />
      </div>
    </section>
  );
}
