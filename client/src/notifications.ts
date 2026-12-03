import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { ReminderItem } from './types';

export async function triggerDeviceReminders(reminders: ReminderItem[]): Promise<{
  supported: boolean;
  dispatched: number;
  message: string;
}> {
  const urgent = reminders.filter(
    (r) => (r.category === 'OVERDUE' || r.category === 'DUE_TODAY') && r.log_status !== 'DISMISSED'
  );

  // 1. Native Android / Capacitor Local Notifications
  if (Capacitor.isNativePlatform()) {
    const perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') {
      return {
        supported: true,
        dispatched: 0,
        message: 'Android notification permission was denied in device settings.',
      };
    }

    const items = (urgent.length > 0 ? urgent.slice(0, 5) : reminders.slice(0, 3)).map((r, idx) => ({
      id: 1000 + idx,
      title: r.title,
      body: r.message,
      schedule: { at: new Date(Date.now() + (idx + 1) * 800) },
    }));

    if (items.length === 0) {
      await LocalNotifications.schedule({
        notifications: [
          {
            id: 999,
            title: 'LendFlow Reminders Active',
            body: 'All active loans are up to date — zero overdue balances!',
            schedule: { at: new Date(Date.now() + 600) },
          },
        ],
      });
      return { supported: true, dispatched: 1, message: 'Sent confirmation alert on Android.' };
    }

    await LocalNotifications.schedule({ notifications: items });
    return {
      supported: true,
      dispatched: items.length,
      message: `Scheduled ${items.length} native Android reminder notification(s).`,
    };
  }

  // 2. Web / Installed Android PWA Notifications
  if (typeof window !== 'undefined' && 'Notification' in window) {
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
    }
    if (perm !== 'granted') {
      return {
        supported: true,
        dispatched: 0,
        message: 'Browser notification permission is blocked. In-app notification center remains active.',
      };
    }

    const targets = urgent.length > 0 ? urgent.slice(0, 3) : reminders.slice(0, 1);
    if (targets.length === 0) {
      new Notification('LendFlow — All Clear', {
        body: 'No overdue or due-today loan payments right now.',
        icon: '/icon.svg',
      });
      return { supported: true, dispatched: 1, message: 'Sent browser notification.' };
    }

    for (const r of targets) {
      new Notification(r.title, {
        body: r.message,
        icon: '/icon.svg',
      });
    }
    return {
      supported: true,
      dispatched: targets.length,
      message: `Sent ${targets.length} device reminder notification(s).`,
    };
  }

  return {
    supported: false,
    dispatched: 0,
    message: 'System notifications unavailable in this environment; using in-app notification center.',
  };
}
