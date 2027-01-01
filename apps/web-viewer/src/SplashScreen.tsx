import { useEffect, useRef, useState } from 'react';
import { GetBeaconSection } from './GetBeaconSection';
import hero from './assets/landing/hero.webp';
import room from './assets/landing/room.webp';
import view from './assets/landing/view.webp';
import viewPreview from './assets/landing/view-preview.webp';
import './SplashScreen.css';

export function SplashScreen({ onContinue }: { onContinue: () => void }) {
  const liveImage = useRef<HTMLImageElement>(null);
  const [loadView, setLoadView] = useState(
    typeof IntersectionObserver === 'undefined',
  );

  useEffect(() => {
    const image = liveImage.current;
    if (!image || loadView) return;

    // Native lazy loading can fetch this third photograph on the first screen.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setLoadView(true);
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(image);
    return () => observer.disconnect();
  }, [loadView]);

  return (
    <div className="beacon-landing">
      <a className="bl-skip" href="#main">
        Skip to content
      </a>
      <header className="bl-nav">
        <div className="bl-nav-inner">
          <a className="bl-brand" href="#main">
            <img src="/favicon.svg" alt="" width={24} height={24} /> Beacon View
          </a>
          <nav className="bl-nav-links" aria-label="Product navigation">
            <a className="bl-desktop-link" href="#how">
              Setup
            </a>
            <a className="bl-desktop-link" href="#live">
              Live view
            </a>
            <a className="bl-desktop-link" href="#privacy">
              Privacy
            </a>
            <a href="#download">Download</a>
          </nav>
          <button
            className="bl-button bl-primary"
            onClick={onContinue}
            type="button"
          >
            Open Beacon
          </button>
        </div>
      </header>
      <main id="main">
        <section className="bl-hero" aria-labelledby="hero-title">
          <div className="bl-hero-copy">
            <h1 id="hero-title">Turn a spare device into a camera.</h1>
            <p className="bl-lead">
              Watch it from another phone, tablet or computer.
            </p>
            <div className="bl-actions">
              <button
                className="bl-button bl-primary"
                onClick={onContinue}
                type="button"
              >
                Open Beacon
              </button>
              <a className="bl-button bl-outline" href="#how">
                How it works
              </a>
            </div>
          </div>
          <figure className="bl-hero-media">
            <img
              width={1536}
              height={1024}
              fetchPriority="high"
              decoding="async"
              alt="A spare phone rests in a stand beside a second phone displaying an example entryway camera view."
              src={hero}
            />
            <figcaption className="bl-hero-caption">
              Illustrative camera and viewer
            </figcaption>
          </figure>
        </section>
        <section
          id="how"
          className="bl-chapter bl-setup"
          aria-labelledby="setup-title"
        >
          <div className="bl-chapter-inner">
            <div className="bl-chapter-text">
              <h2 id="setup-title">
                Set up the device
                <br />
                you already own.
              </h2>
              <p>
                Open Camera Mode on a supported spare device and pair it with
                your Beacon account.
              </p>
            </div>
            <figure className="bl-chapter-art bl-setup-art">
              <img
                width={1536}
                height={1024}
                decoding="async"
                loading="lazy"
                alt="A spare phone stands upright on an entryway console, positioned to view the room."
                src={room}
              />
              <figcaption className="bl-media-note">
                Example camera placement
              </figcaption>
            </figure>
          </div>
        </section>
        <section
          id="live"
          className="bl-chapter bl-dark"
          aria-labelledby="live-title"
        >
          <div className="bl-chapter-inner">
            <div className="bl-chapter-text">
              <h2 id="live-title">
                Watch live on
                <br />
                another device.
              </h2>
              <p>Keep the camera running and open its view in Beacon.</p>
            </div>
            <figure className="bl-chapter-art bl-view-art">
              <img
                width={1536}
                height={1024}
                decoding="async"
                loading="lazy"
                alt="A phone held in landscape orientation shows an illustrative camera feed of a living room."
                ref={liveImage}
                src={loadView ? view : viewPreview}
              />
              <figcaption className="bl-media-note">
                Illustrative live-view image
              </figcaption>
            </figure>
          </div>
        </section>
        <section
          id="privacy"
          className="bl-privacy"
          aria-labelledby="privacy-title"
        >
          <h2 id="privacy-title">Live video is not stored by Beacon.</h2>
          <p>
            Optional clips are encrypted and saved to your own Google Drive.
          </p>
          <a className="bl-text-link" href="/trust">
            Trust &amp; privacy{' '}
            <span className="bl-chevron" aria-hidden="true" />
          </a>
        </section>
        <GetBeaconSection onOpenWeb={onContinue} />
      </main>
      <footer className="bl-footer">
        <div className="bl-footer-inner">
          <p>
            Product photographs are illustrative examples. Beacon View is not an
            alarm, emergency or life-safety service. Use only devices and
            cameras you own or are authorized to use.
          </p>
          <div className="bl-footer-line">
            <span>Beacon View · Built by Sai</span>
            <nav aria-label="Footer">
              <a href="#download">Downloads</a>
              <a href="/contact">Contact</a>
              <a href="/privacy">Privacy policy</a>
              <a href="/terms">Terms of service</a>
            </nav>
          </div>
        </div>
      </footer>
    </div>
  );
}
