import { validJobSheetSettings } from './job-sheet-settings.mjs';
// Materials in production (services and pricing templates):
// * production.perItem: how much of the service's material one item uses (A2 lamination = 4 units
//   of "Lamination film (A4 units)"). Default 1.
// * production.extraMaterials: in production, staff may add any material from stock with the
//   amount used (paper bags: board, lamination, glue…). Stock moves at once; the price stays.
// * production.costCovered: the added materials' cost is already in the price (a template formula),
//   so it is not added to the job's cost again.
// The server applies the same rules (apply_service_event, apply_checkout_event,
// apply_job_extra_materials_event); keep them in step.
import { materialSnapshot } from './material-display.mjs';
import { validSteps } from './workflow-steps.mjs';

const round3 = (n) => Math.round(n * 1000) / 1000;
export const MAX_EXTRA_MATERIALS = 30;

/**
 * The production settings to store for a service or template: only what differs from the
 * defaults. undefined keeps the existing value; null or {} clears it.
 * steps: the item's own production steps (none: the business's usual steps).
 * @returns {{ extraMaterials?: true, costCovered?: true, perItem?: number, workflowId?: string, steps?: import('./types').Step[] } | undefined}
 */
export function validProduction(value) {
  if (value === undefined) return undefined;
  if (value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid production settings.');
  for (const key of Object.keys(value))
    if (
      ![
        'extraMaterials',
        'costCovered',
        'perItem',
        'workflowId',
        'steps',
        'materialsAt',
        'partnerOf',
      ].includes(key)
    )
      throw Error('Invalid production settings.');
  if (
    value.workflowId !== undefined &&
    value.workflowId !== null &&
    (typeof value.workflowId !== 'string' || !/^[0-9a-z-]{8,40}$/i.test(value.workflowId))
  )
    throw Error('Choose a workflow.');
  // When this item's materials leave stock: the business's choice ('' or missing), or its own.
  if (value.materialsAt !== undefined && !['', 'checkout', 'production'].includes(value.materialsAt))
    throw Error('Choose when the materials leave stock.');
  for (const key of ['extraMaterials', 'costCovered'])
    if (value[key] !== undefined && typeof value[key] !== 'boolean')
      throw Error('Invalid production settings.');
  const per = value.perItem ?? 1;
  if (typeof per !== 'number' || !(per > 0) || per > 10000 || round3(per) !== per)
    throw Error('Enter how much material one item uses: more than 0, up to three decimal places.');
  return {
    ...(value.extraMaterials ? { extraMaterials: true } : {}),
    ...(value.extraMaterials && value.costCovered ? { costCovered: true } : {}),
    ...(per !== 1 ? { perItem: per } : {}),
    ...(value.workflowId ? { workflowId: value.workflowId } : {}),
    ...(value.steps ? { steps: validSteps(value.steps, 'Production steps') } : {}),
    ...(value.materialsAt ? { materialsAt: value.materialsAt } : {}),
    // Made for one partner (partners.mjs): the customer's id.
    ...(typeof value.partnerOf === 'string' && value.partnerOf ? { partnerOf: value.partnerOf } : {}),
  };
}
/** How much of its material one item of a service uses. */
export const perItem = (service) => service?.production?.perItem ?? 1;

/** The production settings that apply to a job: its template's (as sold) or its service's (now). */
export function jobProduction(ledger, job) {
  if (job?.templateSnapshot) return job.templateSnapshot.template?.production ?? {};
  return ledger.services.find((s) => s.id === job?.serviceId)?.production ?? {};
}
/** Whether materials may be added to this job in production. */
export const acceptsExtraMaterials = (ledger, job) =>
  !!jobProduction(ledger, job).extraMaterials && !job.shelfItem;

/** The lowest rank that may add materials in production (Business Settings → Jobs & payments). */
export const extraMaterialsRank = (settings) => settings?.production?.extraMaterialsRank ?? 1;
/**
 * The lowest rank whose materials check applies at once (Business Settings → Jobs & payments);
 * below it, the check waits for approval. Default: Admins and above.
 */
export const confirmMaterialsRank = (settings) => settings?.production?.confirmMaterialsRank ?? 2;
export function validProductionSettings(value) {
  const rank = value?.extraMaterialsRank ?? 1;
  const confirm = value?.confirmMaterialsRank ?? 2;
  const at = value?.materialsAt ?? 'checkout';
  if (
    (value !== undefined && (typeof value !== 'object' || value === null || Array.isArray(value))) ||
    Object.keys(value ?? {}).some(
      (k) =>
        !['extraMaterialsRank', 'confirmMaterialsRank', 'materialsAt', 'stockCount', 'jobSheets'].includes(k),
    ) ||
    ![1, 2, 3].includes(rank) ||
    ![1, 2, 3].includes(confirm) ||
    !['checkout', 'production'].includes(at)
  )
    throw Error('Invalid production settings.');
  return {
    extraMaterialsRank: rank,
    ...(confirm !== 2 ? { confirmMaterialsRank: confirm } : {}),
    ...(at === 'production' ? { materialsAt: at } : {}),
    stockCount: validStockCountSettings(value?.stockCount),
    ...(value?.jobSheets ? { jobSheets: validJobSheetSettings(value.jobSheets) } : {}),
  };
}

/** Stock counts (Business Settings → Jobs & payments), with their defaults. */
export const defaultStockCount = () => ({
  /** Staff count without seeing the expected quantities. */
  blind: true,
  /** A difference is big above this percent of the expected quantity… */
  flagPercent: 5,
  /** …or this value (kobo). */
  flagValue: 500000,
  /** The lowest rank that may finish a count with big differences (Admin). */
  approveRank: 2,
  /** A count reminder on the Dashboard: off, weekly, month-end or every N days. */
  reminder: 'off',
  reminderDays: 30,
});
export function validStockCountSettings(value) {
  const v = { ...defaultStockCount(), ...(value && typeof value === 'object' ? value : {}) };
  if (
    typeof v.blind !== 'boolean' ||
    !(v.flagPercent >= 0 && v.flagPercent <= 100) ||
    !Number.isSafeInteger(v.flagValue) ||
    v.flagValue < 0 ||
    ![2, 3, 4, 5].includes(v.approveRank) ||
    !['off', 'weekly', 'monthEnd', 'days'].includes(v.reminder) ||
    !Number.isInteger(v.reminderDays) ||
    v.reminderDays < 1 ||
    v.reminderDays > 365
  )
    throw Error('Check the stock count settings.');
  return {
    blind: v.blind,
    flagPercent: v.flagPercent,
    flagValue: v.flagValue,
    approveRank: v.approveRank,
    reminder: v.reminder,
    reminderDays: v.reminderDays,
  };
}
/**
 * When a job's materials leave stock: at the sale ('checkout', as before) or when its materials check
 * is confirmed ('production'). Shelf items always leave at the sale; a service may choose its own.
 * The server decides the same way (private.materials_at).
 */
export function materialsAt(service, settingsProduction) {
  if (service?.shelfItem) return 'checkout';
  const own = service?.production?.materialsAt;
  if (own === 'checkout' || own === 'production') return own;
  return settingsProduction?.materialsAt === 'production' ? 'production' : 'checkout';
}

/** Materials a job may not take as extras: its fixed material and its choice of materials. */
function ownMaterials(job) {
  return new Set(
    [
      job.materialId,
      ...(job.materialChoice?.options ?? []),
      ...(job.materialChoice?.groups ?? []).flatMap((g) => g.options),
      ...(job.templateSnapshot?.stock ?? []).map((s) => s.materialId),
    ].filter(Boolean),
  );
}
/**
 * The materials added to a job in production and how much of each (current totals).
 * @returns {{ materialId: string, quantity: number }[]}
 */
export const extraUsages = (job) => job?.extraMaterials?.usages ?? [];

/**
 * The event setting the materials added to a job: usages [{ materialId, quantity }], the new total
 * of each material (0 returns it all; a material left out stays as it is).
 * @returns {import('./types').JobExtraMaterialsEvent}
 */
export function extraMaterialsEvent(ledger, job, usages, actor, now = new Date().toISOString()) {
  const event = {
    id: crypto.randomUUID(),
    kind: 'job.extra_materials_set',
    data: {
      id: job.id,
      baseVersion: job.version ?? 1,
      usages: usages.map((u) => ({
        id: crypto.randomUUID(),
        materialId: u.materialId,
        quantity: round3(Number(u.quantity)),
      })),
      modifiedBy: actor.id,
      modifiedByLabel: actor.label,
      modifiedAt: now,
    },
  };
  applyJobExtraMaterials(ledger, event); // checks it exactly as saving will
  return /** @type {any} */ (event);
}

/** Apply job.extra_materials_set: move stock by the difference and record the totals on the job. */
export function applyJobExtraMaterials(ledger, event) {
  const d = event.data;
  const job = ledger.jobs.find((j) => j.id === d.id);
  if (!job) throw Error('Job not found.');
  if (job.lastEventId === event.id) return ledger;
  if ((job.version ?? 1) !== d.baseVersion) throw Error('Job changed. Review the latest version.');
  if (!acceptsExtraMaterials(ledger, job)) throw Error('This job does not take added materials.');
  if (!Array.isArray(d.usages) || !d.usages.length || d.usages.length > MAX_EXTRA_MATERIALS)
    throw Error('Add the materials used.');
  const own = ownMaterials(job);
  const totals = new Map(extraUsages(job).map((u) => [u.materialId, u.quantity]));
  let materials = ledger.materials,
    history = ledger.materialHistory;
  const seen = new Set();
  for (const usage of d.usages) {
    if (!usage?.id || seen.has(usage.materialId)) throw Error('Add each material once.');
    seen.add(usage.materialId);
    if (own.has(usage.materialId))
      throw Error("This job's own material is recorded with the sale or its material confirmation.");
    const quantity = Number(usage.quantity);
    if (!(quantity >= 0) || quantity > 1000000000000 || round3(quantity) !== quantity)
      throw Error('Enter how much of each material was used (up to three decimal places).');
    const material = materials.find((m) => m.id === usage.materialId);
    if (!material) throw Error('Choose materials from this business.');
    const delta = round3(quantity - (totals.get(material.id) ?? 0));
    if (!delta) continue;
    if (delta > 0 && (material.archived || job.productionStatus === 'Cancelled'))
      throw Error(
        job.productionStatus === 'Cancelled'
          ? 'This job is cancelled: materials can only be returned.'
          : `${material.name} is archived.`,
      );
    const next = {
      ...material,
      available: round3(material.available - delta),
      version: material.version + 1,
      modifiedBy: d.modifiedBy,
      modifiedByLabel: d.modifiedByLabel,
      modifiedAt: d.modifiedAt,
      lastEventId: usage.id,
    };
    materials = materials.map((m) => (m.id === material.id ? next : m));
    history = [
      ...history,
      {
        id: usage.id,
        materialId: material.id,
        materialName: material.name,
        measurementUnit: material.measurementUnit,
        action: delta > 0 ? 'material.job_used' : 'material.job_corrected',
        beforeAvailable: material.available,
        afterAvailable: next.available,
        reason: `Job ${job.id} · material ${delta > 0 ? 'added' : 'returned'} in production`,
        jobId: job.id,
        checkoutId: job.checkoutId ?? null,
        changedBy: d.modifiedBy,
        changedByLabel: d.modifiedByLabel,
        changedAt: d.modifiedAt,
        before: materialSnapshot(material),
        after: materialSnapshot(next),
        detailsComplete: true,
      },
    ];
    totals.set(material.id, quantity);
  }
  const usages = [...totals]
    .filter(([, quantity]) => quantity > 0)
    .map(([materialId, quantity]) => ({ materialId, quantity }));
  if (usages.length > MAX_EXTRA_MATERIALS)
    throw Error(`Add at most ${MAX_EXTRA_MATERIALS} materials to a job.`);
  const next = {
    ...job,
    extraMaterials: {
      usages,
      ...(jobProduction(ledger, job).costCovered ? { costCovered: true } : {}),
      updatedBy: d.modifiedBy,
      updatedByLabel: d.modifiedByLabel,
      updatedAt: d.modifiedAt,
    },
    version: (job.version ?? 1) + 1,
    modifiedBy: d.modifiedBy,
    modifiedByLabel: d.modifiedByLabel,
    modifiedAt: d.modifiedAt,
    lastEventId: event.id,
  };
  return {
    ...ledger,
    materials,
    materialHistory: history,
    jobs: ledger.jobs.map((j) => (j.id === job.id ? next : j)),
  };
}

/**
 * The estimated cost (kobo) of the materials added to a job, from the costs linked to each material
 * (Pricing Templates → Costs). Materials with no linked cost are listed in `unpriced`.
 * @param {{ services: { materialId: string | null, archived?: boolean, costing?: { amount?: number, per?: number } | null }[] }} ledger
 */
export function extraMaterialsCost(ledger, usages) {
  let kobo = 0;
  const unpriced = [];
  for (const u of usages) {
    const costed = ledger.services.find(
      (s) => s.materialId === u.materialId && !s.archived && s.costing?.amount != null,
    );
    if (!costed) {
      unpriced.push(u.materialId);
      continue;
    }
    kobo += (u.quantity * costed.costing.amount) / (costed.costing.per || 1);
  }
  return { kobo: Math.round(kobo), unpriced };
}
