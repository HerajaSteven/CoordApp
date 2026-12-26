import React, { useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { Text, FACE } from '@/components/ui/typography';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Button, Input, Card, HeaderBackButton } from '@/components/ui';
import { getErrorMessage } from '@/utils/errors';
import { useOfflineStore } from '@/store/offline.store';

const INCIDENT_TYPES = [
  'Crop disease',
  'Pest infestation',
  'Weather damage',
  'Land dispute',
  'Security threat',
  'Other',
] as const;

const SEVERITIES = [
  { value: 'low', label: 'Low', color: '#5B6778', bg: '#F5F7FA' },
  { value: 'medium', label: 'Medium', color: '#8A6100', bg: '#FEF9E7' },
  { value: 'high_critical', label: 'High / Critical', color: '#C62828', bg: '#FEF2F2' },
] as const;

type Severity = 'low' | 'medium' | 'high_critical';

export default function IncidentReportScreen() {
  const { appId } = useLocalSearchParams<{ appId: string }>();
  const router = useRouter();
  const enqueue = useOfflineStore((s) => s.enqueue);

  const [incidentType, setIncidentType] = useState('');
  const [severity, setSeverity] = useState<Severity>('low');
  const [description, setDescription] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!incidentType) {
      Alert.alert('Required', 'Please select an incident type.');
      return;
    }
    if (description.trim().length < 10) {
      Alert.alert('Required', 'Describe the incident in at least 10 characters.');
      return;
    }

    setLoading(true);
    try {
      enqueue('incidents', appId, {
        incidentType,
        severity,
        incidentDateTime: new Date().toISOString(),
        description: description.trim(),
        actionTaken: actionTaken.trim() || undefined,
      });

      const isHighCritical = severity === 'high_critical';
      Alert.alert(
        'Saved on this device',
        isHighCritical
          ? 'It goes to your supervisor as soon as the phone has a network.'
          : 'It sends as soon as the phone has a network.',
        [{ text: 'OK', onPress: () => router.back() }]
      );
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View className="flex-1 bg-bg">
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Report incident',
          headerStyle: { backgroundColor: '#0D7A3D' },
          headerTintColor: '#fff',
          headerTitleStyle: { fontFamily: FACE.bold, color: '#fff' },
          headerLeft: () => <HeaderBackButton fallbackHref={`/farm/${appId}`} />,
        }}
      />

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* Incident Type */}
        <Card className="mb-4">
          <Text className="font-bold text-text mb-3" accessibilityRole="header">What happened? *</Text>
          {INCIDENT_TYPES.map((type) => (
            <TouchableOpacity
              key={type}
              onPress={() => setIncidentType(type)}
              accessibilityRole="radio"
              accessibilityState={{ checked: incidentType === type }}
              className="flex-row items-center py-3 border-b border-border min-h-[48px]"
            >
              <View
                className={`w-5 h-5 rounded-full border-2 mr-3 items-center justify-center ${
                  incidentType === type ? 'border-green-500' : 'border-border'
                }`}
              >
                {incidentType === type && (
                  <View className="w-2.5 h-2.5 bg-green-500 rounded-full" />
                )}
              </View>
              <Text className="text-sm text-text">{type}</Text>
            </TouchableOpacity>
          ))}
        </Card>

        {/* Severity */}
        <Card className="mb-4">
          <Text className="font-bold text-text mb-3" accessibilityRole="header">How serious? *</Text>
          <View className="flex-row gap-2">
            {SEVERITIES.map((s) => (
              <TouchableOpacity
                key={s.value}
                onPress={() => setSeverity(s.value)}
                accessibilityRole="radio"
                accessibilityLabel={`Severity ${s.label}`}
                accessibilityState={{ checked: severity === s.value }}
                className="flex-1 py-3 rounded-xl items-center border-2 min-h-[48px] justify-center"
                style={{
                  borderColor: severity === s.value ? s.color : '#E8EDF3',
                  backgroundColor: severity === s.value ? s.bg : '#fff',
                }}
              >
                <Text
                  className="text-xs font-semibold"
                  style={{ color: severity === s.value ? s.color : '#5B6778' }}
                >
                  {s.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {severity === 'high_critical' && (
            <View className="mt-3 bg-red-50 rounded-xl p-3">
              <Text className="text-red-500 text-xs font-medium">
                Sent to your supervisor as soon as it syncs.
              </Text>
            </View>
          )}
        </Card>

        {/* Description */}
        <Card className="mb-4">
          <Input
            label="Description *"
            placeholder="What you saw, where on the farm, and when"
            value={description}
            onChangeText={setDescription}
            multiline
            numberOfLines={5}
            textAlignVertical="top"
            style={{ minHeight: 100 }}
          />
          {/* The minimum, counted down — "23 chars" said nothing about what was needed. */}
          <Text className="text-xs text-text-3 mt-1 text-right">
            {description.trim().length < 10 ? `${10 - description.trim().length} more characters needed` : `${description.length} characters`}
          </Text>
        </Card>

        {/* Action taken */}
        <Card className="mb-6">
          <Input
            label="Action already taken (optional)"
            placeholder="What has been done about it so far"
            value={actionTaken}
            onChangeText={setActionTaken}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
          />
        </Card>

        <Button
          label="Save incident report"
          onPress={submit}
          loading={loading}
          disabled={!incidentType || description.trim().length < 10}
          fullWidth
          variant={severity === 'high_critical' ? 'danger' : 'primary'}
        />
      </ScrollView>
    </View>
  );
}
