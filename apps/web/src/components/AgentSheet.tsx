import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ProposalDto, ToolPreview } from '@sauda/shared';
import { api, ApiError } from '../lib/api';
import { VoiceRecorder } from '../lib/recorder';
import { ErrorNote } from './states';
import { inputClass, primaryButtonClass, secondaryButtonClass } from './ui';

type Phase = 'idle' | 'recording' | 'transcribing' | 'thinking' | 'preview' | 'committing' | 'done';

const RECORDING_LIMIT_SECONDS = 30;

const EXAMPLES = [
  'Rice price 60 rupees',
  '5 kg rice arrived at 42',
  'How much rice do I have?',
];

const STEPS = [
  { number: 1, label: 'Speak' },
  { number: 2, label: 'Check' },
  { number: 3, label: 'Saved' },
];

function MicIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
    </svg>
  );
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function PreviewChanges({ preview }: { preview: ToolPreview }) {
  if (!preview.changes || preview.changes.length === 0) {
    return null;
  }

  return (
    <ul className="space-y-2">
      {preview.changes.map((change) => (
        <li key={change.label} className="rounded-lg border border-border bg-background/60 px-3 py-2 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {change.label}
          </p>
          <p className="mt-1 break-words">
            <span className="text-muted-foreground line-through">{change.before}</span>
            <span className="mx-2 text-muted-foreground">→</span>
            <span className="font-semibold text-foreground">{change.after}</span>
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * One floating microphone for the whole app. A short tap opens the sheet, a
 * long press turns the button into a drag handle, and dropping it on the X at
 * the bottom stops the voice and closes the sheet.
 */
export default function AgentSheet({ onCommitted }: { onCommitted?: () => void }) {
  const recorder = useRef<VoiceRecorder>(new VoiceRecorder());
  const stopRecordingRef = useRef<() => Promise<void>>(async () => undefined);
  const requestCloseRef = useRef<() => Promise<void>>(async () => undefined);
  const dragStart = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<ToolPreview | null>(null);
  const [proposalId, setProposalId] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ProposalDto | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number; over: boolean } | null>(null);

  const busy = phase === 'recording' || phase === 'transcribing' || phase === 'thinking' || phase === 'committing';

  function reset() {
    recorder.current.cancel();
    setPhase('idle');
    setText('');
    setSeconds(0);
    setError(null);
    setMessage(null);
    setPreview(null);
    setProposalId(null);
    setProposal(null);
  }

  function close() {
    reset();
    setOpen(false);
  }

  async function requestClose() {
    if (phase === 'committing') {
      return;
    }

    if (phase === 'preview' && proposalId !== null) {
      try {
        await api.cancelProposal(proposalId);
      } catch {
        // A cancelled or expired preview is fine to close locally.
      }
    }

    close();
  }

  requestCloseRef.current = requestClose;

  async function ask(value: string, source: 'TOUCH' | 'VOICE') {
    const trimmed = value.trim();

    if (trimmed === '') {
      setError('Say or type a command first.');
      return;
    }

    setError(null);
    setMessage(null);
    setPhase('thinking');

    try {
      const reply = await api.proposeCommand(trimmed, source);

      if (reply.type === 'message') {
        setMessage(reply.message);
        setPhase('idle');
        return;
      }

      setPreview(reply.preview);
      setProposalId(reply.proposalId);
      setProposal(null);
      setPhase('preview');
    } catch (caught) {
      setError(messageOf(caught));
      setPhase('idle');
    }
  }

  async function startRecording() {
    setError(null);
    setMessage(null);
    setPreview(null);
    setProposal(null);
    setSeconds(0);

    try {
      await recorder.current.start();
      setPhase('recording');
    } catch (caught) {
      setError(messageOf(caught));
      setPhase('idle');
    }
  }

  async function stopRecording() {
    setPhase('transcribing');

    try {
      const recording = await recorder.current.stop();
      const transcript = await api.transcribe(recording);
      setText(transcript);
      await ask(transcript, 'VOICE');
    } catch (caught) {
      setError(messageOf(caught));
      setPhase('idle');
    }
  }

  stopRecordingRef.current = stopRecording;

  useEffect(() => {
    if (phase !== 'recording') {
      return;
    }

    const startedAt = Date.now();
    const tick = window.setInterval(() => {
      setSeconds(Math.min(RECORDING_LIMIT_SECONDS, Math.floor((Date.now() - startedAt) / 1000)));
    }, 250);
    const cap = window.setTimeout(() => {
      void stopRecordingRef.current();
    }, RECORDING_LIMIT_SECONDS * 1000);

    return () => {
      window.clearInterval(tick);
      window.clearTimeout(cap);
    };
  }, [phase]);

  useEffect(() => () => recorder.current.cancel(), []);

  useEffect(() => {
    if (!open) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        void requestCloseRef.current();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  async function approve() {
    if (!proposalId) {
      return;
    }

    setPhase('committing');
    setError(null);

    try {
      const committed = await api.commitProposal(proposalId);
      setProposal(committed);
      setPhase('done');
      onCommitted?.();
    } catch (caught) {
      setError(messageOf(caught));
      setPhase('preview');
    }
  }

  async function cancelPreview() {
    await requestClose();
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = { x: event.clientX, y: event.clientY, moved: false };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = dragStart.current;

    if (!start) {
      return;
    }

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;

    if (Math.hypot(dx, dy) > 6) {
      start.moved = true;
    }

    if (start.moved) {
      const over = isOverDismissTarget(event.clientX, event.clientY);
      setDrag({ dx, dy, over });
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = dragStart.current;
    dragStart.current = null;
    setDrag(null);

    if (!start) {
      return;
    }

    if (start.moved) {
      if (isOverDismissTarget(event.clientX, event.clientY)) {
        void requestClose();
      }
      return;
    }

    if (open) {
      void requestClose();
    } else {
      setOpen(true);
    }
  }

  const activeStep = phase === 'done' ? 3 : phase === 'preview' || phase === 'committing' ? 2 : 1;

  return (
    <>
      {drag === null ? null : (
        <div
          className={`fixed bottom-5 left-1/2 z-40 flex h-16 w-16 -translate-x-1/2 items-center justify-center rounded-full border-2 transition ${
            drag.over
              ? 'border-destructive bg-destructive text-white'
              : 'border-border bg-card text-muted-foreground'
          }`}
          aria-hidden="true"
        >
          <CloseIcon className="h-7 w-7" />
        </div>
      )}

      {open ? (
        <section
          className="fixed inset-x-3 bottom-24 z-40 mx-auto max-h-[70dvh] w-auto max-w-xl overflow-y-auto rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-2xl"
          role="dialog"
          aria-modal="true"
          aria-label="Sauda voice commands"
        >
          <header className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Voice</p>
              <h2 className="text-lg font-semibold">Tell Sauda what changed</h2>
            </div>
            <button
              type="button"
              onClick={() => void requestClose()}
              disabled={phase === 'committing'}
              className="rounded-lg border border-border p-2 text-muted-foreground transition hover:text-foreground disabled:opacity-60"
              aria-label="Close voice commands"
            >
              <CloseIcon />
            </button>
          </header>

          <ol className="mt-3 flex items-center gap-2" aria-label="Voice steps">
            {STEPS.map((step) => {
              const done = step.number < activeStep;
              const current = step.number === activeStep;

              return (
                <li key={step.number} className="flex flex-1 items-center gap-2">
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      done
                        ? 'bg-primary/20 text-primary'
                        : current
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-muted-foreground'
                    }`}
                    aria-current={current ? 'step' : undefined}
                  >
                    {done ? '✓' : step.number}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      current || done ? 'text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {step.label}
                  </span>
                  {step.number === STEPS.length ? null : (
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  )}
                </li>
              );
            })}
          </ol>

          <div className="mt-3 space-y-3">
            <div aria-live="polite" className="space-y-2">
              {phase === 'recording' ? (
                <div className="flex items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-3">
                  <span className="h-3 w-3 animate-pulse rounded-full bg-destructive" />
                  <p className="text-sm font-medium">
                    Listening… {seconds}s / {RECORDING_LIMIT_SECONDS}s
                  </p>
                </div>
              ) : null}

              {phase === 'transcribing' ? (
                <p className="text-sm text-muted-foreground">Writing down what you said…</p>
              ) : null}

              {phase === 'thinking' ? (
                <p className="text-sm text-muted-foreground">Sauda is reading that…</p>
              ) : null}

              {message === null ? null : (
                <p className="rounded-xl border border-border bg-background/70 px-3 py-2 text-sm">
                  {message}
                </p>
              )}
            </div>

            {phase === 'preview' || phase === 'committing' ? (
              preview === null ? null : (
                <div className="space-y-3">
                  <p className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm font-medium">
                    {preview.summary}
                  </p>
                  <PreviewChanges preview={preview} />
                  <div className="rounded-xl border border-border bg-background/70 px-3 py-2 text-sm">
                    <p className="font-medium">Approve saves this change</p>
                    <p className="mt-1 text-muted-foreground">
                      It updates your shop records and adds an entry to History marked as a voice
                      change. Until you approve, nothing is saved.
                    </p>
                  </div>
                </div>
              )
            ) : null}

            {phase === 'done' && proposal?.result !== null && proposal?.result !== undefined ? (
              <div className="space-y-1">
                <p className="rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-medium">
                  {proposal.result.summary}
                </p>
                <p className="text-xs text-muted-foreground">
                  Saved. This change is now in History as a voice change.
                </p>
              </div>
            ) : null}

            {phase === 'done' || phase === 'preview' || phase === 'committing' ? null : (
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {phase === 'recording' ? 'Listening' : 'Your command'}
                </span>
                <textarea
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={2}
                  placeholder="Set rice price to 60"
                  className={inputClass}
                  disabled={busy}
                />
              </label>
            )}

            {phase === 'idle' ? (
              <div className="rounded-xl border border-border bg-background/70 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Try saying
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setText(example)}
                      className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition hover:border-ring hover:text-primary"
                    >
                      {example}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  You can correct the words above before asking.
                </p>
              </div>
            ) : null}

            <ErrorNote message={error} />

            <div className="flex flex-wrap gap-2">
              {phase === 'preview' || phase === 'committing' ? (
                <>
                  <button
                    type="button"
                    className={primaryButtonClass}
                    onClick={() => void approve()}
                    disabled={phase === 'committing'}
                  >
                    {phase === 'committing' ? 'Saving…' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={() => void cancelPreview()}
                    disabled={phase === 'committing'}
                  >
                    Cancel
                  </button>
                </>
              ) : null}

              {phase === 'done' ? (
                <button type="button" className={primaryButtonClass} onClick={() => void requestClose()}>
                  Done
                </button>
              ) : null}

              {phase === 'recording' ? (
                <button type="button" className={primaryButtonClass} onClick={() => void stopRecording()}>
                  Stop and ask
                </button>
              ) : null}

              {phase === 'idle' ? (
                <>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={() => void startRecording()}
                  >
                    <MicIcon className="mr-2 h-4 w-4" />
                    Speak
                  </button>
                  <button
                    type="button"
                    className={primaryButtonClass}
                    onClick={() => void ask(text, 'TOUCH')}
                    disabled={text.trim() === ''}
                  >
                    Ask Sauda
                  </button>
                </>
              ) : null}
            </div>

            {phase === 'recording' ? (
              <p className="text-xs text-muted-foreground">
                Speak normally, then tap Stop and ask. Long press the round button and drag it to the
                X to stop without asking.
              </p>
            ) : null}

            {phase === 'idle' ? (
              <p className="text-xs text-muted-foreground">
                Long press the round button and drag it to the X to stop the voice.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragStart.current = null;
          setDrag(null);
        }}
        style={drag === null ? undefined : { transform: `translate(${drag.dx}px, ${drag.dy}px)` }}
        disabled={phase === 'committing'}
        className="fixed bottom-5 right-5 z-50 flex h-14 w-14 touch-none items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60"
        aria-label={open ? 'Close voice commands' : 'Open voice commands'}
        aria-expanded={open}
      >
        {open ? <CloseIcon /> : <MicIcon />}
      </button>
    </>
  );
}

/** The sheet keeps the id next to the preview so a refresh is not required. */
function isOverDismissTarget(x: number, y: number): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  return Math.hypot(x - window.innerWidth / 2, y - (window.innerHeight - 52)) < 100;
}