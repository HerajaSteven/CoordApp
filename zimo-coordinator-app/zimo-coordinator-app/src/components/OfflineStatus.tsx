import React from 'react';
import { TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from '@/components/ui/typography';
import { useAuthStore } from '@/store/auth.store';
import { useOfflineCopy } from '@/store/offlineBootstrap';

/** Asks for a new sign-in, without taking away the work. */
export function SignInAgain() {
  const router = useRouter();
  const sessionExpired = useAuthStore((s) => s.sessionExpired);
  if (!sessionExpired) return null;

  return (
    <TouchableOpacity
      onPress={() => router.push('/(auth)/login')}
      accessibilityRole="button"
      className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 mb-4"
    >
      <Text className="text-sm font-semibold text-text">Sign in again to send your work</Text>
      <Text className="text-xs text-text-2 mt-0.5">Your farms and saved work stay on this phone.</Text>
    </TouchableOpacity>
  );
}

/** How much of the caseload can be opened with no signal. */
export function SavedFarms() {
  const { copy, downloading } = useOfflineCopy();
  if (copy.farms.length === 0) return null;

  const dates = copy.farms.map((id) => copy.savedAt[id] ?? 0);
  const saved = dates.filter((at) => at > 0).length;

  return (
    <View className="mb-3" accessibilityLiveRegion="polite">
      <Text className="text-sm text-text">
        {saved} of {copy.assigned} farm{copy.assigned === 1 ? '' : 's'} ready for offline work
      </Text>
      <Text className="text-xs text-text-3 mt-0.5">
        {downloading
          ? 'Downloading…'
          : saved < copy.farms.length
            ? 'The rest download when there is a network.'
            : `Farm list updated ${new Date(copy.listsAt || Math.max(...dates)).toLocaleString()}`}
      </Text>
    </View>
  );
}
