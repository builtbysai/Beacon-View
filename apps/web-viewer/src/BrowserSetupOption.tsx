import { useId, useState } from 'react';
import { browserCameraSetupLink } from './app-navigation';
import { ShareSetupLink } from './ShareSetupLink';
import './BrowserSetupOption.css';

/** A deliberately secondary, explicit choice; collapsed content cannot share. */
export function BrowserSetupOption({
  code,
  expiresAt,
  disabled = false,
}: {
  code: string;
  expiresAt: number;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const link = browserCameraSetupLink(code);
  return (
    <div className="pair-browser-option">
      <button
        type="button"
        className="pair-browser-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        Use a browser camera instead
      </button>
      <div id={id} hidden={!open}>
        {open && (
          <>
            <p>
              Opens Camera Mode without signing in. Send only to a device you
              own.
            </p>
            <ShareSetupLink
              key={link}
              url={link}
              label="Share browser camera link"
              expiresAt={expiresAt}
              disabled={disabled}
            />
          </>
        )}
      </div>
    </div>
  );
}
