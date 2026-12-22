'use client';

/**
 * The Progeny Group tickbox on the exhibitor's own entry page (regional
 * shows only). They can change it until entries close; after that it shows
 * what they chose and says to ask the secretary. Saves at once through
 * entries.setProgenyGroupConsent -> services/progeny-groups.ts.
 */
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import {
  exhibitorProgenyConsentBlock,
  PROGENY_CONSENT_CHANGE_MESSAGES,
  PROGENY_CONSENT_TITLE,
} from '@/lib/progeny-groups';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ProgenyConsentCheckbox } from './progeny-consent-checkbox';

export function MyEntryProgenyConsent({
  entry,
}: {
  entry: {
    id: string;
    status: string;
    entryType: string;
    dogId: string | null;
    progenyGroupConsent: boolean;
    show: { showRuleset: string | null; status: string; entryCloseDate: string | Date | null };
  };
}) {
  const utils = trpc.useUtils();
  const save = trpc.entries.setProgenyGroupConsent.useMutation({
    onSuccess: (res) => {
      toast.success(res.progenyGroupConsent ? 'Saved: your dog can be in a Progeny Group' : 'Saved: your dog will not be in a Progeny Group');
      utils.entries.getById.invalidate({ id: entry.id });
    },
    onError: (err) => toast.error(err.message),
  });

  const block = exhibitorProgenyConsentBlock(entry, entry.show);
  if (block === 'not_asked' || block === 'not_live') return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{PROGENY_CONSENT_TITLE}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <ProgenyConsentCheckbox
          id={`my-progeny-${entry.id}`}
          checked={entry.progenyGroupConsent}
          disabled={block === 'entries_closed'}
          pending={save.isPending}
          onChange={(consent) => save.mutate({ entryId: entry.id, consent })}
          showTitle={false}
        />
        {block === 'entries_closed' && (
          <p className="text-sm text-muted-foreground">{PROGENY_CONSENT_CHANGE_MESSAGES.entries_closed}</p>
        )}
      </CardContent>
    </Card>
  );
}
