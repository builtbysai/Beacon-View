import { Icon } from './Icon';
import './SplashScreen.css';
import { PublicHeader } from './PublicHeader';
import { GetBeaconSection } from './GetBeaconSection';

export function SplashScreen({ onContinue }: { onContinue: () => void }) {
  const splashLinks = [
    { label: 'How it works', href: '#how' },
    { label: 'Download', href: '#download' },
    { label: 'Contact', href: '/contact' },
    { label: 'Trust & privacy', href: '/trust' },
  ];

  const splashAction = (
    <a
      className="btn primary"
      href="/account"
      onClick={(event) => {
        event.preventDefault();
        onContinue();
      }}
    >
      Sign in
    </a>
  );

  return (
    <>
      <PublicHeader
        links={splashLinks}
        action={splashAction}
        sticky
        alignContainer="splash"
      />
      <div className="splash-v4">
        <main>
          <section className="hero wrap">
            <div className="hero-copy">
              <h1>Turn a spare device into a camera.</h1>
              <p className="lede">
                Watch from another phone or computer. No dedicated hardware
                needed.
              </p>
              <div className="ctas">
                <button
                  className="btn primary"
                  onClick={onContinue}
                  type="button"
                >
                  Get started <span aria-hidden="true">→</span>
                </button>
                <a className="btn secondary" href="#how">
                  See how it works
                </a>
              </div>
              <small>Private alpha</small>
            </div>
            <figure className="room-example">
              <figcaption>
                Living room <span>Example view</span>
              </figcaption>
              <img
                src="/example.webp"
                alt="Sunlit living room with a sofa and coffee table"
              />
              <div>Fictional example · Demo image</div>
            </figure>
          </section>

          <section className="section" id="how">
            <div className="wrap">
              <div className="section-head">
                <p>How it works</p>
                <h2>Two devices. One private view.</h2>
                <p className="sub">
                  Beacon turns hardware you already own into a simple live
                  monitoring setup.
                </p>
              </div>
              <div className="steps">
                <article className="step">
                  <span className="num">01</span>
                  <h3>Choose a camera</h3>
                  <p>
                    Open Beacon on the spare phone, tablet, or computer you want
                    to use for capture.
                  </p>
                </article>
                <article className="step">
                  <span className="num">02</span>
                  <h3>Connect securely</h3>
                  <p>
                    Beacon establishes an authenticated, encrypted WebRTC
                    connection between your devices.
                  </p>
                </article>
                <article className="step">
                  <span className="num">03</span>
                  <h3>Watch live</h3>
                  <p>
                    View the camera from your other device while capture remains
                    clearly visible at the source.
                  </p>
                </article>
              </div>
            </div>
          </section>

          <GetBeaconSection onOpenWeb={onContinue} />

          <section className="section privacy" id="privacy">
            <div className="wrap privacy-grid">
              <div>
                <p className="eyebrow">Privacy by design</p>
                <h2>A camera should never be ambiguous.</h2>
                <p className="privacy-copy">
                  Beacon keeps live viewing explicit and gives you control over
                  optional recordings and retained event data.
                </p>
                <a className="trustlink" href="/trust">
                  Read how Beacon handles privacy →
                </a>
              </div>
              <div className="principles">
                <article className="principle">
                  <div className="picon">
                    <Icon name="eye" />
                  </div>
                  <div>
                    <h3>Live by default</h3>
                    <p>
                      Live viewing does not automatically create a recording.
                    </p>
                  </div>
                </article>
                <article className="principle">
                  <div className="picon">
                    <Icon name="record" />
                  </div>
                  <div>
                    <h3>Capture stays visible</h3>
                    <p>
                      The camera device indicates when camera or microphone
                      capture is active.
                    </p>
                  </div>
                </article>
                <article className="principle">
                  <div className="picon">
                    <Icon name="lock" />
                  </div>
                  <div>
                    <h3>Private access</h3>
                    <p>
                      Live media uses encrypted WebRTC and authenticated access.
                    </p>
                  </div>
                </article>
              </div>
            </div>
          </section>

          <section className="final wrap">
            <h2>Put the device in your drawer back to work.</h2>
            <p>Turn it into a Beacon camera in a few steps.</p>
            <button className="btn primary" onClick={onContinue} type="button">
              Get started →
            </button>
          </section>
        </main>
        <footer>
          <div className="wrap foot">
            <span>Beacon · Private alpha</span>
            <div className="footlinks">
              <a href="/trust">Trust & privacy</a>
              <a href="/privacy">Privacy policy</a>
              <a href="/terms">Terms</a>
              <a href="/contact">Contact</a>
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}
