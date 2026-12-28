import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Alert,
} from 'react-native';
import { Text, FACE } from '@/components/ui/typography';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { farmsApi } from '@/services/api';
import { useAuthStore } from '@/store/auth.store';
import {
  Card,
  StatusBadge,
  LoadingSpinner,
  ErrorMessage,
  InfoRow,
  SectionHeader,
  ProgressBar,
  Divider,
  Badge,
  HeaderBackButton,
  statusLabel,
} from '@/components/ui';
import { EvidenceGallery } from '@/components/EvidenceGallery';
import { VerificationProgress } from '@/components/VerificationProgress';
import { profileFromList, withQueuedVerification } from '@/features/verification/queued';
import { useMyQueue } from '@/store/offline.store';
import { keepOpenedFarm } from '@/store/offlineBootstrap';
import { useIsOnline } from '@/hooks/useNetworkSync';
import { STEPS } from '@/features/verification/steps';
import type { TimelineEvent } from '@/types';

function TimelineItem({ event }: { event: TimelineEvent }) {
  const icons: Record<string, string> = {
    identity_confirmed: '✅',
    identity_mismatch: '❌',
    step_completed: '✓',
    verification_submitted: '📤',
    verification_approved: '🏆',
    boundary_closed: '📐',
    visit_completed: '📍',
    incident_created: '⚠️',
    incident_escalated: '🚨',
    coordinator_assigned: '👤',
  };
  return (
    <View className="flex-row mb-4">
      <View className="w-8 h-8 bg-green-50 rounded-full items-center justify-center mr-3 mt-0.5">
        <Text className="text-base">{icons[event.eventType] ?? '●'}</Text>
      </View>
      <View className="flex-1">
        <Text className="text-sm font-medium text-text">{event.summary}</Text>
        <Text className="text-xs text-text-3 mt-0.5">
          {new Date(event.occurredAt).toLocaleString()}
        </Text>
      </View>
    </View>
  );
}

/* 6.4531°N, 3.3958°E — signed coordinates get their hemisphere, not a minus sign under °N. */
function formatCoordinates(lat: number, lng: number): string {
  return `${Math.abs(lat).toFixed(4)}°${lat < 0 ? 'S' : 'N'}, ${Math.abs(lng).toFixed(4)}°${lng < 0 ? 'W' : 'E'}`;
}

const TAB_LABELS = { overview: 'Overview', verification: 'Verification', timeline: 'Timeline' } as const;

export default function FarmDetailScreen() {
  const { appId } = useLocalSearchParams<{ appId: string }>();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'overview' | 'verification' | 'timeline'>('overview');

  /* Who is looking, so the screen can say "You" rather than an id. */
  const myCoordinatorId = useAuthStore((s) => s.coordinator?.coordinatorId ?? null);

  const client = useQueryClient();
  const isOnline = useIsOnline();
  const { queue, pending } = useMyQueue();

  const { data: saved, isLoading, dataUpdatedAt, refetch, isRefetching } = useQuery({
    queryKey: ['farm-profile', appId],
    queryFn: () => farmsApi.profile(appId),
    select: (res) => res.data.data,
  });

  /* Its entry in the farm list, for a farm whose details were never downloaded. */
  const { data: listed } = useQuery({
    queryKey: ['farms'],
    queryFn: () => farmsApi.allPages({ limit: 100 }),
    select: (res) => res.data.data.items.find((farm) => farm.appId === appId),
  });

  useEffect(() => {
    if (isOnline) void keepOpenedFarm(client, appId);
  }, [appId, client, isOnline]);

  const data = saved ?? (listed ? profileFromList(listed) : undefined);

  if (isLoading && !data) return <LoadingSpinner />;
  if (!data) {
    return (
      <ErrorMessage
        message="This farm profile is not saved on this device yet. Connect once to download it for offline use."
        onRetry={refetch}
      />
    );
  }

  const { registration: reg, timeline, boundary, computed } = data;
  /* With the work still on this phone, so a step done this morning reads as done. */
  const ver = withQueuedVerification(data.verification, queue, appId, undefined, undefined, saved ? dataUpdatedAt : 0);
  const unsent = pending.filter((item) => item.appId === appId).length;
  const completedSteps = ver?.completedSteps ?? [];
  const profileCompletion = Math.max(
    computed.profileCompletion ?? 0,
    ver !== data.verification ? Math.round((completedSteps.length / STEPS.length) * 100) : 0
  );
  const verificationStatus = ver && ver !== data.verification && ver.overallStatus !== 'in_progress'
    ? ver.overallStatus
    : computed.verificationStatus;

  const isLockedStatus = ['approved', 'submitted', 'verified'].includes(
    String(verificationStatus ?? '').trim().toLowerCase()
  );
  const canVerify = !isLockedStatus;

  return (
    <View className="flex-1 bg-bg">
      <Stack.Screen
        options={{
          headerShown: true,
          title: reg.farmName,
          headerStyle: { backgroundColor: '#0D7A3D' },
          headerTintColor: '#fff',
          headerTitleStyle: { fontFamily: FACE.bold, color: '#fff' },
          headerBackTitle: 'Back',
          headerLeft: () => <HeaderBackButton fallbackHref="/(tabs)/farms" />,
        }}
      />

      {/* Farm header */}
      <View className="bg-green-500 px-5 pb-5">
        <View className="flex-row items-center justify-between mb-2">
          <StatusBadge status={verificationStatus} />
          <Text className="text-white/70 text-xs font-mono">{reg.appId}</Text>
        </View>
        <Text className="text-white text-lg font-bold" accessibilityRole="header">{reg.farmName}</Text>
        <Text className="text-white/80 text-sm">{reg.farmLocation}</Text>

        <View className="mt-3">
          <View className="flex-row justify-between mb-1">
            <Text className="text-white/80 text-xs">Verification progress</Text>
            <Text className="text-white text-xs font-semibold">{profileCompletion}%</Text>
          </View>
          <View
            className="h-2 bg-white/20 rounded-full overflow-hidden"
            accessibilityRole="progressbar"
            accessibilityLabel="Verification progress"
            accessibilityValue={{ min: 0, max: 100, now: profileCompletion }}
          >
            <View
              className="h-full bg-white rounded-full"
              style={{ width: `${profileCompletion}%` }}
            />
          </View>
        </View>
      </View>

      {/* Tab bar */}
      <View className="flex-row bg-white border-b border-border" accessibilityRole="tablist">
        {(['overview', 'verification', 'timeline'] as const).map((tab) => (
          <TouchableOpacity
            key={tab}
            onPress={() => setActiveTab(tab)}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === tab }}
            className={`flex-1 py-3 items-center border-b-2 ${
              activeTab === tab ? 'border-green-500' : 'border-transparent'
            }`}
          >
            <Text className={`text-sm font-medium ${activeTab === tab ? 'text-green-500' : 'text-text-3'}`}>
              {TAB_LABELS[tab]}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView
        className="flex-1"
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor="#0D7A3D" />}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        {unsent > 0 && (
          <TouchableOpacity
            onPress={() => router.push('/(tabs)/tasks')}
            accessibilityRole="button"
            className="bg-yellow-50 rounded-xl p-3 mb-4"
          >
            <Text className="text-sm text-text">
              {unsent} {unsent === 1 ? 'entry' : 'entries'} on this phone waiting to be sent
            </Text>
          </TouchableOpacity>
        )}
        {!saved && (
          <View className="bg-yellow-50 rounded-xl p-3 mb-4">
            <Text className="text-sm text-text">
              Only the farm list entry is on this phone. The rest downloads when there is a network.
            </Text>
          </View>
        )}
        {/* ── Overview Tab ─────────────────────────────────────── */}
        {activeTab === 'overview' && (
          <View>
            {/* Farmer Info */}
            <Card className="mb-4">
              <View className="flex-row items-center mb-3">
                <View className="w-12 h-12 bg-green-50 rounded-full items-center justify-center mr-3">
                  <Text className="text-green-500 text-lg font-bold">
                    {reg.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}
                  </Text>
                </View>
                <View>
                  <Text className="font-bold text-text text-base">{reg.name}</Text>
                  <Text className="text-text-3 text-xs">{reg.phone}</Text>
                </View>
              </View>
              <Divider className="mb-2" />
              <InfoRow label="Email" value={reg.email} />
              <InfoRow label="Address" value={reg.address} />
              <InfoRow label="State" value={reg.state} />
              <InfoRow label="LGA" value={reg.lga} />
              <InfoRow label="ID type" value={reg.idType?.toUpperCase()} />
            </Card>

            {/* Farm Details */}
            <Card className="mb-4">
              <Text className="font-bold text-text mb-2" accessibilityRole="header">Farm details</Text>
              <Divider className="mb-2" />
              <InfoRow label="Farm name" value={reg.farmName} />
              <InfoRow label="Location" value={reg.farmLocation} />
              <InfoRow label="Size" value={reg.farmSize ? `${reg.farmSize} ${reg.farmUnit ?? ''}`.trim() : ''} />
              <InfoRow label="Farmer type" value={reg.farmerType} />
              <InfoRow label="Farm type" value={reg.farmType.join(', ')} />
              <InfoRow label="Payment" value={statusLabel(reg.paymentStatus ?? '')} />
              {/* `!= null`: a latitude of 0 is on the equator, not missing. */}
              {ver?.gps?.centerLat != null && ver.gps.centerLng != null && (
                <InfoRow label="GPS" value={formatCoordinates(ver.gps.centerLat, ver.gps.centerLng)} />
              )}
              {/* `!= null`, not truthiness: an area of zero is a measurement
                  and `{0 && …}` renders a bare 0, which throws outside <Text>. */}
              {boundary?.areaHectares != null && (
                <InfoRow label="Measured area" value={`${boundary.areaHectares} ha`} />
              )}
            </Card>

            {/* Boundary summary */}
            {boundary && (
              <Card className="mb-4">
                <Text className="font-bold text-text mb-2" accessibilityRole="header">Boundary walk</Text>
                <Divider className="mb-2" />
                <InfoRow label="Points" value={String(boundary.pointCount)} />
                {boundary.areaHectares != null && <InfoRow label="Area" value={`${boundary.areaHectares} ha`} />}
                {/* An area alone cannot say whether a shape is a farm. A hectare
                    is a hectare whether it is a square or a sliver, and an
                    eleven-metre perimeter around four declared hectares is the
                    plainest statement possible that something is wrong. */}
                {boundary.perimeterMetres != null && (
                  <InfoRow label="Perimeter" value={`${Math.round(boundary.perimeterMetres)} m`} />
                )}
                {boundary.areaDiscrepancyPct != null && (
                  <InfoRow
                    label="Discrepancy"
                    value={`${boundary.areaDiscrepancyPct.toFixed(1)}%`}
                    style={{ color: Math.abs(boundary.areaDiscrepancyPct) > 20 ? '#C62828' : undefined }}
                  />
                )}

                {/*
                  WHY THIS IS ON THIS SCREEN AND NOT ONLY THE WALK SCREEN.
                  This is what a reviewer reads when they approve a visit —
                  days later, off the farm, unable to walk it again. Every
                  walk on record encloses two to thirty-eight square metres
                  against farms declared in hectares, and an area printed to
                  four decimal places reads as a survey. The verdict has to
                  sit next to the number it disqualifies.
                */}
                {boundary.walkRejection && (
                  <View className="bg-yellow-50 rounded-xl p-3 mt-2">
                    <Text className="text-yellow-700 font-semibold text-xs">
                      ⚠️ This walk does not measure the farm
                    </Text>
                    <Text className="text-text text-xs mt-1">{boundary.walkRejection}</Text>
                  </View>
                )}
              </Card>
            )}

            {/* Units summary card */}
            {data.computed.totalSites > 0 ? (
              <TouchableOpacity accessibilityRole="button"
                onPress={() => router.push(`/sites/${appId}`)}
                activeOpacity={0.8}
              >
                <Card className="mb-4 border border-green-100 bg-green-50">
                  <View className="flex-row items-center justify-between mb-2">
                    <Text className="font-bold text-green-500">Farm sites</Text>
                    <Text className="text-xs text-green-500 font-medium">Manage →</Text>
                  </View>
                  <Text className="text-text-3 text-sm mb-2">
                    {data.computed.verifiedSites} of {data.computed.totalSites} sites verified
                  </Text>
                  <ProgressBar value={data.computed.verifiedSites} max={data.computed.totalSites} />
                </Card>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity accessibilityRole="button"
                onPress={() => router.push(`/sites/${appId}`)}
                activeOpacity={0.8}
              >
                <Card className="mb-4 border-2 border-dashed border-green-200 bg-green-50 items-center py-5">
                  <Text className="font-semibold text-green-500">Add farm sites</Text>
                  <Text className="text-xs text-text-3 mt-0.5 text-center">
                    Ponds, plots or pens, each with its own location
                  </Text>
                </Card>
              </TouchableOpacity>
            )}

            {/* Action buttons */}
            <View className="flex-row gap-3 mb-4">
              <TouchableOpacity accessibilityRole="button"
                onPress={() => router.push(`/sites/${appId}`)}
                className="flex-1 bg-green-500 rounded-2xl p-4 items-center"
                activeOpacity={0.85}
              >
                <Text className="text-white font-bold text-sm">Manage sites</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button"
                onPress={() => router.push(`/inspection/${appId}`)}
                className="bg-green-50 border border-green-100 rounded-2xl p-4 items-center"
                activeOpacity={0.85}
                style={{ minWidth: 90 }}
              >
                <Text className="text-green-500 font-bold text-sm">Inspect</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button"
                onPress={() => router.push(`/incident/${appId}`)}
                className="bg-red-50 border border-red-100 rounded-2xl p-4 items-center"
                activeOpacity={0.85}
                style={{ minWidth: 90 }}
              >
                <Text className="text-red-500 font-bold text-sm">Report incident</Text>
              </TouchableOpacity>
            </View>

            {computed.verificationStatus === 'approved' && (
              <Card className="mb-4 bg-green-50 border border-green-100">
                <Text className="text-green-500 font-bold text-center">Verification approved</Text>
                {ver?.approvedAt && (
                  <Text className="text-text-3 text-xs text-center mt-1">
                    {new Date(ver.approvedAt).toLocaleString()}
                  </Text>
                )}
              </Card>
            )}
          </View>
        )}

        {/* ── Verification Tab ──────────────────────────────────── */}
        {activeTab === 'verification' && (
          <View>
            <Card className="mb-4">
              <Text className="font-bold text-text mb-1" accessibilityRole="header">Verification</Text>
              <VerificationProgress completedSteps={completedSteps} />
            </Card>

            {ver?.identity && (
              <Card className="mb-4">
                <Text className="font-bold text-text mb-2">Identity</Text>
                <Divider className="mb-2" />
                <InfoRow label="Status" value={statusLabel(ver.identity.status ?? '')} />
                {ver.identity.confidence !== null && (
                  <InfoRow label="Match confidence" value={`${ver.identity.confidence}%`} />
                )}
                {ver.identity.mismatchReason && (
                  <InfoRow label="Mismatch reason" value={ver.identity.mismatchReason} />
                )}
              </Card>
            )}

            {ver?.landOwnership?.ownershipType && (
              <Card className="mb-4">
                <Text className="font-bold text-text mb-2" accessibilityRole="header">Land ownership</Text>
                <Divider className="mb-2" />
                <InfoRow label="Type" value={ver.landOwnership.ownershipType} />
                <InfoRow label="Document reference" value={ver.landOwnership.docRef ?? ''} />
                <InfoRow
                  label="Active dispute"
                  value={ver.landOwnership.activeDispute ? 'Yes' : 'No'}
                  style={ver.landOwnership.activeDispute ? { color: '#C62828' } : undefined}
                />
              </Card>
            )}

            {/*
              A coordinator arriving at a farm another coordinator has
              already been to could see that a step was complete and
              nothing about who completed it. Sent to re-verify, they had
              no way to tell their own earlier visit from somebody
              else's — and no way to question a sign-off that never
              happened.
            */}
            <Card className="mb-4">
              <Text className="font-bold text-text mb-2">Who verified this</Text>
              <Divider className="mb-2" />
              {/*
                "You" where it was this coordinator's own work — the
                question they are actually asking when they open a farm
                that is already verified. Falls back to the name, then to
                the bare id, then to saying nobody is assigned: each rung
                down is less useful and none of them is a blank.
              */}
              <InfoRow
                label="Coordinator"
                value={
                  computed.assignedCoordinator && computed.assignedCoordinator === myCoordinatorId
                    ? 'You'
                    : computed.assignedCoordinatorName
                      ?? computed.assignedCoordinator
                      ?? 'Not assigned'
                }
              />
              <InfoRow
                label="Submitted"
                value={ver?.submittedAt ? new Date(ver.submittedAt).toLocaleString() : 'Not submitted'}
              />
              <InfoRow
                label="Approved"
                value={ver?.approvedAt ? new Date(ver.approvedAt).toLocaleString() : 'Not approved'}
              />
              {data.boundary?.verifiedAt && (
                <InfoRow
                  label="Boundary walked"
                  value={new Date(data.boundary.verifiedAt).toLocaleString()}
                />
              )}
              <InfoRow label="Last visit" value={computed.lastVisit ? new Date(computed.lastVisit).toLocaleString() : 'No visit recorded'} />
            </Card>

            {/*
              The captures themselves. The platform has always sent these
              and no screen ever showed them — see EvidenceGallery.
            */}
            <EvidenceGallery photos={data.photos ?? []} documents={data.documents ?? []} />

            <TouchableOpacity
              onPress={() => {
                if (canVerify) {
                  router.push(`/verification/${appId}`);
                  return;
                }

                Alert.alert('Already submitted', 'This verification has been submitted. It can’t be changed while it is being reviewed.');
              }}
              className={`rounded-2xl p-4 items-center ${canVerify ? 'bg-green-500' : 'bg-gray-100'}`}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canVerify }}
            >
              <Text className={`font-bold text-base ${canVerify ? 'text-white' : 'text-text-2'}`}>
                {!canVerify
                  ? 'Submitted · waiting for review'
                  : completedSteps.length === 0
                    ? 'Start verification'
                    : `Continue verification (${completedSteps.length} of ${STEPS.length} done)`}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── Timeline Tab ──────────────────────────────────────── */}
        {activeTab === 'timeline' && (
          <Card>
            {timeline.length === 0 ? (
              <Text className="text-text-3 text-center py-6">No events yet.</Text>
            ) : (
              timeline.map((event) => <TimelineItem key={event._id} event={event} />)
            )}
          </Card>
        )}
      </ScrollView>
    </View>
  );
}
