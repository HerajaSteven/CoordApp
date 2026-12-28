import type { FarmProfile, FarmRegistration, OfflineQueueItem, VerificationRecord } from '@/types';

/**
 * Whether what was read from the server at `readAt` is missing this item.
 *
 * An item stays on the list for a while after it is sent. Laid over a newer
 * answer it would hide what happened since, so a verification sent back for
 * corrections still read "submitted" on the phone that submitted it.
 */
export function isAheadOf(item: OfflineQueueItem, readAt: number): boolean {
  return item.status !== 'synced' || (item.syncedAt ?? 0) > readAt;
}

function blankVerificationRecord(): VerificationRecord {
  return {
    currentStep: 'identity',
    completedSteps: [],
    overallStatus: 'in_progress',
    farmTypeSelected: null,
    farmTypeCategories: { crop: [], livestock: [] },
    identity: {
      status: 'pending', confidence: null, coordinatorConfirmed: false, confirmedAt: null,
      mismatchReason: null, mismatchNotes: null,
    },
    gps: { centerLat: null, centerLng: null, accuracyMeters: null, verifiedAt: null },
    landOwnership: {
      ownershipType: null, docRef: null, docIssueDate: null, activeDispute: false,
      encumbrance: false, notes: null, verifiedAt: null,
    },
    infrastructure: {
      waterSource: null, irrigationStatus: null, roadCondition: null, distanceToRoadValue: null,
      distanceToRoadUnit: null, storageType: null, storageCapacityTonnes: null, verifiedAt: null,
    },
    capacity: { measurementMethod: null, crops: [], livestock: [], verifiedAt: null },
    certification: { statementText: null, coordinatorId: null, confirmedAt: null },
    submittedAt: null,
    approvedAt: null,
    syncStatus: 'pending',
  };
}

/** The saved verification with the work still on this phone laid over it. */
export function withQueuedVerification(
  base: VerificationRecord | null,
  queue: readonly OfflineQueueItem[],
  appId: string,
  unitId: string | undefined,
  siteId: string | undefined,
  readAt: number
): VerificationRecord | null {
  const items = queue.filter((item) => item.appId === appId
    && (item.payload.unitId ?? null) === (unitId ?? null)
    && (item.payload.siteId ?? null) === (siteId ?? null)
    && (item.collection === 'gpsCenters'
      || (item.collection === 'fieldActions' && item.payload.action !== 'flagUnit' && item.payload.action !== 'verifySite'))
    && isAheadOf(item, readAt));
  if (items.length === 0) return base;

  const record = base ? {
    ...base,
    completedSteps: [...base.completedSteps],
    identity: { ...base.identity },
    gps: { ...base.gps },
    landOwnership: { ...base.landOwnership },
    infrastructure: { ...base.infrastructure },
    capacity: { ...base.capacity },
    certification: { ...base.certification },
  } : blankVerificationRecord();

  const complete = (step: VerificationRecord['currentStep']) => {
    if (!record.completedSteps.includes(step)) record.completedSteps.push(step);
    record.syncStatus = 'pending';
  };

  for (const item of items) {
    if (item.collection === 'gpsCenters') {
      record.gps = {
        centerLat: typeof item.payload.centerLat === 'number' ? item.payload.centerLat : null,
        centerLng: typeof item.payload.centerLng === 'number' ? item.payload.centerLng : null,
        accuracyMeters: typeof item.payload.accuracyMeters === 'number' ? item.payload.accuracyMeters : null,
        verifiedAt: item.clientTimestamp,
      };
      complete('gps');
      continue;
    }

    const body = item.payload.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    const value = body as Record<string, unknown>;

    switch (item.payload.action) {
      case 'identity':
        if (value.confirmed === false) record.overallStatus = 'identity_mismatch';
        record.identity = {
          ...record.identity,
          status: value.confirmed === false ? 'mismatch' : 'confirmed',
          coordinatorConfirmed: value.confirmed === true,
          confidence: typeof value.confidence === 'number' ? value.confidence : null,
          mismatchReason: typeof value.mismatchReason === 'string' ? value.mismatchReason : null,
          confirmedAt: item.clientTimestamp,
        };
        complete('identity');
        break;
      case 'farmType':
        if (value.farmType === 'crop' || value.farmType === 'livestock' || value.farmType === 'mixed') {
          record.farmTypeSelected = value.farmType;
        }
        record.farmTypeCategories = {
          crop: Array.isArray(value.cropCategories) ? value.cropCategories.filter((entry): entry is string => typeof entry === 'string') : [],
          livestock: Array.isArray(value.livestockCategories) ? value.livestockCategories.filter((entry): entry is string => typeof entry === 'string') : [],
        };
        complete('farmType');
        break;
      case 'landOwnership':
        record.landOwnership = {
          ...record.landOwnership,
          ownershipType: typeof value.ownershipType === 'string' ? value.ownershipType : null,
          docRef: typeof value.docRef === 'string' ? value.docRef : null,
          docIssueDate: typeof value.docIssueDate === 'string' ? value.docIssueDate : null,
          activeDispute: value.activeDispute === true,
          encumbrance: value.encumbrance === true,
          notes: typeof value.notes === 'string' ? value.notes : null,
          verifiedAt: item.clientTimestamp,
        };
        complete('landOwnership');
        break;
      case 'infrastructure':
        record.infrastructure = {
          ...record.infrastructure,
          waterSource: typeof value.waterSource === 'string' ? value.waterSource : null,
          irrigationStatus: typeof value.irrigationStatus === 'string' ? value.irrigationStatus : null,
          roadCondition: typeof value.roadCondition === 'string' ? value.roadCondition : null,
          distanceToRoadValue: typeof value.distanceToRoadValue === 'number' ? value.distanceToRoadValue : null,
          distanceToRoadUnit: typeof value.distanceToRoadUnit === 'string' ? value.distanceToRoadUnit : null,
          storageType: typeof value.storageType === 'string' ? value.storageType : null,
          storageCapacityTonnes: typeof value.storageCapacityTonnes === 'number' ? value.storageCapacityTonnes : null,
          verifiedAt: item.clientTimestamp,
        };
        complete('infrastructure');
        break;
      case 'capacity':
        record.capacity = {
          measurementMethod: typeof value.measurementMethod === 'string' ? value.measurementMethod : null,
          crops: Array.isArray(value.crops) ? value.crops as VerificationRecord['capacity']['crops'] : [],
          livestock: Array.isArray(value.livestock) ? value.livestock as VerificationRecord['capacity']['livestock'] : [],
          verifiedAt: item.clientTimestamp,
        };
        complete('capacity');
        break;
      case 'evidenceComplete':
        complete('evidence');
        break;
      case 'certify':
        record.certification = { ...record.certification, confirmedAt: item.clientTimestamp };
        complete('review');
        break;
      case 'submit':
        record.overallStatus = 'submitted';
        record.submittedAt = item.clientTimestamp;
        complete('review');
        break;
      case 'approve':
        record.overallStatus = 'approved';
        record.approvedAt = item.clientTimestamp;
        break;
    }
  }

  return record;
}

/**
 * What can be shown of a farm whose details were never downloaded: its entry
 * in the farm list. Enough to call the farmer, find the farm and start work.
 */
export function profileFromList(farm: FarmRegistration): FarmProfile {
  return {
    registration: farm,
    verification: null,
    timeline: [],
    boundary: null,
    photos: [],
    documents: [],
    sites: [],
    computed: {
      verificationStatus: farm.status,
      profileCompletion: 0,
      lastVisit: null,
      assignedCoordinator: null,
      assignedCoordinatorName: null,
      assignmentStatus: '',
      riskLevel: null,
      totalSites: 0,
      verifiedSites: 0,
    },
  };
}
