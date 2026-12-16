'use client';

/**
 * A Kennel Group / Progeny Group item among a show's extras: its price, the
 * groups already in the basket for it (each with its dogs, changeable and
 * removable before paying), and an "Add a Kennel Group" button that opens the
 * form. Used by the entry page (with or without a dog) and the add-extras
 * page, so booking a group looks the same everywhere.
 */
import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { formatCurrency } from '@/lib/date-utils';
import {
  groupTypeForKind,
  GROUP_TYPE_LABELS,
  type GroupBookingDetails,
} from '@/lib/group-bookings';
import type { SundryKind } from '@/lib/sundry-kind';
import {
  GroupBookingDialog,
  GroupBookingSummary,
  emptyGroupForm,
  groupFormFromDetails,
} from './group-booking-form';

export type GroupPanelItem = {
  id: string;
  name: string;
  priceInPence: number;
  kind: SundryKind;
  /** The secretary's "most per order" for this item (null = no limit). */
  maxPerOrder: number | null;
};

export type GroupPanelLine = { id: string; details: GroupBookingDetails };

export function GroupExtrasPanel({
  item,
  groups,
  onAdd,
  onUpdate,
  onRemove,
  alreadyOnOrder = 0,
}: {
  item: GroupPanelItem;
  groups: readonly GroupPanelLine[];
  /** Groups of this item already bought on the order (add-extras page). */
  alreadyOnOrder?: number;
  onAdd: (details: GroupBookingDetails) => void;
  onUpdate: (id: string, details: GroupBookingDetails) => void;
  onRemove: (id: string) => void;
}) {
  const groupType = groupTypeForKind(item.kind);
  // `editing`: null = closed, 'new' = adding, else the line being changed.
  const [editing, setEditing] = useState<'new' | GroupPanelLine | null>(null);
  // Bumped each time the dialog opens so it starts from a fresh form.
  const [dialogKey, setDialogKey] = useState(0);
  if (!groupType) return null;
  const label = GROUP_TYPE_LABELS[groupType];
  // The same cap the server applies (orders router): bought + in the basket.
  const atLimit =
    item.maxPerOrder != null &&
    alreadyOnOrder + groups.length >= item.maxPerOrder;

  function open(target: 'new' | GroupPanelLine) {
    setDialogKey((k) => k + 1);
    setEditing(target);
  }

  return (
    <div className="space-y-3 rounded-[14px] border border-se-line bg-se-surface p-3">
      <div>
        <p className="text-sm font-medium text-se-ink">{item.name}</p>
        <p className="text-xs text-se-ink3">
          {item.priceInPence === 0
            ? 'Free'
            : `${formatCurrency(item.priceInPence)} each group`}
        </p>
      </div>

      {groups.map((g, i) => (
        <div
          key={g.id}
          className="flex items-start justify-between gap-2 rounded-[12px] border border-se-fresh-line bg-se-fresh-soft p-3"
        >
          <GroupBookingSummary details={g.details} className="flex-1" />
          <div className="flex shrink-0 flex-col gap-1.5">
            <button
              type="button"
              className="flex min-h-[2.75rem] items-center gap-1 rounded-full px-3 text-sm font-medium text-se-fresh-deep shadow-[inset_0_0_0_1px_#c3e2cb]"
              aria-label={`Change ${label} ${i + 1}`}
              onClick={() => open(g)}
            >
              <Pencil className="size-3.5" />
              Change
            </button>
            <button
              type="button"
              className="flex min-h-[2.75rem] items-center gap-1 rounded-full px-3 text-sm font-medium text-se-ink2 shadow-[inset_0_0_0_1px_#d7cfba]"
              aria-label={`Remove ${label} ${i + 1}`}
              onClick={() => onRemove(g.id)}
            >
              <Trash2 className="size-3.5" />
              Remove
            </button>
          </div>
        </div>
      ))}

      {alreadyOnOrder > 0 && (
        <p className="text-sm text-se-ink2">
          You have already booked{' '}
          {alreadyOnOrder === 1 ? `1 ${label}` : `${alreadyOnOrder} ${label}s`}{' '}
          on this order.
        </p>
      )}

      {atLimit ? (
        <p className="text-sm text-se-ink3">
          The club allows{' '}
          {item.maxPerOrder === 1
            ? `one ${label}`
            : `up to ${item.maxPerOrder} ${label}s`}{' '}
          per order.
        </p>
      ) : (
        <button
          type="button"
          onClick={() => open('new')}
          className="flex min-h-[2.75rem] w-full items-center justify-center gap-2 rounded-[12px] border-2 border-dashed border-se-fresh-line px-3 py-2 text-base font-semibold text-se-fresh-deep"
        >
          <Plus className="size-4" />
          {groups.length === 0 && alreadyOnOrder === 0
            ? `Add a ${label}`
            : `Add another ${label}`}
        </button>
      )}

      {editing && (
        <GroupBookingDialog
          key={dialogKey}
          open
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          groupType={groupType}
          initial={
            editing === 'new'
              ? emptyGroupForm(groupType)
              : groupFormFromDetails(editing.details)
          }
          title={editing === 'new' ? `Add a ${label}` : `Change this ${label}`}
          submitLabel={editing === 'new' ? 'Add to my order' : 'Save changes'}
          onSubmit={(details) => {
            if (editing === 'new') onAdd(details);
            else onUpdate(editing.id, details);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
