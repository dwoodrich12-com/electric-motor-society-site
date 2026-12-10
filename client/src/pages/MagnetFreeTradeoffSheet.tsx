import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowRight, Loader2 } from 'lucide-react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { TRADEOFF_ACCESS_KEY, TRADEOFF_SHEET_PREVIEW } from '@/content/magnetFreeTradeoffSheet';

const inputClass =
  'w-full px-4 py-2 border border-border rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-primary';

export default function MagnetFreeTradeoffSheet() {
  const [, setLocation] = useLocation();
  const [form, setForm] = useState({
    name: '',
    email: '',
    company: '',
    role: '',
  });
  const [status, setStatus] = useState<'idle' | 'submitting' | 'error'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Magnet-Free Motor Trade-Off Sheet | Electric Motor Society';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('submitting');
    setError('');

    try {
      const response = await fetch('/api/forms/magnet-free-tradeoff-sheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          email: form.email.trim(),
          company: form.company.trim(),
          role: form.role.trim(),
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        setStatus('error');
        setError(data.error || 'Something went wrong. Please try again.');
        return;
      }

      const access = { name: form.name.trim(), company: form.company.trim() };
      sessionStorage.setItem(TRADEOFF_ACCESS_KEY, JSON.stringify(access));
      setLocation('/magnet-free-tradeoff-sheet/download');
    } catch {
      setStatus('error');
      setError('Something went wrong. Please try again.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <Header />

      <main className="flex-1">
        <section className="relative py-16 md:py-24 hero-gradient">
          <div className="container max-w-3xl">
            <p className="text-sm font-semibold tracking-wide text-primary mb-3">
              Free for motor engineers
            </p>
            <h1 className="text-4xl md:text-5xl font-bold text-primary mb-4">
              Magnet-Free Motor Trade-Off Sheet
            </h1>
            <p className="text-lg text-foreground/80">
              Everyone wants to drop the rare earth magnets. Here's one page of questions that tells you which magnet-free machine fits your duty cycle, and which one you'll regret.
            </p>
          </div>
        </section>

        <section className="section-padding">
          <div className="container max-w-3xl">
            <div className="space-y-4 text-foreground/80 text-base md:text-lg">
              <p>
                A free one-page PDF comparing induction, SynRM, switched reluctance, and wound-rotor (brushed and brushless) machines.
              </p>
              <p>
                Answer for your own application. Bring your own numbers from your spec, thermal model, and supplier data. Questions and trade-offs only. It is not a design recommendation.
              </p>
            </div>

            <figure className="mt-10">
              <img
                src={TRADEOFF_SHEET_PREVIEW}
                alt="Preview of the Magnet-Free Motor Trade-Off Sheet"
                className="w-full max-w-md mx-auto rounded-lg border border-border shadow-sm bg-white"
              />
            </figure>
          </div>
        </section>

        <section id="get-sheet" className="pb-16 md:pb-24">
          <div className="container max-w-xl">
            <h2 className="text-3xl md:text-4xl font-bold text-primary mb-3 text-center">
              Get the PDF
            </h2>
            <p className="text-foreground/70 text-center mb-8">
              Name, work email, and company. Role is optional. The one-page PDF opens next.
            </p>

            <form onSubmit={onSubmit} className="space-y-5 bg-secondary/30 p-6 md:p-8 rounded-lg border border-border">
              <div>
                <label htmlFor="name" className="block text-sm font-semibold text-foreground mb-2">
                  Name *
                </label>
                <input
                  id="name"
                  name="name"
                  type="text"
                  required
                  autoComplete="name"
                  maxLength={200}
                  value={form.name}
                  onChange={onChange}
                  className={inputClass}
                  placeholder="Your name"
                />
              </div>
              <div>
                <label htmlFor="email" className="block text-sm font-semibold text-foreground mb-2">
                  Work email *
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  maxLength={200}
                  value={form.email}
                  onChange={onChange}
                  className={inputClass}
                  placeholder="you@company.com"
                />
              </div>
              <div>
                <label htmlFor="company" className="block text-sm font-semibold text-foreground mb-2">
                  Company *
                </label>
                <input
                  id="company"
                  name="company"
                  type="text"
                  required
                  autoComplete="organization"
                  maxLength={200}
                  value={form.company}
                  onChange={onChange}
                  className={inputClass}
                  placeholder="Company"
                />
              </div>
              <div>
                <label htmlFor="role" className="block text-sm font-semibold text-foreground mb-2">
                  Role <span className="font-normal text-foreground/60">(optional)</span>
                </label>
                <input
                  id="role"
                  name="role"
                  type="text"
                  autoComplete="organization-title"
                  maxLength={200}
                  value={form.role}
                  onChange={onChange}
                  className={inputClass}
                  placeholder="Motor design, purchasing, ..."
                />
              </div>

              {status === 'error' && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" role="alert">
                  {error}
                </p>
              )}

              <button
                type="submit"
                className="w-full btn-primary inline-flex items-center justify-center gap-2 disabled:opacity-60"
                disabled={status === 'submitting'}
              >
                {status === 'submitting' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sending
                  </>
                ) : (
                  <>
                    Download the PDF <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
              <p className="text-xs text-foreground/60">
                Your name, email, and company are saved with the other EMS form signups. The PDF opens on the next page. Membership is separate, on the{' '}
                <Link href="/members">
                  <a className="underline hover:text-primary">members page</a>
                </Link>
                .
              </p>
            </form>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
