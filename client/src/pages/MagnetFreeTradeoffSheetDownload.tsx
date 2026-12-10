import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Download } from 'lucide-react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import {
  TRADEOFF_ACCESS_KEY,
  TRADEOFF_SHEET_DOWNLOAD_NAME,
  TRADEOFF_SHEET_PDF,
  type TradeoffAccess,
} from '@/content/magnetFreeTradeoffSheet';

export default function MagnetFreeTradeoffSheetDownload() {
  const [ready, setReady] = useState(false);
  const [access, setAccess] = useState<TradeoffAccess | null>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Download the Magnet-Free Motor Trade-Off Sheet | Electric Motor Society';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(TRADEOFF_ACCESS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TradeoffAccess;
        if (parsed?.name && parsed?.company) {
          setAccess(parsed);
        }
      }
    } catch {
      setAccess(null);
    }
    setReady(true);
  }, []);

  if (!ready) {
    return (
      <div className="min-h-screen flex flex-col bg-white">
        <Header />
        <main className="flex-1 container py-16">
          <p className="text-foreground/70">Loading the PDF…</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (!access) {
    return (
      <div className="min-h-screen flex flex-col bg-white">
        <Header />
        <main className="flex-1">
          <section className="section-padding">
            <div className="container max-w-xl text-center">
              <h1 className="text-3xl md:text-4xl font-bold text-primary mb-4">
                The PDF opens after signup
              </h1>
              <p className="text-foreground/70 mb-8">
                Enter your name, email, and company on the sheet page. The file opens in this browser afterward.
              </p>
              <Link href="/magnet-free-tradeoff-sheet#get-sheet">
                <a className="btn-primary inline-flex items-center justify-center">
                  Get the PDF
                </a>
              </Link>
            </div>
          </section>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <Header />

      <main className="flex-1">
        <section className="section-padding">
          <div className="container max-w-xl text-center">
            <p className="text-sm font-semibold tracking-wide text-primary mb-3">
              Free for motor engineers
            </p>
            <h1 className="text-3xl md:text-4xl font-bold text-primary mb-4">
              Magnet-Free Motor Trade-Off Sheet
            </h1>
            <p className="text-foreground/80 mb-8">
              Prepared for {access.name}, {access.company}. One page, comparing induction, SynRM, switched reluctance, and wound-rotor (brushed and brushless) machines.
            </p>
            <a
              href={TRADEOFF_SHEET_PDF}
              download={TRADEOFF_SHEET_DOWNLOAD_NAME}
              className="btn-primary inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              Download the PDF
            </a>
            <p className="mt-6 text-sm text-foreground/60">
              The file is also available if you open it in this browser.{' '}
              <a href={TRADEOFF_SHEET_PDF} className="underline hover:text-primary" target="_blank" rel="noreferrer">
                Open the PDF
              </a>
              .
            </p>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
