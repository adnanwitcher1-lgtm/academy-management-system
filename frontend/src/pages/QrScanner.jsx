import { useCallback, useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { api, mediaUrl } from "../lib/api";
import { AppShell, Button, INPUT_CLS } from "../components/ui";
import AttendanceTimings from "../components/AttendanceTimings";
import { useAuth } from "../lib/auth";

/* Gate scanner: the student shows their QR card, the camera reads it, attendance is marked with the arrival time.
   A USB barcode/QR scanner also works: click the box below the camera and scan (it types the code and presses Enter). */

const initials = (name) => (name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const STATUS_TONE = {
  present: "bg-emerald-100 text-emerald-800",
  late: "bg-amber-100 text-amber-800",
  verified: "bg-sky-100 text-sky-800",
};

// One line saying what the scan did: arrived / left / already marked.
function ScanLine({ r }) {
  if (r.kind === "custom") return <p className="mt-2 text-lg font-bold text-sky-700">Card recognised (no attendance for this card).</p>;
  if (r.action === "out") {
    return (
      <p className={"mt-2 text-lg font-bold " + (r.left_early ? "text-amber-700" : "text-emerald-700")}>
        Left at {r.check_out}
        <span className={"ml-2 rounded-full px-2.5 py-0.5 align-middle text-xs font-bold uppercase " + (r.left_early ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800")}>
          {r.left_early ? "early going" : "on time"}
        </span>
        {r.minutes_early ? <span className="ml-2 text-sm font-semibold text-amber-700">{r.minutes_early} min early</span> : null}
        <span className="mt-0.5 block text-sm font-medium text-keen-muted">Arrived at {r.time}</span>
      </p>
    );
  }
  return (
    <p className="mt-2 text-lg font-bold text-emerald-700">
      {r.already ? "Already marked, arrived at " : "Arrived at "}
      {r.time}
      <span className={"ml-2 rounded-full px-2.5 py-0.5 align-middle text-xs font-bold uppercase " + (STATUS_TONE[r.status] || "")}>{r.status}</span>
      {r.minutes_late ? <span className="ml-2 text-sm font-semibold text-amber-700">{r.minutes_late} min late</span> : null}
    </p>
  );
}

function beep(ok) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close(); }, ok ? 140 : 380);
  } catch {
    /* sound is optional */
  }
}

function Face({ person, size = 72 }) {
  const url = mediaUrl(person?.photo_url);
  return url ? (
    <img src={url} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-xl object-cover" />
  ) : (
    <div style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-xl bg-slate-200 text-lg font-extrabold text-slate-600">
      {initials(person?.name)}
    </div>
  );
}

export default function QrScanner() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const frameRef = useRef(0);
  const lastRef = useRef({ code: "", at: 0 });
  const busyRef = useRef(false);

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [result, setResult] = useState(null);
  const [recent, setRecent] = useState([]);
  const [manual, setManual] = useState("");
  const [timings, setTimings] = useState(false);
  const { role } = useAuth();

  const loadRecent = useCallback(async () => {
    try {
      const data = await api.attendanceScansToday();
      setRecent(data.results || []);
    } catch {
      /* the list is a convenience; the scan itself still works */
    }
  }, []);

  useEffect(() => {
    loadRecent();
    const id = setInterval(loadRecent, 15000);
    return () => clearInterval(id);
  }, [loadRecent]);

  const handleCode = useCallback(async (code) => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const res = await api.attendanceScan(code);
      setResult(res);
      beep(true);
      loadRecent();
    } catch (e) {
      setResult({ ok: false, detail: e.message, student: e.payload?.student });
      beep(false);
    } finally {
      setTimeout(() => { busyRef.current = false; }, 700);
    }
  }, [loadRecent]);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  }, []);

  const tick = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth) {
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const found = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      if (found?.data) {
        const now = Date.now();
        // The same card held in front of the camera is read once, not every frame.
        if (found.data !== lastRef.current.code || now - lastRef.current.at > 6000) {
          lastRef.current = { code: found.data, at: now };
          handleCode(found.data);
        }
      }
    }
    frameRef.current = requestAnimationFrame(tick);
  }, [handleCode]);

  async function startCamera() {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("This browser cannot use the camera here. Open the site with https:// and allow the camera.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setCameraOn(true);
      frameRef.current = requestAnimationFrame(tick);
    } catch (e) {
      setCameraError(
        e?.name === "NotAllowedError"
          ? "The camera is blocked. Allow the camera for this site in the browser's address bar and try again."
          : "Could not start the camera: " + (e?.message || e)
      );
    }
  }

  useEffect(() => stopCamera, [stopCamera]);

  function submitManual(e) {
    e.preventDefault();
    const code = manual.trim();
    if (!code) return;
    setManual("");
    lastRef.current = { code: "", at: 0 };
    handleCode(code);
  }

  const ok = result?.ok;
  return (
    <AppShell
      badge="Attendance"
      title="QR attendance"
      subtitle="Scan a card once to mark arrival, and again later to mark leaving. Name, photo and time appear here."
      action={<Button variant="secondary" onClick={() => setTimings(true)} className="px-4 py-2 text-sm font-bold">Timings</Button>}
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="overflow-hidden rounded-2xl border border-keen-border bg-slate-900 shadow-sm">
            <div className="relative aspect-[4/3] w-full">
              <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
              {!cameraOn && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-200">
                  <p className="text-sm">Start the camera and hold a student's QR card in front of it.</p>
                  <Button onClick={startCamera} className="px-5 py-2.5 text-sm font-bold">Start camera</Button>
                </div>
              )}
              {cameraOn && (
                <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-white/70" />
              )}
            </div>
            {cameraOn && (
              <div className="flex justify-end bg-slate-800 px-3 py-2">
                <button type="button" onClick={stopCamera} className="text-xs font-bold text-slate-200 hover:text-white">Stop camera</button>
              </div>
            )}
            <canvas ref={canvasRef} className="hidden" />
          </div>
          {cameraError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{cameraError}</p>}

          <form onSubmit={submitManual} className="flex gap-2">
            <input
              className={INPUT_CLS}
              placeholder="USB scanner: click here and scan, or paste the code"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              autoComplete="off"
            />
            <Button type="submit" variant="secondary" className="px-4 text-sm font-bold">Mark</Button>
          </form>
        </div>

        <div className="space-y-4">
          <div
            className={
              "min-h-[11rem] rounded-2xl border-2 p-5 shadow-sm " +
              (!result ? "border-dashed border-keen-border bg-white" : ok ? "border-emerald-400 bg-emerald-50" : "border-red-300 bg-red-50")
            }
            aria-live="polite"
          >
            {!result && <p className="py-10 text-center text-sm font-medium text-keen-muted">Waiting for a card...</p>}
            {result && (
              <div className="flex items-center gap-4">
                {result.student && <Face person={result.student} size={96} />}
                <div className="min-w-0">
                  {result.student && (
                    <>
                      <p className="truncate text-2xl font-extrabold text-keen-charcoal">{result.student.name}</p>
                      <p className="text-sm font-medium text-keen-muted">
                        {result.student.kind === "student"
                          ? (result.student.father_name ? "S/D of " + result.student.father_name + " - " : "") + result.student.class_label + " - Roll " + result.student.roll_no
                          : [result.student.designation, result.student.detail].filter(Boolean).join(" - ")}
                      </p>
                    </>
                  )}
                  {ok ? <ScanLine r={result} /> : <p className="mt-2 text-lg font-bold text-red-700">{result.detail}</p>}
                </div>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-2xl border border-keen-border bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-keen-border px-4 py-3">
              <h3 className="text-sm font-extrabold text-keen-charcoal">Scanned today ({recent.length})</h3>
              <button type="button" onClick={loadRecent} className="text-xs font-bold text-[#0A8F94] hover:underline">Refresh</button>
            </div>
            <div className="max-h-[26rem] divide-y divide-keen-border overflow-y-auto">
              {recent.length === 0 && <p className="p-6 text-center text-sm text-keen-muted">No card has been scanned yet today.</p>}
              {recent.map((p) => (
                <div key={p.kind + p.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Face person={p} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-keen-charcoal">{p.name}</p>
                    <p className="text-xs text-keen-muted">{p.kind === "teacher" ? p.designation || "Teacher" : p.class_label + " - Roll " + p.roll_no}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-keen-charcoal">{p.time}{p.check_out ? " - " + p.check_out : ""}</p>
                    <span className={"rounded-full px-2 py-0.5 text-[10px] font-bold uppercase " + (STATUS_TONE[p.status] || "")}>{p.status}</span>
                    {p.left_early && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">early going</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <AttendanceTimings open={timings} onClose={() => setTimings(false)} />
    </AppShell>
  );
}
