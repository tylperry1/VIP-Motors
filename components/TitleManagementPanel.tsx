"use client";

import { useState } from "react";
import { Badge } from "./Badge";
import { PlusIcon, XIcon } from "./Icons";
import { QuickLocationUpdate } from "./QuickLocationUpdate";
import { TitleActivityForm } from "./TitleActivityForm";
import { TitleRecordForm } from "./TitleRecordForm";
import type { LocationOption } from "./LocationSelect";
import { stateLabel, TITLE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { BmvLocation } from "@/lib/bmv-locations";
import type { TitleRecord } from "@/lib/titles";

function InfoItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export function TitleManagementPanel({
  vehicleId,
  record,
  titleStatus,
  locations,
  bmvLocations,
  dealershipLocation,
  latestBmvLocation = null,
  defaultActivityOpen = false,
  canQuickUpdate = false,
}: {
  vehicleId: string;
  record: TitleRecord;
  titleStatus?: string;
  locations: LocationOption[];
  bmvLocations: BmvLocation[];
  dealershipLocation: string;
  latestBmvLocation?: { label: string; address?: string | null; phone?: string | null } | null;
  defaultActivityOpen?: boolean;
  canQuickUpdate?: boolean;
}) {
  const [activityOpen, setActivityOpen] = useState(defaultActivityOpen);
  const [editOpen, setEditOpen] = useState(false);
  const status = record.title_status || titleStatus || "waiting_to_receive";

  return (
    <div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        <InfoItem label="Title status">
          <Badge tone={TITLE_STATUSES.tone(status)}>{TITLE_STATUSES.label(status)}</Badge>
        </InfoItem>
        <InfoItem label="Title state">{stateLabel(record.title_state)}</InfoItem>
        <InfoItem label="Title number">{record.title_number || "—"}</InfoItem>
        <InfoItem label="Deal number">{record.deal_number || "—"}</InfoItem>
        <InfoItem label="Current title holder">{record.title_holder || "—"}</InfoItem>
        <InfoItem label="Current title location">{record.title_location || "—"}</InfoItem>
        <InfoItem label="Date title received">{formatDate(record.date_received)}</InfoItem>
        <InfoItem label="Date title sent">{formatDate(record.date_sent)}</InfoItem>
        <InfoItem label="Date title returned">{formatDate(record.date_returned)}</InfoItem>
        <InfoItem label="Tracking number">{record.tracking_number || "—"}</InfoItem>
        <InfoItem label="Latest BMV office">
          {latestBmvLocation ? (
            <>
              <span className="block">{latestBmvLocation.label}</span>
              {latestBmvLocation.address ? (
                <span className="block text-xs font-normal text-slate-500">{latestBmvLocation.address}</span>
              ) : null}
              {latestBmvLocation.phone ? (
                <span className="block text-xs font-normal text-slate-500">{latestBmvLocation.phone}</span>
              ) : null}
            </>
          ) : (
            "—"
          )}
        </InfoItem>
        <div className="sm:col-span-2 lg:col-span-3">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
          <dd className="mt-0.5 whitespace-pre-wrap text-sm text-slate-800">{record.notes || "—"}</dd>
        </div>
      </dl>

      <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:items-center">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          data-title-activity-button
          onClick={() => setActivityOpen(true)}
        >
          <PlusIcon /> Record Title Activity
        </button>
        <button type="button" className="btn-secondary w-full sm:w-auto" data-title-edit-button onClick={() => setEditOpen(true)}>
          Edit title details
        </button>
        {canQuickUpdate ? (
          <QuickLocationUpdate
            vehicleId={vehicleId}
            titleRecordId={record.id}
            currentLocation={record.physical_location || record.title_location}
            currentCustodian={record.physical_custodian || record.title_holder}
            className="btn-secondary w-full sm:w-auto"
          />
        ) : null}
        <p className="text-xs text-slate-500">
          Dealership, vehicle, title and BMV locations are independent. Each activity updates the title only when it
          moves it, and keeps the selected BMV office on that activity record.
        </p>
      </div>

      {activityOpen ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto px-3 py-4 sm:px-4 sm:py-6">
          <button
            type="button"
            aria-label="Close"
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setActivityOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Record title activity"
            className="relative my-auto w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Record Title Activity</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  The activity is saved to permanent history and the current title updates in one step.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setActivityOpen(false)}
                aria-label="Close activity form"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4">
              <TitleActivityForm
                vehicleId={vehicleId}
                currentHolder={record.title_holder}
                currentLocation={record.title_location}
                dealershipLocation={dealershipLocation}
                locations={locations}
                bmvLocations={bmvLocations}
                onDone={() => setActivityOpen(false)}
              />
            </div>
          </div>
        </div>
      ) : null}

      {editOpen ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto px-3 py-4 sm:px-4 sm:py-6">
          <button
            type="button"
            aria-label="Close"
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setEditOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit title details"
            className="relative my-auto w-full max-w-xl rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Edit Title Details</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Correct the current title record. Earlier title activities stay in history.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setEditOpen(false)}
                aria-label="Close title details"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4">
              <TitleRecordForm
                vehicleId={vehicleId}
                record={{ ...record, title_status: status }}
                titleStatus={status}
                locations={locations}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
