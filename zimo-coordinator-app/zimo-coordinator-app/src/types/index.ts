// ─── Auth ─────────────────────────────────────────────────────────────────────
export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface Coordinator {
  coordinatorId: string;
  name: string;
  phone: string;
  email: string;
  state: string;
  lga: string;
  role: 'SuperAdmin' | 'StateAdmin' | 'Coordinator' | 'Verifier';
  status: 'active' | 'suspended';
  organizationSlug: string;
}

// ─── Farm Registration (read-only from external system) ───────────────────────
export interface FarmRegistration {
  appId: string;
  name: string;
  phone: string;
  email: string;
  state: string;
  lga: string;
  address: string;
  farmerType: string;
  farmName: string;
  farmLocation: string;
  farmSize: string;
  farmUnit: string;
  farmType: string[];
  idType: string;
  status: string;
  paymentStatus: 'pending' | 'paid' | 'failed' | string;
  organizationSlug: string;
  /**
   * Where the farm is, or null if nobody has walked it yet.
   *
   * Carried on the LIST so the map and the caseload can be ordered by
   * which is nearest. Never derived from the farmer's address.
   */
  coordinates: { lat: number; lng: number } | null;
  createdAt: string;
}

// ─── Verification ─────────────────────────────────────────────────────────────
export type VerificationStep =
  | 'identity'
  | 'farmType'
  | 'gps'
  | 'landOwnership'
  | 'infrastructure'
  | 'capacity'
  | 'evidence'
  | 'review';

export type VerificationStatus =
  | 'in_progress'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'identity_mismatch';

export interface VerificationRecord {
  unitId?: string | null;
  siteId?: string | null;
  currentStep: VerificationStep;
  completedSteps: VerificationStep[];
  overallStatus: VerificationStatus;
  farmTypeSelected: 'crop' | 'livestock' | 'mixed' | null;
  /** WHICH crops and which livestock, chosen at the farm type step. */
  farmTypeCategories: {
    crop: string[];
    livestock: string[];
  };
  identity: {
    status: 'pending' | 'matched' | 'confirmed' | 'mismatch';
    confidence: number | null;
    coordinatorConfirmed: boolean;
    confirmedAt: string | null;
    mismatchReason: string | null;
    mismatchNotes: string | null;
  };
  gps: {
    centerLat: number | null;
    centerLng: number | null;
    accuracyMeters: number | null;
    verifiedAt: string | null;
  };
  landOwnership: {
    ownershipType: string | null;
    docRef: string | null;
    docIssueDate: string | null;
    activeDispute: boolean;
    encumbrance: boolean;
    notes: string | null;
    verifiedAt: string | null;
  };
  infrastructure: {
    waterSource: string | null;
    irrigationStatus: string | null;
    roadCondition: string | null;
    distanceToRoadValue: number | null;
    distanceToRoadUnit: string | null;
    storageType: string | null;
    storageCapacityTonnes: number | null;
    verifiedAt: string | null;
  };
  capacity: {
    measurementMethod: string | null;
    crops: DynamicCategoryEntry[];
    livestock: DynamicCategoryEntry[];
    verifiedAt: string | null;
  };
  certification: {
    statementText: string | null;
    coordinatorId: string | null;
    confirmedAt: string | null;
  };
  submittedAt: string | null;
  approvedAt: string | null;
  syncStatus: 'synced' | 'pending' | 'conflict';
}

export interface DynamicCategoryEntry {
  categoryKey: string;
  categoryLabel: string;
  fields: Record<string, unknown>;
}

// ─── Boundary ─────────────────────────────────────────────────────────────────
export interface BoundaryRecord {
  unitId?: string | null;
  siteId?: string | null;
  boundaryWalk: Array<{
    lat: number;
    lng: number;
    accuracyMeters: number;
    timestamp: string;
  }>;
  boundaryPolygon: { type: 'Polygon'; coordinates: number[][][] } | null;
  updatedAt: string | null;
  areaHectares: number | null;
  /* The platform's reading of the same polygon, and why the walk cannot be
     read as a measurement of a farm — see ClosedWalk below. Null for a walk
     recorded before the platform checked, so it means "nothing to report",
     never "verified good". */
  derivedAreaHectares: number | null;
  perimeterMetres: number | null;
  walkRejection: string | null;
  areaDiscrepancyPct: number | null;
  walkDurationSeconds: number | null;
  declaredAreaValue: string | null;
  declaredAreaUnit: string | null;
  pointCount: number;
  isWalkActive: boolean;
  verifiedAt: string | null;
}

/**
 * What closing a walk measured, and whether it can be believed.
 *
 * `areaHectares` is the verification service's figure and
 * `derivedAreaHectares` the platform's reading of the same polygon. Both
 * arrive on purpose: they agree to four significant figures today, and a
 * day they do not is a finding about the polygon rather than a number to
 * pick between.
 *
 * `walkRejection` is the sentence to show a coordinator — why this walk
 * is not a measurement of a farm — or null when the walk stands. Null is
 * also what a platform that has not yet deployed the check returns, so it
 * means "nothing to report", never "verified good".
 */
export interface ClosedWalk {
  pointCount: number;
  areaHectares: number | null;
  derivedAreaHectares: number | null;
  perimeterMetres: number | null;
  areaDiscrepancyPct: number | null;
  walkDurationSeconds: number | null;
  walkRejection: string | null;
  fraudSignals: {
    implausiblyFastWalk: boolean;
    significantAreaDiscrepancy: boolean;
    walkNotBelievable: boolean;
  };
}

// ─── Merged Farm Profile ──────────────────────────────────────────────────────
export interface FarmProfile {
  registration: FarmRegistration;
  verification: VerificationRecord | null;
  timeline: TimelineEvent[];
  boundary: BoundaryRecord | null;
  photos: UploadedPhoto[];
  documents: UploadedDocument[];
  sites: Array<{ siteId: string; siteNumber: number; label: string; address: string | null; status: SiteStatus }>;
  computed: {
    verificationStatus: string;
    profileCompletion: number;
    lastVisit: string | null;
    assignedCoordinator: string | null;
    /** Resolved by the platform. The app has no route to look a coordinator
        up by id — `/coordinators/me` is the only one — and adding one would
        publish the whole roster to answer a question about one farm. */
    assignedCoordinatorName: string | null;
    assignmentStatus: string;
    riskLevel: 'low' | 'medium' | 'high' | null;
    totalSites: number;
    verifiedSites: number;
  };
}

// ─── Offline ──────────────────────────────────────────────────────────────────
/** One farm, complete, from `GET /farms/:appId/offline`. */
export interface FarmForOffline {
  profile: FarmProfile;
  sites: SiteListResponse;
  units: Array<{ siteId: string } & Omit<UnitListResponse, 'summary'> & { summary: Partial<UnitListResponse['summary']> }>;
  visits: PaginatedResponse<FarmVisit>;
  /** Every evidence photo on the farm, whichever site or unit it was taken for. */
  evidence: UploadedPhoto[];
  /** The farm itself, then each site, then each unit. Null where nobody has started. */
  progress: Array<{
    siteId: string | null;
    unitId: string | null;
    verification: VerificationRecord | null;
    boundary: BoundaryRecord | null;
  }>;
}

export interface SyncAnswer {
  summary: { synced: number; conflicts: number; errors: number; duplicates: number };
  results: Array<{ clientId: string; status: string; message?: string }>;
}

// ─── Timeline ─────────────────────────────────────────────────────────────────
export interface TimelineEvent {
  _id: string;
  eventType: string;
  summary: string;
  actorId: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
}

// ─── Uploads ─────────────────────────────────────────────────────────────────
export interface UploadedPhoto {
  /** The stored file. Shown through useStoredFileSource, not `url`, which needs a sign-in. */
  fileId?: string;
  appId?: string;
  unitId?: string | null;
  siteId?: string | null;
  relatedTo: string;
  slotKey: string | null;
  url: string;
  filename: string;
  capturedAt: string;
}

export interface UploadedDocument {
  fileId?: string;
  appId?: string;
  relatedTo: string;
  url: string;
  filename: string;
  capturedAt: string;
}

// ─── Category ─────────────────────────────────────────────────────────────────
export interface CategoryFieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'select' | 'date';
  required: boolean;
  options?: string[];
  unit?: string;
}

export interface FarmTypeCategory {
  _id: string;
  kind: 'crop' | 'livestock';
  categoryKey: string;
  label: string;
  icon: string | null;
  fieldSchema: CategoryFieldDef[];
  status: 'active' | 'archived';
}

// ─── Visits ──────────────────────────────────────────────────────────────────
export interface FarmVisit {
  _id: string;
  appId: string;
  visitType: 'verification' | 'inspection';
  visitNumber: number;
  visitedAt: string;
  cropHealth: 'excellent' | 'good' | 'fair' | 'poor' | null;
  pestSigns: boolean;
  /* The service has recorded these since the move to MySQL; the type did not. */
  diseaseSigns: boolean;
  nutrientDeficiencySigns: boolean;
  waterSupplyStatus: string | null;
  fertilizerApplicationStatus: string | null;
  notes: string | null;
}

// ─── Incidents ────────────────────────────────────────────────────────────────
export interface Incident {
  _id: string;
  appId: string;
  incidentType: string;
  severity: 'low' | 'medium' | 'high_critical';
  incidentDateTime: string;
  description: string;
  actionTaken: string | null;
  status: 'open' | 'escalated' | 'resolved';
}


// ─── Farm Sites (geographic containers — e.g. "Orolu Pond Cluster") ───────────
export type SiteStatus = 'pending' | 'in_progress' | 'verified' | 'flagged';

export interface SiteVerification {
  gpsLat: number | null;
  gpsLng: number | null;
  accuracyMeters: number | null;
  gpsVerifiedAt: string | null;
  entrancePhotoUrl: string | null;
  overviewPhotoUrl: string | null;
  coordinatorNotes: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

export interface FarmSite {
  _id: string;
  registrationId: string;
  appId: string;
  siteId: string;
  siteNumber: number;
  label: string;
  address: string | null;
  notes: string | null;
  status: SiteStatus;
  verification: SiteVerification;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  unitSummary?: {
    total: number;
    verified: number;
    inProgress: number;
    pending: number;
    allVerified: boolean;
  };
}

export interface SiteListResponse {
  sites: FarmSite[];
  summary: {
    total: number;
    verified: number;
    inProgress: number;
    pending: number;
    allVerified: boolean;
  };
}

export interface CreateSiteInput {
  label: string;
  address?: string;
  notes?: string;
}

export interface VerifySiteInput {
  gpsLat: number;
  gpsLng: number;
  accuracyMeters: number;
  coordinatorNotes?: string;
  entrancePhotoUrl?: string;
  overviewPhotoUrl?: string;
}

// ─── Farm Units (ponds, plots, etc. within a site) ────────────────────────────
export type UnitType = 'pond' | 'plot' | 'paddock' | 'pen' | 'greenhouse' | 'orchard' | 'other';
export type UnitStatus = 'pending' | 'in_progress' | 'verified' | 'flagged';

export interface FarmUnit {
  _id: string;
  registrationId: string;
  appId: string;
  siteId: string;
  unitId: string;
  unitNumber: number;
  label: string;
  unitType: UnitType;
  primaryFocus: string | null;
  secondaryFocus: string | null;
  status: UnitStatus;
  /** Why it is flagged. The farmer is shown it. */
  flagReason?: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface UnitListResponse {
  units: FarmUnit[];
  summary: {
    total: number;
    verified: number;
    inProgress: number;
    pending: number;
    flagged: number;
    allVerified: boolean;
  };
}

export interface CreateUnitInput {
  label: string;
  unitType: UnitType;
  primaryFocus?: string;
  secondaryFocus?: string;
  notes?: string;
}

// ─── Cluster Farms (admin-created, assigned to coordinator for field verification) ──
export type ClusterFarmStatus = 'pending' | 'in_progress' | 'verified' | 'flagged';

export interface ClusterFarmMember {
  name: string;
  farmerName: string;
  size: string;
}

export interface ClusterVerification {
  gpsLat: number | null;
  gpsLng: number | null;
  accuracyMeters: number | null;
  gpsVerifiedAt: string | null;
  entrancePhotoUrl: string | null;
  overviewPhotoUrl: string | null;
  coordinatorNotes: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

export interface ClusterFarm {
  clusterId: string;
  sourceClusterId: string;
  label: string;
  description: string | null;
  state: string;
  lga: string;
  address: string | null;
  memberFarms: ClusterFarmMember[];
  status: ClusterFarmStatus;
  verification: ClusterVerification;
  createdAt: string;
  updatedAt: string;
}

export interface ClusterListResponse {
  clusters: ClusterFarm[];
  summary: {
    total: number;
    verified: number;
    pending: number;
  };
}

// ─── Pagination ───────────────────────────────────────────────────────────────
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ─── API wrapper ──────────────────────────────────────────────────────────────
export interface ApiResponse<T> {
  data: T;
}

// ─── Offline queue ────────────────────────────────────────────────────────────
export type SyncCollection =
  | 'verificationSteps'
  | 'fieldActions'
  | 'photos'
  | 'documents'
  | 'boundaryPoints'
  /** A finished walk, queued whole when the live save could not reach the server. */
  | 'boundaryWalks'
  /**
   * The farm's centre point, captured with no signal.
   *
   * Its own collection. It used to be queued as `boundaryPoints` carrying
   * `centerLat`/`centerLng`, which are not the keys that collection
   * declares — so the server rejected the item, and with it the entire
   * batch, every ten seconds for as long as it sat in the queue.
   */
  | 'gpsCenters'
  | 'visits'
  | 'incidents'
  | 'sites'
  | 'units';

export interface OfflineQueueItem {
  clientId: string;
  collection: SyncCollection;
  appId: string;
  payload: Record<string, unknown>;
  clientTimestamp: string;
  createdAt: number;
  status?: 'pending' | 'synced' | 'failed';
  lastAttemptAt?: number;
  lastError?: string;
  /** Set once the photo itself is stored, so a retry does not send it again. */
  fileId?: string;
  /** When the server confirmed it. Anything read from the server after this includes it. */
  syncedAt?: number;
  /**
   * Failed server attempts. Absent on items queued before this existed.
   *
   * An item the server will never accept was otherwise retried every ten
   * seconds forever, and the queue could only grow.
   */
  attempts?: number;
  /**
   * The coordinator who saved it. A phone can be handed from one
   * coordinator to the next, and the queue outlives a sign-out: without
   * this, the next person to sign in would upload the last one's
   * incidents and boundary walks under their own name. Absent on items
   * queued before it existed; those go with whoever is signed in.
   */
  ownerId?: string;
}

// ─── Map ──────────────────────────────────────────────────────────────────────
/**
 * Which tiles to draw, decided by the platform rather than compiled in.
 *
 * openstreetmap.org's tiles are donated infrastructure whose usage policy
 * forbids high-volume commercial traffic. Fetching the URL means an
 * operator repoints one setting and every phone follows, instead of every
 * agent needing a new APK before the traffic stops.
 */
export interface MapConfig {
  configured: boolean;
  provider: string | null;
  tileUrl: string;
  attribution: string;
}

// ─── Harvest ──────────────────────────────────────────────────────────────────
/**
 * A farm with something ready to collect.
 *
 * The platform decides what is offered: a cohort already emptied would
 * produce a confirmation it then refuses, and a farm nobody enrolled
 * invites a collection nobody arranged.
 */
export interface CollectableBatch {
  id: string;
  category: string;
  breed: string | null;
  remaining_quantity: number;
  placed_at: string | null;
}

export interface CollectableFarm {
  farm_profile_id: string;
  farm_name: string;
  farm_identity_id: string;
  batches: CollectableBatch[];
}

/** What a collection has to clear before the platform will settle it. */
export interface HarvestThresholds {
  min_headcount_by_category: Record<string, number> | [];
  min_avg_weight_kg_by_category: Record<string, number> | [];
}
