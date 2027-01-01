import { AppDownloads } from './AppDownloads';

/** The self-hosted manifest supplies the actual published release and checksums. */
export function GetBeaconSection({ onOpenWeb }: { onOpenWeb: () => void }) {
  return (
    <section
      className="bl-download"
      id="download"
      aria-labelledby="download-title"
    >
      <img
        className="bl-download-icon"
        src="/icons/icon-192.png"
        width={64}
        height={64}
        alt=""
      />
      <h2 id="download-title">Download Beacon.</h2>
      <p className="bl-download-intro">
        Choose your device or open Beacon in your browser.
      </p>
      <AppDownloads onOpenWeb={onOpenWeb} variant="landing" />
      <p className="bl-alpha">Currently in private alpha.</p>
    </section>
  );
}
