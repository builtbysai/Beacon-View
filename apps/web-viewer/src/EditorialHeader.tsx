import './PublicEditorial.css';

export function EditorialHeader({
  returnHref = '/',
  returnLabel = 'Back to Beacon',
}: {
  returnHref?: string;
  returnLabel?: string;
}) {
  return (
    <header className="editorial-header">
      <div className="editorial-nav">
        <a className="editorial-brand" href="/">
          <img src="/favicon.svg" alt="" width={24} height={24} /> Beacon View
        </a>
        <a className="editorial-return" href={returnHref}>
          {returnLabel}
        </a>
      </div>
    </header>
  );
}
