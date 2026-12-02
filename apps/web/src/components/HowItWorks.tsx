const STEPS = [
  {
    title: 'Speak or type',
    body: 'Tap the microphone and say what changed, in English or one of 22 Indian languages.',
  },
  {
    title: 'Read the preview',
    body: 'Sauda shows the old value and the new value. Nothing is saved at this point.',
  },
  {
    title: 'You approve',
    body: 'Approve saves the change and adds it to History. Cancel leaves everything untouched.',
  },
];

/**
 * The one place that explains the voice mechanics without exposing tools or JSON.
 * It sits on Home so a new owner can understand the approval rule before using
 * the microphone.
 */
export default function HowItWorks() {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Speak. Check. Approve.</h2>
        <p className="text-xs text-muted-foreground">Sauda never saves a change without you.</p>
      </div>

      <ol className="mt-3 grid gap-2 sm:grid-cols-3">
        {STEPS.map((step, index) => (
          <li key={step.title} className="rounded-xl bg-muted/50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">
                {index + 1}
              </span>
              {step.title}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{step.body}</p>
          </li>
        ))}
      </ol>

      <p className="mt-3 text-xs text-muted-foreground">
        Sauda can look up stock and prices on its own. Only your approval changes shop records, and
        every approved change keeps the old and new value in History.
      </p>
    </section>
  );
}
