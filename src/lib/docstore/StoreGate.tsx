import { useEffect, useState, type ReactNode } from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { auth } from "@/src/lib/firebase";
import { getStoreStatus, startFirestoreTransfer } from "./firestore";
import Login from "@/src/components/Login";

let lastAutoStart = 0;

type Status = {
  migrated: boolean;
  docCount: number;
  migration?: { state: "running" | "done" | "error"; current?: string; counts?: Record<string, number>; message?: string; code?: string } | null;
};

/**
 * Shows the app once the server database holds the data. Until the one-time
 * copy from Firestore has run, signed-in staff see a screen to start it.
 */
export default function StoreGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [failingSince, setFailingSince] = useState<number | null>(null);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await getStoreStatus();
        if (stop) return;
        setStatus(s);
        setLoadError("");
        setFailingSince(null);
        if (!s.migrated) timer = setTimeout(tick, s.migration?.state === "running" ? 1500 : 8000);
      } catch (e: any) {
        if (stop) return;
        setLoadError(e?.message || "Cannot reach the server.");
        setFailingSince((t) => t ?? Date.now());
        timer = setTimeout(tick, 3000);
      }
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  // Firestore only lets signed-in users read most collections, so the copy
  // starts by itself (with this user's sign-in) as soon as someone signs in.
  // Retries every 2 minutes while it keeps failing, e.g. on the daily limit.
  const needsCopy = !!user && !!status && !status.migrated && status.migration?.state !== "running";
  useEffect(() => {
    if (!needsCopy) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const kick = async () => {
      const wait = lastAutoStart + 120_000 - Date.now();
      if (wait > 0) { timer = setTimeout(kick, wait); return; }
      lastAutoStart = Date.now();
      try {
        await startFirestoreTransfer();
        const s = await getStoreStatus();
        if (!stop) setStatus(s);
      } catch {}
      if (!stop) timer = setTimeout(kick, 120_000);
    };
    kick();
    return () => { stop = true; clearTimeout(timer); };
  }, [needsCopy]);

  if (status?.migrated) return <>{children}</>;

  if (!status) {
    return (
      <Screen>
        {loadError ? (
          failingSince && Date.now() - failingSince > 60_000 ? (
            <p className="text-sm text-red-700">The server is not answering ({loadError}). Still retrying every few seconds…</p>
          ) : (
            <p className="text-sm text-slate-500">Connecting to the server…</p>
          )
        ) : (
          <p className="text-sm text-slate-500">Loading…</p>
        )}
      </Screen>
    );
  }

  if (user === null) return <Login />;
  if (user === undefined) return <Screen><p className="text-sm text-slate-500">Loading…</p></Screen>;

  const m = status.migration;
  const running = m?.state === "running" || starting;
  let total = 0;
  for (const n of Object.values(m?.counts || {})) total += Number(n) || 0;

  const start = async () => {
    setStarting(true);
    setStartError("");
    try {
      await startFirestoreTransfer();
      setStatus(await getStoreStatus());
    } catch (e: any) {
      setStartError(e?.message || "Could not start the transfer.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <Screen>
      <h1 className="text-xl font-bold text-slate-900">Database upgrade</h1>
      <p className="mt-2 text-sm text-slate-600">
        The portal now keeps its data on its own server, so Firebase's free daily read limit no longer applies.
        Your existing records need to be copied over once. This takes a minute and changes nothing in Firebase.
      </p>

      {m?.state === "error" && !running && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{m.message}</div>
      )}
      {startError && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{startError}</div>
      )}

      {running ? (
        <div className="mt-5 text-sm text-slate-700">
          <div className="flex items-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            Copying {m?.current ? <b>{m.current}</b> : "data"}… {total > 0 && `${total.toLocaleString()} records so far`}
          </div>
        </div>
      ) : (
        <button
          onClick={start}
          className="mt-5 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
        >
          {m?.state === "error" ? "Try the transfer again" : "Copy my data now"}
        </button>
      )}

      <button onClick={() => signOut(auth)} className="mt-4 text-xs text-slate-500 underline">
        Sign out ({user.email})
      </button>
    </Screen>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">{children}</div>
    </div>
  );
}
