import type { AuditEntryDto } from '@sauda/shared';
import { auditDetail, auditLabel, auditSourceLabel } from '../lib/audit';
import { formatDateTime } from '../lib/money';

export default function HistoryList({
  entries,
  emptyText = 'No changes recorded yet.',
}: {
  entries: AuditEntryDto[];
  emptyText?: string;
}) {
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  }

  return (
    <ol className="space-y-3">
      {entries.map((entry) => {
        const detail = auditDetail(entry);
        const voice = entry.source === 'VOICE';

        return (
          <li key={entry.id} className="border-l-2 border-border pl-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium">{auditLabel(entry.operation)}</p>
              <span
                className={
                  voice
                    ? 'rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary'
                    : 'rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'
                }
              >
                {auditSourceLabel(entry.source)}
              </span>
            </div>
            {detail === null ? null : (
              <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
            )}
            <p className="text-xs text-muted-foreground">{formatDateTime(entry.createdAt)}</p>
          </li>
        );
      })}
    </ol>
  );
}
