import React from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  Alert,
  Switch,
  PixelRatio,
  useWindowDimensions,
} from 'react-native';
import Constants from 'expo-constants';
import { ArrowsClockwise, Camera, Info, MapPin, Ruler } from 'phosphor-react-native';
import { Text } from '@/components/ui/typography';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/auth.store';
import { useMyQueue } from '@/store/offline.store';
import { useSettingsStore } from '@/store/settings.store';
import { Card, InfoRow, Divider, Button, statusLabel } from '@/components/ui';
import { HerajaMark } from '@/components/ui/HerajaMark';

function SettingRow({ icon, label, onPress, danger = false, right }: {
  icon: React.ReactNode;
  label: string;
  onPress?: () => void;
  danger?: boolean;
  right?: React.ReactNode;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      className="flex-row items-center py-3.5"
      activeOpacity={onPress ? 0.7 : 1}
      disabled={!onPress && !right}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      <View className="w-8 items-center">{icon}</View>
      <Text className={`flex-1 text-sm font-medium ml-2 ${danger ? 'text-red-500' : 'text-text'}`}>
        {label}
      </Text>
      {right ?? (onPress && <Text className="text-text-3">›</Text>)}
    </TouchableOpacity>
  );
}

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  /* What this handset says its screen is — see the Screen row below. */
  const window = useWindowDimensions();
  const router = useRouter();
  const coordinator = useAuthStore((s) => s.coordinator);
  const logout = useAuthStore((s) => s.logout);
  const { pending } = useMyQueue();
  /* From the build, not a literal that said 1.0.0 whatever was installed. */
  const version = Constants.expoConfig?.version ?? '—';
  const superAdminManualCoordinatesEnabled = useSettingsStore((s) => s.superAdminManualCoordinatesEnabled);
  const setSuperAdminManualCoordinatesEnabled = useSettingsStore((s) => s.setSuperAdminManualCoordinatesEnabled);
  const superAdminGalleryEvidenceEnabled = useSettingsStore((s) => s.superAdminGalleryEvidenceEnabled);
  const setSuperAdminGalleryEvidenceEnabled = useSettingsStore((s) => s.setSuperAdminGalleryEvidenceEnabled);
  const isSuperAdmin = coordinator?.role === 'SuperAdmin';

  /*
    SAY WHAT STAYS BEHIND. Signing out keeps unsent work on the phone and
    sends it when this coordinator signs in again — never under anyone
    else's account. Somebody handing the phone over needs to know that
    their work has not gone yet.
  */
  const handleLogout = () => {
    const waiting = pending.length;
    Alert.alert(
      'Sign out?',
      waiting
        ? `${waiting} item${waiting === 1 ? ' has' : 's have'} not been sent yet. ${waiting === 1 ? 'It stays' : 'They stay'} on this phone and ${waiting === 1 ? 'sends' : 'send'} when you sign in again, which needs a network. Sync first if you can.`
        : 'You will need your password and a network to sign in again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: async () => {
            await logout();
            router.replace('/(auth)/login');
          },
        },
      ]
    );
  };

  return (
    <ScrollView className="flex-1 bg-bg">
      {/* Header */}
      <View className="bg-green-500 pb-8 px-5 items-center" style={{ paddingTop: insets.top + 16 }}>
        <View className="w-20 h-20 bg-white/20 rounded-full items-center justify-center mb-3" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text className="text-white text-3xl font-bold">
            {coordinator?.name?.split(' ').map((n) => n[0]).join('').slice(0, 2) ?? 'FC'}
          </Text>
        </View>
        <Text className="text-white text-xl font-bold" accessibilityRole="header">{coordinator?.name}</Text>
        <Text className="text-white/80 text-sm mt-0.5">{coordinator?.coordinatorId}</Text>
        <View className="bg-white/20 rounded-full px-3 py-1 mt-2">
          <Text className="text-white text-xs font-medium">{coordinator?.role}</Text>
        </View>
      </View>

      <View className="px-5 -mt-4">
        {/* Coordinator details */}
        <Card className="mb-4">
          <Text className="font-bold text-text mb-3" accessibilityRole="header">Your details</Text>
          <InfoRow label="Email" value={coordinator?.email ?? ''} />
          <InfoRow label="Phone" value={coordinator?.phone ?? ''} />
          <InfoRow label="State" value={coordinator?.state ?? ''} />
          <InfoRow label="LGA" value={coordinator?.lga ?? ''} />
          <InfoRow label="Organization" value={coordinator?.organizationSlug ?? ''} />
          <InfoRow label="Status" value={statusLabel(coordinator?.status ?? '')} />
        </Card>

        {/* App settings */}
        <Card className="mb-4">
          <Text className="font-bold text-text mb-2" accessibilityRole="header">Settings</Text>
          <Divider className="mb-2" />
          {isSuperAdmin && (
            <>
              <SettingRow
                icon={<MapPin size={20} weight="fill" color="#6b7280" />}
                label="Default to manual coordinate entry"
                right={
                  <Switch
                    value={superAdminManualCoordinatesEnabled}
                    accessibilityLabel="Default to manual coordinate entry"
                    onValueChange={setSuperAdminManualCoordinatesEnabled}
                    trackColor={{ false: '#D1D5DB', true: '#86EFAC' }}
                    thumbColor={superAdminManualCoordinatesEnabled ? '#0D7A3D' : '#F3F4F6'}
                  />
                }
              />
              <Text className="text-xs text-text-3 mb-2 ml-10">
                Type coordinates instead of capturing live GPS. Switch off to go back to GPS.
              </Text>
              <Divider />
              <SettingRow
                icon={<Camera size={20} weight="fill" color="#6b7280" />}
                label="Use gallery upload for verification photos"
                right={
                  <Switch
                    value={superAdminGalleryEvidenceEnabled}
                    accessibilityLabel="Use gallery upload for verification photos"
                    onValueChange={setSuperAdminGalleryEvidenceEnabled}
                    trackColor={{ false: '#D1D5DB', true: '#86EFAC' }}
                    thumbColor={superAdminGalleryEvidenceEnabled ? '#0D7A3D' : '#F3F4F6'}
                  />
                }
              />
              <Text className="text-xs text-text-3 mb-2 ml-10">
                Photo steps open the gallery instead of the camera.
              </Text>
              <Divider />
            </>
          )}
          {/*
            A reading rather than a button. Syncing is automatic, so offering
            to do it by hand implies it would not happen otherwise.
          */}
          <SettingRow
            icon={<ArrowsClockwise size={20} weight="fill" color="#6b7280" />}
            label="Unsent work"
            onPress={() => router.push('/(tabs)/tasks')}
            right={
              <Text className="text-text-3 text-sm">
                {pending.length === 0 ? 'None' : `${pending.length} waiting`}
              </Text>
            }
          />
          <Divider />
          <SettingRow icon={<Info size={20} weight="fill" color="#6b7280" />} label="App version" right={<Text className="text-text-3 text-sm">{version}</Text>} />
          <Divider />
          {/*
            "The app looks zoomed out" is a report nobody can act on from a
            desk: it could be the type scale, the OS display size, or a
            handset reporting a width no phone should. These are the three
            numbers that tell them apart.

            `dp` is the width the layout is drawn into — a phone is around
            360-430, and anything much above that renders a phone design
            with room to spare, which reads as zoomed out. `scale` is the
            device's pixel density, `font` the reader's own text setting.

            Kept in the app rather than in a debug build, because the
            person who can read it is a coordinator in a field, and asking
            them to install a second app to answer a support question is
            not a plan.
          */}
          <SettingRow
            icon={<Ruler size={20} weight="fill" color="#6b7280" />}
            label="Screen"
            right={
              <Text className="text-text-3 text-sm">
                {Math.round(window.width)}×{Math.round(window.height)} dp · {PixelRatio.get()}x ·
                font {PixelRatio.getFontScale().toFixed(2)}
              </Text>
            }
          />
          {/*
            "Clear Cache" was here and did nothing: its Clear button had an
            empty handler. Gone rather than wired up — the cache is what
            lets this app work with no signal, and clearing it in a field
            would leave a coordinator with no farms to open.
          */}
        </Card>

        {/* Logout */}
        <Button
          label="Sign out"
          onPress={handleLogout}
          variant="danger"
          fullWidth
        />

        {/* The platform this runs on, where somebody goes looking for it. */}
        <View className="mt-8 mb-10">
          <HerajaMark width={78} caption="Powered by Heraja" />
        </View>
      </View>
    </ScrollView>
  );
}
