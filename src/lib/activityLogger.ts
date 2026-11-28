import { collection, addDoc, updateDoc, doc, deleteDoc, writeBatch, db } from "./firebase";
import { ActivityAction, ActivityNotification } from "../types";
import { 
  saveActivityNotificationToSupabase, 
  deleteActivityNotificationFromSupabase,
  markNotificationReadInSupabase,
  clearAllNotificationsInSupabase 
} from "./supabaseDb";
import { isSupabaseConfigured } from "./supabase";

// In-memory debounce cache to prevent duplicate activity logging within a window
const recentActionCache: Record<string, number> = {};

/**
 * Checks if a user is the Super Admin.
 * Super Admin activity requires NO notification creation.
 */
export function isSuperAdminUser(userRole?: string, userEmail?: string): boolean {
  if (!userRole && !userEmail) return false;
  const role = (userRole || "").toLowerCase().trim();
  const email = (userEmail || "").toLowerCase().trim();
  return (
    role === "admin" ||
    role === "superadmin" ||
    role === "super_admin" ||
    role === "super admin" ||
    role === "super administrator" ||
    role === "administrator" ||
    email === "joydutta398878@gmail.com" ||
    email === "modern@admin.com"
  );
}

/**
 * Checks if a user has a Manager role (either built-in "manager" or custom role named with "manager").
 * Managers can see all financial amounts (salaries, advances, totals, balances) across the app,
 * without gaining Super Admin delete or admin-only system permissions.
 */
export function isManagerRole(userRole?: string, matchedRoleName?: string): boolean {
  const managerPattern = /(?:^|[\s_-])manager(?:$|[\s_-])/i;
  const roleStr = (userRole || "").trim();
  const customNameStr = (matchedRoleName || "").trim();
  return managerPattern.test(roleStr) || managerPattern.test(customNameStr);
}

/**
 * Checks whether a user is allowed to see all sensitive financial amounts
 * (employee salaries, advances, remaining dues, payroll totals, cash/bank balances, and dashboard metrics).
 */
export function canViewAllAmounts(
  userRole?: string,
  userEmail?: string,
  matchedRoleName?: string
): boolean {
  return isSuperAdminUser(userRole, userEmail) || isManagerRole(userRole, matchedRoleName);
}

export interface LogActivityParams {
  userId?: string;
  userName?: string;
  userEmail?: string;
  userRole?: string;
  userPhoto?: string;
  menuId: string;
  menuLabel: string;
  action: ActivityAction;
  title: string;
  note: string;
  metadata?: Record<string, any>;
}

/**
 * Logs user activity directly for Super Admin review.
 * RULES:
 * 1. When Super Admin is using the system, NO notifications are generated.
 * 2. When other users (non-admin) use the system, a single consolidated notification
 *    is recorded in Supabase which can be checked later by the Super Admin in the notification center.
 */
export async function logUserActivity(params: LogActivityParams): Promise<string | null> {
  try {
    const {
      userId = "system",
      userName = "User",
      userEmail = "anonymous@system.local",
      userRole = "user",
      userPhoto,
      menuId,
      menuLabel,
      action,
      title,
      note,
      metadata = {}
    } = params;

    // RULE 1: Super Admin actions do NOT need any notifications
    if (isSuperAdminUser(userRole, userEmail)) {
      return null;
    }

    // RULE 2: Passive page views or menu switches do not generate notifications
    if (action === "view") {
      return null;
    }

    // RULE 3: Debounce & deduplicate actions from the same non-admin user within 20 seconds
    // to ensure a single clean notification is recorded instead of multiple duplicate alerts
    const debounceKey = `${userId}_${action}_${menuId}`;
    const now = Date.now();
    const lastLogged = recentActionCache[debounceKey] || 0;
    if (now - lastLogged < 20000) {
      return null;
    }
    recentActionCache[debounceKey] = now;

    const newNotification: Omit<ActivityNotification, "id"> = {
      userId,
      userName: userName || userEmail.split("@")[0] || "User",
      userEmail,
      userRole,
      userPhoto: userPhoto || undefined,
      menuId,
      menuLabel,
      action,
      title,
      note,
      metadata,
      timestamp: new Date().toISOString(),
      readBy: [],
      createdAt: new Date().toISOString()
    };

    let docId = "sb-" + Date.now();

    // 1. Write directly to Supabase activity_notifications
    try {
      const sbResult = await saveActivityNotificationToSupabase(newNotification);
      if (sbResult.id) {
        docId = sbResult.id;
      }
    } catch (err) {
      console.warn("Could not save activity notification to Supabase:", err);
    }

    // 2. Dispatch custom browser event for instant local reactive updates
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("activity-notification-created", {
          detail: { id: docId, ...newNotification }
        })
      );
    }

    // 3. Fallback write to Firestore if available (ignore quota errors)
    try {
      const cleanedData: Record<string, any> = {};
      for (const [key, value] of Object.entries(newNotification)) {
        if (value !== undefined) {
          cleanedData[key] = value;
        }
      }
      addDoc(collection(db, "activityNotifications"), cleanedData).catch(() => {});
    } catch {}

    return docId;
  } catch (error) {
    console.warn("Could not record activity notification:", error);
    return null;
  }
}

/**
 * Web Audio API gentle chime sound for real-time notifications
 */
export function playNotificationChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    // Pleasant dual-tone chime
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08); // A5

    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.3);
  } catch (e) {
    // Audio autoplay might be restricted by browser policy before first interaction
  }
}

/**
 * Mark a single notification as read by the admin user (in Supabase & Firestore)
 */
export async function markNotificationAsRead(notificationId: string, adminUserId: string) {
  try {
    await markNotificationReadInSupabase(notificationId, adminUserId);
  } catch (e) {
    console.warn("Error marking notification as read in Supabase:", e);
  }

  try {
    const notifRef = doc(db, "activityNotifications", notificationId);
    await updateDoc(notifRef, {
      readBy: [adminUserId]
    });
  } catch {}
}

/**
 * Mark all visible unread notifications as read by admin
 */
export async function markAllNotificationsAsRead(notifications: ActivityNotification[], adminUserId: string) {
  try {
    for (const n of notifications) {
      if (n.id) {
        await markNotificationReadInSupabase(n.id, adminUserId);
      }
    }
  } catch (e) {
    console.warn("Error marking all notifications as read in Supabase:", e);
  }

  try {
    const unreadList = notifications.filter(n => !n.readBy || !n.readBy.includes(adminUserId));
    if (unreadList.length === 0) return;

    const batch = writeBatch(db);
    unreadList.forEach(n => {
      if (n.id) {
        const notifRef = doc(db, "activityNotifications", n.id);
        const currentRead = Array.isArray(n.readBy) ? n.readBy : [];
        batch.update(notifRef, {
          readBy: [...new Set([...currentRead, adminUserId])]
        });
      }
    });
    await batch.commit();
  } catch {}
}

/**
 * Clear/delete a specific activity notification
 */
export async function deleteActivityNotification(notificationId: string) {
  try {
    await deleteActivityNotificationFromSupabase(notificationId);
  } catch (e) {
    console.warn("Error deleting notification from Supabase:", e);
  }

  try {
    await deleteDoc(doc(db, "activityNotifications", notificationId));
  } catch {}
}

/**
 * Clear/delete all notifications (Admin only)
 */
export async function clearAllActivityNotifications(notifications: ActivityNotification[]) {
  try {
    await clearAllNotificationsInSupabase();
  } catch (e) {
    console.warn("Error clearing notifications from Supabase:", e);
  }

  try {
    const batch = writeBatch(db);
    notifications.forEach(n => {
      if (n.id) {
        batch.delete(doc(db, "activityNotifications", n.id));
      }
    });
    await batch.commit();
  } catch {}
}
