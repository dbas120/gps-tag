import { AppState, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as Speech from 'expo-speech';
import { doc, setDoc } from 'firebase/firestore';
import { create } from 'zustand';
import type { GameNotice } from '@gpstag/core';
import { extra } from './env';
import { firebase } from './firebase';
import { useProfile } from './profile';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

interface ToastStore {
  items: GameNotice[];
  push(n: GameNotice): void;
  dismiss(id: string): void;
}

export const useToasts = create<ToastStore>((set, get) => ({
  items: [],
  push(n) {
    set({ items: [...get().items.slice(-2), n] });
    setTimeout(() => get().dismiss(n.id), n.level === 'danger' ? 6000 : 4000);
  },
  dismiss(id) {
    set({ items: get().items.filter((i) => i.id !== id) });
  },
}));

/**
 * Every game notice is shown as a small banner, and — so nobody has to stare at their phone
 * while running — can be spoken aloud and felt as a vibration. Backgrounded phones get a local
 * notification instead (works offline).
 */
export function presentNotice(n: GameNotice) {
  const p = useProfile.getState();
  useToasts.getState().push(n);
  if (p.haptics && n.vibrate !== 'none') {
    if (n.vibrate === 'heavy') {
      void Haptics.notificationAsync(
        n.level === 'danger' ? Haptics.NotificationFeedbackType.Error : n.level === 'success' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
      );
    } else void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }
  if (p.voiceAlerts && n.speak) {
    Speech.speak(n.text.replace(/—/g, ','), { rate: 1.05 });
  }
  if (AppState.currentState !== 'active' && (n.speak || n.level === 'danger')) {
    void Notifications.scheduleNotificationAsync({ content: { title: 'GPS Tag', body: n.text, sound: n.level === 'danger' }, trigger: null });
  }
}

export async function setupNotifications(uid: string | null) {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Game alerts',
        importance: AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 150, 250],
      });
    }
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted || !uid) return;
    const f = firebase();
    if (!f || !extra.eas?.projectId) return;
    const token = await Notifications.getExpoPushTokenAsync({ projectId: extra.eas.projectId });
    await setDoc(doc(f.db, 'users', uid), { expoPushToken: token.data, updatedAt: Date.now() }, { merge: true });
  } catch {
    /* push is optional (needs internet + EAS project) */
  }
}
